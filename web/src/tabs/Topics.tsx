// The topic tabs (People, Housing, Economy, Transport): a strip of sub-tabs, then each page's grid: one lead card on the left
// at full height and two stacked on the right, each card a switch between related views.

import { Panel } from "../components/ui";
import { SUBS, useApp, type App } from "../state";
import { growthCard, pyramidCard, shareCard, trendCard } from "./cards";

function SubTabs({ tab }: { tab: string }) {
  const { sub, go } = useApp();
  const subs = SUBS[tab];
  const cur = sub || subs[0].id;
  return (
    <div className="subtabs" role="tablist" aria-label="Pages">
      {subs.map((s) => <button key={s.id} role="tab" aria-selected={s.id === cur} onClick={() => go({ set: { sub: s.id === subs[0].id ? null : s.id } })}>{s.label}</button>)}
    </div>
  );
}

function Caveats({ app, notes }: { app: App; notes: (string | false | null | undefined)[] }) {
  const shown = notes.filter((n): n is string => !!n);
  if (!shown.length) return null;
  void app;
  return <div className="caveats">{shown.map((n) => <p key={n} className="caveat">{n}</p>)}</div>;
}

function Lead({ cards }: { cards: [ReturnType<typeof trendCard>[], ReturnType<typeof trendCard>[], ReturnType<typeof trendCard>[]] }) {
  return (
    <div className="g lead">
      <Panel cards={cards[0]} />
      <Panel cards={cards[1]} />
      <Panel cards={cards[2]} />
    </div>
  );
}

const sal = (app: App) => app.area.type === "sal" || app.cmp?.type === "sal";
const custom = (app: App) => app.area.type === "region" || app.area.type === "subregion" || app.area.partial;

export function People() {
  const app = useApp();
  const sub = app.sub || "age";
  return (
    <div className="tab">
      <SubTabs tab="people" />
      <Caveats app={app} notes={[sal(app) && app.year !== 2021 && "ABS publishes suburb figures for 2021 only (no time series for suburbs), so suburbs show 2021."]} />
      {sub === "age" && <Lead cards={[[pyramidCard(app)], [growthCard(app), trendCard(app, "median_age", { label: "Median age" })], [shareCard(app, "age", { label: "Age groups" }), trendCard(app, "seniors_share", { label: "65 and over" }), trendCard(app, "children_share", { label: "Children" })]]} />}
      {sub === "households" && <Lead cards={[[shareCard(app, "household_type", { label: "Types" }), shareCard(app, "household_size", { label: "Size" })], [trendCard(app, "households", { label: "Households" }), trendCard(app, "household_size", { label: "Average size" })], [trendCard(app, "lone_person_share", { label: "Living alone" }), trendCard(app, "family_household_share", { label: "Families" })]]} />}
      {sub === "diversity" && <Lead cards={[[trendCard(app, "born_overseas_share", { label: "Born overseas" }), trendCard(app, "other_language_share", { label: "Other language" })], [trendCard(app, "indigenous_share", { label: "First Nations" })], [trendCard(app, "moved_5yr_share", { label: "Moved house" })]]} />}
    </div>
  );
}

export function Housing() {
  const app = useApp();
  const sub = app.sub || "supply";
  return (
    <div className="tab">
      <SubTabs tab="housing" />
      <Caveats app={app} notes={[
        sub === "supply" && "ABS changed how some dwellings were coded between 2011 and 2016, so part of the shift between townhouses and flats in some areas is a coding change, not new building.",
        sub === "cost" && custom(app) && "Medians for sub-regions, the region and urban Toowoomba are estimated from ABS's grouped counts (marked Estimate); ABS publishes them for councils, SA2s and suburbs.",
        sub === "cost" && "Dollar figures are in each Census year's dollars, not adjusted for inflation.",
      ]} />
      {sub === "supply" && <Lead cards={[[shareCard(app, "dwelling_type", { label: "Type of dwelling" }), shareCard(app, "bedrooms", { label: "Bedrooms" })], [trendCard(app, "households", { label: "Households" }), trendCard(app, "unoccupied_share", { label: "Unoccupied" }), trendCard(app, "dwellings", { label: "Dwellings" })], [trendCard(app, "apartment_share", { label: "Apartments" }), trendCard(app, "townhouse_share", { label: "Townhouses" }), trendCard(app, "separate_house_share", { label: "Houses" })]]} />}
      {sub === "cost" && <Lead cards={[[trendCard(app, "median_rent", { label: "Rent" }), trendCard(app, "median_mortgage", { label: "Mortgage" })], [trendCard(app, "rent_to_income", { label: "Rent to income" })], [trendCard(app, "median_household_income", { label: "Household income" })]]} />}
      {sub === "tenure" && <Lead cards={[[shareCard(app, "tenure", { label: "Tenure" })], [trendCard(app, "renting_share", { label: "Renting" }), trendCard(app, "mortgage_share", { label: "Mortgage" }), trendCard(app, "owned_outright_share", { label: "Owned outright" })], [trendCard(app, "social_housing_share", { label: "Social housing" })]]} />}
    </div>
  );
}

