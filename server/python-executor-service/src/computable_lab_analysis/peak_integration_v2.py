"""Version 2 integration: absolute, window-bounded plateau membership.

The shared integration pipeline and declared parameters remain unchanged. The
legacy module keeps its previous result semantics for existing frozen methods.
"""
from .peak_integration import integrate_peaks as _integrate

def plateau_length(values, apex, start, end, fraction):
    band = fraction * abs(values[apex])
    count = 1
    for step, boundary in ((-1, start), (1, end)):
        i = apex + step
        while start <= i <= end and abs(values[i] - values[apex]) <= band:
            count += 1
            i += step
    return count

def integrate_peaks(ctx, decoded_signals, params):
    return _integrate(ctx, decoded_signals, params, _plateau_counter=plateau_length)
