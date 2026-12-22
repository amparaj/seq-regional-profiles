"""Medians from binned counts, for areas ABS doesn't publish (the region and sub-regions).

Linear interpolation within the bin that holds the middle observation (the usual grouped-data
median). If the middle falls in the open top bin, its lower bound is returned."""

from __future__ import annotations

import math
from collections.abc import Sequence


def interpolate(counts: Sequence[float], bounds: Sequence[tuple[float, float | None]]) -> float:
    """`counts[i]` observations in [lo_i, hi_i). Bins in increasing order; hi None = open-ended."""
    if len(counts) != len(bounds):
        raise ValueError("counts and bounds differ in length")
    clean = [0.0 if (c is None or (isinstance(c, float) and math.isnan(c))) else max(float(c), 0.0)
             for c in counts]
    n = sum(clean)
    if n <= 0:
        return math.nan
    half = n / 2
    cum = 0.0
    for c, (lo, hi) in zip(clean, bounds):
        if c > 0 and cum + c >= half:
            if hi is None:
                return float(lo)
            return lo + (half - cum) / c * (hi - lo)
        cum += c
    return math.nan   # unreachable for n > 0
