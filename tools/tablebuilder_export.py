"""Export the 2011 and 2016 Census tables the site needs from ABS TableBuilder, into sources/tablebuilder/<year>/.

    uv run --group tablebuilder python tools/tablebuilder_export.py              # every table, both years
    uv run --group tablebuilder python tools/tablebuilder_export.py --only 2016:P1:LGA
    uv run --group tablebuilder python tools/tablebuilder_export.py --year 2016 --level LGA

A browser window opens at TableBuilder: log in yourself (the script never sees or stores your password). It waits up
to 10 minutes for the dataset list, then builds each table (geography in rows, the variable in columns, every
category kept), exports it as CSV and files it as <year>_<table>_<variable>_<level>.csv. Files that already exist are
skipped, so a run that stops part-way can be started again. If a step fails, the page's HTML and a screenshot go to
raw/tablebuilder-debug/ and the script moves on to the next table.

The browser profile (and so your TableBuilder session cookie) is kept in raw/.tablebuilder-profile, which is gitignored.
Delete that folder to sign out for good.

TableBuilder is ABS's SuperWEB2 application. Its page isn't documented, so the helpers below find tree nodes by their
visible text and buttons by their labels, not by fixed ids.
"""

from __future__ import annotations

import argparse
import re
import sys
import time
from dataclasses import dataclass
from pathlib import Path

from playwright.sync_api import BrowserContext, Error as PWError, Locator, Page, TimeoutError as PWTimeout, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "sources" / "tablebuilder"
DEBUG = ROOT / "raw" / "tablebuilder-debug"
PROFILE = ROOT / "raw" / ".tablebuilder-profile"
START = "https://tablebuilder.abs.gov.au/"

YEARS = [2016, 2011]

# Dataset per year and kind: P persons where they live, D dwellings where counted, W employed people where they work.
DATASETS = {
    "P": r"^{y} Census - Counting Persons, Place of Usual Residence",
    "D": r"^{y} Census - Counting Dwellings, Place of Enumeration",
    "W": r"^{y} Census - Counting (Employed )?Persons, Place of Work",
    "F": r"^{y} Census - Counting Famil(y|ies)",
}


ALL = ("LGA", "GCCSA", "STE", "SA2", "SAL")


@dataclass(frozen=True)
class Table:
    id: str
    kind: str        # P, D, W or F
    var: str         # short name, used in the file name
    search: str      # typed into the variable search box; "|" separates fallbacks (names differ between Censuses)
    label: str       # regex for the variable's node in the tree
    levels: tuple[str, ...] = ALL
    # Take the variable's second level instead of its first: Australia sits under Oceania in BPLP, Certificate
    # III/IV and I/II under Certificate Level in QALLP, lone-person and group households under Non-family in HHCD.
    # (The value names a top-level category that needs it; all of them are opened, as TableBuilder takes one level.)
    split: str | None = None
    # A second variable, nested in the columns: (search, label regex).
    by: tuple[str, str] | None = None


# Suburbs have no Time Series Profile, so their 2011 and 2016 figures for every measure come from these (P5 on, D6
# on, F1). Councils get them too, to check them against the Time Series Profile; SA2s and councils get the binned
# tables the region's medians are estimated from (age, rent, mortgage).
SUBURB = ("LGA", "SAL")
TABLES = [
    Table("P1", "P", "MTWP", "MTWP", r"^MTWP\b"),
    Table("P2", "P", "HSCP", "HSCP", r"^HSCP\b"),
    # INDP and OCCP are hierarchies whose first level is the 1-digit division / major group: ticking the variable's
    # direct children gives the 1-digit table.
    Table("P3", "P", "INDP", "INDP", r"^INDP\b"),
    Table("P4", "P", "OCCP", "OCCP", r"^OCCP\b"),
    Table("P5", "P", "AGEP", "AGEP", r"^AGEP\b", ("LGA", "SA2", "SAL")),
    Table("P6", "P", "AGE5P", "AGE5P", r"^AGE5P\b", SUBURB, by=("SEXP", r"^SEXP\b")),
    Table("P7", "P", "INGP", "INGP", r"^INGP\b", SUBURB),
    Table("P8", "P", "BPLP", "BPLP", r"^BPLP\b", SUBURB, split=r"^Oceania and Antarctica$"),
    Table("P9", "P", "ENGLP", "ENGLP", r"^ENGLP\b", SUBURB),
    Table("P10", "P", "UAI5P", "UAI5P", r"^UAI5P\b", SUBURB),
    Table("P11", "P", "LFSP", "LFSP", r"^LFSP\b", SUBURB),
    Table("P12", "P", "QALLP", "QALLP", r"^QALLP\b", SUBURB, split=r"^Certificate Level$"),
    Table("P13", "P", "INCP", "INCP", r"^INCP\b", SUBURB),
    Table("D1", "D", "DWTD", "DWTD", r"^DWTD\b"),
    # VEHRD, NPRD, BEDRD and HIND are "Not applicable" for unoccupied and non-private dwellings, so no filter is
    # needed: occupied private dwellings are the total less "Not applicable", worked out in the pipeline.
    Table("D2", "D", "VEHRD", "VEHRD|VEHD|Motor Vehicles", r"^VEH\w*D\b|Number of Motor Vehicles"),
    Table("D3", "D", "NPRD", "NPRD", r"^NPRD\b"),
    Table("D4", "D", "BEDRD", "BEDRD|BEDD|Bedrooms", r"^BED\w*D\b|Number of Bedrooms"),
    Table("D5", "D", "HIND", "HIND", r"^HIND\b"),
    Table("D6", "D", "HHCD", "HHCD", r"^HHCD\b", SUBURB, split=r"^Non-family household$"),
    # by NPRD: its "Not applicable" is everything the Time Series Profile's T15 leaves out (unoccupied, non-private,
    # visitor-only and other non-classifiable dwellings)
    Table("D7", "D", "STRD", "STRD", r"^STRD\b", SUBURB, by=("NPRD", r"^NPRD\b")),
    Table("D8", "D", "TEND", "TEND", r"^TEND\b", SUBURB, by=("NPRD", r"^NPRD\b")),    # T18's dwellings, as D7
    Table("D9", "D", "LLDD", "LLDD", r"^LLDD\b", SUBURB, by=("NPRD", r"^NPRD\b")),
    Table("D10", "D", "RNTRD", "RNTRD", r"^RNTRD\b", ("LGA", "SA2", "SAL")),
    Table("D11", "D", "MRERD", "MRERD", r"^MRERD\b", ("LGA", "SA2", "SAL")),
    Table("F1", "F", "FINF", "FINF", r"^FINF\b", SUBURB),
    # Jobs: SA2s are built from Destination Zones (tools/tablebuilder_groups.py lists them), as the place-of-work
    # dataset takes no custom groups.
    Table("W1", "W", "INDP", "INDP", r"^INDP\b", ("LGA", "GCCSA", "STE", "DZN")),
    Table("W2", "W", "OCCP", "OCCP", r"^OCCP\b", ("LGA", "GCCSA", "STE", "DZN")),
]

