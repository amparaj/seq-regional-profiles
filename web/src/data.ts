// The site's data: web/public/data/*.json, written by `python -m pipeline export`.

import { createContext, useContext, useEffect, useState } from "react";

export type AreaType = "region" | "subregion" | "lga" | "sa2" | "sal" | "ste" | "gccsa";

export interface Area {
  id: string;
  type: AreaType;
  code: string;
  name: string;
  parent: string | null;      // parent LGA id, for SA2s and suburbs
  subregion: string | null;   // sub-region id
  partial: boolean;           // an LGA only partly in the region (Toowoomba)
  sqkm: number | null;
  lon: number;
  lat: number;
  components: string[] | null;
}

export type Format = "int" | "dollars" | "pct1" | "dec0" | "dec1" | "dec2";
export type Method = "published" | "derived" | "aggregated" | "estimated";

export interface Indicator {
  id: string;
  label: string;
  screen: string;
  type: "count" | "share" | "ratio" | "median" | "external" | "survey";
  /** Survey indicators: the period their single stored year stands for ("2023–26"). */
  period?: string;
  format: Format;
  unit: string | null;
  description: string | null;
  note?: string | null;
  hidden?: boolean;
  /** 2011 and 2016 come from TableBuilder (councils, Greater Brisbane, Queensland), not the Time Series Profile. */
  tb?: boolean;
  years: number[];
  methods: Partial<Record<AreaType, Method>>;
  /** Areas whose value for a year is an estimate although their kind's usual values aren't, by year (survey figures to use
   *  with caution). */
  estimates?: Record<string, string[]>;
}

export interface Breakdown {
  id: string;
  label: string;
  screen: string;
  unit: string;
  categories: string[];
  years: number[];
  tb?: boolean;
  /** Built from a survey rather than the Census ("qhts"). */
  source?: string;
}

export interface Meta {
  generated: string;
  region: string;
  subregions_verified: boolean;
  screens: { id: string; label: string }[];
  overview: string[];
  indicators: Indicator[];
  breakdowns: Breakdown[];
  comparators: string[];
  areas: Area[];
  sources: { name: string; url: string; licence: string }[];
  qa: Record<string, unknown> | null;
}

type Values = Record<string, Record<string, (number | null)[]>>;
type Breakdowns = Record<string, Record<string, Record<string, (number | null)[]>>>;

export interface Site {
  meta: Meta;
  values: Values;
  breakdowns: Breakdowns;
  area: Map<string, Area>;
  index: Map<string, number>;          // area id -> position in the value arrays
  indicator: Map<string, Indicator>;
  regionId: string;
  /** The value of an indicator for an area and year (null when there's none). */
  value: (indicator: string, areaId: string, year: number) => number | null;
  /** Category counts for an area and year, in the breakdown's order. */
  counts: (breakdown: string, areaId: string, year: number) => { category: string; value: number | null }[];
  /** The latest year with a value for this area (or null). */
  latest: (indicator: string, areaId: string, upTo?: number) => number | null;
}

export const SiteContext = createContext<Site | null>(null);

export function useSite(): Site {
  const s = useContext(SiteContext);
  if (!s) throw new Error("useSite outside SiteContext");
  return s;
}

const url = (name: string) => `${import.meta.env.BASE_URL}data/${name}`;

async function getJson<T>(name: string): Promise<T> {
  const r = await fetch(url(name));
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  return r.json() as Promise<T>;
}

export function geoUrl(kind: string): string {
  return url(`geo/${kind}.geojson`);
}

/** Any other file in data/geo, by name. */
export function geoFileUrl(name: string): string {
  return url(`geo/${name}`);
}

export function methodologyUrl(): string {
  return url("methodology.md");
}

/** undefined while loading, null when the data isn't there. */
export function useSiteData(): Site | null | undefined {
  const [site, setSite] = useState<Site | null | undefined>(undefined);
  useEffect(() => {
    Promise.all([getJson<Meta>("meta.json"), getJson<Values>("values.json"), getJson<Breakdowns>("breakdowns.json")])
      .then(([meta, values, breakdowns]) => setSite(build(meta, values, breakdowns)))
      .catch((e) => { console.error("Couldn't load the site data:", e); setSite(null); });
  }, []);
  return site;
}

