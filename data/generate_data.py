"""Generate fictional demo data for the New Molecules Digital Control Room.

ALL DATA IS FICTIONAL. Names, numbers, routes and partners are invented
for an interview demo and do not represent National Gas or any real project.

Run:  python data/generate_data.py   (writes data/data.json)
A fixed seed keeps the output reproducible.
"""
import json
import random
from datetime import date, timedelta
from pathlib import Path

SEED = 2026
rng = random.Random(SEED)

DATA_DATE = date(2026, 11, 30)
MONTHS = [f"{y}-{m:02d}" for y, m in
          [(2026, m) for m in range(4, 13)] + [(2027, m) for m in range(1, 4)]]
ACTUAL_MONTHS = 8  # Apr..Nov 2026

# ---------------------------------------------------------------- sections
# Rough anchors only. Routes are illustrative, NOT real alignments.
TEES = (54.58, -1.20)
NYORKS = (54.10, -0.95)
HUMBER = (53.62, -0.25)
LINCS = (53.30, -0.40)
EMIDS = (53.00, -1.10)


def wiggle_line(a, b, n=7, amp=0.06):
    pts = []
    for i in range(n):
        t = i / (n - 1)
        lat = a[0] + (b[0] - a[0]) * t
        lng = a[1] + (b[1] - a[1]) * t
        if 0 < i < n - 1:
            lat += rng.uniform(-amp, amp)
            lng += rng.uniform(-amp, amp)
        pts.append([round(lng, 4), round(lat, 4)])  # GeoJSON order
    return pts


SECTIONS = [
    dict(id="S1", name="Section A – Northern Mainline (fictional)", type="Repurposed",
         region="Teesside", stage="FEED", allowance_gbpk=4200, design_partner="A",
         line=(TEES, NYORKS), cpi=0.85, spi=0.97),
    dict(id="S2", name="Section B – Moors Link (fictional)", type="New build",
         region="North Yorkshire", stage="FEED", allowance_gbpk=3600, design_partner="A",
         line=(NYORKS, HUMBER), cpi=1.02, spi=0.99),
    dict(id="S3", name="Section C – Estuary Crossing (fictional)", type="Repurposed",
         region="Humber", stage="FEED", allowance_gbpk=5100, design_partner="B",
         line=(HUMBER, LINCS), cpi=0.86, spi=0.96),
    dict(id="S4", name="Section D – Southern Mainline (fictional)", type="New build",
         region="Lincolnshire", stage="FEED", allowance_gbpk=3900, design_partner="B",
         line=(LINCS, EMIDS), cpi=0.98, spi=0.80),
    dict(id="S5", name="Section E – Industrial Spur (fictional)", type="Spur",
         region="East Midlands", stage="FEED", allowance_gbpk=1500, design_partner="A",
         line=(EMIDS, (52.88, -1.45)), cpi=1.01, spi=0.93),
    dict(id="S6", name="Section F – CO2 Corridor Study (fictional)", type="CO2 study",
         region="Scotland", stage="FEED", allowance_gbpk=900, design_partner="B",
         point=(56.20, -3.30), cpi=0.99, spi=1.02),
]

LAND = ["Granted", "Pending", "Refused"]
sections_out = []
for s in SECTIONS:
    rec = {k: s[k] for k in ["id", "name", "type", "region", "stage", "allowance_gbpk", "design_partner"]}
    if "line" in s:
        coords = wiggle_line(*s["line"], n=7 if s["type"] != "Spur" else 4)
        rec["geometry"] = {"type": "LineString", "coordinates": coords}
        weights = {"S1": [6, 3, 1], "S4": [3, 4, 3], "S3": [5, 3, 1]}.get(s["id"], [8, 2, 0])
        rec["land_access_segments"] = [rng.choices(LAND, weights)[0] for _ in range(len(coords) - 1)]
    else:
        rec["geometry"] = {"type": "Point", "coordinates": [s["point"][1], s["point"][0]]}
        rec["land_access_segments"] = []
    segs = rec["land_access_segments"]
    rec["land_access"] = ("Refused" if "Refused" in segs else "Pending" if "Pending" in segs
                          else "Granted" if segs else "N/A")
    sections_out.append(rec)

