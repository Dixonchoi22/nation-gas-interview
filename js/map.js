/* map.js – Leaflet map. Routes are ILLUSTRATIVE ONLY, not real alignments. */
(function () {
  'use strict';
  const DCR = (window.DCR = window.DCR || {});
  const LAND_COL = { Granted: '#00B050', Pending: '#FFC000', Refused: '#C00000', Unknown: '#6B7280' };
  const IF_COL = { 'At risk': '#C00000', 'In discussion': '#FFC000', Agreed: '#00B050' };

  DCR.initMap = function (data, M, gis, ext) {
    if (typeof L === 'undefined') {
      document.getElementById('map').innerHTML = '<p style="padding:20px">Map library could not load (offline?). The rest of the dashboard still works.</p>';
      return;
    }
    const f = DCR.fmt, esc = DCR.esc;
    const map = L.map('map', { zoomSnap: 0.25, scrollWheelZoom: false });
    // Basemaps (no API key needed). Place-name labels sit ABOVE the GIS zones so you can see where you are.
    map.createPane('labels'); map.getPane('labels').style.zIndex = 390; map.getPane('labels').style.pointerEvents = 'none';
    const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/';
    const osm = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 16, attribution: '© OpenStreetMap contributors · Illustrative routes, not real alignments' });
    const grey = L.layerGroup([
      L.tileLayer(ESRI + 'World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16, attribution: 'Tiles © Esri — Esri, HERE, Garmin, © OpenStreetMap contributors · Illustrative routes, not real alignments' }),
      L.tileLayer(ESRI + 'World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', { maxZoom: 16, pane: 'labels' }),
    ]);
    grey.addTo(map);
    L.control.layers({ 'Light grey + labels (Esri)': grey, 'Streets (OpenStreetMap)': osm }, null, { position: 'bottomright', collapsed: false }).addTo(map);
    DCR.basemaps = { osm, grey };
    map.on('focus', () => map.scrollWheelZoom.enable());
    map.on('blur', () => map.scrollWheelZoom.disable());

    const groups = { sites: L.layerGroup(), zones: L.layerGroup(), sections: L.layerGroup(), land: L.layerGroup(), interfaces: L.layerGroup(), risks: L.layerGroup(), external: L.layerGroup() };
    map.createPane('zones'); map.getPane('zones').style.zIndex = 350;

    // ---------- GIS choropleth: real LSOA 2021 areas (some attributes fictional)
    const ZM = DCR.ZONE_METRICS;
    let zoneMetric = 'env_sensitivity', zoneLayer = null, breaks = [];
    const SEQ = ['#E3F1EF', '#B5DAD5', '#7DBDBA', '#4A97A0', '#256E80', '#123F55'];
    const ACCESS_COL = { Granted: '#00B050', Pending: '#FFC000', Refused: '#C00000', Unknown: '#9CA3AF', 'Not required': '#F3F4F6' };
    function computeBreaks(key) {
      if (key === 'env_sensitivity') return [1, 2, 3, 4];
      const v = gis.features.map((z) => z.properties[key]).filter((x) => x != null).sort((a, b) => a - b);
      const q = [1, 2, 3, 4, 5].map((i) => v[Math.floor((i / 6) * (v.length - 1))]);
      return [...new Set(q)];
    }
    function zoneFill(p) {
      if (zoneMetric === 'land_access') return ACCESS_COL[p.land_access];
      const val = p[zoneMetric];
      if (val == null) return '#D1D5DB';
      let i = 0; while (i < breaks.length && val > breaks[i]) i++;
      return SEQ[Math.min(i, SEQ.length - 1)];
    }
    const zoneStyle = (feat) => ({ pane: 'zones', fillColor: zoneFill(feat.properties), fillOpacity: 0.62, color: '#ffffff', weight: 0.5, opacity: 0.8 });
    function zoneTip(p) {
      const R = '<span class="tag real">REAL</span>', F = '<span class="tag fake">FICTIONAL</span>';
      const row = (k, v, t) => `<tr><td>${t} ${k}:</td><td><b>${v}</b></td></tr>`;
      return `<table class="zone-tip"><tr><td colspan="2"><b>${esc(p.zone_name)}</b> <span class="muted">(${esc(p.zone_id)})</span></td></tr>`
        + row('Area type', esc((p.rural_urban || '–').split(':')[0]), R)
        + row('Households (Census 2021)', p.households == null ? '–' : p.households.toLocaleString('en-GB'), R)
        + row('Env. sensitivity (1–5)', p.env_sensitivity == null ? 'No data' : p.env_sensitivity, R)
        + (p.env_sites && p.env_sites.length ? `<tr><td colspan="2" class="zt-sites">${p.env_sites.map(esc).join('<br>')}</td></tr>` : '')
        + row('Distance to route', p.distance_to_route_km + ' km', '<span class="tag fake">ILLUSTRATIVE</span>')
        + row('Section', esc(M.byId[p.section_id].short), F)
        + row('Land access', p.land_access, F) + row('Landowners', p.landowners, F)
        + row('Survey complete', p.survey_complete_pct + '%', F)
        + row('Consultation responses', p.consultation_responses, F) + row('Objection rate', p.objection_rate_pct + '%', F)
        + '</table>';
    }
    if (gis) {
      zoneLayer = L.geoJSON(gis, {
        style: zoneStyle,
        onEachFeature: (feat, layer) => {
          layer.bindTooltip(() => zoneTip(feat.properties), { sticky: true, className: 'zone-tooltip', direction: 'auto', offset: [14, 0] });
          layer.on('mouseover', () => { layer.setStyle({ color: '#111827', weight: 2.2 }); layer.bringToFront(); });
          layer.on('mouseout', () => zoneLayer.resetStyle(layer));
          layer.on('click', () => select(feat.properties.section_id));
        },
      }).addTo(groups.zones);
    }
    function setZoneMetric(key) {
      zoneMetric = key;
      if (!zoneLayer) return;
      if (key !== 'land_access') breaks = computeBreaks(key);
      zoneLayer.setStyle(zoneStyle);
      renderZoneLegend();
    }
    function renderZoneLegend() {
      const el = document.getElementById('zone-legend');
      if (!el) return;
      const on = document.querySelector('#layer-toggles input[data-layer="zones"]').checked;
      el.hidden = !on || !gis;
      if (el.hidden) return;
      let items;
      if (zoneMetric === 'land_access') items = Object.entries(ACCESS_COL).map(([k, c]) => `<div><i style="background:${c}"></i>${k}</div>`);
      else {
        const lo = [Math.min(...gis.features.map((z) => z.properties[zoneMetric]).filter((v) => v != null))].concat(breaks);
        items = zoneMetric === 'env_sensitivity'
          ? ['1 – no protected site within 2 km', '2 – protected site within 2 km', '3 – ancient woodland / National Park / National Landscape', '4 – SSSI or National Nature Reserve', '5 – SAC, SPA or Ramsar (international)'].map((v, i) => `<div><i style="background:${SEQ[i]}"></i>${v}</div>`).concat('<div><i style="background:#D1D5DB"></i>No data</div>')
          : lo.map((b, i) => `<div><i style="background:${SEQ[i]}"></i>${i < breaks.length ? (i ? '> ' + lo[i] + ' – ' : '≤ ') + breaks[i] : '> ' + breaks[breaks.length - 1]}${ZM[zoneMetric].unit}</div>`);
      }
      const m = ZM[zoneMetric];
      const sub = m.real ? `<span class="tag real">REAL</span> ${m.src}, on real ONS LSOA 2021 areas` : '<span class="tag fake">FICTIONAL</span> made-up project data, on real ONS LSOA 2021 areas';
      el.innerHTML = `<b>${m.label.replace(/^(REAL|FICTIONAL) · /, '')}</b><span class="muted">${sub}</span>${items.join('')}`;
    }
    const sel = document.getElementById('zone-metric');
    if (sel) {
      sel.innerHTML = Object.entries(ZM).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
      sel.value = zoneMetric;
      sel.addEventListener('change', () => setZoneMetric(sel.value));
    }

    // ---------- REAL protected sites (Natural England open data)
    if (DCR.sites) {
      const SITE_COL = { SAC: '#7C3AED', SPA: '#7C3AED', Ramsar: '#7C3AED', SSSI: '#16A34A', NNR: '#16A34A', 'National Park': '#A16207', 'National Landscape': '#A16207' };
      const short = (t) => (t.match(/\((SAC|SPA|SSSI|NNR|AONB)\)/) || [])[1] || (t.startsWith('Ramsar') ? 'Ramsar' : t.startsWith('National Park') ? 'National Park' : 'National Landscape');
      L.geoJSON(DCR.sites, {
        style: (ft) => { const c = SITE_COL[short(ft.properties.type)] || '#16A34A'; return { color: c, weight: 1.2, fillColor: c, fillOpacity: 0.18, dashArray: short(ft.properties.type).startsWith('National') ? '4 4' : null }; },
        onEachFeature: (ft, layer) => layer.bindTooltip(`<b>${esc(ft.properties.name)}</b><br>${esc(ft.properties.type)}<br><span style="color:#6B7280">Real data · © Natural England</span>`, { sticky: true }),
      }).addTo(groups.sites);
    }

    // ---------- External public data: entry terminals
    if (ext && M.ext) {
      Object.entries(ext.terminals).forEach(([name, t]) => {
        const e = M.ext.groups[name];
        const icon = L.divIcon({ className: '', iconSize: [22, 22], iconAnchor: [11, 11],
          html: `<div style="width:20px;height:20px;border-radius:50%;background:#1F2937;color:#fff;font:700 10px sans-serif;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 0 0 1px #1F2937">${name[0]}</div>` });
        L.marker([t.lat, t.lng], { icon, zIndexOffset: 1000 })
          .bindTooltip(`<b>${esc(name)} entry terminal</b> <span style="color:#6B7280">(real, public data)</span><br>Latest ${f.date(e.latest_day)}: <b>${e.latest.toFixed(1)} mcm/d</b><br>${M.ext.days} day avg ${e.avg.toFixed(1)} · min ${e.min.toFixed(1)} · max ${e.max.toFixed(1)}<br><span style="color:#6B7280">Source: National Gas Data Portal, snapshot ${f.date(ext.snapshot_date)}</span>`)
          .on('click', () => document.getElementById('external').scrollIntoView())
          .addTo(groups.external);
      });
    }
    const shapes = {}; // section id -> leaflet layer
    const latlngsOf = (s) => s.geometry.type === 'LineString' ? s.geometry.coordinates.map(([x, y]) => [y, x]) : [[s.geometry.coordinates[1], s.geometry.coordinates[0]]];

    data.sections.forEach((s) => {
      const m = M.byId[s.id];
      const ll = latlngsOf(s);
      const col = DCR.RAG_COL[m.rag];
      let layer;
      if (s.geometry.type === 'LineString') {
        // white casing + coloured line for legibility
        L.polyline(ll, { color: '#fff', weight: 11, opacity: 0.9, interactive: false }).addTo(groups.sections);
        layer = L.polyline(ll, { color: col, weight: 7, opacity: 0.95, lineCap: 'round' });
      } else {
        layer = L.circleMarker(ll[0], { radius: 11, color: '#fff', weight: 3, fillColor: col, fillOpacity: 1 });
      }
      layer.bindTooltip(`<b>${esc(m.short)}</b> · ${m.rag}<br>Cost efficiency ${f.r2(m.cpi)} · Schedule efficiency ${f.r2(m.spi)}`, { sticky: true });
      layer.on('click', () => select(s.id));
      layer.addTo(groups.sections);
      shapes[s.id] = layer;
      // section label at midpoint
      const mid = ll[Math.floor(ll.length / 2)];
      L.marker(mid, { icon: L.divIcon({ className: 'sec-label', html: `<span style="background:#fff;border:1px solid #ddd;border-radius:4px;padding:1px 5px;font-size:11px;font-weight:600;white-space:nowrap">${esc(m.short.replace('Section ', ''))}</span>`, iconSize: null, iconAnchor: [-10, 8] }), interactive: false }).addTo(groups.sections);
    });

    data.interfaces.forEach((i) => {
      const icon = L.divIcon({ className: '', iconSize: [16, 16], iconAnchor: [8, 8],
        html: `<div style="width:14px;height:14px;transform:rotate(45deg);background:${IF_COL[i.status]};border:2px solid #fff;box-shadow:0 0 0 1px #374151"></div>` });
      L.marker([i.lat, i.lng], { icon })
        .bindTooltip(`<b>${i.id} · ${esc(i.counterparty_type)}</b><br>${esc(i.description)}<br>Need ${f.date(i.need_date)} · ${i.status}`)
        .on('click', () => select(i.section_id))
        .addTo(groups.interfaces);
    });

    // risks: each one is pinned to the GIS area that explains it, using a simple rule per risk type.
    // Risks with no location (cost, design, supply chain) stay in the Risks table only.
    const zonesOf = (sid) => (gis ? gis.features.filter((z) => z.properties.section_id === sid) : []);
    const centre = (z) => L.geoJSON(z).getBounds().getCenter();
    const nearestTo = (zs, ll) => zs.reduce((best, z) => { const d = centre(z).distanceTo(ll); return !best || d < best.d ? { z, d } : best; }, null).z;
    const top = (zs, key, dir = 1) => zs.slice().sort((a, b) => dir * (b.properties[key] - a.properties[key]) || a.properties.distance_to_route_km - b.properties.distance_to_route_km)[0];
    function placeRisk(r) {
      const s = data.sections.find((x) => x.id === r.section_id), ll = latlngsOf(s);
      const zs = zonesOf(r.section_id), near = zs.filter((z) => z.properties.distance_to_route_km <= 2), pool = near.length ? near : zs;
      const t = r.title.toLowerCase();
      if (!/wintering bird|habitat|archaeology|landowner|compulsory|tie-in|outage|storage|producer/.test(t)) return null;
      if (!zs.length) return { pos: L.latLng(ll[0]), why: 'Site in Scotland: no LSOA areas, shown at the site itself.' };
      let z, why;
      if (/wintering bird/.test(t)) {
        z = pool.find((x) => (x.properties.env_sites || []).some((n) => /SPA|Ramsar/.test(n))) || top(pool, 'env_sensitivity');
        why = 'Nearest area to the route with an internationally protected bird site (SPA / Ramsar) or, if none, the most sensitive area.';
      } else if (/habitat/.test(t)) {
        z = top(pool, 'env_sensitivity'); why = 'Area on the route with the highest environmental sensitivity.';
      } else if (/archaeology/.test(t)) {
        z = top(pool, 'survey_complete_pct', -1); why = 'Area on the route with the least survey work done, so finds are still most likely here.';
      } else if (/landowner|compulsory/.test(t)) {
        const ref = pool.filter((x) => x.properties.land_access === 'Refused');
        z = ref.length ? top(ref, 'objection_rate_pct') : top(pool, 'objection_rate_pct');
        why = ref.length ? 'Area where the landowner refused access, with the highest objection rate.' : 'Area on the route with the highest objection rate.';
      } else if (/tie-in|outage/.test(t)) {
        z = nearestTo(zs, L.latLng(ll[0])); why = 'Where this section connects to the existing gas network (start of the section).';
      } else if (/storage|producer/.test(t)) {
        z = nearestTo(zs, L.latLng(ll[ll.length - 1])); why = 'Where this section meets the other organisation’s site (end of the section).';
      } else return null;   // cost / design / supply chain: no single place on the map
      return { z, pos: centre(z), why };
    }
    const unmapped = [];
    M.risks.open_list.forEach((r) => {
      const p = placeRisk(r);
      if (!p) { unmapped.push(r); return; }
      const hi = r.score >= 15, col = hi ? '#C00000' : '#D97706';
      if (p.z) L.geoJSON(p.z, { pane: 'zones', style: { color: col, weight: 2.5, fill: false, dashArray: '4 3' }, interactive: false }).addTo(groups.risks);
      const zp = p.z && p.z.properties;
      L.circleMarker(p.pos, { radius: 5 + r.score * 0.5, color: '#fff', weight: 2, fillColor: col, fillOpacity: 0.95 })
        .bindTooltip(`<b>${esc(r.title)}</b> <span class="tag fake">FICTIONAL</span><br>${esc(M.byId[r.section_id].short)} · score <b>${r.score}</b> of 25 · ${f.k(r.cost_exposure_gbpk)} if it happens`
          + (zp ? `<br>Area: <b>${esc(zp.zone_name)}</b>` + (zp.env_sites && zp.env_sites.length ? `<br><span style="color:#065F46">${zp.env_sites.slice(0, 2).map(esc).join('<br>')}</span>` : '') : '')
          + `<br><i>Why here:</i> ${p.why}`, { className: 'zone-tooltip' })
        .on('click', () => select(r.section_id))
        .addTo(groups.risks);
    });
    DCR.riskUnmapped = unmapped;

    // ---------- REAL land parcels (HM Land Registry INSPIRE), FICTIONAL access status
    let parcelsLoaded = false;
    function loadParcels() {
      if (parcelsLoaded) return;
      parcelsLoaded = true;
      const note = L.control({ position: 'bottomleft' });
      note.onAdd = () => { const d = L.DomUtil.create('div', 'zone-legend'); d.textContent = 'Loading 25,000+ land parcels…'; return d; };
      note.addTo(map);
      fetch('data/parcels_map.geojson').then((r) => r.json()).then(buildParcels).catch(() => { parcelsLoaded = false; }).finally(() => note.remove());
    }
    function buildParcels(parcels) {
      const rend = L.canvas({ padding: 0.3 });
      L.geoJSON(parcels, {
        renderer: rend,
        style: (ft) => ({ color: LAND_COL[ft.properties.access], weight: 1, fillColor: LAND_COL[ft.properties.access], fillOpacity: 0.45 }),
        onEachFeature: (ft, layer) => {
          const p = ft.properties;
          layer.bindTooltip(() => `<b>Land parcel</b> <span class="tag real">REAL</span><br>HM Land Registry title polygon ${esc(p.id)}<br>${esc(p.la)} · ${p.ha} ha · ${p.d} m from route`
            + `<br>Access for surveys: <b>${p.access === 'Granted' ? 'Agreed' : p.access === 'Unknown' ? 'Not recorded' : p.access}</b> <span class="tag fake">FICTIONAL</span>`, { sticky: true, className: 'zone-tooltip' });
          layer.on('click', () => select(p.s));
        },
      }).addTo(groups.land);
    }

    // layer toggles
    document.querySelectorAll('#layer-toggles input[data-layer]').forEach((cb) => {
      const g = groups[cb.dataset.layer];
      if (!g) return;
      if (cb.checked) g.addTo(map);
      cb.addEventListener('change', () => {
        if (cb.checked && cb.dataset.layer === 'land') {
          loadParcels();
          if (map.getZoom() < 10) map.flyTo(map.getCenter(), 11);
        }
        cb.checked ? g.addTo(map) : map.removeLayer(g); renderLegend();
      });
    });
    function renderLegend() {
      const on = (n) => document.querySelector(`#layer-toggles input[data-layer="${n}"]`).checked;
      let h = '';
      if (on('sections')) h += ['Red', 'Amber', 'Green'].map((r) => `<div><i style="background:${DCR.RAG_COL[r]}"></i>Section ${r}</div>`).join('');
      if (on('land')) h += `<div class="muted" style="font-size:11px">Land parcels <span class="tag real">REAL</span> · access <span class="tag fake">FICTIONAL</span></div>` + Object.entries(LAND_COL).map(([k, c]) => `<div><i style="background:${c}"></i>Access ${k === 'Granted' ? 'agreed' : k === 'Unknown' ? 'not recorded' : k.toLowerCase()}</div>`).join('');
      if (on('interfaces')) h += `<div><i class="dot" style="background:#C00000;border-radius:0;transform:rotate(45deg)"></i>Interface (colour = status)</div>`;
      if (on('risks')) h += `<div><i class="dot" style="background:#C00000"></i>High risk (score 15+), dashed = its area</div><div><i class="dot" style="background:#D97706"></i>Other risk with a location</div><div class="muted" style="font-size:11px">${(DCR.riskUnmapped || []).length} cost / design risks have no single place: see the Risks table</div>`;
      if (on('sites')) h += `<div><i style="background:#16A34A"></i>SSSI / NNR (real)</div><div><i style="background:#7C3AED"></i>SAC / SPA / Ramsar (real)</div><div><i style="background:repeating-linear-gradient(90deg,#A16207 0 3px,transparent 3px 6px)"></i>National Park / Landscape (real)</div>`;
      if (on('external')) h += `<div><i class="dot" style="background:#1F2937"></i>Entry terminal (public data)</div>`;
      renderZoneLegend();
      document.getElementById('map-legend').innerHTML = h;
    }
    setZoneMetric(zoneMetric);
    renderLegend();

    const allBounds = L.latLngBounds(data.sections.flatMap(latlngsOf)).pad(0.08);
    const mainPts = data.sections.filter((s) => s.geometry.type === 'LineString').flatMap(latlngsOf);
    if (ext) Object.values(ext.terminals).forEach((t) => mainPts.push([t.lat, t.lng]));
    const mainBounds = L.latLngBounds(mainPts).pad(0.12);
    map.fitBounds(mainBounds);

    function resetStyles() {
      Object.entries(shapes).forEach(([id, l]) => l.setStyle({ color: l instanceof L.CircleMarker ? '#fff' : DCR.RAG_COL[M.byId[id].rag], opacity: 0.95, fillOpacity: 1, weight: l instanceof L.CircleMarker ? 3 : 7 }));
    }
    function highlight(ids, opts) {
      ids = (ids || []).filter((id) => shapes[id]);
      resetStyles();
      if (!ids.length) return;
      if (!map.hasLayer(groups.sections)) { groups.sections.addTo(map); document.querySelector('#layer-toggles input[data-layer="sections"]').checked = true; renderLegend(); }
      Object.entries(shapes).forEach(([id, l]) => {
        const on = ids.includes(id);
        if (l instanceof L.CircleMarker) l.setStyle({ color: on ? '#111827' : '#fff', fillOpacity: on ? 1 : 0.3 });
        else l.setStyle({ opacity: on ? 1 : 0.25, weight: on ? 10 : 6 });
        if (on) l.bringToFront();
      });
      const b = L.latLngBounds(ids.flatMap((id) => latlngsOf(data.sections.find((s) => s.id === id))));
      map.flyToBounds(b.pad(0.3), { maxZoom: 9, duration: 0.8, paddingTopLeft: opts && opts.keepCard ? [360, 20] : [20, 20] });
      if (!(opts && opts.keepCard)) closeCard();
    }

    function select(id) {
      highlight([id], { keepCard: true });
      openCard(id);
    }

    // Step-by-step working for one section, using its own numbers (same values as the cards and table)
    function working(m) {
      const k = f.k, r2 = f.r2;
      const meta = DCR.data.meta, d0 = meta.months[0], d1 = meta.actuals_to;
      const mon = (x) => new Date(x + '-01').toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
      const step = (n, title, calc, meaning) => `<li><b>${title}</b><div class="calc">${calc}</div><div class="mean">${meaning}</div></li>`;
      const ragWhy = m.rag === 'Red' ? `Red because ${m.cpi < 0.9 ? `cost efficiency ${r2(m.cpi)} is below 0.90` : `schedule efficiency ${r2(m.spi)} is below 0.90`}.`
        : m.rag === 'Amber' ? `Amber because ${m.cpi < 0.95 ? `cost efficiency ${r2(m.cpi)}` : `schedule efficiency ${r2(m.spi)}`} is below 0.95 (but not below 0.90).`
        : 'Green because both efficiencies are 0.95 or above.';
      return `<details class="working"><summary>Show how we worked this out</summary><ol>
        ${step(1, 'Budget', k(m.allowance), 'Money approved for this section this year.')}
        ${step(2, 'Planned work by now (PV)', `Monthly plan added up, ${mon(d0)} – ${mon(d1)} = ${k(m.pv)}`, 'Value of the work we should have finished by now.')}
        ${step(3, 'Value of work done (EV)', k(m.ev), 'Budget value of the work actually finished.')}
        ${step(4, 'Spent so far (AC)', k(m.ac), 'Money actually paid out.')}
        ${step(5, 'Progress: expected vs done', `Expected: ${k(m.pv)} ÷ ${k(m.allowance)} = <b>${Math.round(100 * m.pv / m.allowance)}%</b> · Done: ${k(m.ev)} ÷ ${k(m.allowance)} = <b>${Math.round(100 * m.ev / m.allowance)}%</b>`, 'How much of this year’s work should be finished by now, against how much actually is.')}
        ${step(6, 'Cost efficiency (CPI)', `${k(m.ev)} ÷ ${k(m.ac)} = <b>${r2(m.cpi)}</b>`, `Work done ÷ money spent. We get ${Math.round(m.cpi * 100)}p of work for every £1. Below 1 = over cost.`)}
        ${step(7, 'Schedule efficiency (SPI)', `${k(m.ev)} ÷ ${k(m.pv)} = <b>${r2(m.spi)}</b>`, `Work done ÷ work planned. ${Math.round(m.spi * 100)}% of the planned work is done. Below 1 = behind.`)}
        ${step(8, 'Budget used', `${k(m.ac)} ÷ ${k(m.allowance)} = <b>${f.pct(m.spent_pct)}</b>`, 'Share of the year’s budget already spent.')}
        ${step(9, 'Forecast final cost (EAC)', `${k(m.ac)} + (${k(m.allowance)} − ${k(m.ev)}) ÷ ${r2(m.cpi)} = <b>${k(m.eac)}</b>`, 'Spent so far, plus the work still to do at today’s cost efficiency.')}
        ${step(10, 'Forecast over / under (VAC)', `${k(m.allowance)} − ${k(m.eac)} = <b>${f.signedK(m.vac)}</b>`, m.vac < 0 ? 'Negative = expected to finish over budget.' : 'Positive = expected to finish under budget.')}
        ${step(11, 'Status (RAG)', `<b>${m.rag}</b>`, `${ragWhy} Rule: Red if either efficiency is below 0.90, Amber if below 0.95.`)}
      </ol></details>`;
    }

    function openCard(id) {
      const m = M.byId[id];
      const html = `<h3>${esc(m.name)}</h3>
        <div><span class="rag ${m.rag}">${m.rag}</span> <span class="muted">${esc(m.type)} · ${esc(m.region)} · ${esc(m.stage)} · Design Partner ${m.partner}</span></div>
        ${DCR.progress(m.pv, m.ev, m.allowance, true)}
        <div class="metrics">
          <div><b>${f.r2(m.cpi)}</b><span>Cost efficiency (CPI)</span></div>
          <div><b>${f.r2(m.spi)}</b><span>Schedule efficiency (SPI)</span></div>
          <div><b>${f.pct(m.spent_pct)}</b><span>Budget used</span></div>
          <div><b>${f.k(m.allowance)}</b><span>Budget</span></div>
          <div><b>${f.k(m.eac)}</b><span>Forecast final cost (EAC)</span></div>
          <div><b>${f.signedK(m.vac)}</b><span>Forecast over/under (VAC)</span></div>
        </div>
        ${DCR.parcelSummary && DCR.parcelSummary[id] ? (() => { const q = DCR.parcelSummary[id]; return `<div class="parcel-line"><b>Land parcels within 150 m:</b> ${q.parcels.toLocaleString('en-GB')} <span class="tag real">REAL</span><br>Access agreed <b>${Math.round(100 * q.Granted / q.parcels)}%</b> · refused <b>${q.Refused.toLocaleString('en-GB')}</b> <span class="tag fake">FICTIONAL</span></div>`; })() : ''}
        ${working(m)}
`;
      document.getElementById('side-content').innerHTML = html;
      document.getElementById('side-card').hidden = false;
    }
    function closeCard() { document.getElementById('side-card').hidden = true; }
    document.getElementById('side-close').addEventListener('click', () => { closeCard(); resetStyles(); map.flyToBounds(mainBounds, { duration: 0.6 }); });

    DCR.map = { leaflet: map, select, highlight, reset: () => { closeCard(); resetStyles(); map.flyToBounds(mainBounds); }, showAll: () => map.flyToBounds(allBounds) };
  };
})();
