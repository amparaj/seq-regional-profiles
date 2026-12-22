"""The areas the site profiles, and what each custom area is made of.

- LGAs: the region's LGAs (config regions.seq), kept whole.
- SA2s and suburbs (SAL): kept when their representative point lies inside the regional plan
  boundary. Each gets a parent LGA (the LGA containing that point) and a sub-region.
- Custom areas: the region and its sub-regions, as lists of components ("lga:31000", "sa2:...").
  A partial LGA (Toowoomba) contributes only its SA2s inside the boundary.
- Comparators: Queensland and Greater Brisbane, from ABS directly.

Writes data/areas.parquet and data/geo/*.geojson (the shapes the site draws)."""

from __future__ import annotations

import json

import pandas as pd
from shapely import STRtree
from shapely.geometry import mapping
from shapely.ops import unary_union
from shapely.prepared import prep

from . import boundaries, config
from .paths import DATA

GEO = DATA / "geo"


def area_id(kind: str, code: str) -> str:
    return f"{kind}:{code}"


def _round(geom, ndigits: int = 5) -> dict:
    """GeoJSON geometry with coordinates rounded (the services already return 5 dp; unions don't)."""
    def r(c):
        if isinstance(c, (list, tuple)) and c and isinstance(c[0], (int, float)):
            return [round(c[0], ndigits), round(c[1], ndigits)]
        return [r(x) for x in c]
    g = mapping(geom)
    return {"type": g["type"], "coordinates": r(g["coordinates"])}


def _write_geo(name: str, rows: list[tuple[str, object]]) -> None:
    GEO.mkdir(parents=True, exist_ok=True)
    fc = {"type": "FeatureCollection",
          "features": [{"type": "Feature", "properties": {"id": aid}, "geometry": _round(g)} for aid, g in rows]}
    (GEO / f"{name}.geojson").write_text(json.dumps(fc, separators=(",", ":")), encoding="utf-8")


def build(refresh: bool = False) -> pd.DataFrame:
    cfg = config.load()
    reg = cfg["regions"]
    seq_lgas = set(reg["seq"]["lgas"])
    partial = set(reg["seq"].get("partial_lgas", []))
    sub_of_lga = {}
    for key, sub in reg["subregions"].items():
        if key == "verified":
            continue
        for code in sub["lgas"] + sub.get("partial_lgas", []):
            sub_of_lga[code] = key

    region_geom = boundaries.region_boundary(refresh)
    region_prep = prep(region_geom)

    lgas = boundaries.layer("lga", refresh)
    lga_tree = STRtree([l["geometry"] for l in lgas])
    rows, geoms = [], {}

    def parent_lga(pt) -> str | None:
        for i in lga_tree.query(pt):
            if lgas[i]["geometry"].covers(pt):
                return lgas[i]["code"]
        return None

    wanted_lgas = seq_lgas | partial
    names = {l["code"]: l["name"] for l in lgas}
    missing = wanted_lgas - names.keys()
    if missing:
        raise RuntimeError(f"LGA codes in config not found in ASGS 2021: {sorted(missing)}")
    for l in lgas:
        if l["code"] not in wanted_lgas:
            continue
        aid = area_id("lga", l["code"])
        pt = l["geometry"].representative_point()
        rows.append({"area_id": aid, "type": "lga", "code": l["code"], "name": l["name"],
                     "parent_lga": None, "subregion": sub_of_lga.get(l["code"]),
                     "partial": l["code"] in partial, "area_sqkm": l["props"].get("area_albers_sqkm"),
                     "lon": pt.x, "lat": pt.y, "components": None})
        geoms[aid] = l["geometry"]

    toowoomba_sa2: dict[str, list[str]] = {c: [] for c in partial}
    for kind in ("sa2", "sal"):
        kept = 0
        for a in boundaries.layer(kind, refresh):
            pt = a["geometry"].representative_point()
            if not region_prep.covers(pt):
                continue
            parent = parent_lga(pt)
            if parent not in wanted_lgas:
                # Inside the plan boundary but its point falls in a neighbouring LGA: a sliver
                # where the two boundaries disagree. Leave it out.
                continue
            aid = area_id(kind, a["code"])
            rows.append({"area_id": aid, "type": kind, "code": a["code"], "name": a["name"],
                         "parent_lga": parent, "subregion": sub_of_lga.get(parent), "partial": False,
                         "area_sqkm": a["props"].get("area_albers_sqkm"), "lon": pt.x, "lat": pt.y,
                         "components": None})
            geoms[aid] = a["geometry"]
            if kind == "sa2" and parent in partial:
                toowoomba_sa2[parent].append(aid)
            kept += 1
        print(f"  {kind}: {kept} areas inside the region")

    def components(lga_codes: list[str], partial_codes: list[str]) -> list[str]:
        out = [area_id("lga", c) for c in lga_codes]
        for c in partial_codes:
            out += sorted(toowoomba_sa2[c])
        return out

    customs = [("region", cfg["scope"]["region"], reg["seq"]["name"],
                components(reg["seq"]["lgas"], reg["seq"].get("partial_lgas", [])))]
    for key, sub in reg["subregions"].items():
        if key == "verified":
            continue
        customs.append(("subregion", key, f"{sub['name']} sub-region",
                        components(sub["lgas"], sub.get("partial_lgas", []))))
    for kind, code, name, comps in customs:
        aid = area_id(kind, code)
        g = unary_union([geoms[c] for c in comps]).buffer(0)
        pt = g.representative_point()
        rows.append({"area_id": aid, "type": kind, "code": code, "name": name, "parent_lga": None,
                     "subregion": code if kind == "subregion" else None, "partial": False,
                     "area_sqkm": None, "lon": pt.x, "lat": pt.y, "components": comps})
        geoms[aid] = g.simplify(0.0005)

    for comp in cfg["comparators"]:
        layer = {a["code"]: a for a in boundaries.layer(comp["type"], refresh)}
        a = layer[comp["code"]]
        aid = area_id(comp["type"], comp["code"])
        pt = a["geometry"].representative_point()
        rows.append({"area_id": aid, "type": comp["type"], "code": comp["code"], "name": comp["label"],
                     "parent_lga": None, "subregion": None, "partial": False,
                     "area_sqkm": a["props"].get("area_albers_sqkm"), "lon": pt.x, "lat": pt.y,
                     "components": None})

    df = pd.DataFrame(rows)
    # Custom areas' land area: the sum of their parts.
    sq = df.set_index("area_id")["area_sqkm"]
    df.loc[df["components"].notna(), "area_sqkm"] = [
        float(sum(sq[c] for c in comps)) for comps in df.loc[df["components"].notna(), "components"]]
    DATA.mkdir(parents=True, exist_ok=True)
    df.to_parquet(DATA / "areas.parquet", index=False)

    for kind in ("lga", "sa2", "sal"):
        _write_geo(kind, [(aid, geoms[aid]) for aid in df.loc[df["type"] == kind, "area_id"]])
    _write_geo("custom", [(aid, geoms[aid]) for aid in df.loc[df["type"].isin(["region", "subregion"]), "area_id"]])
    print(f"  areas: {len(df)} ({df['type'].value_counts().to_dict()})")
    return df


def load() -> pd.DataFrame:
    return pd.read_parquet(DATA / "areas.parquet")
