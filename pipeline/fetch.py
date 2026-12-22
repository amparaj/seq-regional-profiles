"""Downloads with a local cache in raw/. A file already downloaded is never fetched again
unless `refresh` is set, so reruns are fast and offline-friendly."""

from __future__ import annotations

import time
from pathlib import Path

import requests

from .paths import RAW

USER_AGENT = "seq-community-profiles/0.1 (open-data pipeline)"
_session = requests.Session()
_session.headers["User-Agent"] = USER_AGENT


def get(url: str, *, params: dict | None = None, headers: dict | None = None, timeout: int = 180,
        tries: int = 3) -> requests.Response:
    for attempt in range(tries):
        try:
            r = _session.get(url, params=params, headers=headers, timeout=timeout)
            r.raise_for_status()
            return r
        except requests.RequestException:
            if attempt == tries - 1:
                raise
            time.sleep(2 * (attempt + 1))
    raise AssertionError("unreachable")


def cached(rel: str, url: str, *, params: dict | None = None, headers: dict | None = None,
           refresh: bool = False) -> Path:
    """Download `url` to raw/<rel> once; return the path."""
    path = RAW / rel
    if path.exists() and not refresh:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    r = get(url, params=params, headers=headers)
    tmp = path.with_suffix(path.suffix + ".part")
    tmp.write_bytes(r.content)
    tmp.replace(path)
    print(f"  downloaded {rel} ({len(r.content) / 1e6:.1f} MB)")
    return path
