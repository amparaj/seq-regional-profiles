"""Locate the ShapingSEQ 2023 regional activity centres (Table 7, p. 92) as points.

ShapingSEQ names the centres but publishes no map layer for them, and Priority Action 5 says their boundaries are still to be
agreed with councils. So each centre is placed at a named anchor in its core (the main station, town centre or shopping
centre), geocoded once with OpenStreetMap Nominatim and checked against the council it must fall in. Anchors that Nominatim
can't find carry hand-set coordinates. The result, sources/shapingseq/centres.csv, is committed; the pipeline's export step
turns it into web/public/data/geo/centres.geojson.

    uv run python tools/shapingseq_centres.py          # geocode what's missing and check every point
"""

from __future__ import annotations

import csv
import json
import sys
import time
from pathlib import Path

import requests
from shapely.geometry import Point, shape

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "sources" / "shapingseq" / "centres.csv"
LGA = ROOT / "data" / "geo" / "lga.geojson"
VIEWBOX = "151.6,-26.1,153.65,-28.4"   # SEQ, so "Esk" or "Nerang" resolve to the right place

# (centre, tier, council code, anchor searched for, fallback lon/lat when the anchor isn't in OSM)
CENTRES: list[tuple[str, str, str, str, tuple[float, float] | None]] = [
    ("Brisbane CBD", "capital", "31000", "King George Square, Brisbane City", None),
    # principal regional activity centres
    ("Beenleigh", "principal", "34590", "Beenleigh railway station", None),
    ("Caboolture/Morayfield", "principal", "35010", "Caboolture railway station", None),
    ("Capalaba", "principal", "36250", "Capalaba Park Shopping Centre", (153.1937, -27.5232)),
    ("Carindale", "principal", "31000", "Westfield Carindale", (153.1021, -27.5021)),
    ("Chermside", "principal", "31000", "Westfield Chermside", (153.0300, -27.3857)),
    ("Cleveland", "principal", "36250", "Cleveland railway station, Queensland", None),
    ("Indooroopilly", "principal", "31000", "Indooroopilly Shopping Centre", (152.9752, -27.4990)),
    ("Ipswich", "principal", "33960", "Ipswich railway station", None),
    ("Maroochydore (Sunshine Coast CBD)", "principal", "36720", "Sunshine Plaza, Maroochydore", (153.0910, -26.6553)),
    ("North Lakes", "principal", "35010", "Westfield North Lakes", (153.0201, -27.2346)),
    ("Robina", "principal", "33430", "Robina Town Centre", (153.3846, -28.0778)),
    ("Southport (Gold Coast CBD)", "principal", "33430", "Australia Fair Shopping Centre", (153.4126, -27.9706)),
    ("Springfield", "principal", "33960", "Springfield Central railway station", None),
    ("Springwood", "principal", "34590", "Springwood bus station", (153.1290, -27.6113)),
    ("Toowoomba CBD", "principal", "36910", "Toowoomba City Hall", (151.9520, -27.5620)),
    ("Upper Mount Gravatt", "principal", "31000", "Westfield Mount Gravatt", (153.0820, -27.5617)),
    # major regional activity centres
    ("Beerwah", "major", "36720", "Beerwah railway station", None),
    ("Broadbeach", "major", "33430", "Broadbeach South light rail station", (153.4295, -28.0345)),
    ("Browns Plains", "major", "34590", "Grand Plaza, Browns Plains", (153.0423, -27.6620)),
    ("Bundall", "major", "33430", "Home of the Arts, Bundall", (153.4070, -28.0090)),
    ("Caloundra", "major", "36720", "Bulcock Street, Caloundra", (153.1330, -26.8040)),
    ("Caloundra South", "major", "36720", "Nirimba, Queensland", (153.0640, -26.8240)),
    ("Coolangatta", "major", "33430", "Griffith Street, Coolangatta", (153.5400, -28.1680)),
    ("Coomera", "major", "33430", "Westfield Coomera", (153.3380, -27.8600)),
    ("Flagstone", "major", "34590", "Flagstone, Queensland", None),
    ("Goodna", "major", "33960", "Goodna railway station", None),
    ("Helensvale", "major", "33430", "Westfield Helensvale", (153.3340, -27.9050)),
    ("Kawana", "major", "36720", "Kawana Shoppingworld", (153.1210, -26.7110)),
    ("Logan Central", "major", "34590", "Logan Central Plaza", (153.1090, -27.6380)),
    ("Logan Hyperdome", "major", "34590", "Logan Hyperdome", (153.1840, -27.6590)),
    ("Mitchelton", "major", "31000", "Mitchelton railway station", None),
    ("Nambour", "major", "36720", "Nambour railway station", None),
    ("Nerang", "major", "33430", "Nerang railway station", None),
    ("Noosa", "major", "35740", "Noosa Junction, Noosa Heads", (153.0870, -26.3960)),
    ("Redcliffe", "major", "35010", "Redcliffe Jetty", (153.1140, -27.2280)),
    ("Ripley", "major", "33960", "Ripley Town Centre", (152.7890, -27.6900)),
    ("Sippy Downs", "major", "36720", "University of the Sunshine Coast", (153.0620, -26.7180)),
    ("Strathpine", "major", "35010", "Strathpine railway station", None),
    ("Surfers Paradise", "major", "33430", "Cavill Avenue, Surfers Paradise", (153.4300, -27.9990)),
    ("Toombul/Nundah", "major", "31000", "Nundah railway station", None),
    ("Toowong", "major", "31000", "Toowong railway station", None),
    ("Wynnum Central", "major", "31000", "Wynnum Central railway station", None),
    ("Yarrabilba", "major", "34590", "Yarrabilba, Queensland", None),
    # rural activity centres
    ("Beaudesert", "rural_principal", "36510", "Beaudesert, Queensland", None),
    ("Gatton", "rural_principal", "34580", "Gatton, Queensland", None),
    ("Boonah", "rural_major", "36510", "Boonah, Queensland", None),
    ("Esk", "rural_major", "36580", "Esk, Queensland", None),
    ("Fernvale", "rural_major", "36580", "Fernvale, Queensland", None),
    ("Jimboomba", "rural_major", "34590", "Jimboomba, Queensland", None),
    ("Kilcoy", "rural_major", "36580", "Kilcoy, Queensland", None),
    ("Laidley", "rural_major", "34580", "Laidley, Queensland", None),
]
FIELDS = ["name", "tier", "lga", "anchor", "lon", "lat", "located_by"]


