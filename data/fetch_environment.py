"""Fetch REAL protected-site boundaries from Natural England open data.

Source:  Natural England Open Data Geoportal (ArcGIS REST feature services)
         https://naturalengland-defra.opendata.arcgis.com/
Licence: Open Government Licence v3.0.
         © Natural England copyright. Contains Ordnance Survey data
         © Crown copyright and database right.
Coverage: England only.

Downloads sites that fall inside the bounding box of the illustrative corridor,
simplified for web use, and writes data/protected_sites.geojson.
generate_gis.py then uses them to score each corridor zone's environmental
sensitivity. Standard library only.

Run:  python data/fetch_environment.py
"""
import json
import time
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

HERE = Path(__file__).parent
BASE_SERVICE = "https://services.arcgis.com/JJzESW51TqeY9uat/arcgis/rest/services/{}/FeatureServer"

# service name -> (display type, sensitivity score if a zone overlaps it)
LAYERS = {
    "Special_Areas_of_Conservation_England": ("Special Area of Conservation (SAC)", 5),
    "Special_Protection_Areas_England": ("Special Protection Area (SPA)", 5),
    "Ramsar_England": ("Ramsar wetland", 5),
    "SSSI_England": ("Site of Special Scientific Interest (SSSI)", 4),
    "National_Nature_Reserves_England": ("National Nature Reserve (NNR)", 4),
    "Ancient_Woodland_England": ("Ancient woodland", 3),
    "National_Parks_England": ("National Park", 3),
    "Areas_of_Outstanding_Natural_Beauty_England": ("National Landscape (AONB)", 3),
}
NAME_FIELDS = ["NAME", "SAC_NAME", "SPA_NAME", "RAMSAR_NAM", "NNR_NAME", "NAME_1", "Name", "name"]


def corridor_bbox():
    """Bounding box of the English (line) sections, plus ~25 km."""
    data = json.loads((HERE / "data.json").read_text())
    xs, ys = [], []
    for s in data["sections"]:
        if s["geometry"]["type"] == "LineString":
            for x, y in s["geometry"]["coordinates"]:
                xs.append(x)
                ys.append(y)
    pad = 0.4
    return min(xs) - pad, min(ys) - 0.25, max(xs) + pad, max(ys) + 0.25


def get_json(url):
    req = urllib.request.Request(url, headers={"User-Agent": "demo-dashboard-snapshot/1.0"})
    with urllib.request.urlopen(req, timeout=180) as r:
        return json.loads(r.read())


def esri_to_geojson(geom):
    """Esri polygon rings -> GeoJSON MultiPolygon (clockwise = outer ring, anticlockwise = hole)."""
    polys = []
    for ring in geom.get("rings", []):
        area = sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:]))
        if area <= 0 or not polys:      # clockwise in Esri = outer ring
            polys.append([ring])
        else:
            polys[-1].append(ring)
    return {"type": "MultiPolygon", "coordinates": polys} if polys else None


def query(layer, bbox):
    info = get_json(BASE_SERVICE.format(layer) + "?f=json")
    lid, page_size = info["layers"][0]["id"], min(int(info.get("maxRecordCount", 1000)), 1000)
    feats, offset = [], 0
    while True:
        params = {
            "where": "1=1", "outFields": "*", "returnGeometry": "true", "f": "json",
            "geometry": ",".join(f"{v:.4f}" for v in bbox), "geometryType": "esriGeometryEnvelope",
            "inSR": "4326", "outSR": "4326", "spatialRel": "esriSpatialRelIntersects",
            "maxAllowableOffset": "0.0015", "geometryPrecision": "4",
            "resultOffset": str(offset), "resultRecordCount": str(page_size),
        }
        page = get_json(BASE_SERVICE.format(layer) + f"/{lid}/query?" + urllib.parse.urlencode(params))
        if "error" in page:
            raise RuntimeError(f"{layer}: {page['error']}")
        got = page.get("features", [])
        for f in got:
            g = esri_to_geojson(f.get("geometry") or {})
            if g:
                feats.append({"geometry": g, "properties": f.get("attributes", {})})
        if not page.get("exceededTransferLimit") and len(got) < page_size:
            break
        offset += len(got)
        time.sleep(0.3)
    return feats


def main():
    bbox = corridor_bbox()
    out = []
    for layer, (label, score) in LAYERS.items():
        feats = query(layer, bbox)
        for f in feats:
            if not f.get("geometry"):
                continue
            p = f["properties"]
            name = next((p[k] for k in NAME_FIELDS if p.get(k)), label)
            out.append({"type": "Feature", "geometry": f["geometry"],
                        "properties": {"name": str(name).title() if str(name).isupper() else str(name),
                                       "type": label, "score": score}})
        print(f"{layer}: {len(feats)} features")
    fc = {"type": "FeatureCollection",
          "name": "Protected sites near the illustrative corridor (Natural England open data, REAL)",
          "source": "Natural England Open Data Geoportal – https://naturalengland-defra.opendata.arcgis.com/",
          "licence": "Open Government Licence v3.0. © Natural England copyright. Contains Ordnance Survey data © Crown copyright and database right.",
          "snapshot_date": date.today().isoformat(), "bbox": bbox, "features": out}
    (HERE / "protected_sites.geojson").write_text(json.dumps(fc, separators=(",", ":")))
    print(f"wrote protected_sites.geojson: {len(out)} sites")


if __name__ == "__main__":
    main()