# Geography levels: a path of node labels from the geography folder down, then what to tick at the end.
#   "children": every category under the last node (all Queensland councils); "self": the last node itself.
GEO = r"( \((UR|EN|POW)\))?$"      # persons datasets add (UR) or (POW); the dwellings dataset adds nothing
LEVELS = {
    "LGA":   ([rf"^Local Government Areas \({{y}} Boundaries\){GEO}", r"^Queensland$"], "children"),
    "GCCSA": ([rf"^Greater Capital City Statistical Areas{GEO}", r"^Queensland$", r"^Greater Brisbane$"], "self"),
    "STE":   ([rf"^Main Statistical Area Structure \(Main ASGS\){GEO}", r"^Queensland$"], "self"),
    # 2021 SA2s: the custom groups uploaded by --upload-sa2, listed under "MB (or SA1) by Main ASGS". Persons and
    # dwellings only: the place-of-work dataset has no small areas to build them from.
    "SA2":   ([], "sa2"),
    # 2021 suburbs and the split units (tools/tablebuilder_groups.py, uploaded with --upload-sal), same folder.
    "SAL":   ([], "sal"),
    # Destination Zones in SEQ (sources/tablebuilder/<year>/dzn_wanted.csv), under their SA2 in the place-of-work
    # geography: 2016 Main ASGS (POW) goes state > SA4 > SA3 > SA2 > DZN; 2011 has "DZN to State/Territory (POW)",
    # state > SA2 > DZN.
    "DZN":   ([], "dzn"),
}
# Categories per table (with Not stated/Not applicable/Total), to start SA2 tables at a batch size that downloads.
CELLS = 9000
WIDTH = {"P1": 240, "P2": 10, "P3": 25, "P4": 13, "D1": 8, "D2": 35, "D3": 11, "D4": 35, "D5": 28,
         "P5": 118, "P6": 70, "P7": 7, "P8": 30, "P9": 9, "P10": 7, "P11": 10, "P12": 12, "P13": 18,
         "D6": 10, "D7": 140, "D8": 100, "D9": 110, "D10": 26, "D11": 22, "F1": 26, "W1": 25, "W2": 13}


# ---------------------------------------------------------------------------------------------------- page helpers
#
# TableBuilder's trees (datasets and variables) are lists of <li>, each with
#   <span class="treeNodeElement"><span class="treeNodeExpander collapsed|expanded">...</span>
#     <span class="treeNodeElementBody" role="treeitem" aria-expanded="true|false">... <span class="label">Name</span>
#   </span></span><ul class="treeNodeChildren"> child <li>s </ul>
# The tree is redrawn after clicks, so nodes are always looked up again from locators, never kept as element handles.

def settle(page: Page, ms: int = 15000) -> None:
    """Wait for TableBuilder's background requests to finish."""
    try:
        page.wait_for_load_state("networkidle", timeout=ms)
    except PWTimeout:
        pass
    page.wait_for_timeout(300)


def label(scope: Page | Locator, pattern: str) -> Locator:
    """The first tree label under `scope` whose text matches."""
    return scope.locator("span.label").filter(has_text=re.compile(pattern)).first


def node(lab: Locator) -> Locator:
    return lab.locator("xpath=ancestor::li[1]")


def row(li: Locator) -> Locator:
    return li.locator(":scope > .treeNodeElement").first


def is_open(li: Locator) -> bool:
    return row(li).locator(".treeNodeElementBody").first.get_attribute("aria-expanded") == "true"


def children(li: Locator) -> Locator:
    return li.locator(":scope > ul > li")


def need(lab: Locator, what: str, wait: float = 20) -> None:
    try:
        lab.wait_for(state="visible", timeout=wait * 1000)
    except PWTimeout:
        raise LookupError(f"can't find {what}") from None


def expand(page: Page, lab: Locator, what: str = "node") -> Locator:
    """Open a tree node; return its <li>."""
    need(lab, what)
    li = node(lab)
    for _ in range(3):                  # the tree may still be redrawing (after Collapse all): click again if need be
        if not is_open(li):
            row(li).locator(".treeNodeExpander").first.click()
            settle(page)
        try:
            children(li).first.wait_for(state="visible", timeout=10000)
            return li
        except PWTimeout:
            continue
    raise LookupError(f"{what} did not open")


def walk(page: Page, path: list[str], scope: Page | Locator) -> Locator:
    """Follow a path of labels down the tree, opening each node on the way; return the last label."""
    lab = None
    for i, pat in enumerate(path):
        lab = label(scope, pat)
        need(lab, pat)
        if i < len(path) - 1:
            scope = expand(page, lab, pat)
    return lab


def checkbox(li: Locator) -> Locator:
    return row(li).locator("input[type=checkbox], [role=checkbox]").first


def tick(page: Page, box: Locator, on: bool = True) -> None:
    checked = box.is_checked() if box.evaluate("e => e.tagName") == "INPUT" else box.get_attribute("aria-checked") == "true"
    if checked != on:
        box.click()
        page.wait_for_timeout(150)


def tick_many(page: Page, li: Locator, indices: list[int]) -> None:
    """Tick these children of `li` in one script call (ticking one by one through Playwright took ~0.3 s each,
    hours over the suburb tables), then check TableBuilder's "N items selected" went up by as many; if not,
    tick them one by one as before."""
    before = selected_count(page)
    clicked = li.evaluate("""(el, idx) => {
        const kids = [...el.querySelectorAll(':scope > ul > li')];
        let n = 0;
        for (const i of idx) {
            const box = kids[i] && kids[i].querySelector(
                ':scope > .treeNodeElement input[type=checkbox], :scope > .treeNodeElement [role=checkbox]');
            if (!box) continue;
            const on = box.tagName === 'INPUT' ? box.checked : box.getAttribute('aria-checked') === 'true';
            if (!on) { box.click(); n++; }
        }
        return n;
    }""", indices)
    # TableBuilder works through the clicks one request at a time, so its count climbs for a while (hundreds of
    # clicks can take a minute or two): wait for it, or "Row" goes in with only some of them.
    want, end, last, still = before + clicked, time.time() + 300, -1, time.time()
    while time.time() < end:
        settle(page, 5000)
        got = selected_count(page)
        if got == want:
            break
        if got != last:
            last, still = got, time.time()
        elif time.time() - still > 60:          # no progress for a minute: give up waiting
            break
        page.wait_for_timeout(2000)
    if selected_count(page) != want:
        print(f"    quick ticking didn't take ({selected_count(page)} selected, expected {before + clicked}): "
              "ticking one at a time", flush=True)
        # Boxes the script clicked can look ticked without TableBuilder having taken them: start from none.
        # (Only when nothing else was ticked: a split variable ticks several lots before pressing Column.)
        if before == 0:
            untick = page.get_by_text(re.compile(r"^\s*Untick all\s*$")).first
            if untick.is_visible():
                untick.click()
                settle(page)
            li.evaluate("el => el.querySelectorAll('input[type=checkbox]:checked').forEach(b => { b.checked = false; })")
        kids = children(li)
        for i in indices:
            tick(page, checkbox(kids.nth(i)))


def tick_children(page: Page, li: Locator, part: slice = slice(None)) -> int:
    """Tick the children in `part` (all by default); return how many children there are in all."""
    # One at a time (a variable has at most a few dozen categories): quick ticking is only for the area groups.
    kids = children(li)
    n = kids.count()
    for i in range(n)[part]:
        tick(page, checkbox(kids.nth(i)))
    return n


def selected_count(page: Page) -> int:
    m = re.search(r"(\d[\d,]*) items? selected", page.inner_text("body"))
    return int(m.group(1).replace(",", "")) if m else 0


# Controls on the table view page, by id (JSF ids contain a colon, so they're matched as attributes).
IDS = {
    "Row": "buttonForm:addR", "Column": "buttonForm:addC",
    "Retrieve data": "pageForm:retB", "Clear table": "pageForm:clearButton",
    "collapse all": "linkForm:colAll",
    "search": "searchPattern", "search button": "searchButton",
    "download type": "downloadControl:downloadType", "download": "downloadControl:downloadGoButton",
    "queue": "downloadControl:downloadLargeTableButton",
    "large table ok": "largeTableModeForm:largeTableModeOKButton",
    "queue name": "downloadTableModeForm:downloadTableNameTxt", "queue ok": "downloadTableModeForm:queueTableButton",
}