# ---------------------------------------------------------------- monthly cost
S_CURVE = [0.04, 0.06, 0.07, 0.08, 0.09, 0.10, 0.10, 0.10, 0.10, 0.09, 0.09, 0.08]
monthly_cost = []
for s in SECTIONS:
    alw = s["allowance_gbpk"]
    pv = [alw * w for w in S_CURVE]
    noise = [rng.uniform(0.9, 1.1) for _ in range(ACTUAL_MONTHS)]
    ev_raw = [pv[i] * noise[i] for i in range(ACTUAL_MONTHS)]
    ev_scale = s["spi"] * sum(pv[:ACTUAL_MONTHS]) / sum(ev_raw)
    ev = [x * ev_scale for x in ev_raw]
    ac_raw = [ev[i] * rng.uniform(0.9, 1.1) for i in range(ACTUAL_MONTHS)]
    ac_scale = (sum(ev) / s["cpi"]) / sum(ac_raw)
    ac = [x * ac_scale for x in ac_raw]
    for i, m in enumerate(MONTHS):
        monthly_cost.append(dict(
            section_id=s["id"], month=m, planned_gbpk=round(pv[i], 1),
            earned_gbpk=round(ev[i], 1) if i < ACTUAL_MONTHS else None,
            actual_gbpk=round(ac[i], 1) if i < ACTUAL_MONTHS else None))

# ---------------------------------------------------------------- milestones
MS_NAMES = ["Route options report", "Environmental surveys complete", "Preferred route selected",
            "Statutory consultation start", "Statutory consultation close", "Design freeze",
            "Consent application submitted"]
MS_OFFSETS = [20, 110, 170, 250, 330, 450, 560]  # days from 1 Apr 2026
SLIP_BIAS = {"S1": 14, "S2": 2, "S3": 20, "S4": 38, "S5": 8, "S6": 0}
start = date(2026, 4, 1)
milestones = []
mid = 1
for s in SECTIONS:
    names = MS_NAMES[:3] if s["id"] in ("S5", "S6") else MS_NAMES  # S5, S6 started FEED later: only early milestones this year
    shift = {"S3": -40, "S5": 60, "S6": 80}.get(s["id"], 0)
    for j, nm in enumerate(names):
        base = start + timedelta(days=MS_OFFSETS[j] + shift + rng.randint(-10, 10))
        growth = 1 + j * 0.2
        slip = max(0, int(SLIP_BIAS[s["id"]] * growth + rng.randint(-8, 12))) if SLIP_BIAS[s["id"]] else max(0, rng.randint(-5, 4))
        fc = base + timedelta(days=slip)
        actual = fc if fc <= DATA_DATE else None
        if actual:
            status = "Complete"
        elif slip >= 30:
            status = "Late"
        elif slip > 0:
            status = "At risk"
        else:
            status = "On track"
        milestones.append(dict(id=f"M{mid:02d}", section_id=s["id"], name=nm,
                               baseline_date=base.isoformat(), forecast_date=fc.isoformat(),
                               actual_date=actual.isoformat() if actual else None,
                               slip_days=slip, status=status))
        mid += 1

# ---------------------------------------------------------------- deliverables
DELIV = ["Route corridor drawings", "Pipe material specification", "Environmental baseline report",
         "Hydraulic model", "Crossing method statement", "Land referencing schedule",
         "Above-ground installation layout", "Consultation materials pack", "Cost estimate (Class 4)",
         "Hazard identification report", "Geotechnical desk study", "Tie-in concept design"]
deliverables = []
did = 1
for s in SECTIONS:
    n = 7 if s["type"] not in ("CO2 study", "Spur") else 4
    for nm in rng.sample(DELIV, n):
        partner = s["design_partner"]
        due = date(2026, 5, 1) + timedelta(days=rng.randint(0, 200))
        late_p = 0.45 if partner == "B" else 0.2
        if due > DATA_DATE:
            continue
        submitted = due + timedelta(days=rng.randint(3, 35)) if rng.random() < late_p else due - timedelta(days=rng.randint(0, 7))
        if submitted > DATA_DATE:
            submitted = None
        if submitted is None:
            review, resub = "Not submitted", 0
        else:
            r = rng.random()
            acc_p = 0.45 if partner == "B" else 0.72
            if r < acc_p:
                review, resub = "Accepted", 0
            elif r < acc_p + 0.25:
                review, resub = "Comments", rng.randint(1, 2)
            else:
                review, resub = "Rejected", rng.randint(1, 3)
            if review == "Accepted" and rng.random() < (0.35 if partner == "B" else 0.1):
                resub = 1
        deliverables.append(dict(id=f"D{did:02d}", section_id=s["id"], partner=partner,
                                 deliverable=nm, due_date=due.isoformat(),
                                 submitted_date=submitted.isoformat() if submitted else None,
                                 review_status=review, resubmissions=resub))
        did += 1

