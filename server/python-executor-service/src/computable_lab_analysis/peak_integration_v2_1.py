"""GC integration 2.1: a return below the detection floor resolves peaks.

Expected width limits competing maxima inside one above-floor region; it no
longer erases separate peaks across a resolved valley. Floors, width/area/height
gates, baseline iteration and bounded plateau semantics retain their declared
meanings. This is not deconvolution. v1/v2 use their original detector.
"""
from . import peak_integration as core
from .peak_integration_v2 import plateau_length


def detect_resolved(values, base, segs, dt, decisions=None):
    candidates = core._local_max_candidates(values)
    found = []
    for seg_index, seg in enumerate(segs):
        start, end = seg["start"], seg["end"]
        floor = core._segment_floor(seg, values, base)
        distance = max(1, int(round(seg["eff"]["peak_width_s"] / (60 * dt)))) if dt > 0 else 1
        regions = {}
        region = 0
        inside = False
        for i in range(start, end):
            above = values[i] - base[i] > floor
            if above and not inside:
                region += 1
            if above:
                regions[i] = region
            inside = above
        eligible = []
        for i, value in candidates:
            if not start <= i < end:
                continue
            decision = {"sample_index": i, "signal_pa": value,
                        "baseline_pa": base[i], "height_pa": value - base[i],
                        "segment_index": seg_index, "floor_pa": floor,
                        "spacing_s": distance * dt * 60,
                        "region": regions.get(i), "status": "below_detection_floor"}
            if decisions is not None:
                decisions[i] = decision
            if i in regions:
                eligible.append((i, value, decision))
        eligible.sort(key=lambda item: (-item[1], item[0]))
        kept = []
        for i, value, decision in eligible:
            blocker = next((j for j, _ in kept
                            if regions[j] == regions[i] and abs(j - i) < distance), None)
            if blocker is not None:
                decision.update(status="suppressed_spacing", blocking_sample_index=blocker)
            else:
                kept.append((i, value))
                decision["status"] = "candidate" if seg["state"] == "on" else "integration_off"
                found.append((i, value, seg_index))
    return sorted(found, key=lambda item: item[0])


def integrate_peaks(ctx, decoded_signals, params):
    final_detection = {}
    measurements = []

    def detector(values, base, segs, dt):
        final_detection.clear()
        return detect_resolved(values, base, segs, dt, final_detection)

    result = core.integrate_peaks(ctx, decoded_signals, params,
                                 _plateau_counter=plateau_length,
                                 _detector=detector, _decision_sink=measurements.append)
    signal = decoded_signals[result["chosen_signal"]]
    axis = signal["axis"]
    # A manual split can produce multiple measured windows from one candidate.
    # Keep all measurements instead of overwriting a scientist's split decision.
    by_index = {}
    for item in measurements:
        by_index.setdefault(item["sample_index"], []).append(item)
        index = item["sample_index"]
        if index not in final_detection:
            final_detection[index] = {"sample_index": index, "status": "scientist_split",
                                      "signal_pa": signal["values"][index],
                                      "baseline_pa": result["baseline"][index]}
    rows = []
    for index, decision in sorted(final_detection.items()):
        rows.append({**decision, "rt_min": axis[index],
                     "measurements": by_index.get(index, [])})
    columns = [{"name": name, "type": kind, "units": units}
               for name, kind, units in [
                   ("sample_index", "integer", None), ("rt_min", "number", "min"),
                   ("signal_pa", "number", "pA"), ("baseline_pa", "number", "pA"),
                   ("height_pa", "number", "pA"), ("floor_pa", "number", "pA"),
                   ("status", "string", None)]]
    diagnostics = {"version": 1, "engine_version": "2.1.0", "columns": columns,
                   "rows": rows, "meaning": "Final-pass candidate decisions and native measured rejection/acceptance decisions. No chemical identification is implied."}
    ctx.publish("peak_decisions", diagnostics, kind="table")
    result["decisions"] = diagnostics
    return result
