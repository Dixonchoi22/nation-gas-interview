"""Split each section's FEED budget, planned value, earned value and actual cost into cost types (FICTIONAL).

Reads data/data.json and writes data/cost_breakdown.json. The parts add up exactly to each section's
totals, so the breakdown matches the headline numbers. Cost efficiency etc. are still calculated in
JavaScript, from these base figures.

Cost types are the usual FEED-stage spend. Where each section's overspend (actual - earned) and
schedule gap (planned - earned) sit is set per section so the story is consistent, for example
Section A's overspend is mainly extra ecology surveys and design rework near protected sites.
"""
import json
from pathlib import Path

HERE = Path(__file__).parent
d = json.loads((HERE / "data.json").read_text())

TYPES = [  # id, label, share of budget
    ("design", "Engineering design (design company)", 0.40),
    ("surveys", "Surveys (ecology, ground, archaeology)", 0.22),
    ("env", "Environmental assessment", 0.10),
    ("land", "Land referencing and access", 0.10),
    ("consult", "Public consultation", 0.06),
    ("pm", "Project management and controls", 0.08),
    ("digital", "Digital, data and GIS", 0.04),
]
# where the overspend (actual - earned) sits, per section
COST_W = {
    "S1": {"surveys": 0.45, "design": 0.30, "env": 0.20, "pm": 0.05},
    "S2": {"design": 0.40, "pm": 0.30, "surveys": 0.30},
    "S3": {"env": 0.40, "surveys": 0.35, "design": 0.25},
    "S4": {"land": 0.50, "surveys": 0.30, "pm": 0.20},
    "S5": {"design": 0.50, "pm": 0.50},
    "S6": {"design": 0.60, "surveys": 0.40},
}
# where the schedule gap (planned - earned) sits, per section
SCHED_W = {
    "S1": {"surveys": 0.50, "design": 0.50},
    "S2": {"design": 0.60, "consult": 0.40},
    "S3": {"env": 0.50, "consult": 0.50},
    "S4": {"surveys": 0.60, "land": 0.40},
    "S5": {"design": 0.50, "surveys": 0.50},
    "S6": {"design": 1.00},
}
WHY = {
    "S1": "Extra ecology surveys and design rework near protected coastal sites.",
    "S2": "Close to plan.",
    "S3": "More environmental assessment and surveys for the estuary crossing.",
    "S4": "Landowners refusing access: land team costs up, surveys behind.",
    "S5": "Close to plan.",
    "S6": "Close to plan.",
}

actual_months = d["meta"]["months"][: d["meta"]["months"].index(d["meta"]["actuals_to"]) + 1]


def split(total, weights_by_type):
    """Split total by weights, rounded to 0.1, remainder on the largest part."""
    parts = {k: round(total * w, 1) for k, w in weights_by_type.items()}
    big = max(parts, key=lambda k: abs(parts[k]))
    parts[big] = round(parts[big] + total - sum(parts.values()), 1)
    return parts


out = {"note": "FICTIONAL cost breakdown. Parts add up to each section's totals.",
       "types": [{"id": t, "label": l} for t, l, _ in TYPES], "sections": {}}
for s in d["sections"]:
    rows = [r for r in d["monthly_cost"] if r["section_id"] == s["id"]]
    pv = sum(r["planned_gbpk"] for r in rows if r["month"] in actual_months)
    ev = sum(r["earned_gbpk"] or 0 for r in rows)
    ac = sum(r["actual_gbpk"] or 0 for r in rows)
    share = {t: w for t, _, w in TYPES}
    bud = split(s["allowance_gbpk"], share)
    pvp = split(pv, share)
    gap = split(pv - ev, SCHED_W[s["id"]])
    evp = {t: round(pvp[t] - gap.get(t, 0), 1) for t in share}
    evp[max(evp, key=evp.get)] += round(ev - sum(evp.values()), 1)
    over = split(ac - ev, COST_W[s["id"]])
    acp = {t: round(evp[t] + over.get(t, 0), 1) for t in share}
    acp[max(acp, key=acp.get)] += round(ac - sum(acp.values()), 1)
    out["sections"][s["id"]] = {
        "why": WHY[s["id"]],
        "rows": [{"type": t, "budget": bud[t], "pv": round(pvp[t], 1), "ev": round(evp[t], 1), "ac": round(acp[t], 1)} for t in share],
    }
    print(s["id"], "check", round(sum(acp.values()) - ac, 3), round(sum(evp.values()) - ev, 3))

(HERE / "cost_breakdown.json").write_text(json.dumps(out, indent=1))
print("wrote cost_breakdown.json")
