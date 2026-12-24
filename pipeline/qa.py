"""Checks that the numbers hang together. Writes data/meta/qa.json and prints a summary.

1. TSP vs GCP: every indicator configured from both packs is computed for 2021 from each; they
   should agree, which also checks each hand-written TSP column mapping (areas of 1,000+ people).
2. Medians: the custom-area estimate method applied to LGAs and SA2s, against ABS's published medians.
3. Census population vs ERP (30 June 2021), by area.
4. Coverage: SA2s and suburbs kept for the region add up to (about) the region's population.
5. TableBuilder vs TSP, 2011 and 2016: the counts both have (people, employed people, occupied private
   dwellings) should agree for every area, which checks the area matching and the definitions."""

from __future__ import annotations

import json
from datetime import datetime, timezone

import numpy as np
import pandas as pd

from . import areas, census, config, indicators, tablebuilder
from .paths import DATA

MIN_POPULATION = 1000
# (median, max) difference allowed: percentage points for shares, relative otherwise. A wrong column
# mapping shows up in the median; perturbation (ABS adjusts small cells in each pack separately)
# moves the odd area by a point or two.
TOLERANCE = {"share": (0.5, 3.0), "ratio": (0.01, 0.05), "count": (0.01, 0.05), "median": (0.01, 0.05)}


def tsp_vs_gcp(frames, area_df) -> list[dict]:
    custom = pd.Index([])
    rows = []
    # Small areas are dominated by ABS's perturbation of small cells: compare areas of 1,000+ people.
    gcp = frames["GCP"]
    big = gcp.index[gcp["G01:Tot_P_P"] >= MIN_POPULATION]
    common = big.intersection(frames["TSP"].index)
    for ind in config.load()["indicators"]:
        if not ind.get("tsp") or ind["type"] == "external":
            continue
        g = indicators.evaluate(ind, frames["GCP"].loc[common], "GCP", 2021, custom)["value"]
        t = indicators.evaluate(ind, frames["TSP"].loc[common], "TSP", 2021, custom)["value"]
        if ind["type"] == "share":
            diff = (g - t).abs()
        else:
            diff = ((g - t) / g.where(g != 0)).abs()
        worst = diff.idxmax() if diff.notna().any() else None
        rows.append({"indicator": ind["id"], "type": ind["type"], "areas": int(diff.notna().sum()),
                     "max_diff": float(diff.max()), "median_diff": float(diff.median()), "worst_area": worst,
                     "ok": bool(diff.median() <= TOLERANCE[ind["type"]][0] and diff.max() <= TOLERANCE[ind["type"]][1])})
    return rows


def medians_check(frames, area_df) -> list[dict]:
    out = []
    gcp = frames["GCP"]
    std = area_df.loc[area_df["type"].isin(["lga", "sa2"]), "area_id"]
    frame = gcp.loc[gcp.index.intersection(std)]
    for ind in config.load()["indicators"]:
        est = ind.get("estimate") or {}
        if ind["type"] != "median" or not est:
            continue
        published = frame[ind["gcp"]["num"][0]]
        if "bins_gcp" in est:
            estimate = indicators.estimate_from_bins(frame, census.bins(est["bins_gcp"]))
        elif "ratio" in est:
            r = est["ratio"]
            estimate = indicators._div(indicators.spec.total(frame, r["num"]), indicators.spec.total(frame, r["den"]))
        else:
            continue                        # only estimated from TableBuilder (see tablebuilder_medians_check)
        ok = published.notna() & (published > 0) & estimate.notna()
        err = ((estimate[ok] - published[ok]) / published[ok]).abs()
        out.append({"indicator": ind["id"], "areas": int(ok.sum()), "median_abs_pct_err": float(err.median() * 100),
                    "p90_abs_pct_err": float(err.quantile(0.9) * 100), "max_abs_pct_err": float(err.max() * 100)})
    return out


def tablebuilder_medians_check(frames, area_df) -> list[dict]:
    """2011 and 2016 medians estimated from TableBuilder's ranges (as for suburbs and the region) against the TSP's
    published medians, for councils and SA2s, which have both."""
    out, tsp = [], frames["TSP"]
    std = set(area_df.loc[area_df["type"].isin(["lga", "sa2"]), "area_id"])
    for year, tb in tablebuilder.load().items():
        common = sorted(std & set(tb.index) & set(tsp.index))
        for ind in config.load()["indicators"]:
            est = ind.get("estimate") or {}
            if ind["type"] != "median" or not ({"bins_tb", "ratio_tb"} & set(est)):
                continue
            try:
                e = indicators.evaluate(ind, tb.loc[common], "TB", year, pd.Index([]))["value"]
            except KeyError:
                continue
            p = indicators.evaluate(ind, tsp.loc[common], "TSP", year, pd.Index([]))["value"]
            ok = p.notna() & (p > 0) & e.notna()
            err = ((e[ok] - p[ok]) / p[ok]).abs()
            if len(err):
                out.append({"indicator": ind["id"], "year": year, "areas": int(ok.sum()),
                            "median_abs_pct_err": float(err.median() * 100), "p90_abs_pct_err": float(err.quantile(0.9) * 100),
                            "max_abs_pct_err": float(err.max() * 100)})
    return out


