"""GC-FID baseline estimation and single-path baseline-corrected integration.

This module is versioned alongside — and never modifies — the historical
engines (``peak_integration`` / ``_v2`` / ``_v2_1``), whose exact replay is
covered by their own tests. It adds one declared capability: estimate a
baseline with a registered method, then integrate the *corrected* signal with
``baseline_correction='none'`` so the integrator never subtracts a second
baseline (single defined correction path).

Everything declarative lives in ``config/analysis/gc-baseline-methods.yaml``:
the method registry, exposed parameters with defaults/bounds/units, the
time-parameter → native-point-spacing translation, the shared fit policy and
the analysis-library pin. No method name, default or bound is hardcoded here.

Failure policy: an unusable fit raises ``BaselineError`` with a named code
(SHORT_SIGNAL, NON_FINITE_INPUT, FLAT_TRACE, NEGATIVE_RESIDUALS,
NON_CONVERGENCE, MASK_ALL_OFF, UNKNOWN_METHOD, PARAM_*, LIBRARY_*, ...) so
the caller reports a diagnostic for the affected sample and leaves its
current integration intact. Nothing is fabricated.
"""
from __future__ import annotations

import importlib
import math
import os
import warnings
from typing import Any, Dict, List, Optional, Sequence, Tuple

try:  # the registry is data; its parser is pinned like the estimator
    import yaml  # noqa: F401
except ImportError:  # pragma: no cover - environment gate
    yaml = None  # type: ignore[assignment]

DEFAULT_REGISTRY_RELPATH = ("config", "analysis", "gc-baseline-methods.yaml")
# server/python-executor-service/src/computable_lab_analysis/<this file>
# → up four levels is the repository root.
_REPO_ROOT = os.path.abspath(
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "..")
)


