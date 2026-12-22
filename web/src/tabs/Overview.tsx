// The summary across topics: key measures by theme (over time, or among areas of the same kind), residents to 2046, household
// income over time, and the areas within.

import { ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { Spark } from "../components/charts";
import { Chip, DataTable, Panel, Seg, downloadCsv, type TableData } from "../components/ui";
import { children, methodOf, peers, TYPE_LABEL, type Area } from "../data";
import { fmt, fmtInd } from "../format";
import { href } from "../route";
import { useApp, type App } from "../state";
import { growthCard, shareCard, SRC, trendCard } from "./cards";

interface Row { id: string; label?: string }
export const GROUPS: { label: string; tab: string; sub?: string; rows: Row[] }[] = [
  { label: "Growth", tab: "people", rows: [{ id: "erp", label: "Residents" }, { id: "households", label: "Households" }, { id: "dwellings", label: "Dwellings" }, { id: "jobs" }] },
  { label: "Housing costs", tab: "housing", sub: "cost", rows: [{ id: "median_rent" }, { id: "median_mortgage", label: "Median monthly mortgage" }, { id: "rent_to_income", label: "Rent as a share of income" }] },
  { label: "Transport", tab: "transport", rows: [{ id: "public_transport_share" }, { id: "worked_home_share", label: "Worked at home" }, { id: "no_car_share" }] },
  { label: "Economy", tab: "economy", sub: "income", rows: [{ id: "median_household_income", label: "Median household income" }, { id: "unemployment_rate" }, { id: "bachelor_share" }] },
];

function Summary() {
  const app = useApp();
  const { site, area, cmp, go } = app;
  const [view, setView] = useState<"time" | "peers">("time");
  const ps = peers(site, area);
  const canPeers = ps.length >= 4;
  const erpLast = Math.max(...site.indicator.get("erp")!.years);

  const line = (id: string, a: Area) => {
    const ind = site.indicator.get(id)!;
    if (id === "erp") {
      const hist = ind.years.map((y) => ({ x: y, y: site.value("erp", a.id, y) })).filter((p): p is { x: number; y: number } => p.y !== null);
      const fut = site.indicator.get("proj_pop")!.years.filter((y) => y > 2021).map((y) => ({ x: y, y: site.value("proj_pop", a.id, y) })).filter((p): p is { x: number; y: number } => p.y !== null);
      return [...hist, ...fut];
    }
    return ind.years.map((y) => ({ x: y, y: site.value(id, a.id, y) })).filter((p): p is { x: number; y: number } => p.y !== null);
  };
  const strip = (id: string, y: number) => {
    const ind = site.indicator.get(id)!;
    const vals = ps.map((p) => site.value(id, p.id, y)).filter((x): x is number => x !== null);
    const v = site.value(id, area.id, y);
    if (vals.length < 4 || v === null) return null;
    const log = ind.type === "count" || id === "erp";
    const f = (x: number) => (log ? Math.log10(Math.max(1, x)) : x);
    const lo = Math.min(...vals.map(f)), hi = Math.max(...vals.map(f));
    const pos = (x: number | null) => (x === null ? null : hi > lo ? ((f(x) - lo) / (hi - lo)) * 100 : 50);
    const cv = cmp && cmp.type === area.type ? site.value(id, cmp.id, y) : null;
    return { ticks: vals.map((x) => pos(x)!), sel: pos(v), cmp: pos(cv), n: vals.length };
  };

  const table = (): TableData => ({
    columns: [{ key: "g", label: "Theme" }, { key: "m", label: "Measure" }, { key: "y0", label: "Earlier year" }, { key: "v0", label: area.name + " (earlier)", num: true },
              { key: "y1", label: "Year" }, { key: "v1", label: area.name, num: true }, ...(cmp ? [{ key: "c1", label: cmp.name, num: true }] : []), { key: "p", label: `${area.name}, 2046`, num: true }],
    rows: GROUPS.flatMap((g) => g.rows.map((r) => {
      const ind = site.indicator.get(r.id)!;
      const y1 = r.id === "erp" ? erpLast : Math.max(...ind.years.filter((y) => y <= 2021));
      const y0 = r.id === "erp" ? 2011 : Math.min(...ind.years);
      return { g: g.label, m: r.label ?? ind.label, y0: y0 === y1 ? "" : y0, v0: y0 === y1 ? "" : fmtInd(ind, site.value(r.id, area.id, y0)), y1, v1: fmtInd(ind, site.value(r.id, area.id, y1)),
               c1: cmp ? fmtInd(ind, site.value(r.id, cmp.id, y1)) : null, p: r.id === "erp" ? fmt(site.value("proj_pop", area.id, 2046), "int") : "" };
    })),
  });
  const [asTable, setAsTable] = useState(false);

  return (
    <section className="pn" aria-label="At a glance">
      <div className="pn-head">
        <h3>At a glance</h3>
        <div className="pn-tools">
          {canPeers && <Seg label="View" options={[{ value: "time", label: "Over time" }, { value: "peers", label: "Among peers" }]} value={view} onChange={setView} />}
          <Seg label="Show" options={[{ value: 0, label: "Chart" }, { value: 1, label: "Table" }]} value={asTable ? 1 : 0} onChange={(v) => setAsTable(!!v)} />
        </div>
      </div>
      {asTable ? <><DataTable data={table()} /><p className="src"><button className="btn-line" onClick={() => downloadCsv(`${area.name} at a glance`, table())}>Download CSV</button></p></> : (
        <table className="prog">
          <thead>
            <tr><th colSpan={2}>{view === "peers" ? `Among ${ps.length} ${TYPE_LABEL[area.type].toLowerCase()}s, lowest to highest` : "2011 to 2021 (residents 2001 to 2046)"}</th><th>Earlier</th><th>Latest</th><th>2046</th></tr>
          </thead>
          <tbody>
            {GROUPS.map((g) => [
              <tr key={g.label} className="grp"><td colSpan={5}><button onClick={() => go({ tab: g.tab, set: { sub: g.sub ?? null } })}>{g.label}<ChevronRight size={16} /></button></td></tr>,
              ...g.rows.map((r) => {
                const ind = site.indicator.get(r.id)!;
                const y1 = r.id === "erp" ? site.latest("erp", area.id) ?? erpLast : site.latest(r.id, area.id, 2021) ?? 2021;
                const census = ind.years.filter((y) => y <= 2021);
                const y0 = r.id === "erp" ? 2011 : Math.min(...census);
                const v1 = site.value(r.id, area.id, y1), v0 = y0 !== y1 ? site.value(r.id, area.id, y0) : null;
                const c1 = cmp ? site.value(r.id, cmp.id, y1) : null;
                const st = view === "peers" ? strip(r.id, y1) : null;
                return (
                  <tr key={r.id}>
                    <td>{r.label ?? ind.label} <Chip method={methodOf(site, r.id, area)} /></td>
                    <td className="sp">
                      {view === "peers" ? (st ? (
                        <span className="pstrip" title={`Among ${st.n} areas of this kind`}>
                          {st.ticks.map((t, i) => <i key={i} style={{ left: `${t}%` }} />)}
                          {st.cmp !== null && <span className="pc" style={{ left: `${st.cmp}%` }} />}
                          {st.sel !== null && <span className="ps" style={{ left: `${st.sel}%` }} />}
                        </span>) : null)
                        : <Spark sel={line(r.id, area)} cmp={cmp ? line(r.id, cmp) : undefined} x0={r.id === "erp" ? 2001 : 2011} x1={r.id === "erp" ? 2046 : 2021} mark={y1} />}
                    </td>
                    <td><span className="yr0">{v0 !== null ? <>{fmtInd(ind, v0)}<i className="sep" aria-hidden="true" />{y0}</> : ""}</span></td>
                    <td>{fmtInd(ind, v1)}{y1 !== 2021 && r.id !== "erp" ? <span className="yr0"><i className="sep" aria-hidden="true" />{y1}</span> : null}{cmp && <span className="cmpv">{fmtInd(ind, c1)}</span>}</td>
                    <td>{r.id === "erp" ? fmt(site.value("proj_pop", area.id, 2046), "int") : "–"}{r.id === "erp" && cmp && <span className="cmpv">{fmt(site.value("proj_pop", cmp.id, 2046), "int")}</span>}</td>
                  </tr>
                );
              }),
            ])}
          </tbody>
        </table>
      )}
      <p className="src">Source: {SRC.census([2011, 2021])}; {SRC.erp}; {SRC.wpp}.</p>
    </section>
  );
}

function Within({ app }: { app: App }) {
  const { site, area } = app;
  const rows = useMemo(() => children(site, area), [site, area]);
  if (!rows.length) return null;
  const latest = Math.max(...site.indicator.get("erp")!.years);
  const cols = [
    { id: "erp", label: `Population ${latest}`, y: latest }, { id: "erp_growth", label: "Growth a year (5 yrs)", y: latest }, { id: "population", label: "Census 2021", y: 2021 },
    { id: "median_age", label: "Median age", y: 2021 }, { id: "median_household_income", label: "Household income", y: 2021 }, { id: "renting_share", label: "Renting", y: 2021 }, { id: "jobs", label: "Jobs here", y: 2021 },
  ];
  const sorted = [...rows].sort((a, b) => (site.value("population", b.id, 2021) ?? 0) - (site.value("population", a.id, 2021) ?? 0));
  const data: TableData = {
    columns: [{ key: "name", label: "Area" }, { key: "type", label: "Kind" }, ...cols.map((c) => ({ key: c.id, label: c.label, num: true }))],
    rows: sorted.map((a) => ({ name: a.name, type: TYPE_LABEL[a.type], ...Object.fromEntries(cols.map((c) => [c.id, fmtInd(site.indicator.get(c.id)!, site.value(c.id, a.id, c.y))])) })),
  };
  return (
    <section className="pn" aria-label={`Areas within ${area.name}`}>
      <div className="pn-head"><h3>Areas within {area.name}</h3><div className="pn-tools"><button className="btn-line" onClick={() => downloadCsv(`areas within ${area.name}`, data)}>Download CSV</button></div></div>
      {area.type === "lga" && <p className="pn-note">SA2s and suburbs whose centre lies in this council, largest first. ABS doesn't publish population estimates or jobs for suburbs.</p>}
      <div className="table-scroll" style={{ maxHeight: 460 }}>
        <table className="data-table">
          <thead><tr>{data.columns.map((c) => <th key={c.key} className={c.num ? "num" : undefined}>{c.label}</th>)}</tr></thead>
          <tbody>
            {sorted.map((a, i) => (
              <tr key={a.id}>
                <td><a href={href({ screen: "overview", area: a.id })}>{a.name}</a></td>
                <td>{data.rows[i].type}</td>
                {cols.map((c) => <td key={c.id} className="num">{data.rows[i][c.id]}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="src">Source: {SRC.erp}; {SRC.gcp(2021)}; {SRC.wpp}.</p>
    </section>
  );
}

export default function Overview() {
  const app = useApp();
  return (
    <div className="tab">
      <div className="g over">
        <Summary />
        <Panel cards={[growthCard(app), trendCard(app, "households", { label: "Households", title: "Households over three Censuses" }), shareCard(app, "jobs_industry", { label: "Jobs", title: "Jobs located here, by industry", sort: true, withRefs: false })]} />
        <Panel cards={[trendCard(app, "median_household_income", { title: "Median household income over time", note: "Weekly, in each Census year's dollars (not adjusted for inflation)." })]} />
      </div>
      <div className="g" style={{ gridTemplateColumns: "minmax(0,1fr)", borderTop: "1px solid var(--border)" }}><Within app={app} /></div>
    </div>
  );
}