def census_vs_erp(ind_df, ext_df, area_df) -> dict:
    pop = ind_df[(ind_df["indicator"] == "population") & (ind_df["year"] == 2021)].set_index("area_id")["value"]
    erp = ext_df[(ext_df["indicator"] == "erp") & (ext_df["year"] == 2021)].set_index("area_id")["value"]
    ratio = (erp / pop).dropna()
    types = area_df.set_index("area_id")["type"]
    out = {}
    for t in ("lga", "sa2", "region", "ste", "gccsa"):
        r = ratio[ratio.index.map(types) == t]
        if len(r):
            out[t] = {"areas": len(r), "min": float(r.min()), "median": float(r.median()), "max": float(r.max()),
                      "outside_0.9_1.15": sorted(r[(r < 0.9) | (r > 1.15)].index.tolist())}
    return out


def coverage(ind_df, area_df) -> dict:
    pop = ind_df[(ind_df["indicator"] == "population") & (ind_df["year"] == 2021)].set_index("area_id")["value"]
    region = area_df.loc[area_df["type"] == "region", "area_id"].iloc[0]
    out = {"region_population": float(pop[region])}
    for t in ("sa2", "sal"):
        ids = area_df.loc[area_df["type"] == t, "area_id"]
        out[f"{t}_population"] = float(pop.reindex(ids).sum())
        out[f"{t}_share_of_region"] = out[f"{t}_population"] / out["region_population"]
    return out


def tablebuilder_vs_tsp(frames) -> list[dict]:
    tsp, rows = frames["TSP"], []
    for year, tb in tablebuilder.load().items():
        yy = str(year)[2:]
        pairs = {
            "people": ("P1:Total", [f"T01:Tot_persons_C{yy}_P"]),
            "employed": ("P1:employed", [f"T29:Lfs_Tot_LForc_C{yy}_P", f"-T29:Lfs_Unem_LFW_C{yy}_P"]),
            "occupied dwellings": ("D3:in_scope", [f"T15:C{yy}_Tot_Tot"]),
        }
        for name, (col, spec_) in pairs.items():
            over, worst, n = [], (0.0, None), 0         # (relative difference, area) among areas of 1,000+
            for a in tb.index.difference(list(tablebuilder.hidden(year))):
                if col not in tb or pd.isna(tb.at[a, col]):
                    continue
                parts = [p for p in tablebuilder.parts_of(a) if p in tsp.index]
                if not parts:       # suburbs: the TSP has none to check against
                    continue
                ref = indicators.spec.total(tsp.loc[parts], spec_, None).sum()
                got, n = tb.at[a, col], n + 1
                # as the import checks it: within 0.5%, or a few people either way in a small area
                if abs(got - ref) > max(0.005 * ref, tablebuilder.SMALL):
                    over.append(a)
                if ref >= MIN_POPULATION and abs(got / ref - 1) > worst[0]:
                    worst = (abs(got / ref - 1), a)
            rows.append({"year": year, "count": name, "areas": n, "max_rel_diff": float(worst[0]),
                         "worst_area": worst[1], "outside_tolerance": over, "ok": not over})
    return rows


def run() -> dict:
    area_df = areas.load()
    frames = census.load()
    ind_df = pd.read_parquet(DATA / "indicators.parquet")
    ext_df = pd.read_parquet(DATA / "external.parquet")
    report = {
        # When the data was last rebuilt; the site shows this, so a redeploy of the same data keeps its date.
        "built": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "tsp_vs_gcp": tsp_vs_gcp(frames, area_df),
        "medians": medians_check(frames, area_df),
        "tablebuilder_medians": tablebuilder_medians_check(frames, area_df),
        "census_vs_erp": census_vs_erp(ind_df, ext_df, area_df),
        "coverage": coverage(ind_df, area_df),
        "tablebuilder_vs_tsp": tablebuilder_vs_tsp(frames),
    }
    (DATA / "meta").mkdir(parents=True, exist_ok=True)
    (DATA / "meta" / "qa.json").write_text(json.dumps(report, indent=2, default=_json), encoding="utf-8")

    bad = [r for r in report["tsp_vs_gcp"] if not r["ok"]]
    print(f"  TSP vs GCP 2021: {len(report['tsp_vs_gcp']) - len(bad)}/{len(report['tsp_vs_gcp'])} indicators agree")
    for r in bad:
        print(f"    ! {r['indicator']}: max diff {r['max_diff']:.3f} ({r['worst_area']}), median {r['median_diff']:.4f}")
    for m in report["medians"]:
        print(f"  median {m['indicator']}: estimate vs published, median error {m['median_abs_pct_err']:.1f}%, "
              f"90th pct {m['p90_abs_pct_err']:.1f}% over {m['areas']} areas")
    for t, r in report["census_vs_erp"].items():
        print(f"  ERP/Census 2021 {t}: {r['min']:.3f}-{r['max']:.3f} (median {r['median']:.3f})"
              + (f", outside 0.9-1.15: {r['outside_0.9_1.15']}" if r["outside_0.9_1.15"] else ""))
    c = report["coverage"]
    print(f"  coverage: SA2s hold {c['sa2_share_of_region']:.1%} and suburbs {c['sal_share_of_region']:.1%} "
          "of the region's Census population")
    for r in report["tablebuilder_vs_tsp"]:
        print(f"  TableBuilder vs TSP {r['year']} {r['count']}: max diff {r['max_rel_diff']:.2%} over {r['areas']} areas"
              + ("" if r["ok"] else f"  ! outside tolerance: {r['outside_tolerance'][:8]}"))
    return report


def _json(o):
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, (np.floating,)):
        return float(o)
    raise TypeError(type(o))
