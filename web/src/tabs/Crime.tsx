// Crime: a placeholder until Queensland Police Service offence data can be loaded again. QPS's open-data files (offence numbers
// and rates by council and police division, and the division boundaries) on data.qld.gov.au point to a store that now refuses
// access, so the pipeline has nothing to read. Replace this screen with cards once a source is back.

import { ShieldAlert } from "lucide-react";
import { useApp } from "../state";

export default function Crime() {
  const { area } = useApp();
  return (
    <div className="tab">
      <section className="pn soon" aria-label="Crime: coming soon">
        <ShieldAlert className="soon-icon" size={40} strokeWidth={1.8} aria-hidden="true" />
        <p className="soon-tag">Coming soon</p>
        <h3>Crime statistics for {area.name}</h3>
        <p className="pn-note">
          This topic will show reported offences from the Queensland Police Service: offence numbers and rates per 100,000 people,
          by type of offence, and how they have changed over time, compared with the region and Queensland.
        </p>
        <p className="pn-note">
          The Queensland Police Service's open data files are not available for download at the moment. This page will be filled
          in when they are back.
        </p>
      </section>
    </div>
  );
}
