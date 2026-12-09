"""Fetch a snapshot of PUBLIC operational data from the National Gas Data Portal.

Source: National Gas Transmission Data Portal, https://data.nationalgas.com/
        (Find Gas Data REST endpoint /api/find-gas-data-download)
Use:    information only; see the portal's Data Disclaimer
        (https://data.nationalgas.com/data-disclaimer) and National Gas terms
        (https://www.nationalgas.com/our-policies/terms-and-conditions).

Run at BUILD time (browser calls may be blocked by CORS) and commit the output:
    python data/fetch_external.py            # last ~100 gas days
    python data/fetch_external.py 2026-09-01 2026-12-07
Writes data/external_nationalgas.json. Standard library only.
"""
import csv
import io
import json
import sys
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path

URL = "https://data.nationalgas.com/api/find-gas-data-download"

# Public data items (D+1 physical entry volumes, mcm/d) at entry points near the
# illustrative hydrogen corridor, plus NTS demand for context.
ITEMS = {
    "PUBOBJ570": ("Easington", "Easington-Langeled"),
    "PUBOBJ568": ("Easington", "Easington-Dimlington"),
    "PUBOBJ36": ("Easington", "Easington-York"),
    "PUBOBJ567": ("Easington", "Easington-Amethyst"),
    "PUBOBJ577": ("Teesside", "Teesside-CATS"),
    "PUBOBJ578": ("Teesside", "Teesside-PX"),
    "PUBOB637": ("NTS demand", "Demand Actual, NTS, D+1"),
}
# Approximate public locations of the entry terminals (for a map marker only).
TERMINALS = {
    "Easington": {"lat": 53.655, "lng": 0.115},
    "Teesside": {"lat": 54.615, "lng": -1.165},
}


def fetch(d_from, d_to):
    q = urllib.parse.urlencode({
        "applicableFor": "Y", "dateFrom": d_from, "dateTo": d_to, "dateType": "GASDAY",
        "latestFlag": "Y", "ids": ",".join(ITEMS), "type": "CSV"})
    req = urllib.request.Request(f"{URL}?{q}", headers={"User-Agent": "demo-dashboard-snapshot/1.0"})
    with urllib.request.urlopen(req, timeout=120) as r:
        return r.read().decode("utf-8-sig")


def main():
    d_to = sys.argv[2] if len(sys.argv) > 2 else (date.today() - timedelta(days=2)).isoformat()
    d_from = sys.argv[1] if len(sys.argv) > 1 else (date.fromisoformat(d_to) - timedelta(days=99)).isoformat()
    text = fetch(d_from, d_to)
    name_to_id = {v[1]: k for k, v in ITEMS.items()}
    series = {}  # item id -> {gas_day: value}
    for row in csv.DictReader(io.StringIO(text)):
        item = row["Data Item"].strip()
        pid = next((k for n, k in name_to_id.items() if n.replace(" ", "") in item.replace(" ", "")), None)
        if pid is None or not row["Value"]:
            continue
        day = datetime.strptime(row["Applicable For"], "%d/%m/%Y").date().isoformat()
        series.setdefault(pid, {})[day] = float(row["Value"])

    days = sorted({d for s in series.values() for d in s})
    out_days = []
    for d in days:
        rec = {"gas_day": d}
        for group in ("Easington", "Teesside"):
            vals = [series.get(pid, {}).get(d) for pid, (g, _) in ITEMS.items() if g == group]
            vals = [v for v in vals if v is not None]
            rec[group] = round(sum(vals), 2) if vals else None
        dem = series.get("PUBOB637", {}).get(d)
        rec["NTS demand"] = round(dem, 2) if dem is not None else None
        out_days.append(rec)

    out = {
        "source": "National Gas Transmission Data Portal (public data)",
        "source_url": "https://data.nationalgas.com/",
        "disclaimer_url": "https://data.nationalgas.com/data-disclaimer",
        "terms_url": "https://www.nationalgas.com/our-policies/terms-and-conditions",
        "snapshot_date": date.today().isoformat(),
        "date_from": d_from, "date_to": d_to, "unit": "mcm/d",
        "items": {k: {"group": g, "name": n} for k, (g, n) in ITEMS.items()},
        "terminals": TERMINALS,
        "days": out_days,
    }
    path = Path(__file__).with_name("external_nationalgas.json")
    path.write_text(json.dumps(out, indent=1))
    print(f"wrote {path}: {len(out_days)} gas days {d_from}..{d_to}, items found: {sorted(series)}")


if __name__ == "__main__":
    main()
