"""`uv run python -m pipeline <stage> [--refresh]`

Stages, in order: areas (boundaries + membership), census (DataPacks, then the archived TableBuilder exports
for 2011/2016), indicators, external, qa, export.
`all` runs every stage. Downloads are cached in raw/; --refresh downloads again."""

from __future__ import annotations

import argparse
import sys
import time

STAGES = ["areas", "census", "indicators", "external", "qa", "export"]


def run_stage(name: str, refresh: bool) -> None:
    from . import areas, census, export, external, indicators, qa, tablebuilder
    t = time.perf_counter()
    print(f"[{name}]")
    if name == "areas":
        areas.build(refresh)
    elif name == "census":
        census.build(refresh)
        tablebuilder.build()
    elif name == "indicators":
        indicators.build()
    elif name == "external":
        external.build(refresh)
    elif name == "qa":
        qa.run()
    elif name == "export":
        export.run()
    print(f"  ({time.perf_counter() - t:.1f} s)")


def main(argv: list[str] | None = None) -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(prog="pipeline", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("stage", choices=STAGES + ["all"])
    p.add_argument("--refresh", action="store_true", help="download sources again")
    a = p.parse_args(argv)
    for s in (STAGES if a.stage == "all" else [a.stage]):
        run_stage(s, a.refresh)