def by_id(page: Page, name: str) -> Locator:
    return page.locator(f'[id="{IDS[name]}"]')


def press(page: Page, name: str) -> None:
    el = by_id(page, name)
    try:
        el.click(timeout=10000)
    except PWTimeout:                   # something sits over it (the auto-retrieve icon covers Retrieve data)
        el.evaluate("e => e.click()")
    settle(page)
    ok = by_id(page, "large table ok")  # "You are about to enter large table summary mode": accept it
    if name != "large table ok" and ok.is_visible():
        ok.click()
        settle(page)


def large_table(page: Page) -> bool:
    return page.get_by_text("Working in large table mode").first.is_visible()


def dump(page: Page, name: str) -> None:
    DEBUG.mkdir(parents=True, exist_ok=True)
    (DEBUG / f"{name}.html").write_text(page.content(), encoding="utf-8")
    page.screenshot(path=str(DEBUG / f"{name}.png"), full_page=True)
    print(f"    page saved to {DEBUG / name}.html and .png")


# ---------------------------------------------------------------------------------------------------- steps

def logged_out(page: Page) -> bool:
    """On the login page, or on the blank page TableBuilder leaves when its session has expired."""
    try:
        if "login" in page.url.lower() or page.locator("input[type=password]").first.is_visible():
            return True
        if not page.evaluate("document.body ? document.body.innerText.trim().length : 0"):
            page.wait_for_timeout(5000)             # it may just be loading
            return not page.evaluate("document.body ? document.body.innerText.trim().length : 0")
        return False
    except PWError:
        return False


def credentials() -> tuple[str, str] | None:
    """TableBuilder user ID and password from .env at the repo root (gitignored, never committed):
    TABLEBUILDER_USER=... and TABLEBUILDER_PASSWORD=... With them, the script logs in again by itself."""
    env = ROOT / ".env"
    if not env.exists():
        return None
    vals = {}
    for line in env.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            vals[k.strip()] = v.strip().strip('"').strip("'")
    user, pw = vals.get("TABLEBUILDER_USER"), vals.get("TABLEBUILDER_PASSWORD")
    return (user, pw) if user and pw else None


def auto_login(page: Page, creds: tuple[str, str]) -> bool:
    """Fill in and submit the login form if it's showing. True if it was submitted."""
    pw = page.locator("input[type=password]").first
    if not pw.is_visible():
        return False
    page.locator("input[type=text][id^='loginForm:username']").first.fill(creds[0])
    pw.fill(creds[1])
    page.locator("input[type=submit][id^='loginForm:login']").first.click()
    return True


def wait_for_login(page: Page, minutes: int = 30) -> None:
    page.goto(START)
    creds = credentials()
    if creds:
        print(f"Logging in to TableBuilder with the ID in .env (waiting up to {minutes} minutes)...", flush=True)
    else:
        print(f"Log in to TableBuilder in the browser window. Waiting for the dataset list (up to {minutes} minutes)...",
              flush=True)
    end = time.time() + minutes * 60
    blank_since = time.time()
    tried = 0.0
    while True:
        try:
            if label(page, r"Census of Population and Housing$").is_visible():
                break
            if creds and time.time() - tried > 60 and auto_login(page, creds):     # at most once a minute
                tried = time.time()
                print("  submitted the login form", flush=True)
                page.wait_for_timeout(5000)
                continue
            if page.evaluate("document.body ? document.body.innerText.trim().length : 0"):
                blank_since = time.time()
            elif time.time() - blank_since > 15:    # stale session in the saved profile: start it afresh
                print("The page is blank: clearing the old TableBuilder session and reloading.", flush=True)
                page.context.clear_cookies()
                page.goto(START)
                blank_since = time.time()
        except PWError:                             # the page changed under us (login redirect): try again
            pass
        if time.time() > end:
            sys.exit("Gave up waiting for the login.")
        page.wait_for_timeout(1000)
    settle(page)
    print("Logged in.", flush=True)


def no_spinner(page: Page, seconds: float = 180) -> None:
    """Wait for TableBuilder's loading overlay to go: while it shows, it takes every click."""
    try:
        page.locator("#spinner").wait_for(state="hidden", timeout=seconds * 1000)
    except PWTimeout:
        pass


def open_dataset(page: Page, year: int, kind: str) -> None:
    """Go to the dataset list and open a new table on this year's dataset (double-click opens it). If it doesn't
    open (the families dataset sometimes sticks behind the loading overlay), start again from a fresh dataset page
    and open it with New table instead."""

    def find() -> Locator:
        if not label(page, r"Census of Population and Housing$").is_visible():
            page.get_by_role("link", name=re.compile(r"^\s*Datasets\s*$")).first.click()
            settle(page)
        folder = expand(page, label(page, rf"^{year} Census of Population and Housing$"), f"{year} Census folder")
        scope = folder
        pro = label(folder, r"^Census TableBuilder Pro$")
        try:
            pro.wait_for(state="visible", timeout=5000)
            scope = expand(page, pro, "Census TableBuilder Pro")
        except PWTimeout:
            pass
        ds = label(scope, DATASETS[kind].format(y=year))
        need(ds, f"the {year} {kind} dataset")
        return ds

    variables = label(page, r"^Geographical Areas").first
    no_spinner(page)
    find().dblclick()
    settle(page)
    try:
        variables.wait_for(state="visible", timeout=60000)
    except PWTimeout:
        print(f"    the {year} {kind} dataset didn't open: trying again from a fresh dataset page", flush=True)
        page.goto(START)
        settle(page)
        no_spinner(page)
        for attempt in range(3):            # the families dataset (with all its custom groups) is slow to open
            if attempt:
                print(f"    still not open: New table again ({attempt + 1} of 3)", flush=True)
                if not label(page, r"Census of Population and Housing$").is_visible():
                    page.goto(START)
                    settle(page)
            no_spinner(page)
            ds = find()
            ds.click()
            settle(page)
            no_spinner(page)
            page.locator("#newTable").click()
            settle(page)
            try:
                variables.wait_for(state="visible", timeout=300000)
                break
            except PWTimeout:
                pass
    need(variables, "the variable list", wait=60)
    settle(page)


def clear_table(page: Page) -> None:
    press(page, "Clear table")          # its "unsaved content will be lost" confirm is accepted by the dialog handler


def search_variable(page: Page, text: str) -> None:
    by_id(page, "search").fill(text)
    press(page, "search button")
    status = page.locator("#searchStatusMessage")
    try:                                    # wait for the search to start, then to finish (slow with a big table)
        status.wait_for(state="visible", timeout=5000)
    except PWTimeout:
        pass
    try:
        status.wait_for(state="hidden", timeout=120000)
    except PWTimeout:
        pass
    settle(page, 30000)