# ---------------------------------------------------------------- risks
RISK_TEMPLATES = [
    ("Landowner access refused for surveys", "Land access"),
    ("Protected habitat on preferred route option", "Environmental"),
    ("Objections raised at statutory consultation", "Consent"),
    ("Hydrogen pipe material standard not final", "Design change"),
    ("Interface date with hydrogen producer slips", "Interface"),
    ("Outage window for tie-in not available", "Interface"),
    ("Long-lead valve supply constrained", "Supply chain"),
    ("Archaeology finds extend survey programme", "Environmental"),
    ("Local planning authority resource constraints", "Consent"),
    ("Design partner resource shortfall", "Supply chain"),
    ("Repurposing integrity results require pipe replacement", "Design change"),
    ("Estimate growth from crossing method change", "Cost"),
    ("Wintering bird survey season missed", "Environmental"),
    ("Compulsory acquisition powers challenged", "Land access"),
    ("Storage site interface requirements change", "Interface"),
    ("Inflation on survey contracts above allowance", "Cost"),
]
OWNERS = ["Project Manager", "Consents Lead", "Land Manager", "Engineering Manager",
          "Commercial Manager", "Interface Manager", "Environmental Lead"]
CAT_OWNER = {"Land access": "Land Manager", "Environmental": "Environmental Lead",
             "Consent": "Consents Lead", "Design change": "Engineering Manager",
             "Supply chain": "Commercial Manager", "Interface": "Interface Manager",
             "Cost": "Commercial Manager"}
risks = []
rid = 1
HOT = {"S1": 1, "S3": 1, "S4": 2}
for s in SECTIONS:
    n = 3 if s["type"] in ("CO2 study", "Spur") else 5
    for title, cat in rng.sample(RISK_TEMPLATES, n):
        p = min(5, rng.randint(1, 4) + (1 if rng.random() < 0.45 * HOT.get(s["id"], 0) else 0))
        i = min(5, rng.randint(2, 4) + (1 if rng.random() < 0.5 * HOT.get(s["id"], 0) else 0))
        status = rng.choices(["Open", "Mitigating", "Closed"], [5, 4, 1])[0]
        reviewed = DATA_DATE - timedelta(days=rng.choice([5, 12, 20, 33, 41, 58, 75, 96]))
        risks.append(dict(id=f"R{rid:02d}", section_id=s["id"], title=title, category=cat,
                          probability=p, impact=i, score=p * i,
                          cost_exposure_gbpk=int(round(i * rng.uniform(40, 120), -1)),
                          owner_role=CAT_OWNER.get(cat, rng.choice(OWNERS)), status=status,
                          last_reviewed=reviewed.isoformat()))
        rid += 1

# ---------------------------------------------------------------- changes
CHANGE_TITLES = ["Additional route option at river crossing", "Increase pipe wall thickness",
                 "Extra ecology survey season", "Relocate block valve site",
                 "Add consultation event", "Change crossing to trenchless method",
                 "Revised tie-in design for outage window", "Additional ground investigation",
                 "Scope transfer between sections", "Update hydraulic design for new producer"]
changes = []
cid = 1
for s in SECTIONS:
    n = 3 if s["id"] in ("S1", "S3", "S4") else 1
    for t in rng.sample(CHANGE_TITLES, n):
        raised = date(2026, 4, 15) + timedelta(days=rng.randint(0, 220))
        status = rng.choices(["Submitted", "Under assessment", "Approved", "Rejected"], [2, 3, 4, 1])[0]
        decision = raised + timedelta(days=rng.randint(12, 60)) if status in ("Approved", "Rejected") else None
        if decision and decision > DATA_DATE:
            decision, status = None, "Under assessment"
        changes.append(dict(id=f"C{cid:02d}", section_id=s["id"], title=t,
                            date_raised=raised.isoformat(), status=status,
                            cost_impact_gbpk=int(round(rng.uniform(30, 420), -1)),
                            schedule_impact_days=rng.choice([0, 0, 10, 14, 21, 30, 45]),
                            decision_date=decision.isoformat() if decision else None))
        cid += 1

# ---------------------------------------------------------------- interfaces
interfaces = [
    dict(id="I01", section_id="S1", counterparty_type="Hydrogen producer",
         description="Producer A (fictional) – entry connection near northern terminus",
         need_date="2027-06-30", status="At risk", lat=54.55, lng=-1.10),
    dict(id="I02", section_id="S1", counterparty_type="Other gas network",
         description="Network operator X (fictional) – shared corridor crossing",
         need_date="2027-03-31", status="In discussion", lat=54.30, lng=-1.05),
    dict(id="I03", section_id="S2", counterparty_type="Power station",
         description="Generator Y (fictional) – offtake study",
         need_date="2027-09-30", status="Agreed", lat=53.85, lng=-0.70),
    dict(id="I04", section_id="S3", counterparty_type="Storage",
         description="Storage operator Z (fictional) – salt cavern connection",
         need_date="2027-02-28", status="At risk", lat=53.70, lng=-0.05),
    dict(id="I05", section_id="S3", counterparty_type="Hydrogen producer",
         description="Producer B (fictional) – estuary hub entry point",
         need_date="2027-05-31", status="In discussion", lat=53.58, lng=-0.15),
    dict(id="I06", section_id="S4", counterparty_type="Other gas network",
         description="Distribution network W (fictional) – tie-in at southern end",
         need_date="2027-01-31", status="At risk", lat=53.05, lng=-1.00),
    dict(id="I07", section_id="S5", counterparty_type="Power station",
         description="Industrial cluster user (fictional) – spur offtake",
         need_date="2027-11-30", status="Agreed", lat=52.90, lng=-1.40),
    dict(id="I08", section_id="S6", counterparty_type="Storage",
         description="Offshore store operator (fictional) – CO2 export study",
         need_date="2028-03-31", status="In discussion", lat=56.25, lng=-3.10),
]

