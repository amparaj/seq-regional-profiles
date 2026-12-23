// Every indicator in one table, grouped by topic: the selected area, the compared area and the references, with how each value
// was made, the year and the change over the last five years. Filter by topic or text; download as CSV. The Census year chosen in
// the bar picks the year; at 2021 each indicator shows its newest (the population estimate runs to the latest year).

import { Download, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { Chip, downloadCsv, type TableData } from "../components/ui";
import { methodOf, type Indicator } from "../data";
import { change, fmtInd } from "../format";
import { seriesFor, useApp, yearFor } from "../state";

const TOPIC: Record<string, string> = { people: "People", households: "Households", housing: "Housing", income: "Income and advantage", work: "Jobs and education", commute: "Transport" };

export default function Indicators() {
  const { site, area, cmp, year } = useApp();
  const [topic, setTopic] = useState("all");
  const [q, setQ] = useState("");
  const series = seriesFor(site, area, cmp);
  const inds = useMemo(() => site.meta.indicators.filter((i) => !i.hidden && (topic === "all" || i.screen === topic) && i.label.toLowerCase().includes(q.toLowerCase())), [site, topic, q]);
  const yearOf = (i: Indicator) => {
    if (i.id === "proj_pop") return site.latest(i.id, area.id, 2046) ?? 2046;
    if (year !== 2021 && i.type !== "survey") return yearFor(i.years, year);
    return site.latest(i.id, area.id) ?? Math.max(...i.years.filter((y) => y <= 2025));
  };
  // The change over five years, or over the nearest earlier year the area has (marked by its year).
  const changeOf = (i: Indicator, y: number, v: number | null) => {
    if (i.id === "proj_pop" || v === null) return null;
    const then = site.value(i.id, area.id, y - 5) !== null ? y - 5 : site.latest(i.id, area.id, y - 1);
    if (then === null) return null;
    const c = change(i, v, site.value(i.id, area.id, then));
    return c ? `${c} since ${then}` : null;
  };
  const data = (): TableData => ({
    columns: [{ key: "topic", label: "Topic" }, { key: "label", label: "Indicator" }, { key: "year", label: "Year" }, ...series.map((s) => ({ key: s.id, label: s.name, num: true })), { key: "chg", label: "Change" }, { key: "method", label: `How ${area.name}'s value was made` }],
    rows: inds.map((i) => {
      const y = yearOf(i);
      return { topic: TOPIC[i.screen] ?? i.screen, label: i.label, year: i.period ?? y, chg: changeOf(i, y, site.value(i.id, area.id, y)) ?? "", method: methodOf(site, i.id, area, y) ?? "", ...Object.fromEntries(series.map((s) => [s.id, fmtInd(i, site.value(i.id, s.id, y))])) };
    }),
  });
  const groups = Object.keys(TOPIC).filter((t) => inds.some((i) => i.screen === t));
  return (
    <div className="tab">
      <section className="pn" aria-label="Every indicator">
        <div className="pn-head">
          <h3>Every indicator</h3>
          <div className="pn-tools"><button className="btn" onClick={() => downloadCsv(`${area.name} indicators`, data())}><Download size={16} />Download CSV</button></div>
        </div>
        <div className="toolbar">
          <label>Topic
            <select value={topic} onChange={(e) => setTopic(e.target.value)}>
              <option value="all">All topics</option>
              {Object.entries(TOPIC).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label><Search size={16} /><input type="search" placeholder="Filter indicators" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter indicators" /></label>
        </div>
        <div className="table-scroll" style={{ maxHeight: "calc(100vh - 290px)", minHeight: 360 }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>Indicator</th><th className="num">Year</th>
                {series.map((s) => <th key={s.id} className="num"><i className={`dot ${s.role === "ref" ? "" : s.role}`} style={s.role === "ref" ? { background: "var(--ref)" } : undefined} /> {s.name}</th>)}
                <th className="num">Change</th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g) => [
                <tr key={g} className="group"><th colSpan={series.length + 3}>{TOPIC[g]}</th></tr>,
                ...inds.filter((i) => i.screen === g).map((i) => {
                  const y = yearOf(i);
                  const v = site.value(i.id, area.id, y);
                  const chg = changeOf(i, y, v);
                  return (
                    <tr key={i.id}>
                      <td>{i.label} <Chip method={methodOf(site, i.id, area, y)} survey={i.type === "survey"} />{i.note && <small>{i.note}</small>}</td>
                      <td className="num">{i.period ?? y}</td>
                      {series.map((s) => <td key={s.id} className="num" style={s.role === "sel" ? { fontWeight: 700 } : s.role === "cmp" ? { color: "var(--cmp-text)", fontWeight: 600 } : undefined}>{fmtInd(i, site.value(i.id, s.id, y))}</td>)}
                      <td className="num">{chg ?? "–"}</td>
                    </tr>
                  );
                }),
              ])}
            </tbody>
          </table>
        </div>
        <p className="src">Sources: ABS 2021 Census (General Community Profile, Time Series Profile, Working Population Profile), ABS 2011 and 2016 Census TableBuilder, ABS estimated resident population, ABS SEIFA 2021, QGSO population projections 2025 edition, TMR Queensland Household Travel Survey 2023–26. Help → Methods and sources explains each method.</p>
      </section>
    </div>
  );
}
