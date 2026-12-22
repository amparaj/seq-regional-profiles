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
  type: "count" | "share" | "ratio" | "median" | "external";
  format: Format;
  unit: string | null;
  description: string | null;
  note?: string | null;
  hidden?: boolean;
  years: number[];
  methods: Partial<Record<AreaType, Method>>;
}

export interface Breakdown {
  id: string;
  label: string;
  screen: string;
  unit: string;
  categories: string[];
  years: number[];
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
  region: "Region", subregion: "Sub-region", lga: "Council (LGA)", sa2: "SA2", sal: "Suburb or locality",
  ste: "State", gccsa: "Capital city area",
};

export const TYPE_ORDER: AreaType[] = ["region", "subregion", "lga", "sal", "sa2", "gccsa", "ste"];

/** The areas a profile is read against: the region and the state, plus the parent council for small areas. */
export function references(site: Site, a: Area): string[] {
  const out: string[] = [];
  if (a.parent && a.parent !== a.id) out.push(a.parent);
  if (a.id !== site.regionId) out.push(site.regionId);
  for (const c of site.meta.comparators) if (c !== a.id && c.startsWith("ste:")) out.push(c);
  return out;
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
export function methodOf(site: Site, ind: string, a: Area): Method | undefined {
  return site.indicator.get(ind)?.methods[a.type];
}

/** "Council (LGA), Metro sub-region" and the like. */
export function kindLine(site: Site, a: Area): string {
  const parts: string[] = [TYPE_LABEL[a.type]];
  if (a.type === "region") {
    const lgas = site.meta.areas.filter((x) => x.type === "lga");
    return `${lgas.length} councils, from Noosa to the Gold Coast and west to Toowoomba`;
  }
  if (a.type === "subregion") {
    const lgas = (a.components ?? []).map((c) => site.area.get(c)).filter((x): x is Area => !!x && x.type === "lga").map((x) => x.name);
    const extra = (a.components ?? []).some((c) => c.startsWith("sa2:")) ? ["urban Toowoomba"] : [];
    const all = [...lgas, ...extra];
    return `ShapingSEQ sub-region: ${all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all[0]}`;
  }
  if (a.parent) { const p = site.area.get(a.parent); if (p) parts.push(`in ${p.name}`); }
  if (a.subregion) { const s = site.area.get(a.subregion); if (s) parts.push(/sub-region$/i.test(s.name) ? s.name : `${s.name} sub-region`); }
  if (a.partial) parts.push("urban part inside the region");
  return parts.join(", ");
}
