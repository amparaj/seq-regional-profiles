"""Writes what the website reads, into web/public/data/ (no network; reads data/ only):

  meta.json        areas, screens, indicator and breakdown definitions, sources, QA summary
  values.json      {indicator: {year: [value per area, in meta.areas order]}}
  breakdowns.json  {breakdown: {year: {category: [count per area]}}}
  geo/*.geojson    shapes (copied from data/geo, with growth_dots.json for the projected growth layer), and geo/centres.geojson, the ShapingSEQ regional activity centres as
                   points (from sources/shapingseq/centres.csv; see tools/shapingseq_centres.py)
  methodology.md   the Methods page
"""

from __future__ import annotations

import csv
import json
import math
import shutil
from datetime import datetime, timezone

import pandas as pd

from . import areas, config
from .paths import DATA, METHODOLOGY, ROOT, WEB_DATA

CENTRES = ROOT / "sources" / "shapingseq" / "centres.csv"

DIGITS = {"int": 0, "dollars": 0, "pct1": 2, "dec0": 1, "dec1": 2, "dec2": 3}

SOURCES = [
    {"name": "ABS, 2021 Census of Population and Housing: General Community Profile DataPacks",
     "url": "https://www.abs.gov.au/census/find-census-data/datapacks", "licence": "CC BY 4.0"},
    {"name": "ABS, 2021 Census: Time Series Profile DataPacks (2011, 2016 and 2021 on 2021 boundaries)",
     "url": "https://www.abs.gov.au/census/find-census-data/datapacks", "licence": "CC BY 4.0"},
    {"name": "ABS, 2021 Census: Working Population Profile DataPacks (people counted where they work)",
     "url": "https://www.abs.gov.au/census/find-census-data/datapacks", "licence": "CC BY 4.0"},
    {"name": "ABS, 2011 and 2016 Census TableBuilder (travel to work, cars, dwellings, bedrooms, household income, Year 12, "
             "industry and occupation, for councils, Greater Brisbane and Queensland)",
     "url": "https://www.abs.gov.au/statistics/microdata-tablebuilder/tablebuilder", "licence": "CC BY 4.0"},
    {"name": "Queensland Department of Transport and Main Roads, Queensland Household Travel Survey, 2023–26 pooled South East "
             "Queensland unit records (daily travel; estimates by this site)",
     "url": "https://www.data.qld.gov.au/dataset/queensland-household-travel-survey-series", "licence": "CC BY 4.0"},
    {"name": "Queensland Government Statistician's Office, Queensland Government population projections, 2025 edition",
     "url": "https://www.qgso.qld.gov.au/statistics/theme/population/population-projections/regions", "licence": "CC BY 4.0"},
    {"name": "ABS, Regional population and Data by Region (estimated resident population)",
     "url": "https://www.abs.gov.au/about/data-services/application-programming-interfaces-apis/data-api-user-guide",
     "licence": "CC BY 4.0"},
    {"name": "ABS, Socio-Economic Indexes for Areas (SEIFA) 2021",
     "url": "https://www.abs.gov.au/statistics/people/people-and-communities/socio-economic-indexes-areas-seifa-australia/latest-release",
     "licence": "CC BY 4.0"},
    {"name": "ABS, Australian Statistical Geography Standard (ASGS) Edition 3 boundaries",
     "url": "https://www.abs.gov.au/statistics/standards/australian-statistical-geography-standard-asgs-edition-3",
     "licence": "CC BY 4.0"},
    {"name": "Queensland Government, ShapingSEQ 2023, Table 7 (regional activity centres); placed at a named anchor in each "
             "centre with OpenStreetMap Nominatim, as the plan publishes no centre boundaries yet",
     "url": "https://planning.qld.gov.au/__data/assets/pdf_file/0022/86152/Prosper.pdf", "licence": "CC BY 4.0"},
    {"name": "Queensland Government, ShapingSEQ 2023 regional plan boundary",
     "url": "https://www.data.qld.gov.au/dataset/south-east-queensland-regional-plan-2017-shapingseq-series",
     "licence": "CC BY 4.0"},
]


def _clean(v, digits: int):
    if v is None or (isinstance(v, float) and not math.isfinite(v)):
        return None
    return int(round(v)) if digits == 0 else round(float(v), digits)