def add_geography(page: Page, year: int, level: str, part: slice = slice(None)) -> int:
    """Add the level's areas (only those in `part`, for a level of many areas) to the rows; return how many it has."""
    path, mode = LEVELS[level]
    path = [p.replace("{y}", str(year)) for p in path]
    if by_id(page, "collapse all").is_visible():  # start each table from a closed tree
        press(page, "collapse all")
        root = node(label(page, r"^Geographical Areas"))
        for _ in range(20):                         # wait for the redraw to finish before opening anything
            if not is_open(root):
                break
            page.wait_for_timeout(500)
        settle(page)
    geo = expand(page, label(page, r"^Geographical Areas"), "Geographical Areas")
    if mode in ("sa2", "sal"):
        ta = time.time()
        small = expand(page, label(geo, CUSTOM_BASE[year]), "small-area folder")
        li = expand(page, label(small, r"^(MB|SA1) by Main Statistical Area Structure"), "by Main ASGS")
        tb = time.time()
        kids = children(li)
        names = show_children(li)
        prefixes = GROUP_PREFIXES["" if mode == "sa2" else "_sal"]
        groups = sorted((n, i) for i, n in enumerate(names) if n.startswith(prefixes))
        tc = time.time()
        tick_many(page, li, [i for _, i in groups[part]])
        print(f"      open folders {tb - ta:.0f}s, list {len(names)} groups {tc - tb:.0f}s, "
              f"tick {len(groups[part])} {time.time() - tc:.0f}s", flush=True)
        if not selected_count(page):
            raise LookupError("no SA2 groups selected")
        press(page, "Row")
        return len(groups)
    if mode == "dzn":
        return add_dzns(page, geo, year, part)
    lab = walk(page, path, geo)
    if mode == "children":
        # Each council is ticked: ticking Queensland itself would add a Queensland total, not its councils.
        total = tick_children(page, expand(page, lab, path[-1]), part)
        if not total:
            raise LookupError(f"no categories under {path[-1]}")
    else:
        tick(page, checkbox(node(lab)))
        total = 1
    settle(page)
    if not selected_count(page):
        raise LookupError("geography not selected")
    press(page, "Row")
    return total


def add_dzns(page: Page, geo: Locator, year: int, part: slice) -> int:
    """Tick the SEQ Destination Zones (sources/tablebuilder/<year>/dzn_wanted, from dzn_sa2.csv) in `part` of their
    sorted list, opening only the SA2s they're listed under; return how many there are in all."""
    import csv as _csv
    rows = list(_csv.DictReader((OUT / str(year) / "dzn_sa2.csv").open(encoding="utf-8")))
    under = {r["dzn"]: r["sa2_name"] for r in rows}
    allz = sorted(under)
    want = set(allz[part])
    names = {under[z] for z in want}
    if year == 2016:
        top = walk(page, [r"^Main Statistical Area Structure \(Main ASGS\) \(POW\)", r"^Queensland$"], geo)
        branches = [expand(page, top, "Queensland")]
        for _ in range(2):                              # SA4, then SA3
            nxt = []
            for li in branches:
                kids = children(li)
                for i, n in enumerate(show_children(li)):
                    nxt.append(expand(page, kids.nth(i).locator("span.label").first, n))
            branches = nxt
    else:
        top = walk(page, [r"^DZN to State/Territory", r"^Queensland$"], geo)
        branches = [expand(page, top, "Queensland")]
    got, seen = set(), set()

    def scan(pick) -> None:
        for li in branches:
            kids = children(li)
            for i, n in enumerate(show_children(li)):
                if n in seen or not pick(n):
                    continue
                seen.add(n)
                sa2 = expand(page, kids.nth(i).locator("span.label").first, n)
                zk = children(sa2)
                for j, z in enumerate(show_children(sa2)):
                    if z in want:
                        tick(page, checkbox(zk.nth(j)))
                        got.add(z)
                if got == want:
                    return

    scan(lambda n: n in names)
    if got != want:     # an SA2 renamed or split since (2011's Southport is 2016's Southport - North and South)
        scan(lambda n: True)
    if got != want:
        raise LookupError(f"found {len(got)} of {len(want)} DZNs; missing e.g. {sorted(want - got)[:5]}")
    settle(page)
    press(page, "Row")
    return len(allz)


def find_variable(page: Page, t: Table) -> Locator:
    """Search for the variable and return its label. The results show the folder a match is in, not always opened,
    so closed folders in the results are opened until the variable shows."""
    for term in t.search.split("|"):
        search_variable(page, term)
        # visible only: with custom data in the dataset the page also carries hidden copies of variable names
        lab = page.locator("span.label:visible").filter(has_text=re.compile(t.label)).first
        for _ in range(3):
            try:
                lab.wait_for(state="visible", timeout=15000)
                return lab
            except PWTimeout:
                pass
            opened = False
            labs = page.locator("span.label")
            for i in range(labs.count()):
                el = labs.nth(i)
                if not el.is_visible():
                    continue
                top = el.evaluate("""e => { let li = e.closest('li'), up;
                    while (li && (up = li.parentElement && li.parentElement.closest('li'))) li = up;
                    return li ? li.querySelector('span.label').textContent : ''; }""")
                if re.match(r"\s*(Geographical Areas|My saved tables)", top):   # place names can match (Hindmarsh)
                    continue
                li = node(el)
                if row(li).locator(".treeNodeExpander.collapsed").count() and not is_open(li):
                    row(li).locator(".treeNodeExpander").first.click()
                    settle(page)
                    opened = True
            if not opened:
                break
    raise LookupError(f"can't find {t.var}")


def add_variable(page: Page, t: Table) -> None:
    lab = find_variable(page, t)
    if t.split:
        li = expand(page, lab, t.var)
        kids = children(li)
        names = show_children(li)
        # TableBuilder only takes categories of one level of a hierarchy, so every top-level category is opened
        # and its children ticked (the second level), and the pipeline adds them up as needed.
        for i, name in enumerate(names):
            tick_children(page, expand(page, kids.nth(i).locator("span.label").first, name))
        settle(page)
    else:
        lab.click()                     # selecting the variable itself brings in all its categories
        settle(page)
        if not selected_count(page):    # otherwise tick each category
            tick_children(page, expand(page, lab, t.var))
            settle(page)
    if not selected_count(page):
        raise LookupError(f"{t.var} not selected")
    press(page, "Column")
    search_variable(page, "")
    if t.by:
        search, pat = t.by
        lab = find_variable(page, Table(t.id, t.kind, search, search, pat))
        lab.click()
        settle(page)
        if not selected_count(page):
            tick_children(page, expand(page, lab, search))
            settle(page)
        if not selected_count(page):
            raise LookupError(f"{search} not selected")
        press(page, "Column")
        search_variable(page, "")


def retrieve_and_download(page: Page, dest: Path) -> None:
    press(page, "Retrieve data")
    try:
        page.locator("#tableSpinner").wait_for(state="hidden", timeout=300000)
    except PWTimeout:
        raise LookupError("table took too long to fill") from None
    # The "Tabulating..." panel is what shows TableBuilder is still building the table (heavy batches of 2011
    # split units take minutes): going on while it's up reads an empty table, or it blocks the next click. If it
    # won't finish, cancel it, so the batch gets split smaller.
    panel = page.locator("#progressPanel")
    try:
        panel.wait_for(state="hidden", timeout=600000)
    except PWTimeout:
        try:
            page.locator("#cancelRetrieveCube").click(timeout=10000)
            panel.wait_for(state="hidden", timeout=60000)
        except (PWTimeout, PWError):
            pass
        raise LookupError("table didn't fill (still tabulating after 10 minutes)") from None
    settle(page)
    if page.get_by_text("Press Retrieve data to populate the table").first.is_visible():
        raise LookupError("table didn't fill")
    by_id(page, "download type").select_option("CSV")
    settle(page)                        # choosing a format redraws the download button
    page.wait_for_timeout(1500)
    with page.expect_download(timeout=300000) as dl:
        by_id(page, "download").click()
    dest.parent.mkdir(parents=True, exist_ok=True)
    dl.value.save_as(str(dest))


