// What can go in a PDF report, and the presets. Kept apart from pdf.tsx so the dialog can list the sections without loading the
// PDF code. The cover (the area, its key figures, how to read them and a QR code back to this view) always comes first.

export interface SectionDef { id: string; label: string; detail: string }

export const SECTIONS: SectionDef[] = [
  { id: "glance", label: "At a glance", detail: "Residents to 2046, household income over time, key measures by theme" },
  { id: "people", label: "People", detail: "Age and sex, age groups, households, diversity" },
  { id: "housing", label: "Housing", detail: "Dwellings, bedrooms, tenure, rents and mortgages" },
  { id: "economy", label: "Economy", detail: "Jobs located here, residents' work, income, advantage" },
  { id: "transport", label: "Transport", detail: "How people travel to work, cars per household, and daily travel from TMR's Household Travel Survey" },
  { id: "within", label: "Areas within", detail: "Every council (or, for a council, every SA2) inside the area" },
  { id: "indicators", label: "Every indicator", detail: "The full table, with the compared area and references" },
];

export interface Preset { id: string; label: string; detail: string; sections: string[] }

export const PRESETS: Preset[] = [
  { id: "brief", label: "Two-page brief", detail: "Key figures, then the main charts. For a council meeting or a grant application.", sections: ["glance"] },
  { id: "housing", label: "Housing", detail: "Growth, dwellings, tenure and costs, households and income.", sections: ["glance", "housing", "people"] },
  { id: "economy", label: "Economic development", detail: "Jobs and industries, workforce, income, how people get to work.", sections: ["glance", "economy", "transport"] },
  { id: "full", label: "Full profile", detail: "Every section and the indicator table.", sections: SECTIONS.map((s) => s.id) },
];
