// The area header, a card at the top of the page. Overview has the full header: a locator map on the left (the area among its
// neighbours, the compared area outlined), then what kind of area it is, its name, the compare control and the latest data.
// Every other tab has a slim bar instead, held under the topic bar: a small map of the region, the name, the compare control and
// the Census year. The tab's key figures follow as a row of cards, each with where the area ranks among areas of its kind.

import { ChevronDown, Pause, Play, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { covers, kindLine, methodOf, peers, type Area, type Indicator, type Site } from "../data";
import { change, fmt, fmtInd } from "../format";
import { areaMark, areaPlate, type Mark, type Plate } from "../geo";
import { CENSUS_YEARS, SUBS, useApp, yearFor } from "../state";
import { Chip } from "./ui";

export interface TileSpec { id: string; label?: string; at?: "latest" | 2046 }

/** Each tab's key figures (a row holds up to six). */
export const TILES: Record<string, TileSpec[]> = {
  overview: [{ id: "erp", label: "Population", at: "latest" }, { id: "households" }, { id: "dwellings", label: "Dwellings" }, { id: "jobs" }, { id: "median_age" }, { id: "median_household_income" }],
  "people:age": [{ id: "erp", label: "Population", at: "latest" }, { id: "proj_pop", label: "Projected in 2046", at: 2046 }, { id: "median_age" }, { id: "children_share" }, { id: "seniors_share" }],
  "people:households": [{ id: "households" }, { id: "household_size" }, { id: "family_household_share" }, { id: "lone_person_share" }, { id: "no_car_share" }],
  "people:diversity": [{ id: "born_overseas_share" }, { id: "other_language_share" }, { id: "indigenous_share" }, { id: "moved_5yr_share" }],
  "housing:supply": [{ id: "dwellings", label: "Dwellings" }, { id: "unoccupied_share" }, { id: "separate_house_share" }, { id: "townhouse_share" }, { id: "apartment_share" }],
  "housing:cost": [{ id: "median_rent" }, { id: "median_mortgage" }, { id: "median_household_income" }, { id: "rent_to_income", label: "Rent as a share of income" }],
  "housing:tenure": [{ id: "renting_share" }, { id: "mortgage_share" }, { id: "owned_outright_share" }, { id: "social_housing_share" }],
  "economy:jobs": [{ id: "jobs" }, { id: "employed" }, { id: "jobs_per_worker" }, { id: "unemployment_rate" }, { id: "participation_rate" }],
  "economy:industries": [{ id: "jobs" }, { id: "employed" }, { id: "full_time_share" }],
  "economy:workforce": [{ id: "bachelor_share" }, { id: "vocational_share" }, { id: "year12_share" }, { id: "participation_rate" }],
  "economy:income": [{ id: "median_household_income" }, { id: "median_personal_income" }, { id: "median_family_income" }, { id: "low_income_household_share" }, { id: "high_income_household_share" }],
  "economy:advantage": [{ id: "irsd_score" }, { id: "irsd_decile" }, { id: "irsad_score" }, { id: "median_household_income" }],
  "transport:travel": [{ id: "car_driver_share" }, { id: "public_transport_share" }, { id: "active_share" }, { id: "worked_home_share" }],
  "transport:cars": [{ id: "no_car_share" }, { id: "households" }, { id: "car_driver_share" }],
};

export function tilesFor(tab: string, sub: string): TileSpec[] {
  return TILES[`${tab}:${sub}`] ?? TILES[tab] ?? [];
}

export interface Figure {
  id: string; label: string; value: string; year: number; method: ReturnType<typeof methodOf>; change: string | null; since: string;
  strip: { ticks: number[]; sel: number | null; cmp: number | null; n: number; noun: string; rank: number; lowest: boolean } | null;
  compare: string | null; raw: number | null;
}

const NOUN: Record<string, string> = { lga: "councils", sa2: "SA2s", sal: "suburbs", subregion: "sub-regions" };

/** One key figure for the selected area: its value, change over the last five years, where it sits among areas of its kind, and
 *  the compared area's value. Shared with the PDF report. */
export function figure(site: Site, spec: TileSpec, area: Area, cmp: Area | null, censusYear: number): Figure | null {
  const ind = site.indicator.get(spec.id);
  if (!ind) return null;
  // "latest" figures (the population estimate) show the newest year, unless an earlier Census year is chosen. A figure missing
  // for the chosen year (suburbs have 2021 only) falls back to the nearest year the area has; the tile names its year.
  const has = (yy: number) => site.value(ind.id, area.id, yy) !== null;
  let y = spec.at === 2046 ? 2046
    : spec.at === "latest" ? (censusYear !== 2021 && has(censusYear) ? censusYear : site.latest(ind.id, area.id) ?? Math.max(...ind.years))
    : yearFor(ind.years, censusYear);
  if (!has(y) && spec.at !== 2046) y = site.latest(ind.id, area.id, y) ?? site.latest(ind.id, area.id) ?? y;
  const v = site.value(ind.id, area.id, y);
  if (v === null) return null;
  const then = spec.at === 2046 ? site.latest("erp", area.id) : y - 5;
  const before = then === null ? null : spec.at === 2046 ? site.value("erp", area.id, then) : site.value(ind.id, area.id, then);
  const chg = change(ind, v, before);
  const ps = peers(site, area);
  let strip: Figure["strip"] = null;
  if (ps.length >= 4) {
    const vals = ps.map((p) => site.value(ind.id, p.id, y)).filter((x): x is number => x !== null);
    if (vals.length >= 4) {
      const log = ind.type === "count" || ind.id === "erp" || ind.id === "proj_pop";
      const f = (x: number) => (log ? Math.log10(Math.max(x, 1)) : x);
      const lo = Math.min(...vals.map(f)), hi = Math.max(...vals.map(f));
      const pos = (x: number | null) => (x === null ? null : hi > lo ? ((f(x) - lo) / (hi - lo)) * 100 : 50);
      const cv = cmp && cmp.type === area.type ? site.value(ind.id, cmp.id, y) : null;
      strip = { ticks: vals.map((x) => pos(x)!), sel: pos(v), cmp: pos(cv), n: vals.length, noun: NOUN[area.type] ?? "areas", rank: 1 + vals.filter((x) => x > v).length, lowest: !vals.some((x) => x < v) };
    }
  }
  const cv = cmp ? site.value(ind.id, cmp.id, y) : null;
  return {
    id: ind.id, label: spec.label ?? ind.label, value: fmtInd(ind, v), year: y, method: methodOf(site, ind.id, area), raw: v,
    change: chg, since: spec.at === 2046 ? `from ${then}` : `since ${then}`,
    strip, compare: cmp ? fmtInd(ind, cv) : null,
  };
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th"}`;

function Tiles({ specs }: { specs: TileSpec[] }) {
  const { site, area, cmp, year, go } = useApp();
  const figs = specs.map((s) => figure(site, s, area, cmp, year)).filter((f): f is Figure => !!f);
  if (!figs.length) return null;
  return (
    <div className="tiles" style={{ gridTemplateColumns: `repeat(${Math.min(6, Math.max(figs.length, 3))}, minmax(0, 1fr))` }}>
      {figs.map((f) => {
        const ind = site.indicator.get(f.id) as Indicator;
        const rankText = f.strip ? (f.strip.rank === 1 ? `Highest of ${f.strip.n} ${f.strip.noun}` : f.strip.lowest ? `Lowest of ${f.strip.n} ${f.strip.noun}` : `${ordinal(f.strip.rank)} highest of ${f.strip.n} ${f.strip.noun}`) : null;
        return (
          <div className="tile" key={f.id} role="group" aria-label={f.label}>
            <div className="tile-label" title={ind.note ?? undefined}><span>{f.label}</span><span className="tile-year">{f.year}</span></div>
            <div className="v"><span className="tile-number">{f.value}</span><Chip method={f.method} /></div>
            <div className="chg">{f.change ? <><b className={f.change.startsWith("-") || f.change.startsWith("\u2212") ? "dn" : "up"}>{f.change}</b> {f.since}</> : null}</div>
            {f.strip ? (
              <button className="rank" title="Open on the map"
                      aria-label={`${f.label}: ${rankText}. Open on the map.`}
                      onClick={() => go({ tab: "map", set: { ind: f.id === "proj_pop" ? "erp" : f.id, lvl: area.type === "subregion" ? "subregion" : area.type, y: String(f.year) } })}>
                <span className="track">
                  {f.strip.ticks.map((x, i) => <i key={i} style={{ left: `${x}%` }} />)}
                  {f.strip.sel !== null && <span className="fill" style={{ width: `${f.strip.sel}%` }} />}
                  {f.strip.cmp !== null && <span className="pc" style={{ left: `${f.strip.cmp}%` }} />}
                  {f.strip.sel !== null && <span className="ps" style={{ left: `${f.strip.sel}%` }} />}
                </span>
                <span className="rank-text">{rankText}</span>
              </button>
            ) : <div className="rank-none" />}
            {f.compare !== null && cmp ? <div className="tile-compare"><i className="dot cmp" /><span>{cmp.name}</span><b>{f.compare}</b></div> : <div />}
          </div>
        );
      })}
    </div>
  );
}

function ComparePill() {
  const { site, cmp, setPicker, go } = useApp();
  if (!cmp) return <button className="cmp-pill" onClick={() => setPicker("compare")}><Plus size={16} />Compare with another area</button>;
  return (
    <span className="cmp-pill on" title={covers(site, cmp) ? `${cmp.name}: ${covers(site, cmp)}` : undefined}><i className="dot cmp" />vs <b>{cmp.name}</b>
      {covers(site, cmp) && <span className="cmp-covers">{covers(site, cmp)}</span>}
      <button onClick={() => setPicker("compare")} aria-label="Change the area to compare with"><ChevronDown size={16} /></button>
      <button onClick={() => go({ set: { vs: null } })} aria-label="Stop comparing"><X size={16} /></button>
    </span>
  );
}

function YearControl() {
  const { year, go } = useApp();
  const [playing, setPlaying] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearInterval(timer.current), []);
  const toggle = () => {
    if (playing) { window.clearInterval(timer.current); setPlaying(false); return; }
    setPlaying(true);
    let i = year >= 2021 ? 0 : CENSUS_YEARS.indexOf(year) + 1;
    go({ set: { y: String(CENSUS_YEARS[i]) } });
    timer.current = window.setInterval(() => {
      i += 1;
      if (i >= CENSUS_YEARS.length) { window.clearInterval(timer.current); setPlaying(false); return; }
      go({ set: { y: String(CENSUS_YEARS[i]) } });
    }, 1100);
  };
  return (
    <div className="yrs">
      <span className="yrs-lab">Census</span>
      <div className="seg" role="group" aria-label="Census year">
        {CENSUS_YEARS.map((y) => (
          <button key={y} aria-pressed={y === year} onClick={() => { window.clearInterval(timer.current); setPlaying(false); go({ set: { y: y === 2021 ? null : String(y) } }); }}>{y}</button>
        ))}
      </div>
      <button className="yrs-play" onClick={toggle} aria-label={playing ? "Pause" : "Play through the Censuses"} title={playing ? "Pause" : "Play through the Censuses"}>
        {playing ? <Pause size={15} /> : <Play size={15} />}
      </button>
    </div>
  );
}

export default function ContextBar() {
  const { site, tab, sub, area, cmp, year } = useApp();
  const over = tab === "overview";
  const [plate, setPlate] = useState<Plate | null>(null);
  const [mark, setMark] = useState<Mark | null>(null);
  // Draw the plate at the map box's own shape, so the frame around the areas isn't cropped or letterboxed.
  const mapRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<[number, number]>([440, 300]);
  useEffect(() => {
    const el = mapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width), h = Math.round(e.contentRect.height);
      if (w > 40 && h > 40) setBox((b) => (Math.abs(b[0] - w) > 8 || Math.abs(b[1] - h) > 8 ? [w, h] : b));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [over]);
  useEffect(() => {
    let live = true;
    (over ? areaPlate(area, cmp, box[0], box[1]) : Promise.resolve(null)).then((p) => { if (live) setPlate(p); }).catch(() => { if (live) setPlate(null); });
    (!over ? areaMark(area, cmp) : Promise.resolve(null)).then((m) => { if (live) setMark(m); }).catch(() => { if (live) setMark(null); });
    return () => { live = false; };
  }, [area, cmp, over, box]);
  const kind = kindLine(site, area);
  const specs = tab === "map" || tab === "indicators" ? [] : tilesFor(tab, sub || SUBS[tab]?.[0]?.id || "");
  const latestErp = Math.max(...site.indicator.get("erp")!.years);

  return (
    <>
      {over ? (
        <section className="hero" aria-label="Area">
          <div className="hero-map" aria-hidden="true" ref={mapRef}>
            {plate && (
              <svg viewBox={`0 0 ${plate.width} ${plate.height}`} preserveAspectRatio="xMidYMid meet">
                {plate.others.map((d, i) => <path key={i} d={d} className="nbr" />)}
                {plate.region && area.type !== "region" && <path d={plate.region} className="rgn" />}
                {plate.compare && <path d={plate.compare} className="cmp-tile" />}
                {plate.shape && <path d={plate.shape} className="tile" />}
              </svg>
            )}
          </div>
          <div className="hero-who">
            <span className="eyebrow">{kind}</span>
            <h1 className="hero-name">{area.name}</h1>
            <div className="hero-row">
              <ComparePill />
              <YearControl />
            </div>
            <span className="hero-latest">{year === 2021
              ? <>Latest data: <b>Census 2021</b>, population estimate <b>{latestErp}</b>, projections to <b>2046</b></>
              : <>Showing <b>Census {year}</b> where it's available; suburbs have 2021 only</>}</span>
          </div>
        </section>
      ) : (
        <div className="ctx-bar">
          {mark && (
            <svg className="ctx-mark" width={mark.width} height={mark.height} viewBox={`0 0 ${mark.width} ${mark.height}`} aria-hidden="true">
              <path className="rgn" d={mark.region} />
              {mark.other && <circle className="other" cx={mark.other[0]} cy={mark.other[1]} r={2.4} />}
              {mark.shape && <path className="shape" d={mark.shape} />}
              {mark.ring && <><circle className="here" cx={mark.ring[0]} cy={mark.ring[1]} r={2.4} /><circle className="ring" cx={mark.ring[0]} cy={mark.ring[1]} r={5} /></>}
            </svg>
          )}
          <div className="ctx-bar-who">
            <h2 className="ctx-bar-name">{area.name}</h2>
            <span className="ctx-bar-kind">{kind}</span>
          </div>
          <ComparePill />
          {tab !== "map" ? <YearControl /> : <div className="yrs"><span className="yrs-lab">Census 2021</span></div>}
        </div>
      )}
      {specs.length > 0 && <Tiles specs={specs} />}
    </>
  );
}

export const fmtYear = (y: number) => fmt(y, "dec0");
