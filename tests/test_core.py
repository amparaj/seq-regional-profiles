import math

import numpy as np
import pandas as pd
import pytest

from pipeline import census, indicators, medians, spec


# ---------------------------------------------------------------- medians

def test_median_interpolates_inside_bin():
    # 10 in [0,10), 10 in [10,20): the middle (10th of 20) is at the top of the first bin.
    assert medians.interpolate([10, 10], [(0, 10), (10, 20)]) == pytest.approx(10)
    # 5 + 10: half = 7.5 -> 2.5 into the second bin of width 10 -> 12.5
    assert medians.interpolate([5, 10], [(0, 10), (10, 20)]) == pytest.approx(12.5)


def test_median_open_top_bin_returns_lower_bound():
    assert medians.interpolate([1, 1, 10], [(0, 1), (1, 2), (2, None)]) == 2


def test_median_handles_nan_and_empty():
    assert math.isnan(medians.interpolate([0, 0], [(0, 1), (1, 2)]))
    assert medians.interpolate([float("nan"), 4], [(0, 1), (1, 3)]) == pytest.approx(2)


def test_age_bins_are_contiguous():
    b = census.age_bins()
    assert b[0][1] == 0 and b[-1][2] is None
    for (_, _, hi), (_, lo, _) in zip(b, b[1:]):
        assert hi == lo


# ---------------------------------------------------------------- specs

def test_expand_templates_and_signs():
    assert spec.expand(["T01:Tot_C{yy}_P", "-T02:Med_C{yyyy}"], 2016) == [(1, "T01:Tot_C16_P"), (-1, "T02:Med_C2016")]
    assert spec.expand({2011: ["T18:Old"], 2016: ["T18:New"]}, 2011) == [(1, "T18:Old")]
    assert spec.expand(None) == []


def test_total_signed_sum_and_missing_columns():
    f = pd.DataFrame({"G:a": [10.0, 5.0], "G:b": [1.0, np.nan]}, index=["x", "y"])
    t = spec.total(f, ["G:a", "-G:b"])
    assert t["x"] == 9 and math.isnan(t["y"])
    with pytest.raises(KeyError, match="G:c"):
        spec.total(f, ["G:c"])


# ---------------------------------------------------------------- indicators

AREAS = pd.DataFrame({
    "area_id": ["lga:1", "lga:2", "sa2:9", "region:r"],
    "type": ["lga", "lga", "sa2", "region"],
    "components": [None, None, None, ["lga:1", "sa2:9"]],
})


def test_custom_area_is_sum_of_components():
    f = pd.DataFrame({"G:n": [10.0, 20.0, 5.0], "G:d": [100.0, 100.0, 50.0]}, index=["lga:1", "lga:2", "sa2:9"])
    out = indicators.with_custom(f, AREAS)
    assert out.loc["region:r", "G:n"] == 15 and out.loc["region:r", "G:d"] == 150


def test_share_and_methods():
    f = pd.DataFrame({"G:n": [10.0, 15.0], "G:d": [100.0, 150.0]}, index=["lga:1", "region:r"])
    ind = {"id": "s", "type": "share", "gcp": {"num": ["G:n"], "den": ["G:d"]}}
    v = indicators.evaluate(ind, f, "GCP", 2021, pd.Index(["region:r"]))
    assert v.loc["lga:1", "value"] == pytest.approx(10)
    assert list(v["method"]) == ["derived", "aggregated"]


def test_median_published_for_abs_areas_estimated_for_custom():
    f = pd.DataFrame({"G:med": [400.0, 999.0], "G:b1": [5.0, 5.0], "G:b2": [10.0, 10.0]}, index=["lga:1", "region:r"])
    ind = {"id": "m", "type": "median", "gcp": {"num": ["G:med"]}, "estimate": {"bins_gcp": "x"}}
    orig = census.bins
    census.bins = lambda name: [["G:b1", 0, 10], ["G:b2", 10, 20]]
    try:
        v = indicators.evaluate(ind, f, "GCP", 2021, pd.Index(["region:r"]))
    finally:
        census.bins = orig
    assert v.loc["lga:1", "value"] == 400 and v.loc["lga:1", "method"] == "published"
    assert v.loc["region:r", "value"] == pytest.approx(12.5) and v.loc["region:r", "method"] == "estimated"


def test_config_columns_are_well_formed():
    cols = census.referenced_columns()
    for pack, names in cols.items():
        assert names, pack
        for c in names:
            table, col = c.split(":")
            assert table[0] == pack[0] and col and "{" not in col


# ---------------------------------------------------------------- TableBuilder

def test_tablebuilder_income_ranges_split_bands_evenly():
    from pipeline import tablebuilder
    df = pd.DataFrame({"Negative income": [1.0], "Nil income": [2.0], "$1-$399 ($1-$20,799)": [3.0],
                       "$400-$599 ($20,800-$31,199)": [4.0], "$600-$2,999 (x)": [5.0], "$3,000 or more (x)": [6.0]})
    out = tablebuilder._income(df)
    assert out["D5:stated"].iloc[0] == 21
    assert out["D5:3000_plus"].iloc[0] == 6
    # an edge inside a band takes the band's share below it, as if spread evenly (marked as estimates: tb_estimated)
    assert out["D5:under_650"].iloc[0] == pytest.approx(1 + 2 + 3 + 4 + 5 * 50 / 2400)    # 650 inside $600-$2,999
    assert out["D5:under_500"].iloc[0] == pytest.approx(1 + 2 + 3 + 4 * 100 / 200)        # 500 inside $400-$599
    assert out["D5:2000_2999"].iloc[0] == pytest.approx(5 * 1000 / 2400)


def test_tablebuilder_travel_groups_like_g62():
    from pipeline import tablebuilder
    cols = {"Train": 1, "Ferry": 2, "Car, as driver": 10, "Car, as passenger": 3, "Bicycle": 4, "Truck": 5,
            "Train, car as driver": 6, "Bus, ferry, other": 7, "Ferry, car as driver": 8, "Walked only": 9,
            "Worked at home": 20, "Did not go to work": 30, "Not stated": 40, "Not applicable": 100, "Total": 245}
    out = tablebuilder._travel(pd.DataFrame({k: [float(v)] for k, v in cols.items()}))
    assert out["P1:public_transport"].iloc[0] == 1 + 2 + 6 + 7     # ferry + car (no train or bus) isn't PT
    assert out["P1:walk_cycle"].iloc[0] == 13
    assert out["P1:all_methods"].iloc[0] == 55
    assert out["P1:employed"].iloc[0] == 145


def test_tablebuilder_counts_fold_into_top_band():
    from pipeline import tablebuilder
    df = pd.DataFrame({"No motor vehicles": [1.0], "1 motor vehicle": [2.0], "4 motor vehicles": [3.0],
                       "30 or more motor vehicles": [4.0], "Not stated": [9.0]})
    out = tablebuilder._counts(df, "D2", 4)
    assert (out["D2:0"].iloc[0], out["D2:1"].iloc[0], out["D2:4+"].iloc[0]) == (1, 2, 7)


def test_custom_area_uses_merged_row():
    area_df = pd.DataFrame({"area_id": ["region:x"], "type": ["region"], "components": [["lga:35740", "lga:36720"]]})
    frame = pd.DataFrame({"X:a": [5.0, 7.0]}, index=["lga:35740+36720", "lga:31000"])
    out = indicators.with_custom(frame, area_df)
    assert out.at["region:x", "X:a"] == 5
    assert "lga:35740+36720" not in out.index
