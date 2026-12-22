"""Boundaries from the ABS ASGS 2021 map services and the ShapingSEQ regional plan boundary.

The services generalise the polygons (maxAllowableOffset, in degrees) so the downloads stay small
enough for a web map. Each layer is cached as GeoJSON in raw/boundaries/."""

from __future__ import annotations

import json

from shapely import make_valid
from shapely.geometry import shape

from . import config, fetch
from .paths import RAW

PAGE = 1000


def _valid(g):
    """Generalised polygons can self-intersect; repair them and keep only the polygon parts."""
    if g.is_valid:
        return g
    g = make_valid(g)
    if g.geom_type == "GeometryCollection":
        from shapely.ops import unary_union
        g = unary_union([p for p in g.geoms if p.geom_type in ("Polygon", "MultiPolygon")])
    return g


def _query_all(url: str, where: str, out_fields: str, offset: float, rel: str, refresh: bool) -> dict:
    path = RAW / rel
    if path.exists() and not refresh:
        return json.loads(path.read_text(encoding="utf-8"))
    features, start = [], 0
    while True:
        params = {
            "where": where, "outFields": out_fields, "returnGeometry": "true", "outSR": "4326",
            "maxAllowableOffset": offset, "geometryPrecision": 5, "f": "geojson",
            "orderByFields": "objectid", "resultOffset": start, "resultRecordCount": PAGE,
        }
        page = fetch.get(url, params=params).json()
        if "error" in page:
            raise RuntimeError(f"{url}: {page['error']}")
        got = page.get("features", [])
        features += got
        if len(got) < PAGE:
            break
        start += PAGE
    fc = {"type": "FeatureCollection", "features": features}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(fc), encoding="utf-8")
    print(f"  downloaded {rel}: {len(features)} features")
    return fc


def layer(kind: str, refresh: bool = False) -> list[dict]:
    """[{code, name, geometry (shapely), props}] for one ASGS layer, in the configured state."""
    cfg = config.load()
    src = cfg["sources"]["boundaries"]
    spec = src["layers"][kind]
    url = src["url"].format(layer=spec["layer"])
    fields = {spec["code"], spec["name"], "state_code_2021", "area_albers_sqkm"}
    if kind == "sa2":
        fields |= {"sa3_name_2021", "sa4_name_2021", "gccsa_code_2021"}
    fc = _query_all(url, f"state_code_2021='{cfg['scope']['state_code']}'", ",".join(sorted(fields)),
                    spec["offset"], f"boundaries/{kind}.geojson", refresh)
    out = []
    for f in fc["features"]:
        p = f["properties"]
        if not f.get("geometry"):
            continue        # "No usual address" and migratory areas have no shape
        out.append({"code": str(p[spec["code"]]), "name": p[spec["name"]], "geometry": _valid(shape(f["geometry"])),
                    "props": p})
    return out


def region_boundary(refresh: bool = False):
    """The ShapingSEQ 2023 regional plan boundary as one shapely geometry."""
    src = config.load()["sources"]["boundaries"]["region"]
    fc = _query_all(src["url"], src["where"], "plan_name", 0.0005, "boundaries/region.geojson", refresh)
    if len(fc["features"]) != 1:
        raise RuntimeError(f"expected one regional plan polygon, got {len(fc['features'])}")
    return _valid(shape(fc["features"][0]["geometry"]))