function build(meta: Meta, values: Values, breakdowns: Breakdowns): Site {
  const area = new Map(meta.areas.map((a) => [a.id, a]));
  const index = new Map(meta.areas.map((a, i) => [a.id, i]));
  const indicator = new Map(meta.indicators.map((i) => [i.id, i]));
  const value = (ind: string, id: string, year: number) => {
    const i = index.get(id);
    if (i === undefined) return null;
    return values[ind]?.[String(year)]?.[i] ?? null;
  };
  return {
    meta, values, breakdowns, area, index, indicator,
    regionId: `region:${meta.region}`,
    value,
    counts: (bd, id, year) => {
      const i = index.get(id);
      const byCat = breakdowns[bd]?.[String(year)] ?? {};
      const def = meta.breakdowns.find((b) => b.id === bd);
      return (def?.categories ?? []).map((category) => ({ category, value: i === undefined ? null : byCat[category]?.[i] ?? null }));
    },
    latest: (ind, id, upTo) => {
      const years = (indicator.get(ind)?.years ?? []).filter((y) => upTo === undefined || y <= upTo).sort((a, b) => b - a);
      return years.find((y) => value(ind, id, y) !== null) ?? null;
    },
  };
}

// ---------------------------------------------------------------- areas

export const TYPE_LABEL: Record<AreaType, string> = {
  region: "Region", subregion: "ShapingSEQ sub-region", lga: "Council (LGA)", sa2: "SA2", sal: "Suburb or locality",
  ste: "State", gccsa: "Capital city area",
};

export const TYPE_ORDER: AreaType[] = ["region", "subregion", "lga", "sal", "sa2", "gccsa", "ste"];

export const STATE_ID = "ste:3";
export const CITY_ID = "gccsa:3GBRI";
/** The ABS SA4s that make up Greater Brisbane; an SA2's SA4 is the first three digits of its code. */
const CITY_SA4 = new Set(["301", "302", "303", "304", "305", "310", "311", "313", "314"]);
const cityCache = new WeakMap<Site, Map<string, boolean>>();

/**
 * Whether an area is in Greater Brisbane. A council counts when most of its 2021 residents live there: Lockyer Valley (52%) and
 * Scenic Rim (64%) straddle the boundary. A suburb follows its council.
 */
export function inCity(site: Site, a: Area): boolean {
  let cache = cityCache.get(site);
  if (!cache) { cache = new Map(); cityCache.set(site, cache); }
  const hit = cache.get(a.id);
  if (hit !== undefined) return hit;
  let out = false;
  if (a.type === "sa2") out = CITY_SA4.has(a.code.slice(0, 3));
  else if (a.type === "sal") { const p = a.parent ? site.area.get(a.parent) : undefined; out = !!p && inCity(site, p); }
  else if (a.type === "lga") {
    let all = 0, city = 0;
    for (const s of site.meta.areas) {
      if (s.type !== "sa2" || s.parent !== a.id) continue;
      const p = site.value("population", s.id, 2021) ?? 0;
      all += p; if (CITY_SA4.has(s.code.slice(0, 3))) city += p;
    }
    out = all > 0 && city / all > 0.5;
  }
  cache.set(a.id, out);
  return out;
}

/**
 * The areas a profile is read against, drawn as grey reference lines: the next area up, then the wider ones.
 * SA2s and suburbs: their council, SEQ, Queensland. Councils: Greater Brisbane (when they're in it), SEQ, Queensland.
 * SEQ and its sub-regions: Greater Brisbane or SEQ, and Queensland. Sub-regions are offered in the compare picker instead,
 * so the charts carry at most three grey lines.
 */
export function references(site: Site, a: Area): string[] {
  const ids: (string | null)[] =
    a.type === "sa2" || a.type === "sal" ? [a.parent, site.regionId, STATE_ID]
    : a.type === "lga" ? [inCity(site, a) ? CITY_ID : null, site.regionId, STATE_ID]
    : a.type === "subregion" ? [site.regionId, STATE_ID]
    : a.type === "region" ? [CITY_ID, STATE_ID]
    : a.type === "gccsa" ? [site.regionId, STATE_ID]
    : [site.regionId, CITY_ID];
  return ids.filter((id, i): id is string => !!id && id !== a.id && site.area.has(id) && ids.indexOf(id) === i);
}

/**
 * The references once an area is compared: the compared SA2 or suburb's own council joins them, after the selected area's council,
 * when it's a different one (Ormiston vs Kenmore: Redland, Brisbane, SEQ, Queensland), so each small area is read against its own.
 */