class BaselineError(Exception):
    """A named, declared baseline failure. Never a silent fallback."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


# ---------------------------------------------------------------------------
# Registry loading (data, validated structurally; no policy here)
# ---------------------------------------------------------------------------
def registry_path() -> str:
    return os.environ.get(
        "CL_GC_BASELINE_METHODS_CONFIG",
        os.path.join(_REPO_ROOT, *DEFAULT_REGISTRY_RELPATH),
    )


def load_registry(path: Optional[str] = None) -> Dict[str, Any]:
    if yaml is None:
        raise BaselineError(
            "LIBRARY_UNAVAILABLE",
            "pyyaml is not importable — the baseline method registry cannot be "
            "read; declared failure, never an unparsed default",
        )
    target = path or registry_path()
    try:
        with open(target, "r", encoding="utf-8") as handle:
            registry = yaml.safe_load(handle)
    except OSError as exc:
        raise BaselineError(
            "REGISTRY_UNREADABLE", f"baseline method registry unreadable: {exc}"
        ) from exc
    if not isinstance(registry, dict) or not isinstance(registry.get("methods"), dict):
        raise BaselineError(
            "REGISTRY_INVALID", "the baseline method registry declares no methods"
        )
    return registry


def _probe(module_name: str, attribute: str = "__version__") -> str:
    module = importlib.import_module(module_name)
    value = getattr(module, attribute, None)
    if not isinstance(value, str):
        raise BaselineError(
            "LIBRARY_UNAVAILABLE",
            f"{module_name} exposes no version string — provenance would be "
            "fabricated, so the fit is refused",
        )
    return value


def probe_libraries(registry: Dict[str, Any]) -> Dict[str, str]:
    """Probe the pinned analysis library and registry parser. A pin mismatch
    is a named diagnostic — the estimate is never produced under a different
    version than the record declares."""
    library = registry.get("library") or {}
    name = str(library.get("name", ""))
    pin = str(library.get("pin", ""))
    if not name or not pin:
        raise BaselineError(
            "REGISTRY_INVALID", "the registry declares no library pin"
        )
    try:
        installed = _probe(name)
    except ImportError as exc:
        raise BaselineError(
            "LIBRARY_UNAVAILABLE",
            f"{name} is not importable ({exc}) — declared failure, never a "
            "silent substitution",
        ) from exc
    if installed != pin:
        raise BaselineError(
            "LIBRARY_PIN_MISMATCH",
            f"{name}=={installed} is installed but the registry pins "
            f"{name}=={pin}; the estimate must be reproducible, so the fit is "
            "refused",
        )
    parser = registry.get("configParser") or {}
    parser_version: Optional[str] = None
    if parser.get("name") and parser.get("pin"):
        parser_version = _probe(str(parser["name"]))
        if parser_version != str(parser["pin"]):
            raise BaselineError(
                "LIBRARY_PIN_MISMATCH",
                f"{parser.get('distribution', parser['name'])}=={parser_version} "
                f"is installed but the registry pins "
                f"{parser.get('distribution', parser['name'])}=={parser['pin']}",
            )
        parser_version = (
            f"{parser.get('distribution', parser['name'])}=={parser_version}"
        )
    return {"library": f"{name}=={installed}", "configParser": parser_version}


# ---------------------------------------------------------------------------
# Parameter validation and native-spacing translation (registry-driven)
# ---------------------------------------------------------------------------
def _translate_to_points(
    minutes: float, dt_minutes: float, declared_min_points: int = 1
) -> int:
    """Declared time → native-point-spacing translation (points = round of
    minutes / native spacing), clamped to at least the declared minimum so a
    pathological spacing can never yield a zero-width filter."""
    if dt_minutes <= 0:
        raise BaselineError(
            "PARAM_INVALID",
            "the native sample spacing is non-positive; a time-based parameter "
            "cannot be translated to points",
        )
    return max(declared_min_points, int(round(minutes / dt_minutes)))


def effective_params(
    registry: Dict[str, Any],
    method: str,
    requested: Optional[Dict[str, Any]],
    dt_minutes: float,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """Validate the requested parameters against the registry contract and
    translate time-based parameters to the sample's native point spacing.
    Returns (library kwargs, declared effective parameters for provenance)."""
    methods = registry["methods"]
    if method not in methods:
        raise BaselineError(
            "UNKNOWN_METHOD",
            f"baseline method '{method}' is not declared in the registry — "
            "no silent fallback to another estimator",
        )
    spec = methods[method]
    params = spec.get("params") or {}
    requested = dict(requested or {})
    unknown = sorted(set(requested) - set(params))
    if unknown:
        raise BaselineError(
            "PARAM_INVALID",
            f"parameter(s) {unknown} are not declared for method '{method}' — "
            "unknown-is-unknown, never silently ignored",
        )
    library_kwargs: Dict[str, Any] = {}
    effective: Dict[str, Any] = {}
    for name, contract in params.items():
        value = requested.get(name, contract.get("default"))
        if value is None:
            raise BaselineError(
                "PARAM_MISSING", f"declared parameter '{name}' has no value"
            )
        kind = contract.get("kind")
        if kind == "number":
            if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(float(value)):
                raise BaselineError(
                    "PARAM_INVALID", f"parameter '{name}' must be a finite number, got {value!r}"
                )
            value = float(value)
        elif kind == "integer":
            if not isinstance(value, int) or isinstance(value, bool):
                raise BaselineError(
                    "PARAM_INVALID", f"parameter '{name}' must be an integer, got {value!r}"
                )
        elif kind == "boolean":
            if not isinstance(value, bool):
                raise BaselineError(
                    "PARAM_INVALID", f"parameter '{name}' must be a boolean, got {value!r}"
                )
        else:
            raise BaselineError(
                "REGISTRY_INVALID", f"parameter '{name}' declares no valid kind"
            )
        low, high = contract.get("minimum"), contract.get("maximum")
        if low is not None and value < float(low):
            raise BaselineError(
                "PARAM_OUT_OF_BOUNDS",
                f"parameter '{name}'={value} is below its declared minimum {low}",
            )
        if high is not None and value > float(high):
            raise BaselineError(
                "PARAM_OUT_OF_BOUNDS",
                f"parameter '{name}'={value} exceeds its declared maximum {high}",
            )
        library_param = str(contract.get("libraryParam", name))
        if contract.get("pointsFromMinutes"):
            points = _translate_to_points(value, dt_minutes)
            library_kwargs[library_param] = points
            effective[name] = {"declared": value, "unit": contract.get("unit"),
                               "nativePoints": points}
        else:
            library_kwargs[library_param] = value
            effective[name] = {"declared": value, "unit": contract.get("unit")}
    return library_kwargs, effective


# ---------------------------------------------------------------------------
# The fit
# ---------------------------------------------------------------------------
def _validate_axis(axis: Sequence[float], values: Sequence[float]) -> Tuple[List[float], List[float]]:
    if len(axis) != len(values):
        raise BaselineError(
            "NON_FINITE_INPUT",
            f"the signal axis ({len(axis)}) and values ({len(values)}) differ "
            "in length — a mismatched signal is a named failure",
        )
    if not axis:
        raise BaselineError("SHORT_SIGNAL", "the signal has no samples")
    try:
        axis_f = [float(v) for v in axis]
        values_f = [float(v) for v in values]
    except (TypeError, ValueError) as exc:
        raise BaselineError(
            "NON_FINITE_INPUT",
            f"the signal contains samples that are not finite numbers ({exc}) — "
            "no estimate is produced over an undefined trace",
        ) from exc
    if not all(math.isfinite(v) for v in axis_f) or not all(
        math.isfinite(v) for v in values_f
    ):
        raise BaselineError(
            "NON_FINITE_INPUT",
            "the signal contains non-finite samples — no estimate is produced "
            "over an undefined trace",
        )
    # The native-spacing derivation assumes a strictly increasing axis; check
    # it here so the guard message states what is actually verified.
    if any(b <= a for a, b in zip(axis_f, axis_f[1:])):
        raise BaselineError(
            "PARAM_INVALID",
            "the native time axis is not strictly increasing — acquisition "
            "gaps must be represented by the measured axis, not assumed away",
        )
    return axis_f, values_f


def fit_baseline(
    axis: Sequence[float],
    values: Sequence[float],
    method: str,
    requested: Optional[Dict[str, Any]] = None,
    *,
    registry: Optional[Dict[str, Any]] = None,
    off_regions: Optional[Sequence[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Fit one registered baseline estimator per chromatogram, at acquisition
    resolution on the native time axis.

    ``off_regions`` are declared integration-off intervals in minutes
    (``{startMin, endMin}``, null end = through the end); their samples are
    masked out of the fit and the declared ``offRegionPolicy``
    (hold-nearest) fills the masked stretch from the nearest fitted point.
    Returns the fit result: baseline (full-length, pA), residual, effective
    parameters and library/provenance data. Raises ``BaselineError`` with a
    named code on any unusable fit.
    """
    registry = registry if registry is not None else load_registry()
    versions = probe_libraries(registry)
    fit_policy = registry.get("fit") or {}
    axis_f, values_f = _validate_axis(axis, values)
    n = len(axis_f)
    min_points = int(fit_policy.get("minPoints", 50))
    if n < min_points:
        raise BaselineError(
            "SHORT_SIGNAL",
            f"the signal has {n} samples, below the declared minimum of "
            f"{min_points} — a baseline cannot be estimated over so few points",
        )
    span = max(values_f) - min(values_f)
    if span == 0.0:
        if fit_policy.get("flatTraceIsDiagnostic", True):
            raise BaselineError(
                "FLAT_TRACE",
                "the trace has no variation; a baseline estimate over a "
                "constant signal is degenerate — the current integration is "
                "left intact instead of manufacturing an estimate",
            )
    dt_minutes = (axis_f[-1] - axis_f[0]) / (n - 1) if n > 1 else 0.0
    if dt_minutes <= 0:
        raise BaselineError(
            "PARAM_INVALID",
            "the native time axis is not strictly increasing — acquisition "
            "gaps must be represented by the measured axis, not assumed away",
        )
    library_kwargs, effective = effective_params(
        registry, method, requested, dt_minutes
    )
    # Mask integration-off samples out of the fit (declared policy).
    off = [False] * n
    declared_regions: List[Dict[str, Any]] = []
    for region in off_regions or []:
        start = float(region.get("startMin"))
        end = region.get("endMin")
        end = float("inf") if end is None else float(end)
        declared_regions.append({"startMin": start, "endMin": None if math.isinf(end) else end})
        for i, t in enumerate(axis_f):
            if start <= t < end:
                off[i] = True
    on_indices = [i for i in range(n) if not off[i]]
    if len(on_indices) < min_points:
        raise BaselineError(
            "MASK_ALL_OFF",
            f"only {len(on_indices)} samples remain after masking the declared "
            f"integration-off regions — fewer than the declared minimum of "
            f"{min_points}; no fit is produced over the masked remainder",
        )
    try:
        from pybaselines import Baseline  # noqa: F401  (pinned above)
    except ImportError as exc:
        raise BaselineError(
            "LIBRARY_UNAVAILABLE", f"pybaselines is not importable ({exc})"
        ) from exc
    estimator = Baseline(x_data=[axis_f[i] for i in on_indices])
    try:
        with warnings.catch_warnings(record=True) as caught:
            warnings.simplefilter("always")
            fitted, fit_params = getattr(estimator, str(spec_factory(registry, method)))(
                [values_f[i] for i in on_indices], **library_kwargs
            )
    except BaselineError:
        raise
    except Exception as exc:  # non-convergence / solver failure
        raise BaselineError(
            "NON_CONVERGENCE",
            f"the '{method}' fit did not converge ({type(exc).__name__}: {exc}); "
            "the current integration is left intact",
        ) from exc
    # Library warnings are retained as fit diagnostics (declared, visible);
    # they are not silently dropped, nor are they conflated with failure.
    fit_diagnostics = [str(w.message) for w in caught]
    fitted_values = [float(v) for v in fitted]
    if not all(math.isfinite(v) for v in fitted_values):
        raise BaselineError(
            "NON_CONVERGENCE",
            f"the '{method}' fit produced non-finite baseline samples — the "
            "current integration is left intact",
        )
    # Reassemble the full-length baseline under the declared off-region policy.
    baseline_full = [0.0] * n
    for pos, i in enumerate(on_indices):
        baseline_full[i] = float(fitted[pos])
    policy = str(fit_policy.get("offRegionPolicy", "hold-nearest"))
    if policy != "hold-nearest":
        raise BaselineError(
            "REGISTRY_INVALID",
            f"off-region policy '{policy}' is not implemented — declared "
            "behaviour only, never invented",
        )
    if any(off):
        # hold-nearest: each masked sample takes the nearest fitted sample's
        # value (binary search over the sorted on-indices, then lookup).
        import bisect
        for i in range(n):
            if off[i]:
                pos = bisect.bisect_left(on_indices, i)
                left = pos - 1 if pos - 1 >= 0 else None
                right = pos if pos < len(on_indices) else None
                pick = (
                    left if left is not None and (right is None or abs(on_indices[left] - i) <= abs(on_indices[right] - i))
                    else right
                )
                baseline_full[i] = float(fitted[pick])
    residual = [values_f[i] - baseline_full[i] for i in range(n)]
    tolerance = float(
        fit_policy.get("negativeResidualToleranceFractionOfRange", 0.005)
    ) * (span if span > 0 else 1.0)
    if min(residual) < -tolerance:
        raise BaselineError(
            "NEGATIVE_RESIDUALS",
            f"the '{method}' estimate falls more than the declared tolerance "
            f"({tolerance:g} pA) above the signal "
            f"(min residual {min(residual):g} pA) — an over-corrected estimate "
            "is refused; the current integration is left intact",
        )
    return {
        "method": method,
        "baseline": baseline_full,
        "residual": residual,
        "corrected": [values_f[i] - baseline_full[i] for i in range(n)],
        "effectiveParams": effective,
        "library": versions["library"],
        "libraryVersion": versions["library"].split("==")[-1],
        "configParser": versions["configParser"],
        "nativeSpacingMin": dt_minutes,
        "sampleCount": n,
        "fitSampleCount": len(on_indices),
        "offRegions": declared_regions,
        "offRegionPolicy": policy,
        "reproducibility": str(fit_policy.get("reproducibility", "exact-from-recipe")),
        # Only JSON-safe scalars are kept: library-internal arrays are not
        # part of the declared provenance contract.
        "fitParams": _json_scalars(fit_params),
        "fitDiagnostics": fit_diagnostics,
    }


