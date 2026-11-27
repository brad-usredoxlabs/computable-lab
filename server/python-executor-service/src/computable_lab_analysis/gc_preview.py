"""Read-only GC-FID trace decoding and ephemeral peak-integration preview.

Reads a JSON payload from stdin and writes a JSON response to stdout:
  - mode == "trace": decodes FID1A.CH (and optional SAMPLE.XML) and returns a
    peak-preserving min/max-envelope downsampled trace for browser plotting.
  - mode == "preview": decodes FID1A.CH and runs peak_integration.integrate_peaks
    in memory (no canonical writes), converting ChemStation's native pA*s area
    reject into pA*min (dividing by 60) and returning both area_pa_min and
    area_pa_s on every detected peak.
"""
from __future__ import annotations

import base64
import json
import math
import sys
from typing import Any, Dict, List, Optional

from . import d_reader, peak_integration
from . import peak_integration_v2_1


class _EphemeralManifest:
    def __init__(self) -> None:
        self.metrics: List[Dict[str, Any]] = []


class _EphemeralCtx:
    """Minimal read-only context for in-memory peak_integration preview."""

    def __init__(self) -> None:
        self._manifest = _EphemeralManifest()

    def manifest(self) -> _EphemeralManifest:
        return self._manifest

    def __getattr__(self, _name: str):
        return lambda *_a, **_kw: None