export function referencesWith(site: Site, a: Area, cmp: Area | null): string[] {
  const ids = references(site, a);
  const cp = cmp && cmp.id !== a.id && (cmp.type === "sa2" || cmp.type === "sal") ? cmp.parent : null;
  if (cp && !ids.includes(cp) && cp !== a.id && site.area.has(cp)) {
    const at = ids.indexOf(a.parent ?? "");
    ids.splice(at >= 0 ? at + 1 : 0, 0, cp);
  }
  return ids;
}

/** The areas the compare picker offers first: the references, plus Greater Brisbane for small areas inside it and the area's
 *  ShapingSEQ sub-region, placed before SEQ. */
export function compareSuggestions(site: Site, a: Area): string[] {
  const ids = references(site, a);
  if ((a.type === "sa2" || a.type === "sal") && inCity(site, a)) ids.splice(1, 0, CITY_ID);
  const sub = a.subregion ? site.area.get(a.subregion) : undefined;
  // Skip a sub-region that is this council and nothing else (Southern is the Gold Coast).
  if (sub && a.type !== "subregion" && !(sub.components?.length === 1 && sub.components[0] === a.id)) {
    const at = ids.indexOf(site.regionId);
    ids.splice(at < 0 ? ids.length : at, 0, sub.id);
  }
  for (const id of [site.regionId, CITY_ID, STATE_ID]) if (!ids.includes(id) && id !== a.id && site.area.has(id)) ids.push(id);
  return ids;
}

/**
 * Areas inside an area, for its "Areas within" table: one kind per table, so rows never repeat.
 * Councils for the region and sub-regions; SA2s for a council (suburbs often share an SA2's
 * boundary and name, and have no population estimates or jobs).
 */
export function children(site: Site, a: Area): Area[] {
  const all = site.meta.areas;
  if (a.type === "region") return all.filter((x) => x.type === "lga");
  if (a.type === "subregion") return all.filter((x) => x.type === "lga" && x.subregion === a.id);
  if (a.type === "lga") return all.filter((x) => x.type === "sa2" && x.parent === a.id);
  return [];
}

/** What the rows of an area's "Areas within" table are, e.g. "Council" or "SA2". */
export function childLabel(a: Area): string {
  return a.type === "lga" ? "SA2" : "Council";
}

export function census2021Population(site: Site, id: string): number | null {
  return site.value("population", id, 2021);
}

/** Areas of the same kind as this one, for the peer strips (none for the region and the comparators). */
export function peers(site: Site, a: Area): Area[] {
  if (a.type === "region" || a.type === "ste" || a.type === "gccsa") return [];
  return site.meta.areas.filter((x) => x.type === a.type);
}

/** How a value for this area was made, for its method chip. */
export function methodOf(site: Site, ind: string, a: Area, year?: number): Method | undefined {
  const i = site.indicator.get(ind);
  if (year != null && i?.estimates?.[String(year)]?.includes(a.id)) return "estimated";
  return i?.methods[a.type];
}

/**
 * The councils a ShapingSEQ sub-region is made of, e.g. "Brisbane, Logan, Moreton Bay and Redland", so a reader always knows
 * what a sub-region's figures add up. Null for any other kind of area.
 */
export function covers(site: Site, a: Area): string | null {
  if (a.type !== "subregion") return null;
  const lgas = (a.components ?? []).map((c) => site.area.get(c)).filter((x): x is Area => !!x && x.type === "lga").map((x) => x.name);
  const all = [...lgas, ...((a.components ?? []).some((c) => c.startsWith("sa2:")) ? ["urban Toowoomba"] : [])];
  return all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all[0] ?? null;
}

/** "Council (LGA), part of Greater Brisbane, in the Metro sub-region" and the like. */
export function kindLine(site: Site, a: Area): string {
  const parts: string[] = [TYPE_LABEL[a.type]];
  if (a.type === "region") {
    const lgas = site.meta.areas.filter((x) => x.type === "lga");
    return `${lgas.length} councils, from Noosa to the Gold Coast and west to Toowoomba`;
  }
  if (a.type === "subregion") return `ShapingSEQ sub-region: ${covers(site, a)}`;
  if (a.parent) { const p = site.area.get(a.parent); if (p) parts.push(`in ${p.name}`); }
  if (a.type === "lga" && inCity(site, a)) parts.push("part of Greater Brisbane");
  if (a.type === "lga" && a.subregion) { const s = site.area.get(a.subregion); if (s) parts.push(`in the ${s.name}`); }
  if (a.partial) parts.push("urban part inside the region");
  return parts.join(", ");
}