export function Economy() {
  const app = useApp();
  const sub = app.sub || "jobs";
  const noJobs = app.area.type === "sal";
  return (
    <div className="tab">
      <SubTabs tab="economy" />
      <Caveats app={app} notes={[
        (sub === "jobs" || sub === "industries") && noJobs && "ABS counts jobs by place of work for councils and SA2s, not suburbs: jobs charts are empty for suburbs. Choose the suburb's SA2 or council to see them.",
        (sub === "jobs" || sub === "industries") && "Jobs located here are people counted where they work on Census day (2011 and 2016 for councils and larger areas only). Employed residents are people who live here and work anywhere.",
        sub === "advantage" && custom(app) && "SEIFA scores can't be added up, so ABS's scores are shown for councils, SA2s and suburbs only.",
      ]} />
      {sub === "jobs" && <Lead cards={[[shareCard(app, "jobs_industry", { label: "Jobs by industry", title: "Jobs located here, by industry", sort: true, withRefs: false }), shareCard(app, "resident_industry", { label: "Residents' industries", title: "What employed residents do, by industry", sort: true })], [trendCard(app, "employed", { label: "Employed residents" }), trendCard(app, "unemployment_rate", { label: "Unemployment" })], [trendCard(app, "participation_rate", { label: "Participation" }), trendCard(app, "full_time_share", { label: "Full time" })]]} />}
      {sub === "industries" && (
        <div className="g two">
          <Panel cards={[shareCard(app, "jobs_industry", { title: "Jobs located here, by industry", sort: true }), shareCard(app, "jobs_occupation", { title: "Jobs located here, by occupation", label: "By occupation", sort: true })]} />
          <Panel cards={[shareCard(app, "resident_industry", { title: "Employed residents, by industry", sort: true }), shareCard(app, "resident_occupation", { title: "Employed residents, by occupation", label: "By occupation", sort: true })]} />
        </div>
      )}
      {sub === "workforce" && <Lead cards={[[shareCard(app, "qualification", { label: "Qualifications" }), shareCard(app, "labour_force_status", { label: "Labour force" })], [trendCard(app, "bachelor_share", { label: "Bachelor+" }), trendCard(app, "vocational_share", { label: "Vocational" }), trendCard(app, "year12_share", { label: "Year 12" })], [trendCard(app, "labour_force", { label: "Labour force" }), trendCard(app, "participation_rate", { label: "Participation" })]]} />}
      {sub === "income" && <Lead cards={[[shareCard(app, "household_income", { label: "Household income" })], [trendCard(app, "median_household_income", { label: "Household" }), trendCard(app, "median_personal_income", { label: "Personal" }), trendCard(app, "median_family_income", { label: "Family" })], [trendCard(app, "low_income_household_share", { label: "Under $650" }), trendCard(app, "high_income_household_share", { label: "$3,000+" })]]} />}
      {sub === "advantage" && <Lead cards={[[trendCard(app, "irsd_score", { label: "IRSD", title: "Index of Relative Socio-economic Disadvantage (IRSD), 2021" }), trendCard(app, "irsad_score", { label: "IRSAD", title: "Index of Relative Socio-economic Advantage and Disadvantage (IRSAD), 2021" })], [trendCard(app, "irsd_decile", { label: "Decile", title: "IRSD decile in Australia, 2021" })], [trendCard(app, "median_household_income", { label: "Household income" })]]} />}
    </div>
  );
}

export function Transport() {
  const app = useApp();
  const sub = app.sub || "travel";
  return (
    <div className="tab">
      <SubTabs tab="transport" />
      <Caveats app={app} notes={[sub === "travel" && "Census day 2021 (10 August) fell during COVID-19 lockdowns in parts of Australia; working at home was unusually high and public transport unusually low."]} />
      {sub === "travel" && <Lead cards={[[shareCard(app, "commute_mode", { label: "Method of travel", title: "How employed residents got to work", note: "Share of all employed residents, including those who worked at home or did not go to work on Census day." })], [trendCard(app, "public_transport_share", { label: "Public transport" }), trendCard(app, "car_driver_share", { label: "Drove" })], [trendCard(app, "worked_home_share", { label: "Worked at home" }), trendCard(app, "active_share", { label: "Walked or cycled" })]]} />}
      {sub === "cars" && <Lead cards={[[shareCard(app, "vehicles", { label: "Cars", title: "Cars per household" })], [trendCard(app, "no_car_share", { label: "No car" })], [trendCard(app, "car_driver_share", { label: "Drove to work" })]]} />}
    </div>
  );
}