def _downsample_minmax(
    axis: List[float],
    signal: List[float],
    max_points: int,
) -> Dict[str, List[float]]:
    """Min/max envelope downsampling so narrow GC peaks are never clipped."""
    n = len(axis)
    if max_points <= 0 or n <= max_points:
        return {"timeMin": axis, "signalPa": signal}

    # Each bucket emits up to 2 points (min and max in chronological order).
    n_buckets = max(1, max_points // 2)
    step = n / n_buckets
    out_t: List[float] = []
    out_y: List[float] = []
    for b in range(n_buckets):
        start = int(b * step)
        end = int((b + 1) * step) if b + 1 < n_buckets else n
        if start >= end:
            continue
        min_i = start
        max_i = start
        min_v = signal[start]
        max_v = signal[start]
        for i in range(start + 1, end):
            v = signal[i]
            if v < min_v:
                min_v = v
                min_i = i
            if v > max_v:
                max_v = v
                max_i = i
        if min_i == max_i:
            out_t.append(axis[min_i])
            out_y.append(signal[min_i])
        elif min_i < max_i:
            out_t.append(axis[min_i])
            out_y.append(signal[min_i])
            out_t.append(axis[max_i])
            out_y.append(signal[max_i])
        else:
            out_t.append(axis[max_i])
            out_y.append(signal[max_i])
            out_t.append(axis[min_i])
            out_y.append(signal[min_i])
    return {"timeMin": out_t, "signalPa": out_y}


def _segments_from_events(axis: List[float], events: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Split [t0, t_end] at the declared timed events (state before the first
    event is 'on' — the declared default)."""
    bounds = [0.0] + [float(e["at_min"]) for e in events] + [axis[-1] if axis else 0.0]
    states = ["on"] + [str(e["integration"]) for e in events]
    out: List[Dict[str, Any]] = []
    regional_slope = None
    for i in range(len(states)):
        if i > 0 and "slope_sensitivity" in events[i - 1]:
            regional_slope = events[i - 1]["slope_sensitivity"]
        lo, hi = bounds[i], bounds[i + 1]
        if hi <= lo:
            continue
        out.append({"state": states[i], "startMin": lo, "endMin": hi, "slopeSensitivity": regional_slope})
    return out


def _detection_diagnostics(
    axis: List[float],
    values: List[float],
    base: List[float],
    on_mask: List[bool],
    segments: List[Dict[str, Any]],
    slope_sensitivity: float,
    skipped_off: int,
    truncated: int,
) -> Dict[str, Any]:
    """Explain the detection floor in plain numbers.

    The declared prominence floor for a segment is
    ``slope_sensitivity × (segment max − segment baseline minimum)``. That makes
    the floor scale with the LARGEST peak in the analysed window — so one huge
    peak (a solvent front left inside the "on" window) raises the floor for
    every smaller peak beside it. Reporting the floor and the peaks it
    suppressed turns a silent omission into a reviewable fact.
    """
    n = len(values)
    floors: List[Dict[str, Any]] = []
    worst_floor = 0.0
    local_floors = []
    for seg in segments:
        if seg["state"] != "on":
            continue
        lo, hi = seg["startMin"], seg["endMin"]
        idxs = [i for i in range(n) if lo <= axis[i] < hi]
        if not idxs:
            continue
        segmax = max(values[i] for i in idxs)
        basemin = min(base[i] for i in idxs)
        slope = seg.get("slopeSensitivity")
        floor = (slope_sensitivity if slope is None else slope) * (segmax - basemin)
        floors.append(
            {
                "startMin": round(lo, 2),
                "endMin": round(hi, 2),
                "floorPa": floor,
                "segmentMaxPa": segmax,
            }
        )
        local_floors.append((lo, hi, floor))
        worst_floor = max(worst_floor, floor)

    # Local maxima that exist but fell below the floor: the peaks a scientist
    # can see and the detector silently dropped.
    suppressed: List[Dict[str, Any]] = []
    for i in range(1, n - 1):
        if not on_mask[i]:
            continue
        v = values[i]
        if not (v > values[i - 1] and v >= values[i + 1]):
            continue
        height = v - base[i]
        if height <= 0:
            continue
        local_floor = next((floor for lo, hi, floor in local_floors if lo <= axis[i] < hi), 0.0)
        if height > local_floor:
            continue
        suppressed.append({"rtMin": axis[i], "heightPa": height})
    suppressed.sort(key=lambda item: -item["heightPa"])
    suppressed = suppressed[:10]

    # Drift readout: residual (signal − baseline) level and local noise per band.
    # A rising median with a small MAD is DRIFT, not peaks — the scientist can
    # then declare a per-region threshold instead of lowering a global one.
    drift: List[Dict[str, Any]] = []
    if n > 0:
        span = axis[-1] - axis[0]
        bands = max(1, min(12, int(round(span / 5.0)) or 1))
        width = span / bands if span > 0 else 1.0
        for band in range(bands):
            lo_t = axis[0] + band * width
            hi_t = lo_t + width
            idx = [i for i in range(n) if lo_t <= axis[i] < hi_t]
            if len(idx) < 3:
                continue
            residual = sorted(values[i] - base[i] for i in idx)
            median = residual[len(residual) // 2]
            mad = sorted(abs(value - median) for value in residual)[len(residual) // 2] * 1.4826
            drift.append({
                "startMin": round(lo_t, 2),
                "endMin": round(hi_t, 2),
                "medianResidualPa": median,
                "noisePa": mad,
            })
    return {
        "prominenceFloorPa": worst_floor,
        "floors": floors,
        "suppressedCandidates": suppressed,
        "suppressedCount": len(suppressed),
        "skippedInExcludedWindow": skipped_off,
        "truncatedAtExclusionBoundary": truncated,
        "drift": drift,
    }


def handle_request(req: Dict[str, Any]) -> Dict[str, Any]:
    mode = req.get("mode", "trace")
    ch_b64 = req.get("fid1aChBase64")
    if not isinstance(ch_b64, str) or not ch_b64:
        return {"success": False, "error": "fid1aChBase64 is required"}

    ch_bytes = base64.b64decode(ch_b64)
    source = str(req.get("source") or "FID1A.CH")
    decoded = d_reader.read_ch_bytes(ch_bytes, source=source)

    axis: List[float] = decoded["axis"]
    signal: List[float] = decoded["values"]
    header = decoded.get("header") or {}

    sample_meta: Optional[Dict[str, Any]] = None
    sample_xml_b64 = req.get("sampleXmlBase64")
    if isinstance(sample_xml_b64, str) and sample_xml_b64:
        try:
            sample_meta = d_reader.decode_sample_xml(
                base64.b64decode(sample_xml_b64),
                source="SAMPLE.XML",
            )
        except Exception:
            sample_meta = None

    if mode == "trace":
        max_points = int(req.get("maxPoints") or 4000)
        ds = _downsample_minmax(axis, signal, max_points)
        return {
            "success": True,
            "format": decoded.get("format"),
            "nPoints": len(axis),
            "returnedPoints": len(ds["timeMin"]),
            "t0Min": axis[0] if axis else 0.0,
            "tEndMin": axis[-1] if axis else 0.0,
            "dtMin": header.get("dt"),
            "axisUnits": "min",
            "signalUnits": "pA",
            "yMinPa": min(signal) if signal else 0.0,
            "yMaxPa": max(signal) if signal else 0.0,
            "timeMin": ds["timeMin"],
            "signalPa": ds["signalPa"],
            "sampleMeta": sample_meta,
        }

    if mode == "preview":
        # ChemStation's Area Reject is in pA*s; peak_integration uses pA*min.
        # Accept either areaRejectPaS (preferred) or areaRejectPaMin.
        if req.get("areaRejectPaS") is not None:
            area_reject_pa_s = float(req["areaRejectPaS"])
            area_reject_pa_min = area_reject_pa_s / 60.0
        elif req.get("areaRejectPaMin") is not None:
            area_reject_pa_min = float(req["areaRejectPaMin"])
            area_reject_pa_s = area_reject_pa_min * 60.0
        else:
            area_reject_pa_s = 100.0
            area_reject_pa_min = area_reject_pa_s / 60.0

        timed_events: List[Dict[str, Any]] = []
        # Declared events first (they may carry per-region settings), then the
        # solvent exclusions as off/on pairs.
        for event in req.get("timedEvents") or []:
            at_min = float(event.get("atMin", event.get("at_min")))
            integration = str(event.get("integration", "on"))
            entry: Dict[str, Any] = {"at_min": at_min, "integration": integration}
            for key, source in (("slope_sensitivity", "slopeSensitivity"),
                                ("peak_width_s", "peakWidthS"),
                                ("area_reject_pa_min", "areaRejectPaMin"),
                                ("height_reject_pa", "heightRejectPa")):
                value = event.get(source, event.get(key))
                if value is not None:
                    entry[key] = float(value)
            timed_events.append(entry)
        for ex in req.get("solventExclusions") or []:
            start_min = float(ex["startMin"])
            end_min = float(ex["endMin"])
            if end_min > start_min:
                timed_events.append({"at_min": start_min, "integration": "off"})
                timed_events.append({"at_min": end_min, "integration": "on"})
        timed_events.sort(key=lambda e: e["at_min"])

        params: Dict[str, Any] = {
            "baseline_correction": str(req.get("baselineCorrection") or "vertical_drop"),
            "baseline_window_s": float(req.get("baselineWindowS") or 12.0),
            "peak_width_s": float(req.get("peakWidthS") or 12.0),
            "slope_sensitivity": float(req.get("slopeSensitivity") or 0.001),
            "min_width_factor": float(req.get("minWidthFactor") or 0.2),
            "max_width_factor": float(req.get("maxWidthFactor") or 3.0),
            "saturated_top_fraction_of_max": float(req.get("saturatedTopFractionOfMax") or 0.005),
            "saturated_min_plateau_points": int(req.get("saturatedMinPlateauPoints") or 250),
            "backend": "stdlib",
            "area_reject_pa_min": area_reject_pa_min,
            "height_reject_pa": float(req.get("heightRejectPa") or 0.0),
            "timed_events": timed_events,
            "manual_splits": [
                {"at_min": float(entry.get("atMin", entry.get("at_min")))}
                for entry in (req.get("manualSplits") or [])
            ],
        }

        # Engine parity: the declared recipe (config/analysis/gc-integration-v2.yaml)
        # runs peak_integration_v2 — the preview must use the SAME engine, never
        # a different one, or the review would not describe the run.
        out = peak_integration_v2_1.integrate_peaks(_EphemeralCtx(), {"signal": decoded}, params)
        raw_rows = out.get("rows", [])
        peaks: List[Dict[str, Any]] = []
        valid_areas_min: List[float] = []
        for row in raw_rows:
            area_min = row.get("area_pa_min")
            area_s = (area_min * 60.0) if area_min is not None else None
            if area_min is not None:
                valid_areas_min.append(float(area_min))
            peaks.append({
                "peak": row.get("peak"),
                "rtMin": row.get("rt_min"),
                "startMin": row.get("start_min"),
                "endMin": row.get("end_min"),
                "heightPa": row.get("height_pa"),
                "areaPaMin": area_min,
                "areaPaS": area_s,
                "areaPercent": row.get("area_percent"),
                "widthMin": row.get("width_min"),
                "symmetry": row.get("symmetry"),
                "saturated": bool(row.get("saturated", False)),
                "flags": row.get("flags") or [],
            })

        total_area_min = math.fsum(valid_areas_min) if valid_areas_min else 0.0
        base_values = out.get("baseline") or [0.0] * len(signal)
        on_mask = out.get("on_mask") or [True] * len(signal)
        rejected = out.get("rejected") or {}
        segments = _segments_from_events(axis, timed_events)
        diagnostics = _detection_diagnostics(
            axis,
            signal,
            list(base_values),
            list(on_mask),
            segments,
            params["slope_sensitivity"],
            int(rejected.get("skipped_off") or 0),
            sum(1 for p in peaks if "TIMED_OFF_WINDOW" in (p.get("flags") or [])),
        )
        return {
            "success": True,
            "peaks": peaks,
            "diagnostics": diagnostics,
            "summary": {
                "peakCount": len(peaks),
                "totalAreaPaMin": total_area_min,
                "totalAreaPaS": total_area_min * 60.0,
            },
            "effectiveParams": {
                "areaRejectPaS": area_reject_pa_s,
                "areaRejectPaMin": area_reject_pa_min,
                "heightRejectPa": params["height_reject_pa"],
                "baselineWindowS": params["baseline_window_s"],
                "peakWidthS": params["peak_width_s"],
                "slopeSensitivity": params["slope_sensitivity"],
                "solventExclusions": req.get("solventExclusions") or [],
            },
        }

    return {"success": False, "error": f"Unknown mode: {mode}"}


def main() -> None:
    try:
        req = json.loads(sys.stdin.read())
        res = handle_request(req)
    except peak_integration.IntegrationError as err:
        res = {"success": False, "code": err.code, "error": err.message}
    except Exception as err:
        res = {"success": False, "error": str(err)}
    sys.stdout.write(json.dumps(res))


if __name__ == "__main__":
    main()
