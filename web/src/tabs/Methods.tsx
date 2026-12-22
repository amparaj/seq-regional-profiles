// Methods and sources: METHODOLOGY.md, the QA results and the source list, as a full-page overlay with a button back to the data.

import { marked } from "marked";
import { X } from "lucide-react";
import { useEffect, useState } from "react";
import { methodologyUrl } from "../data";
import { updated } from "../format";
import { useApp } from "../state";

export default function Methods() {
  const { site, go } = useApp();
  const [html, setHtml] = useState("");
  useEffect(() => {
    fetch(methodologyUrl()).then((r) => r.text()).then((md) => setHtml(marked.parse(md) as string)).catch(() => setHtml("<p>The methodology couldn't be loaded.</p>"));
  }, []);
  const qa = site.meta.qa as { tsp_vs_gcp?: { indicator: string; ok: boolean }[]; medians?: { indicator: string; median_abs_pct_err: number; p90_abs_pct_err: number; areas: number }[] } | null;
  return (
    <div className="page" role="dialog" aria-label="Methods and sources">
      <button className="btn-line page-close" onClick={() => go({ set: { doc: null } })}><X size={16} />Back to the data</button>
      <article className="prose">
        <p className="muted">Data built {updated(site.meta.generated)}.</p>
        <div dangerouslySetInnerHTML={{ __html: html }} />
        {qa?.medians && (
          <>
            <h2>How close the estimated medians are</h2>
            <p>Medians for sub-regions, the region and urban Toowoomba are estimated from ABS's grouped counts. The same method, run for councils and SA2s where ABS publishes the median, lands this close:</p>
            <table><thead><tr><th>Median</th><th>Areas tested</th><th>Typical gap</th><th>9 in 10 within</th></tr></thead>
              <tbody>{qa.medians.map((m) => <tr key={m.indicator}><td>{site.indicator.get(m.indicator)?.label ?? m.indicator}</td><td>{m.areas}</td><td>{m.median_abs_pct_err.toFixed(1)}%</td><td>{m.p90_abs_pct_err.toFixed(1)}%</td></tr>)}</tbody>
            </table>
          </>
        )}
        {qa?.tsp_vs_gcp && <p>Time series against the 2021 profile: {qa.tsp_vs_gcp.filter((r) => r.ok).length} of {qa.tsp_vs_gcp.length} indicators agree.</p>}
        <h2>Sources</h2>
        <ul>{site.meta.sources.map((s) => <li key={s.name}><a href={s.url} target="_blank" rel="noopener">{s.name}</a> ({s.licence})</li>)}</ul>
      </article>
    </div>
  );
}
