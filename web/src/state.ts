// The app's state: the tab, sub-tab, area, compared area and Census year live in the URL hash, so every view has a link:
//   #<tab>/<area>?vs=<area>&y=<year>&sub=<sub>&ind=<indicator>&lvl=<map level>&doc=methods
// Dialogs (the area picker, the PDF report) are ordinary React state.

import { createContext, useContext } from "react";
import type { LucideIcon } from "lucide-react";
import { Building2, Compass, Layers, PersonStanding, Rows3, ShieldAlert, TramFront, TrendingUp } from "lucide-react";
import { referencesWith, type Area, type Site } from "./data";

export const CENSUS_YEARS = [2011, 2016, 2021];

export interface Tab { id: string; label: string; icon: LucideIcon }
export const TABS: Tab[] = [
  { id: "overview", label: "Overview", icon: Compass },
  { id: "people", label: "People", icon: PersonStanding },
  { id: "housing", label: "Housing", icon: Building2 },
  { id: "economy", label: "Economy", icon: TrendingUp },
  { id: "transport", label: "Transport", icon: TramFront },
  { id: "crime", label: "Crime", icon: ShieldAlert },
  { id: "indicators", label: "All indicators", icon: Rows3 },
  { id: "map", label: "Map", icon: Layers },
];

export interface Sub { id: string; label: string }
export const SUBS: Record<string, Sub[]> = {
  people: [{ id: "age", label: "Age and growth" }, { id: "households", label: "Households" }, { id: "diversity", label: "Diversity" }],
  housing: [{ id: "supply", label: "Supply" }, { id: "cost", label: "Cost" }, { id: "tenure", label: "Own or rent" }],
  economy: [{ id: "jobs", label: "Jobs" }, { id: "industries", label: "Industries" }, { id: "workforce", label: "Workforce" },
            { id: "income", label: "Income" }, { id: "advantage", label: "Advantage" }],
  transport: [{ id: "travel", label: "How people travel" }, { id: "daily", label: "Daily travel" }, { id: "cars", label: "Cars" }],
};

export type Picker = null | "area" | "compare";

export interface App {
  site: Site;
  tab: string;
  sub: string;
  area: Area;
  cmp: Area | null;
  year: number;
  params: URLSearchParams;
  doc: boolean;
  picker: Picker;
  report: boolean;
  setPicker: (p: Picker) => void;
  setReport: (on: boolean) => void;
  /** Change any part of the hash; null removes a parameter. */
  go: (next: { tab?: string; area?: string; set?: Record<string, string | null> }) => void;
}

export const AppContext = createContext<App | null>(null);

export function useApp(): App {
  const a = useContext(AppContext);
  if (!a) throw new Error("useApp outside AppContext");
  return a;
}

export interface Series { id: string; name: string; role: "sel" | "cmp" | "ref"; dash?: string }

const DASHES = ["5 3", "1.5 3", "8 3 2 3", "3 2 1 2"];

/** Every chart's areas, in drawing order: the selected one, the compared one, then the references (parent council, the compared
 *  area's council when it differs, the region, Queensland) in warm grey with their own dash patterns. */
export function seriesFor(site: Site, area: Area, cmp: Area | null, withRefs = true): Series[] {
  const out: Series[] = [{ id: area.id, name: area.name, role: "sel" }];
  if (cmp && cmp.id !== area.id) out.push({ id: cmp.id, name: cmp.name, role: "cmp" });
  if (withRefs) {
    referencesWith(site, area, cmp).filter((r) => !out.some((s) => s.id === r)).forEach((r, i) => {
      const a = site.area.get(r);
      if (a) out.push({ id: a.id, name: a.name, role: "ref", dash: DASHES[i % DASHES.length] });
    });
  }
  return out;
}

/** The year to show an indicator for: the chosen one if it has it, else the latest before it, else its first. */
export function yearFor(years: number[], year: number): number {
  if (years.includes(year)) return year;
  const before = years.filter((y) => y <= year);
  return before.length ? Math.max(...before) : Math.min(...years);
}