def run() -> None:
    cfg = config.load()
    area_df = areas.load()
    order = list(area_df["area_id"])
    pos = {a: i for i, a in enumerate(order)}
    ind_df = pd.concat([pd.read_parquet(DATA / "indicators.parquet"), pd.read_parquet(DATA / "external.parquet")])
    bd_df = pd.concat([pd.read_parquet(p) for p in (DATA / "breakdowns.parquet", DATA / "qhts_breakdowns.parquet") if p.exists()])

    values, ind_meta = {}, []
    for ind in cfg["indicators"]:
        sub = ind_df[ind_df["indicator"] == ind["id"]]
        digits = DIGITS[ind["format"]]
        by_year = {}
        for year, g in sub.groupby("year"):
            arr = [None] * len(order)
            for a, v in zip(g["area_id"], g["value"]):
                if a in pos:
                    arr[pos[a]] = _clean(v, digits)
            by_year[str(int(year))] = arr
        values[ind["id"]] = by_year
        types = area_df.set_index("area_id")["type"]
        latest = sub.sort_values("year", ascending=False)
        methods = latest.drop_duplicates(["area_id"]).set_index("area_id")["method"]
        method_by_type = {t: m for t, m in zip(methods.index.map(types), methods)}
        # values that are estimates where their kind of area's latest values aren't (2011 and 2016 TableBuilder
        # figures built partly from shared units, interpolated suburb medians, split income bands)
        est = sub[(sub["method"] == "estimated") & (sub["area_id"].map(types).map(method_by_type) != "estimated")]
        if ind["type"] == "survey":
            # survey figures are judged area by area (use with caution where the RSE is 25-50%): list every one flagged
            method_by_type = {t: "derived" for t in method_by_type}
            est = sub[sub["method"] == "estimated"]
        estimates = {str(int(y)): sorted(g["area_id"]) for y, g in est.groupby("year")}
        ind_meta.append({k: ind.get(k) for k in ("id", "label", "screen", "type", "format", "unit", "description", "note")}
                        | ({"period": ind["period"]} if ind.get("period") else {})
                        | {"years": sorted(int(y) for y in by_year), "methods": method_by_type}
                        | ({"hidden": True} if ind.get("hidden") else {})
                        | ({"estimates": estimates} if estimates else {})
                        | ({"tb": True} if ind.get("tb") and not ind.get("tsp") and len(by_year) > 1 else {}))

    breakdowns, bd_meta = {}, []
    for bd in cfg["breakdowns"]:
        sub = bd_df[bd_df["breakdown"] == bd["id"]]
        out = {}
        for year, gy in sub.groupby("year"):
            cats = {}
            for cat in bd["categories"]:
                arr = [None] * len(order)
                g = gy[gy["category"] == cat["label"]]
                for a, v in zip(g["area_id"], g["value"]):
                    if a in pos:
                        arr[pos[a]] = _clean(v, 0)
                cats[cat["label"]] = arr
            out[str(int(year))] = cats
        breakdowns[bd["id"]] = out
        bd_meta.append({"id": bd["id"], "label": bd["label"], "screen": bd["screen"], "unit": bd["unit"],
                        "categories": [c["label"] for c in bd["categories"]], "years": sorted(int(y) for y in out)}
                       | ({"source": bd["source"]} if bd.get("source") else {})
                       | ({"tb": True} if all(c.get("tb") for c in bd["categories"]) and len(out) > 1 else {}))

    area_rows = []
    for r in area_df.itertuples():
        area_rows.append({"id": r.area_id, "type": r.type, "code": r.code, "name": r.name,
                          "parent": f"lga:{r.parent_lga}" if isinstance(r.parent_lga, str) else None,
                          "partial": bool(r.partial), "sqkm": _clean(r.area_sqkm, 1),
                          "lon": round(r.lon, 4), "lat": round(r.lat, 4),
                          "components": list(r.components) if r.components is not None else None})

    qa_path = DATA / "meta" / "qa.json"
    qa = json.loads(qa_path.read_text(encoding="utf-8")) if qa_path.exists() else None
    meta = {
        "generated": (qa or {}).get("built") or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"),
        "region": cfg["scope"]["region"],
        "screens": cfg["screens"],
        "overview": cfg["overview"],
        "indicators": ind_meta,
        "breakdowns": bd_meta,
        "comparators": [f"{c['type']}:{c['code']}" for c in cfg["comparators"]],
        "areas": area_rows,
        "sources": SOURCES,
        "qa": qa,
    }

    WEB_DATA.mkdir(parents=True, exist_ok=True)
    _write(WEB_DATA / "meta.json", meta)
    _write(WEB_DATA / "values.json", values)
    _write(WEB_DATA / "breakdowns.json", breakdowns)
    geo_out = WEB_DATA / "geo"
    geo_out.mkdir(exist_ok=True)
    for f in [*(DATA / "geo").glob("*.geojson"), *(DATA / "geo").glob("*.json")]:
        shutil.copyfile(f, geo_out / f.name)
    if CENTRES.exists():
        with CENTRES.open(encoding="utf-8") as f:
            pts = [{"type": "Feature", "properties": {"name": r["name"], "tier": r["tier"], "lga": f"lga:{r['lga']}"},
                    "geometry": {"type": "Point", "coordinates": [float(r["lon"]), float(r["lat"])]}} for r in csv.DictReader(f)]
        _write(geo_out / "centres.geojson", {"type": "FeatureCollection", "features": pts})
    if METHODOLOGY.exists():
        shutil.copyfile(METHODOLOGY, WEB_DATA / "methodology.md")
    sizes = {p.name: f"{p.stat().st_size / 1e6:.2f} MB" for p in WEB_DATA.glob("*.json")}
    print(f"  export: {len(order)} areas, {len(values)} indicators, {len(breakdowns)} breakdowns -> {sizes}")


def _write(path, obj) -> None:
    # allow_nan=False: NaN/Infinity aren't JSON and would stop the site loading.
    path.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False, allow_nan=False), encoding="utf-8")