# ---------------------------------------------------------------- improvement pipeline
improvement_pipeline = [
    dict(id="P01", improvement="Automated monthly cost report from ERP extract", area="Cost", value=5, effort=2, hours_saved_per_month=40, status="In delivery"),
    dict(id="P02", improvement="Change request workflow with approvals", area="Change", value=4, effort=3, hours_saved_per_month=24, status="Backlog"),
    dict(id="P03", improvement="Risk register in a shared list", area="Risk", value=4, effort=1, hours_saved_per_month=16, status="Live"),
    dict(id="P04", improvement="Design deliverable tracker with partner", area="Design", value=5, effort=3, hours_saved_per_month=30, status="Discovery"),
    dict(id="P05", improvement="Consultation response tracker", area="Consents", value=3, effort=2, hours_saved_per_month=20, status="Backlog"),
    dict(id="P06", improvement="Board pack auto-generation", area="Reporting", value=5, effort=4, hours_saved_per_month=35, status="Discovery"),
    dict(id="P07", improvement="Data quality checks on cost codes and WBS", area="Data", value=4, effort=1, hours_saved_per_month=12, status="In delivery"),
    dict(id="P08", improvement="GIS layer for land access status", area="Land", value=4, effort=2, hours_saved_per_month=18, status="Idea"),
    dict(id="P09", improvement="Document control status from the CDE", area="Information", value=3, effort=3, hours_saved_per_month=14, status="Idea"),
    dict(id="P10", improvement="AI summary of monthly narratives", area="Reporting", value=3, effort=2, hours_saved_per_month=22, status="Discovery"),
]

# ---------------------------------------------------------------- data quality
data_quality = [
    dict(source="ERP cost extract", check="Cost lines missing WBS code", fail_rate_pct=11.8, area="Cost"),
    dict(source="ERP cost extract", check="Accruals without commitment reference", fail_rate_pct=6.4, area="Cost"),
    dict(source="Schedule (P6 export)", check="Milestones without baseline", fail_rate_pct=4.2, area="Schedule"),
    dict(source="Schedule (P6 export)", check="Activities with open ends", fail_rate_pct=8.9, area="Schedule"),
    dict(source="Risk register", check="Risks not reviewed in 60 days", fail_rate_pct=0.0, area="Risk"),
    dict(source="Risk register", check="Risks without cost exposure", fail_rate_pct=3.1, area="Risk"),
    dict(source="Design tracker", check="Deliverables without review status", fail_rate_pct=7.5, area="Design"),
    dict(source="GIS land register", check="Parcels without access status", fail_rate_pct=14.6, area="Land"),
]
# compute the risk review check from the generated data so it is consistent
stale = [r for r in risks if r["status"] != "Closed" and (DATA_DATE - date.fromisoformat(r["last_reviewed"])).days > 60]
live = [r for r in risks if r["status"] != "Closed"]
data_quality[4]["fail_rate_pct"] = round(100 * len(stale) / len(live), 1)

out = dict(
    meta=dict(title="New Molecules Digital Control Room – DEMO",
              disclaimer="DEMO – fictional projects and data. Not National Gas data.",
              data_date=DATA_DATE.isoformat(), currency="GBP thousands",
              months=MONTHS, actuals_to=MONTHS[ACTUAL_MONTHS - 1], seed=SEED),
    sections=sections_out, monthly_cost=monthly_cost, milestones=milestones,
    deliverables=deliverables, risks=risks, changes=changes, interfaces=interfaces,
    improvement_pipeline=improvement_pipeline, data_quality=data_quality,
)
path = Path(__file__).with_name("data.json")
path.write_text(json.dumps(out, indent=1, ensure_ascii=False))
print(f"wrote {path} – {len(sections_out)} sections, {len(milestones)} milestones, "
      f"{len(deliverables)} deliverables, {len(risks)} risks, {len(changes)} changes")