def open_queue_list(page: Page) -> None:
    """Three-dots menu, top right -> "Saved and large tables"."""
    page.locator("#options-toggler").click()
    page.locator('[id="optionsForm:savedTables"]').click()
    settle(page)


class TooLarge(Exception):
    """The table went into large table mode, which only fills by queueing (and queueing doesn't work for us)."""


PARTS = ROOT / "raw" / "tablebuilder-parts"     # batches of a split table, until all of them are in


def export(page: Page, year: int, t: Table, level: str, dest: Path, fresh: bool) -> list[Path]:
    """Build and download one table. If it's too large to download directly, split its rows (the areas) into
    batches, halving the batch size until each batch fits, and download each batch as <name>_partNN.csv.

    Batches are kept in raw/tablebuilder-parts as <name>_s<size>of<total>_partNN.csv as they come in, so a run that
    stops part-way (a logout, say) picks up at the next batch."""
    size = total = None                 # areas per batch (None = all at once), areas in all
    if level in ("SA2", "SAL", "DZN"):  # hundreds of rows: start at a batch size that should download directly
        if level == "DZN":
            total = len({ln.split(",")[0] for ln in (OUT / str(year) / "dzn_sa2.csv").read_text().splitlines()[1:]})
        else:
            total = len(list((CUSTOM / f"{year}_{t.kind}{'_sal' if level == 'SAL' else ''}").glob("*.csv")))
        size = max(1, min(total, CELLS // WIDTH.get(t.id, 40)))
        if size == total:
            size = None
    for f in sorted(PARTS.glob(f"{dest.stem}_s*of*_part*.csv")):
        m = re.search(r"_s(\d+)of(\d+)_part", f.name)
        size, total = int(m.group(1)), int(m.group(2))
    while True:
        try:
            k, start = 0, 0
            while total is None or start < total:
                k += 1
                f = PARTS / (f"{dest.stem}_s{size}of{total}_part{k:02d}.csv" if size else f"{dest.stem}_part01.csv")
                if size and f.exists():                 # this batch came in on an earlier run
                    start += size
                    continue
                t0 = time.time()
                if fresh:
                    open_dataset(page, year, t.kind)
                    fresh = False
                else:
                    clear_table(page)
                t1 = time.time()
                part = slice(start, None if size is None else start + size)
                total = add_geography(page, year, level, part)
                t2 = time.time()
                add_variable(page, t)
                t3 = time.time()
                if large_table(page):
                    raise TooLarge
                try:
                    retrieve_and_download(page, f)
                except LookupError as e:
                    # A big batch of 2011 suburb groups (made of SA1s) can be ticked but not go in as rows, so
                    # the table comes back empty: smaller batches do go in.
                    if "didn't fill" in str(e) and LEVELS[level][1] in ("sa2", "sal"):
                        print("    the table came back empty: trying smaller batches", flush=True)
                        raise TooLarge from None
                    raise
                t4 = time.time()
                if size:
                    print(f"    part {k} of {-(-total // size)}: clear {t1 - t0:.0f}s, areas {t2 - t1:.0f}s, "
                          f"variable {t3 - t2:.0f}s, retrieve+download {t4 - t3:.0f}s", flush=True)
                start = total if size is None else start + size
        except TooLarge:
            n = total if size is None else size
            if LEVELS[level][1] not in ("children", "sa2", "sal", "dzn") or n <= 1:
                raise LookupError("too large to download, even one area at a time") from None
            for old in PARTS.glob(f"{dest.stem}_*part*.csv"):
                old.unlink()
            size = (n + 1) // 2
            print(f"    too large for a direct download: trying {size} areas at a time", flush=True)
            continue
        # All batches in: move them into place (a single file keeps the plain name).
        dest.parent.mkdir(parents=True, exist_ok=True)
        files = sorted(PARTS.glob(f"{dest.stem}_s{size}of{total}_part*.csv")) if size else [PARTS / f"{dest.stem}_part01.csv"]
        if len(files) == 1:
            files[0].replace(dest)
            return [dest]
        out = []
        for i, f in enumerate(files, 1):
            out.append(dest.parent / f"{dest.stem}_part{i:02d}.csv")
            f.replace(out[-1])
        return out


def inspect_custom(page: Page, years) -> None:
    """Save the pages needed to build a custom geography: each year's persons dataset with its geography tree open,
    and whatever the Custom data button opens (and the links inside it, one level down)."""
    for year in years:
        open_dataset(page, year, "P")
        try:
            expand(page, label(page, r"^Geographical Areas"), "Geographical Areas")
        except Exception as e:                                  # noqa: BLE001
            print(f"  couldn't open the geography tree: {e}", flush=True)
        dump(page, f"custom-{year}-dataset")
        btn = page.get_by_text(re.compile(r"^\s*Custom data\s*$")).first
        try:
            btn.click(timeout=10000)
        except PWError:
            page.get_by_role("button", name=re.compile("Custom", re.I)).first.click(timeout=10000)
        settle(page)
        page.wait_for_timeout(2000)
        dump(page, f"custom-{year}-custom-data")
        page.go_back()
        settle(page)


CUSTOM_BASE = {2016: r"^Geographical Areas from Mesh Block", 2011: r"^Geographical Areas from Statistical Area Level 1"}


def open_custom_data(page: Page, year: int, kind: str = "P") -> Locator:
    """Open a dataset's Custom data page; return its Step 1 tree."""
    open_dataset(page, year, kind)
    page.get_by_text(re.compile(r"^\s*Custom data\s*$")).first.click(timeout=10000)
    settle(page)
    tree = page.locator("#customDataSelectTree")
    tree.wait_for(state="visible", timeout=30000)
    return tree


def probe_custom(page: Page, year: int, kind: str = "P") -> None:
    """Make a two-area custom group from the smallest areas (MB for 2016, SA1 for 2011), save it and download it: the
    file is the template for uploading 2021 SA2s. Prints the tree on the way down, and saves the page at each step."""
    tag = f"{year}" if kind == "P" else f"{year}-{kind}"
    tree = open_custom_data(page, year, kind)
    name = f"probe_{tag}".replace("-", "_")
    if name in custom_names(page):
        download_custom(page, name, TEMPLATES / f"probe-{tag}.csv")
        return
    li = expand(page, label(tree, r"^Geographical Areas"), "Geographical Areas")
    sub = children(li)
    print(f"  {tag} geography: {[sub.nth(i).locator('span.label').first.inner_text() for i in range(sub.count())]}", flush=True)
    base = label(li, CUSTOM_BASE[year])
    try:
        base.wait_for(state="visible", timeout=5000)
    except PWTimeout:
        dump(page, f"probe-{tag}-tree")
        print(f"  {tag}: no small-area folder", flush=True)
        page.go_back()
        settle(page)
        return
    li = expand(page, base, "the small-area folder")
    for depth in range(12):
        kids = children(li)
        names = [kids.nth(i).locator("span.label").first.inner_text() for i in range(min(kids.count(), 12))]
        print(f"  level {depth}: {kids.count()} items: {names}", flush=True)
        first = kids.first
        leaf = row(first).locator(".treeNodeExpander.collapsed, .treeNodeExpander.expanded").count() == 0
        if leaf:
            break
        pick = next((i for i, n in enumerate(names) if re.search(r"Queensland", n)), 0)
        li = expand(page, kids.nth(pick).locator("span.label").first, names[pick])
    dump(page, f"probe-{tag}-tree")
    for i in range(2):
        tick(page, checkbox(children(li).nth(i)))
        page.wait_for_timeout(800)
    page.locator("#cmdBtnAdd").click()
    settle(page)
    page.locator("#myCustomDataSaveGroupButton").click()
    settle(page)
    name = f"probe_{tag}".replace("-", "_")
    fld = page.locator("[id='saveRecodeForm:saveRecodeFld']")
    fld.click()
    fld.press_sequentially(name, delay=50)          # the Save button only wakes on key events
    page.wait_for_timeout(500)
    page.locator("[id='saveRecodeForm:saveRecodeButton']").click()
    settle(page)
    page.wait_for_timeout(2000)
    if page.get_by_text("already exists").first.is_visible():
        print(f"  {name} was already saved", flush=True)
        page.locator("[id='saveRecodeForm:cancelSaveRecodeButton']").click()
        settle(page)
    dump(page, f"probe-{tag}-saved")
    download_custom(page, name, TEMPLATES / f"probe-{tag}.csv")


def upload_custom(page: Page, path: Path) -> None:
    """Upload one custom group file on the open Custom data page. The old message is cleared first: otherwise a
    file that doesn't register leaves the last one's "Processed" on the page, to be read as this one's."""
    page.evaluate("() => { const e = document.getElementById('errors'); if (e) e.textContent = ''; }")
    page.locator("#chooseFileInput").set_input_files(str(path))
    # Answers come in seconds when TableBuilder is well; when it goes quiet, the batch has almost always gone in
    # anyway (sent again, it says "already exists"), so don't wait long for the message.
    end = time.time() + 2 * 60
    while time.time() < end:
        page.wait_for_timeout(5000)
        try:
            msg = page.locator("#errors").inner_text(timeout=5000)
        except PWError:
            continue
        if msg.strip():
            break
    settle(page, 60000)
    page.wait_for_timeout(1500)


def custom_names(page: Page) -> list[str]:
    tree = page.locator("#customDataTree")
    for _ in range(6):
        closed = tree.locator(".treeNodeExpander.collapsed")
        if not closed.count():
            break
        for i in range(closed.count() - 1, -1, -1):
            closed.nth(i).click()
            settle(page)
    labs = tree.locator("span.label")
    return [labs.nth(i).inner_text() for i in range(labs.count())]


def upload_test(page: Page) -> None:
    """Can one file carry several groups? Upload a file with two SA2 groups and see what appears."""
    src = ROOT / "raw" / "tablebuilder-custom" / "2016_P"
    files = sorted(src.glob("*.csv"))[:2]
    rows = []
    for i, f in enumerate(files):
        lines = f.read_text(encoding="utf-8").splitlines()
        rows += lines if i == 0 else lines[1:]
    test = DEBUG / "upload-test.csv"
    test.write_text("\n".join(rows) + "\n", encoding="utf-8")
    open_custom_data(page, 2016, "P")
    upload_custom(page, test)
    dump(page, "upload-test")
    print(f"  custom data now: {custom_names(page)}", flush=True)
    err = page.locator("#errors").inner_text()
    print(f"  errors: {err!r}", flush=True)


CUSTOM = ROOT / "raw" / "tablebuilder-custom"
TEMPLATES = ROOT / "sources" / "tablebuilder" / "templates"     # one saved group per dataset, for tablebuilder_sa2.py
BATCH = 20
ROWS = 250      # and at most this many mesh blocks/SA1s a batch: past ~800, TableBuilder takes over 6 minutes to answer


def delete_custom(page: Page, name: str) -> None:
    tick(page, checkbox(node(find_custom(page, name))))
    settle(page)
    page.locator("#myCustomDataDeleteButton").click()
    settle(page)
    page.wait_for_timeout(1000)


def upload_sa2(page: Page, year: int, kind: str, suffix: str = "") -> None:
    """Upload every custom group not yet in this dataset's custom data, in small batches. The files come from
    tools/tablebuilder_sa2.py (raw/tablebuilder-custom/<year>_<kind>/, "SA2 <code>" groups) or, with suffix "_sal",
    tools/tablebuilder_groups.py (suburbs "SAL <code>" and split units "U11 <SA1>"/"U16 <MB>", file names with _ for
    the space). Deletes the probe groups first, so they don't turn up as table rows."""
    files = sorted((CUSTOM / f"{year}_{kind}{suffix}").glob("*.csv"))
    record = CUSTOM / f"done_{year}_{kind}{suffix}.txt"
    if files and record.exists() and {f.stem for f in files} <= set(record.read_text(encoding="utf-8").split()):
        print(f"  {year} {kind}: all {len(files)} groups recorded as uploaded and checked: skipping", flush=True)
        return
    open_custom_data(page, year, kind)
    have = custom_names(page)
    for n in [n for n in have if n.startswith("probe_")]:
        delete_custom(page, n)
        print(f"  deleted {n}", flush=True)
    if not files:
        raise FileNotFoundError(f"no group files in {CUSTOM / f'{year}_{kind}{suffix}'}")
    # Small batches: a file of a few hundred groups stalls TableBuilder; a couple of dozen go through in seconds.
    # The My custom data list doesn't always show every group, so keep our own record of what's uploaded.
    listed = table_groups(page, year, kind, prefixes=GROUP_PREFIXES[suffix])
    done = {n.replace(" ", "_") for n in listed} if suffix else {n[4:] for n in listed}
    print(f"  {year} {kind}: table view lists {len(done)} of {len(files)} groups", flush=True)
    open_custom_data(page, year, kind)

    sent, quiet = [0], [0]

    def send(batch: list[Path]) -> str:
        rows = []
        for f in batch:
            lines = f.read_text(encoding="utf-8").splitlines()
            rows += lines if not rows else lines[1:]
        # a new name each time: choosing the same file again doesn't register as a change, so every other batch
        # used to be dropped while the page still showed the previous batch's "Processed"
        sent[0] += 1
        combined = CUSTOM / "uploads" / f"upload_{year}_{kind}{suffix}_{sent[0]:04d}.csv"
        combined.parent.mkdir(parents=True, exist_ok=True)
        combined.write_text("\n".join(rows) + "\n", encoding="utf-8")
        upload_custom(page, combined)
        return page.locator("#errors").inner_text()

    def mark(batch: list[Path]) -> None:
        done.update(f.stem for f in batch)
        record.write_text("\n".join(sorted(done)) + "\n", encoding="utf-8")

    def names(listed: set[str]) -> set[str]:
        return {n.replace(" ", "_") for n in listed} if suffix else {n[4:] for n in listed}

    for check in range(4):      # upload what's missing, then check against the table view; again if need be
      while True:
        if logged_out(page):
            print("    TableBuilder logged you out: log in again to carry on.", flush=True)
            wait_for_login(page, minutes=60)
            open_custom_data(page, year, kind)
        todo = [f for f in files if f.stem not in done]
        print(f"  {year} {kind}: {len(files) - len(todo)} of {len(files)} SA2 groups uploaded", flush=True)
        if not todo:
            break
        batch, rows = [], 0
        for f in todo[:BATCH]:
            n = len(f.read_text(encoding="utf-8").splitlines()) - 1
            if batch and rows + n > ROWS:
                break
            batch.append(f)
            rows += n
        msg = send(batch)
        if msg.startswith("Processed"):
            mark(batch)
            page.wait_for_timeout(20000)        # back to back, TableBuilder silently drops the odd batch
        elif "already exists" in msg:
            for f in batch:                                 # find which: send them one at a time
                m = send([f])
                if m.startswith("Processed") or "already exists" in m:
                    mark([f])
                else:
                    raise RuntimeError(f"SA2 {f.stem}: {m}")
        elif not msg.strip() and quiet[0] < 3:     # no answer in 6 minutes: send it again
            quiet[0] += 1
            print("    no answer from TableBuilder, sending that batch again", flush=True)
            continue
        else:
            raise RuntimeError(f"upload stopped: {msg!r}")
        quiet[0] = 0
      got = table_groups(page, year, kind, prefixes=GROUP_PREFIXES[suffix])
      print(f"  {year} {kind}: table view now lists {len(got)} of {len(files)} groups", flush=True)
      dump(page, f"upload{suffix}-{year}-{kind}")
      done = names(got)
      if all(f.stem in done for f in files):
          return
      open_custom_data(page, year, kind)
    raise RuntimeError(f"{year} {kind}: groups still missing after re-uploading")


GROUP_PREFIXES = {"": ("SA2 ",), "_sal": ("SAL ", "U11 ", "U16 ")}


def show_children(li: Locator) -> list[str]:
    # One script call reading textContent: all_inner_texts lays out each label in turn, which took over four
    # minutes for the ~1,350 custom groups (every suburb batch). Same labels, same order.
    return li.evaluate("""el => [...el.querySelectorAll(':scope > ul > li > .treeNodeElement span.label')]
                                .map(s => s.textContent.replace(/\\s+/g, ' ').trim())""")


def table_groups(page: Page, year: int, kind: str, prefixes: tuple[str, ...] = ("SA2 ",)) -> set[str]:
    """The custom groups as the table view lists them (under "MB/SA1 by Main ASGS"): the reliable record of uploads.
    Full names, e.g. "SA2 301011001"."""
    open_dataset(page, year, kind)
    root = expand(page, label(page, r"^Geographical Areas"), "Geographical Areas")
    small = expand(page, label(root, CUSTOM_BASE[year]), "small-area folder")
    mb = expand(page, label(small, r"^(MB|SA1) by Main Statistical Area Structure"), "by Main ASGS")
    return {n for n in show_children(mb) if n.startswith(prefixes)}


def find_custom_variable(page: Page, year: int, kind: str) -> None:
    """Where do the uploaded SA2 groups show up in the table view's variable tree? Prints and saves it."""
    open_dataset(page, year, kind)
    tree = page.locator("body")
    root = expand(page, label(tree, r"^Geographical Areas"), "Geographical Areas")
    print(f"  {year} {kind} geography: {show_children(root)}", flush=True)
    small = expand(page, label(root, CUSTOM_BASE[year]), "small-area folder")
    print(f"    small-area folder: {show_children(small)}", flush=True)
    mb = expand(page, label(small, r"^(MB|SA1) by Main Statistical Area Structure"), "by Main ASGS")
    kids = show_children(mb)
    print(f"    by Main ASGS: {len(kids)} children: {kids[:12]} ... {kids[-5:]}", flush=True)
    (CUSTOM / f"listed_{year}_{kind}.txt").write_text("\n".join(k[4:] for k in kids if k.startswith("SA2 ")) + "\n", encoding="utf-8")
    labs = page.locator("span.label")
    hits = [labs.nth(i).inner_text() for i in range(labs.count())]
    print(f"    labels mentioning custom/SA2: {[h for h in hits if re.search(r'custom|SA2 3|My ', h, re.I)][:20]}", flush=True)
    dump(page, f"custom-var-{year}-{kind}")


def find_custom(page: Page, name: str) -> Locator:
    """Open the My custom data folders until the saved group `name` shows; return its label."""
    tree = page.locator("#customDataTree")
    target = label(tree, rf"^{re.escape(name)}$")
    for _ in range(6):
        if target.is_visible():
            return target
        closed = tree.locator(".treeNodeExpander.collapsed")
        if not closed.count():
            break
        for i in range(closed.count() - 1, -1, -1):
            closed.nth(i).click()
            settle(page)
    need(target, f"custom group {name}", wait=10)
    return target


def download_custom(page: Page, name: str, dest: Path) -> None:
    tick(page, checkbox(node(find_custom(page, name))))
    settle(page)
    with page.expect_download(timeout=60000) as dl:
        page.locator("#myCustomDataDownloadButton").click()
    dl.value.save_as(dest)
    print(f"  {name} saved to {dest}", flush=True)


EXPLORE = {
    "P": ["AGEP", "SEXP", "AGE5P", "INGP", "BPLP", "ENGLP", "LANP", "UAI5P", "LFSP", "QALLP", "INCP", "HSCP"],
    "D": ["HHCD", "STRD", "TEND", "LLDD", "RNTRD", "MRERD", "NPRD", "HIND"],
    "F": ["FINF", "FMCF"],
    "W": [],
}


def tree_text(page: Page, li: Locator, depth: int, out: list[str], max_depth: int, limit: int = 400) -> None:
    """Open a tree node down to max_depth and record its labels, indented."""
    kids = children(li)
    for i in range(min(kids.count(), limit)):
        k = kids.nth(i)
        name = k.locator("span.label").first.inner_text()
        out.append("  " * depth + name)
        has = row(k).locator(".treeNodeExpander.collapsed, .treeNodeExpander.expanded").count()
        if has and depth < max_depth:
            try:
                tree_text(page, expand(page, k.locator("span.label").first, name), depth + 1, out, max_depth, limit)
            except LookupError:
                out.append("  " * (depth + 1) + "(didn't open)")


def explore(page: Page, years, kinds) -> None:
    """Record the categories of the variables the suburb tables need, and the geography folders, per dataset."""
    for year in years:
        for kind in kinds:
            out: list[str] = []
            try:
                open_dataset(page, year, kind)
            except Exception as e:                              # noqa: BLE001
                print(f"  {year} {kind}: can't open: {e}", flush=True)
                continue
            try:
                geo = expand(page, label(page, r"^Geographical Areas"), "Geographical Areas")
                out.append("GEOGRAPHY")
                tree_text(page, geo, 1, out, 1)
                for pat in (r"^Main Statistical Area Structure", r"^DZN", r"^State Suburbs"):
                    lab = label(geo, pat)
                    if lab.count() and lab.is_visible():
                        li = expand(page, lab, pat)
                        out.append(f"  [{lab.inner_text()}]")
                        q = label(li, r"^Queensland$")
                        if q.count() and q.is_visible():
                            li = expand(page, q, "Queensland")
                            k = children(li).first.locator("span.label").first
                            out.append(f"    first child: {k.inner_text()}")
                            for depth in range(6):          # first branch down to the leaves
                                if not row(node(k)).locator(".treeNodeExpander.collapsed, .treeNodeExpander.expanded").count():
                                    break
                                li = expand(page, k, "branch")
                                k = children(li).first.locator("span.label").first
                                out.append(f"    {'  ' * depth}level {depth + 1}: {k.inner_text()} ({children(li).count()} siblings)")
            except Exception as e:                              # noqa: BLE001
                out.append(f"  geography failed: {e}")
            for var in EXPLORE[kind]:
                try:
                    lab = find_variable(page, Table("X", kind, var, var, rf"^{var}\b"))
                    out.append(f"VARIABLE {lab.inner_text()}")
                    tree_text(page, expand(page, lab, var), 1, out, 3)
                except Exception as e:                          # noqa: BLE001
                    out.append(f"VARIABLE {var}: not found ({e})")
                search_variable(page, "")
            DEBUG.mkdir(parents=True, exist_ok=True)
            (DEBUG / f"explore-{year}-{kind}.txt").write_text("\n".join(out) + "\n", encoding="utf-8")
            print(f"  {year} {kind}: {len(out)} lines -> explore-{year}-{kind}.txt", flush=True)


def run(page: Page, jobs: list[tuple[int, Table, str]]) -> list[str]:
    failed = []
    current = None
    for year, t, level in jobs:
        dest = OUT / str(year) / f"{year}_{t.id}_{t.var}_{level}.csv"
        name = dest.stem
        if dest.exists() or any(dest.parent.glob(f"{name}_part*.csv")):
            print(f"  {name}: already there")
            continue
        print(f"  {name}", flush=True)
        for attempt in (1, 2):                      # a second go only after logging in again
            if logged_out(page):
                print("    TableBuilder logged you out: log in again to carry on.", flush=True)
                wait_for_login(page, minutes=60)
                current = None
            try:
                saved = export(page, year, t, level, dest, fresh=current != (year, t.kind))
                current = (year, t.kind)
                for f in saved:
                    print(f"    saved {f.relative_to(ROOT)}", flush=True)
                break
            except Exception as e:                  # keep going; the page is saved to look at
                current = None
                if attempt == 1 and logged_out(page):
                    continue
                print(f"    failed: {e}", flush=True)
                dump(page, name)
                failed.append(name)
                break
    return failed


def main(argv: list[str] | None = None) -> None:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--year", type=int, choices=YEARS, action="append", help="only this Census year (repeatable)")
    p.add_argument("--table", action="append", help="only this table, e.g. P1 (repeatable)")
    p.add_argument("--level", choices=list(LEVELS), action="append", help="only this geography level (repeatable)")
    p.add_argument("--only", help="one export, as year:table:level, e.g. 2016:P1:LGA")
    p.add_argument("--queue-list", action="store_true", help="only open Saved and large tables and save the page")
    p.add_argument("--inspect-custom", action="store_true", help="only save the Custom data pages, for building SA2s")
    p.add_argument("--probe-custom", action="store_true", help="save and download a two-area custom group as a template")
    p.add_argument("--kind", choices=["P", "D", "W", "F"], action="append", help="datasets for --probe-custom (default P)")
    p.add_argument("--explore", action="store_true", help="record variable categories and geography folders per dataset")
    p.add_argument("--upload-test", action="store_true", help="upload a two-SA2 custom group file and report")
    p.add_argument("--find-custom-var", action="store_true", help="show where the SA2 groups appear in the table view")
    p.add_argument("--upload-sa2", action="store_true", help="upload the 2021 SA2 custom groups (persons and dwellings)")
    p.add_argument("--upload-sal", action="store_true", help="upload the suburb groups and split units (P, D, F)")
    p.add_argument("--everything", action="store_true", help="every export, uploading the suburb groups on the way")
    p.add_argument("--keep-open", action="store_true", help="leave the browser open at the end until you close it")
    p.add_argument("--browser", default="msedge", choices=["msedge", "chrome"], help="installed browser to drive")
    p.add_argument("--slow", type=int, default=0, help="milliseconds to pause between actions, to watch it work")
    a = p.parse_args(argv)

    years, tables, levels = a.year or YEARS, set(a.table or [t.id for t in TABLES]), a.level or list(LEVELS)
    if a.only:
        y, tid, lv = a.only.split(":")
        years, tables, levels = [int(y)], {tid}, [lv]
    jobs = [(y, t, lv) for y in years for t in TABLES if t.id in tables for lv in levels if lv in t.levels]
    if not jobs:
        sys.exit("Nothing to export.")

    with sync_playwright() as pw:
        ctx: BrowserContext = pw.chromium.launch_persistent_context(
            str(PROFILE), channel=a.browser, headless=False, slow_mo=a.slow, accept_downloads=True,
            viewport={"width": 1600, "height": 1000})
        page = ctx.pages[0] if ctx.pages else ctx.new_page()
        page.on("dialog", lambda d: d.accept())
        wait_for_login(page)
        if a.probe_custom:
            for y in years:
                for kind in (a.kind or ["P"]):
                    try:
                        probe_custom(page, y, kind)
                    except Exception as e:                      # noqa: BLE001
                        print(f"  probe {y} {kind} failed: {e}", flush=True)
                        dump(page, f"probe-{y}-{kind}-failed")
            ctx.close()
            return
        if a.upload_sa2:
            for y in years:
                for kind in (a.kind or ["P", "D"]):
                    try:
                        upload_sa2(page, y, kind)
                    except Exception as e:                      # noqa: BLE001
                        print(f"  upload {y} {kind} failed: {e}", flush=True)
                        dump(page, f"sa2-upload-{y}-{kind}-failed")
            # where do the groups show up when building a table?
            open_dataset(page, YEARS[0], "P")
            search_variable(page, "SA2 301011003")
            page.wait_for_timeout(2000)
            dump(page, "sa2-table-search")
            ctx.close()
            return
        if a.upload_sal:
            for y in years:
                for kind in (a.kind or ["P", "D", "F"]):
                    try:
                        upload_sa2(page, y, kind, suffix="_sal")
                    except Exception as e:                      # noqa: BLE001
                        print(f"  upload {y} {kind} failed: {e}", flush=True)
                        dump(page, f"sal-upload-{y}-{kind}-failed")
            ctx.close()
            return
        if a.explore:
            explore(page, years, a.kind or ["P", "D", "F", "W"])
            ctx.close()
            return
        if a.find_custom_var:
            for y in years:
                for kind in (a.kind or ["P", "D"]):
                    try:
                        find_custom_variable(page, y, kind)
                    except Exception as e:                      # noqa: BLE001
                        print(f"  {y} {kind} failed: {e}", flush=True)
                        dump(page, f"custom-var-{y}-{kind}-failed")
            ctx.close()
            return
        if a.upload_test:
            try:
                upload_test(page)
            except Exception as e:                              # noqa: BLE001
                print(f"  upload test failed: {e}", flush=True)
                dump(page, "upload-test-failed")
            ctx.close()
            return
        if a.inspect_custom:
            inspect_custom(page, years)
            if a.keep_open:
                print("Leaving the browser open: close its window when you're done.", flush=True)
                page.wait_for_event("close", timeout=0)
            ctx.close()
            return
        if a.queue_list:
            open_queue_list(page)
            page.wait_for_timeout(3000)
            dump(page, "queue-list")
            ctx.close()
            return
        if a.everything:
            # one browser session (each new one needs a fresh login): quick levels first, then upload the suburb
            # groups, then the suburb and SA2 tables
            quick = [j for j in jobs if j[2] not in ("SAL", "SA2")]
            failed = run(page, quick)
            for y in years:
                for kind in ("P", "D", "F"):
                    for attempt in (1, 2):
                        try:
                            if logged_out(page):
                                wait_for_login(page, minutes=30)
                            upload_sa2(page, y, kind, suffix="_sal")
                            break
                        except Exception as e:              # noqa: BLE001
                            print(f"  upload {y} {kind} failed: {e}", flush=True)
                            dump(page, f"sal-upload-{y}-{kind}-failed")
            failed += run(page, [j for j in jobs if j[2] in ("SAL", "SA2")])
            failed = run(page, [j for j in jobs if f"{j[0]}_{j[1].id}_{j[1].var}_{j[2]}" in failed])   # a 2nd go
            ctx.close()
            print(f"\nDone. Failed: {', '.join(sorted(set(failed))) or 'none'}")
            sys.exit(1 if failed else 0)
        failed = run(page, jobs)
        if a.keep_open:
            print("Leaving the browser open: close its window when you're done.", flush=True)
            page.wait_for_event("close", timeout=0)
        ctx.close()

    print(f"\nDone: {len(jobs) - len(failed)} of {len(jobs)} exported or already there.")
    if failed:
        print("Failed (see raw/tablebuilder-debug/): " + ", ".join(failed))
        sys.exit(1)


if __name__ == "__main__":
    main()
