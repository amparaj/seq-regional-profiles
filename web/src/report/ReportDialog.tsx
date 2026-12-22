// "PDF report" in the top bar: choose a preset or the sections (in order), the page orientation, then build and download the PDF of
// the area (and the compared area, if any). The PDF code loads only on Download.

import { FileDown, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useApp } from "../state";
import { PRESETS, SECTIONS } from "./sections";

export default function ReportDialog() {
  const app = useApp();
  const { area, cmp, setReport } = app;
  const [chosen, setChosen] = useState<string[]>(PRESETS[0].sections);
  const [orientation, setOrientation] = useState<"portrait" | "landscape">("portrait");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) setReport(false); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [busy, setReport]);
  const preset = PRESETS.find((p) => p.sections.length === chosen.length && p.sections.every((s) => chosen.includes(s)))?.id ?? null;
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : SECTIONS.map((s) => s.id).filter((s) => s === id || c.includes(s))));
  const make = async () => {
    setBusy(true); setFailed(null);
    try {
      const { buildReport } = await import("./pdf");
      const url = `${location.origin}${location.pathname}#overview/${area.id}${cmp ? `?vs=${cmp.id}` : ""}`;
      const blob = await buildReport({ site: app.site, area, cmp, sections: chosen, orientation, url });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${area.name}${cmp ? ` vs ${cmp.name}` : ""} community profile.pdf`.replace(/[^\w .-]+/g, "");
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      setReport(false);
    } catch (e) {
      console.error(e);
      setFailed(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };
  const pages = 1 + chosen.length + (chosen.includes("indicators") ? 1 : 0);
  return (
    <>
      <div className="scrim" onClick={() => !busy && setReport(false)} />
      <div className="modal" role="dialog" aria-modal="true" aria-label="PDF report">
        <div style={{ display: "flex", alignItems: "flex-start", gap: 12 }}>
          <div><h2>PDF report</h2><p className="sub">{area.name}{cmp ? <> compared with <b style={{ color: "var(--cmp-text)" }}>{cmp.name}</b></> : null}, on A4.</p></div>
          <button className="more-btn" style={{ marginLeft: "auto" }} onClick={() => setReport(false)} aria-label="Close" disabled={busy}><X size={18} /></button>
        </div>
        <p className="group-label">Start from</p>
        <div className="presets">
          {PRESETS.map((p) => <button key={p.id} className="preset" aria-pressed={preset === p.id} onClick={() => setChosen(p.sections)} disabled={busy}><b>{p.label}</b><span>{p.detail}</span></button>)}
        </div>
        <p className="group-label">Sections <span style={{ fontWeight: 400 }}>(after the cover, in this order)</span></p>
        <div className="sections">
          {SECTIONS.map((s) => (
            <label key={s.id} title={s.detail}><input type="checkbox" checked={chosen.includes(s.id)} onChange={() => toggle(s.id)} disabled={busy} />{s.label}</label>
          ))}
        </div>
        <p className="group-label">Pages</p>
        <div className="seg" role="group" aria-label="Orientation">
          <button aria-pressed={orientation === "portrait"} onClick={() => setOrientation("portrait")}>Portrait</button>
          <button aria-pressed={orientation === "landscape"} onClick={() => setOrientation("landscape")}>Landscape</button>
        </div>
        <div className="modal-foot">
          <p className="size">{failed ? <span className="err" role="alert">The report couldn't be built: {failed}</span> : `A4 ${orientation}, about ${pages} pages`}</p>
          <button className="btn-line" onClick={() => setReport(false)} disabled={busy}>Cancel</button>
          <button className="btn" onClick={make} disabled={busy || !chosen.length}><FileDown size={16} />{busy ? "Building…" : "Download PDF"}</button>
        </div>
      </div>
    </>
  );
}
