// The masthead: the site's mark and name, the area search (press /), the PDF report as the one filled button, a Help menu
// (documentation and sources) and the theme.

import { BookOpen, FileDown, GitCompareArrows, HelpCircle, Laptop, Moon, Search, Sun } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useApp } from "../state";
import { cycleTheme, useTheme } from "../theme";

export default function Navbar() {
  const { area, setPicker, picker, setReport, go } = useApp();
  const { pref } = useTheme();
  const [help, setHelp] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));
      if (e.key === "/" && !typing && !e.ctrlKey && !e.metaKey) { e.preventDefault(); setPicker("area"); }
      if (e.key === "Escape") setHelp(false);
    };
    const off = (e: PointerEvent) => { if (help && box.current && !box.current.contains(e.target as Node)) setHelp(false); };
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", off);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("pointerdown", off); };
  }, [help, setPicker]);
  const themeName = pref === "system" ? "Auto" : pref === "light" ? "Light" : "Dark";
  const ThemeIcon = pref === "system" ? Laptop : pref === "light" ? Sun : Moon;
  return (
    <header className="nav">
      <a className="logo" href="#overview" aria-label="SEQ Community Profiles home">
        <svg viewBox="0 0 32 32" width="34" height="34" aria-hidden="true"><rect width="32" height="32" rx="9" fill="#fff" /><path d="M7 23V13M12.5 23V9M18 23v-7M23.5 23V11" stroke="#7a1733" strokeWidth="3.2" strokeLinecap="round" /></svg>
      </a>
      <span className="brand"><b>Community Profiles</b><small>South East Queensland<span className="draft" title="Not every number has been checked yet">beta</span></small></span>
      <button className="field-btn" aria-haspopup="dialog" aria-expanded={picker === "area"} aria-keyshortcuts="/" onClick={() => setPicker(picker === "area" ? null : "area")}>
        <Search size={18} /><span className="grow">Find a council, suburb or SA2 <span style={{ opacity: 0.6 }}><i className="sep" aria-hidden="true" />{area.name}</span></span><kbd className="kbd" aria-hidden="true">/</kbd>
      </button>
      <button className="btn-solid" onClick={() => setReport(true)}><FileDown size={18} /><span>Download profile</span></button>
      <div className="menu-wrap" ref={box}>
        <button className="btn-ghost" aria-haspopup="menu" aria-expanded={help} onClick={() => setHelp(!help)}><HelpCircle size={18} /><span>Help</span></button>
        {help && (
          <div className="menu" role="menu">
            <button role="menuitem" onClick={() => { setHelp(false); go({ set: { doc: "methods" } }); }}><BookOpen size={16} />Methods and sources</button>
            <button role="menuitem" onClick={() => { setHelp(false); setPicker("area"); }}><Search size={16} />Find an area (press /)</button>
            <button role="menuitem" onClick={() => { setHelp(false); setPicker("compare"); }}><GitCompareArrows size={16} />Compare two areas</button>
          </div>
        )}
      </div>
      <button className="btn-ghost icon-btn" onClick={cycleTheme} aria-label={`Theme: ${themeName}. Click to change`} title={`Theme: ${themeName}`}><ThemeIcon size={18} /></button>
    </header>
  );
}
