"""Add a FICTIONAL land access status to each REAL land parcel (HM Land Registry INSPIRE).

Reads data/parcels_real.geojson (python data/fetch_parcels.py) and writes data/parcels_map.geojson,
the web layer. The parcel shapes are real; the access status is made up for the demo, following
each section's story (Section D has the most refusals). In a real project the status comes from
the land referencing system.
"""
import json
from pathlib import Path

import numpy as np

HERE = Path(__file__).parent
rng = np.random.default_rng(2026)
src = json.loads((HERE / "parcels_real.geojson").read_text())

# share of parcels in each status, per section (fictional)
MIX = {
    "S1": {"Granted": 0.55, "Pending": 0.33, "Refused": 0.03, "Unknown": 0.09},
    "S2": {"Granted": 0.72, "Pending": 0.18, "Refused": 0.02, "Unknown": 0.08},
    "S3": {"Granted": 0.60, "Pending": 0.28, "Refused": 0.04, "Unknown": 0.08},
    "S4": {"Granted": 0.38, "Pending": 0.34, "Refused": 0.18, "Unknown": 0.10},
    "S5": {"Granted": 0.66, "Pending": 0.24, "Refused": 0.02, "Unknown": 0.08},
}
feats = []
for f in src["features"]:
    p = f["properties"]
    mix = MIX[p["section_id"]]
    status = rng.choice(list(mix), p=list(mix.values()))
    feats.append({"type": "Feature", "geometry": f["geometry"], "properties": {
        "id": p["inspire_id"], "s": p["section_id"], "la": p["local_authority"].replace(" Council", ""),
        "ha": p["area_ha"], "d": p["distance_to_route_m"], "access": str(status)}})

(HERE / "parcels_map.geojson").write_text(json.dumps({
    "type": "FeatureCollection", "attribution": src["attribution"], "licence": src["licence"],
    "note": "Parcel shapes REAL (HM Land Registry INSPIRE). Access status FICTIONAL.",
    "features": feats}, separators=(",", ":")))
summary = {}
for s in MIX:
    z = [x["properties"]["access"] for x in feats if x["properties"]["s"] == s]
    summary[s] = {"parcels": len(z), **{k: z.count(k) for k in MIX[s]}}
    print(s, summary[s])
(HERE / "parcels_summary.json").write_text(json.dumps(summary, indent=1))
