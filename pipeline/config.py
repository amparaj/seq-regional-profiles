"""Reads config/config.yml."""

from functools import cache

import yaml

from .paths import CONFIG


@cache
def load() -> dict:
    with open(CONFIG, encoding="utf-8") as f:
        return yaml.safe_load(f)


def indicator(id_: str) -> dict:
    for ind in load()["indicators"]:
        if ind["id"] == id_:
            return ind
    raise KeyError(id_)