def geocode(q: str) -> tuple[float, float] | None:
    r = requests.get("https://nominatim.openstreetmap.org/search",
                     params={"q": q, "format": "jsonv2", "limit": 1, "viewbox": VIEWBOX, "bounded": 1, "countrycodes": "au"},
                     headers={"User-Agent": "open-data-centre-geocoder/1.0"}, timeout=60)
    r.raise_for_status()
    time.sleep(1.1)   # Nominatim's usage policy: at most one request a second
    hits = r.json()
    return (round(float(hits[0]["lon"]), 5), round(float(hits[0]["lat"]), 5)) if hits else None


def main() -> int:
    done = {}
    if OUT.exists():
        with OUT.open(encoding="utf-8") as f:
            done = {row["name"]: row for row in csv.DictReader(f)}
    councils = {f["properties"]["id"].split(":")[1]: shape(f["geometry"]) for f in json.loads(LGA.read_text("utf-8"))["features"]}
    rows, bad = [], 0
    for name, tier, lga, anchor, fallback in CENTRES:
        old = done.get(name)
        if old and old["anchor"] == anchor:
            lon, lat, how = float(old["lon"]), float(old["lat"]), old["located_by"]
        else:
            hit = geocode(anchor)
            if hit and councils[lga].contains(Point(hit)):
                (lon, lat), how = hit, "nominatim"
            elif fallback:
                (lon, lat), how = fallback, "manual"
            else:
                print(f"  ! {name}: '{anchor}' not found, and no fallback"); bad += 1; continue
        if not councils[lga].contains(Point(lon, lat)):
            print(f"  ! {name}: {lon},{lat} is outside council {lga}"); bad += 1
        rows.append({"name": name, "tier": tier, "lga": lga, "anchor": anchor, "lon": lon, "lat": lat, "located_by": how})
        print(f"  {name:<36} {how:<9} {lon:.4f}, {lat:.4f}")
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with OUT.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, FIELDS); w.writeheader(); w.writerows(rows)
    print(f"{len(rows)} centres written to {OUT.relative_to(ROOT)}; {bad} problems")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
