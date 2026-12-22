"""Dots for the map's projected growth layer: one dot for every DOT extra residents QGSO projects for an SA2
(medium series, from 2021), scattered at random inside the part of the SA2 that is in the ShapingSEQ 2023 Urban
Footprint, where the plan puts new housing. An SA2 with (almost) none of its land in the footprint gets its dots
over the whole SA2.

Each SA2 gets enough dots for its largest projected gain, in a random order; the site shows the first gain/DOT
of them for the year picked. A fixed seed keeps the dots in the same places on every rebuild. Writes
data/geo/growth_dots.json: {"dot": DOT, "base": BASE, "sa2": {sa2 id: [lon, lat, lon, lat, ...]}} (4 decimals,
about 10 m), which is far smaller than GeoJSON points."""

from __future__ import annotations

import json
import math

import numpy as np
import pandas as pd
from shapely import contains_xy, make_valid
from shapely.geometry import shape
from shapely.ops import unary_union

from . import boundaries, config
from .paths import DATA

DOT = 250            # residents a dot stands for
BASE = 2021
MIN_SHARE = 0.02     # an SA2 with less of its area than this in the footprint uses its whole area


def urban_footprint(refresh: bool = False):
    src = config.load()["sources"]["boundaries"]["urban_footprint"]
    fc = boundaries._query_all(src["url"], src["where"], "rluc2023", 0.0004, "boundaries/urban_footprint.geojson", refresh)
    return unary_union([boundaries._valid(shape(f["geometry"])) for f in fc["features"] if f.get("geometry")])


def _scatter(poly, n: int, rng: np.random.Generator) -> list[tuple[float, float]]:
    x0, y0, x1, y1 = poly.bounds
    out: list[tuple[float, float]] = []
    while len(out) < n:
        m = max(64, int((n - len(out)) * 3 * (x1 - x0) * (y1 - y0) / max(poly.area, 1e-12)))
        xs, ys = rng.uniform(x0, x1, m), rng.uniform(y0, y1, m)
        keep = contains_xy(poly, xs, ys)
        out += list(zip(xs[keep].round(5).tolist(), ys[keep].round(5).tolist()))
    return out[:n]


def build(external: pd.DataFrame, refresh: bool = False) -> None:
    proj = external[(external["indicator"] == "proj_pop") & external["area_id"].str.startswith("sa2:")]
    wide = proj.pivot_table(index="area_id", columns="year", values="value")
    gain = wide.drop(columns=[BASE]).max(axis=1) - wide[BASE]
    uf = urban_footprint(refresh)
    sa2 = {f["properties"]["id"]: make_valid(shape(f["geometry"]))
           for f in json.loads((DATA / "geo" / "sa2.geojson").read_text(encoding="utf-8"))["features"]}
    rng = np.random.default_rng(2023)
    dots: dict[str, list[float]] = {}
    whole = 0
    for sid in sorted(gain.index):
        n = math.floor(gain[sid] / DOT) if gain[sid] > 0 else 0
        if n == 0 or sid not in sa2:
            continue
        g = sa2[sid]
        inside = g.intersection(uf)
        if inside.is_empty or inside.area < MIN_SHARE * g.area:
            inside, whole = g, whole + 1
        dots[sid] = [round(c, 4) for xy in _scatter(inside, n, rng) for c in xy]
    out = DATA / "geo" / "growth_dots.json"
    out.write_text(json.dumps({"dot": DOT, "base": BASE, "sa2": dots}, separators=(",", ":")), encoding="utf-8")
    print(f"  growth dots: {sum(len(v) for v in dots.values()) // 2} (1 per {DOT} residents) in {len(gain[gain > 0])} growing SA2s; "
          f"{whole} placed over the whole SA2 for want of Urban Footprint -> {out.stat().st_size / 1e6:.2f} MB")