def _json_scalars(params: Any) -> Dict[str, Any]:
    """Keep only JSON-safe scalar values from a library params dict; numpy
    scalars are converted, arrays and other objects are dropped (they are not
    part of the declared provenance contract)."""
    kept: Dict[str, Any] = {}
    for key, value in dict(params or {}).items():
        if isinstance(value, bool) or isinstance(value, str):
            kept[key] = value
        elif isinstance(value, (int, float)):
            kept[key] = value
        else:
            item = getattr(value, "item", None)
            if callable(item):
                try:
                    converted = item()
                except (ValueError, TypeError):
                    continue
                if isinstance(converted, (int, float, str, bool)):
                    kept[key] = converted
    return kept


def spec_factory(registry: Dict[str, Any], method: str) -> str:
    """The declared estimator factory name for a registered method."""
    spec = (registry.get("methods") or {}).get(method) or {}
    factory = str(spec.get("factory", ""))
    if not factory:
        raise BaselineError(
            "REGISTRY_INVALID", f"method '{method}' declares no estimator factory"
        )
    return factory


# ---------------------------------------------------------------------------
# Single-path corrected integration
# ---------------------------------------------------------------------------
def integrate_with_baseline(
    ctx: Any,
    decoded_signals: Dict[str, Any],
    params: Dict[str, Any],
    *,
    baseline_method: str,
    baseline_params: Optional[Dict[str, Any]] = None,
    off_regions: Optional[Sequence[Dict[str, Any]]] = None,
    registry: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Estimate the baseline, then integrate the corrected signal through the
    engine the working surface pins with ``baseline_correction='none'`` — a
    single defined correction path: the integrator never subtracts a second
    baseline.

    The engine is ``peak_integration_v2_1`` — the module behind the pinned
    ENG-PEAKINTEG-2-1 recipe (config/analysis/gc-integration-v2-1.yaml) and
    the same engine gc_preview's preview mode uses. Detection, acceptance and
    assignment rules are the engine's own; native retention times are
    preserved. On a named fit failure the exception propagates so the caller
    leaves the sample's current integration intact.
    """
    from . import peak_integration_v2_1 as engine

    signals = {
        name: sig
        for name, sig in decoded_signals.items()
        if isinstance(sig, dict) and "axis" in sig and "values" in sig
    }
    if len(signals) != 1:
        raise BaselineError(
            "PARAM_INVALID",
            f"baseline correction requires exactly one signal input, got "
            f"{sorted(signals)}",
        )
    name, sig = next(iter(signals.items()))
    axis, values = sig["axis"], sig["values"]
    fit = fit_baseline(
        axis, values, baseline_method, baseline_params,
        registry=registry, off_regions=off_regions,
    )
    # Provenance: source digest echo (never re-hashed), recipe identity,
    # method, effective parameters, engine/library versions, masks and fit
    # diagnostics. Original/estimate/residual are exactly reproducible from
    # this record under the declared library pin.
    meta = sig.get("meta") if isinstance(sig.get("meta"), dict) else {}
    provenance = {
        "kind": "gc-baseline-fit",
        "sourceContentHash": meta.get("contentHash"),
        "baselineMethod": baseline_method,
        "baselineParams": fit["effectiveParams"],
        "library": fit["library"],
        "configParser": fit["configParser"],
        "nativeSpacingMin": fit["nativeSpacingMin"],
        "sampleCount": fit["sampleCount"],
        "fitSampleCount": fit["fitSampleCount"],
        "offRegions": fit["offRegions"],
        "offRegionPolicy": fit["offRegionPolicy"],
        "reproducibility": fit["reproducibility"],
        "libraryFitParams": fit["fitParams"],
        "fitDiagnostics": fit["fitDiagnostics"],
    }
    corrected_signal = {
        **sig,
        "values": fit["corrected"],
        "meta": {**meta, "baselineCorrectedBy": baseline_method},
    }
    integration_params = {
        **params,
        "baseline_correction": "none",  # single correction path, declared
    }
    result = engine.integrate_peaks(ctx, {name: corrected_signal}, integration_params)
    # The engine's own self-declared identity (its peak_decisions diagnostics)
    # is recorded, never asserted from policy code: the candidate provenance
    # must state which engine actually produced the applied peak table.
    decisions = result.get("decisions")
    engine_identity = {
        "module": "computable_lab_analysis.peak_integration_v2_1",
        "engineVersion": (
            decisions.get("engine_version")
            if isinstance(decisions, dict)
            else None
        ),
        "decisionsArtifact": "peak_decisions",
    }
    provenance["engine"] = engine_identity
    ctx.publish(
        "baseline_fit",
        {
            "version": 1,
            "meaning": (
                "Declared baseline estimate and its provenance. The corrected "
                "integration consumed this estimate with no second baseline; "
                "the estimate is exactly reproducible from the declared "
                "recipe under the pinned library. No chemical identification "
                "is implied by any removal or retention of signal."
            ),
            "provenance": provenance,
        },
        kind="table",
    )
    result["baseline"] = fit
    result["baselineProvenance"] = provenance
    return result


def main() -> int:
    """One-shot JSON stdin/stdout driver (same contract style as
    ``computable_lab_analysis.gc_preview``) used by the read-only preview
    endpoint: {axis, values, method, params?, offRegions?} in, fit result or
    named diagnostic out. No writes, no records."""
    import json
    import sys

    try:
        payload = json.load(sys.stdin)
    except Exception as exc:
        print(json.dumps({"success": False, "code": "INPUT_INVALID",
                          "error": f"unreadable input: {exc}"}))
        return 2
    try:
        fit = fit_baseline(
            payload.get("axis") or [], payload.get("values") or [],
            str(payload.get("method") or ""), payload.get("params") or {},
            off_regions=payload.get("offRegions"),
        )
        print(json.dumps({"success": True, "fit": {
            **{k: v for k, v in fit.items() if k not in ("baseline", "residual", "corrected")},
            "baseline": fit["baseline"], "residual": fit["residual"],
        }}))
        return 0
    except BaselineError as exc:
        print(json.dumps({"success": False, "code": exc.code, "error": exc.message}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())