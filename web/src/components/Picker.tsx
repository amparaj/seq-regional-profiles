// The area picker: search, filter by kind, browse. Every row in the area picker also has a Compare action. The compare picker
// suggests areas of the same kind first, then the larger areas around the selected one (its council, sub-region, the region,
// Greater Brisbane, Queensland).

import { Search, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { TYPE_LABEL, type Area, type AreaType } from "../data";
import { useApp } from "../state";

const KINDS: { id: string; label: string; types: AreaType[] }[] = [
  { id: "all", label: "All", types: ["region", "subregion", "lga", "sa2", "sal", "gccsa", "ste"] },
  { id: "region", label: "Region and sub-regions", types: ["region", "subregion"] },
  { id: "lga", label: "Councils", types: ["lga"] },
  { id: "sal", label: "Suburbs", types: ["sal"] },
  { id: "sa2", label: "SA2s", types: ["sa2"] },
  { id: "wider", label: "Queensland and Greater Brisbane", types: ["ste", "gccsa"] },
];
const GROUP: Record<AreaType, string> = { region: "Region", subregion: "Sub-regions", lga: "Councils", sal: "Suburbs and localities", sa2: "SA2s", gccsa: "Wider areas", ste: "Wider areas" };
const ORDER: AreaType[] = ["region", "subregion", "lga", "sal", "sa2", "gccsa", "ste"];

export default function Picker() {
  const { site, area, cmp, picker, setPicker, go } = useApp();
  const mode = picker!;
  const [q, setQ] = useState("");
  const [kind, setKind] = useState(mode === "compare" ? "all" : "all");
  const [cur, setCur] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); }, []);

  const suggestions = useMemo(() => {
    if (mode !== "compare") return [];
    const out: Area[] = [];
    const add = (id: string | null | undefined) => { const a = id ? site.area.get(id) : undefined; if (a && a.id !== area.id && !out.includes(a)) out.push(a); };
    add(area.parent); add(area.subregion); add(site.regionId); add("gccsa:3GBRI"); add("ste:3");
    return out;
  }, [mode, site, area]);

  const rows = useMemo(() => {
    const types = KINDS.find((k) => k.id === kind)!.types;
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    let list = site.meta.areas.filter((a) => types.includes(a.type) && words.every((w) => a.name.toLowerCase().includes(w) || a.code.toLowerCase() === w));
    if (!words.length && kind === "all") list = list.filter((a) => a.type !== "sal" && a.type !== "sa2");
    const rank = (a: Area) => (mode === "compare" && a.type === area.type ? -1 : ORDER.indexOf(a.type));
    list.sort((a, b) => rank(a) - rank(b) || (words.length ? Number(!b.name.toLowerCase().startsWith(words[0])) - Number(!a.name.toLowerCase().startsWith(words[0])) : 0) || a.name.localeCompare(b.name));
    return list.slice(0, 300);
  }, [site, q, kind, mode, area]);

  const flat = [...(q ? [] : suggestions), ...rows.filter((r) => q || !suggestions.includes(r))];
  const pick = (a: Area, asCompare = mode === "compare") => {
    setPicker(null);
    if (asCompare) go({ set: { vs: a.id === area.id ? null : a.id } });
    else go({ area: a.id, set: { vs: cmp && cmp.id === a.id ? null : cmp?.id ?? null } });
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "Escape") setPicker(null);
    else if (e.key === "ArrowDown") { e.preventDefault(); setCur((c) => Math.min(flat.length - 1, c + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setCur((c) => Math.max(0, c - 1)); }
    else if (e.key === "Enter" && flat[cur]) pick(flat[cur]);
  };
  useEffect(() => { setCur(0); }, [q, kind]);
  useEffect(() => { document.getElementById(`pick-${cur}`)?.scrollIntoView({ block: "nearest" }); }, [cur]);

  let i = -1;
  const row = (a: Area) => {
    i += 1;
    const n = i;
    return (
      <li key={`${a.id}-${n}`} id={`pick-${n}`} role="option" aria-selected={n === cur} aria-current={a.id === (mode === "compare" ? cmp?.id : area.id) ? "true" : undefined}
          onClick={() => pick(a)} onMouseEnter={() => setCur(n)}>
        <span className="name">{a.name}</span>
        <span className="kind">{TYPE_LABEL[a.type]}{a.parent && site.area.get(a.parent) ? `, ${site.area.get(a.parent)!.name}` : ""}</span>
        {mode === "area" && a.id !== area.id && <button className="act" onClick={(e) => { e.stopPropagation(); pick(a, true); }}>Compare</button>}
      </li>
    );
  };
  const groups: [string, Area[]][] = [];
  for (const a of rows.filter((r) => q || !suggestions.includes(r))) {
    const g = mode === "compare" && a.type === area.type && !q ? `More ${GROUP[a.type].toLowerCase()}` : GROUP[a.type];
    const last = groups.at(-1);
    if (last && last[0] === g) last[1].push(a); else groups.push([g, [a]]);
  }

  return (
    <>
      <div className="scrim" onClick={() => setPicker(null)} />
      <div className="popover" role="dialog" aria-label={mode === "compare" ? "Choose an area to compare with" : "Choose an area"}>
        <div className="head">
          <div className="ttl">{mode === "compare" ? <><i className="dot cmp" />Compare {area.name} with…</> : <><i className="dot sel" />Choose an area</>}
            <button className="more-btn" style={{ marginLeft: "auto" }} onClick={() => setPicker(null)} aria-label="Close"><X size={18} /></button>
          </div>
          <div className="q"><Search size={18} className="muted" />
            <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} placeholder="Council, suburb, SA2 or sub-region" aria-label="Search areas" role="combobox" aria-expanded="true" aria-controls="pick-list" />
          </div>
          <div className="kinds">{KINDS.map((k) => <button key={k.id} aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>{k.label}</button>)}</div>
        </div>
        <ul className="results" id="pick-list" role="listbox">
          {!q && suggestions.length > 0 && <><li className="group">Around {area.name}</li>{suggestions.map(row)}</>}
          {groups.map(([g, list]) => [<li key={`g-${g}`} className="group">{g}</li>, ...list.map(row)])}
          {!flat.length && <li className="none">No area matches “{q}”.</li>}
        </ul>
        <div className="foot">{!q && kind === "all" ? "Type to search 979 suburbs and 349 SA2s, or pick a kind above. " : ""}↑ ↓ to move, Enter to choose, Esc to close.</div>
      </div>
    </>
  );
}
