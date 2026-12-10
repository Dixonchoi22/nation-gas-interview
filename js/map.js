/* map.js – Leaflet map. Routes are ILLUSTRATIVE ONLY, not real alignments. */
(function () {
  'use strict';
  const DCR = (window.DCR = window.DCR || {});
  const LAND_COL = { Granted: '#00B050', Pending: '#FFC000', Refused: '#C00000' };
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

    // ---------- GIS choropleth: fictional corridor study zones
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
      const row = (k, v) => `<tr><td>${k}:</td><td><b>${v}</b></td></tr>`;
      return `<table class="zone-tip">${row('Zone (fictional)', p.zone_id)}${row('Section', esc(M.byId[p.section_id].short))}${row('Distance to route', p.distance_to_route_km + ' km')}${row('Land access', p.land_access)}${row('Landowners', p.landowners)}${row('Survey complete', p.survey_complete_pct + '%')}${row('Env. sensitivity (1–5, real)', p.env_sensitivity == null ? 'No data (Scotland)' : p.env_sensitivity)}${p.env_sites && p.env_sites.length ? `<tr><td colspan="2" class="zt-sites">${p.env_sites.map(esc).join('<br>')}</td></tr>` : ''}${row('Consultation responses', p.consultation_responses)}${row('Objection rate', p.objection_rate_pct + '%')}${row('Homes within 1 km', p.homes_within_1km.toLocaleString('en-GB'))}</table>`;
    }
    if (gis) {
      zoneLayer = L.geoJSON(gis, {
        style: zoneStyle,
        onEachFeature: (feat, layer) => {
          layer.bindTooltip(() => zoneTip(feat.properties), { sticky: true, className: 'zone-tooltip', direction: 'right', offset: [14, 0] });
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
          ? ['1 – no protected site within 2 km', '2 – protected site within 2 km', '3 – ancient woodland / National Park / National Landscape', '4 – SSSI or National Nature Reserve', '5 – SAC, SPA or Ramsar (international)'].map((v, i) => `<div><i style="background:${SEQ[i]}"></i>${v}</div>`).concat('<div><i style="background:#D1D5DB"></i>No data (Scotland)</div>')
          : lo.map((b, i) => `<div><i style="background:${SEQ[i]}"></i>${i < breaks.length ? (i ? '> ' + lo[i] + ' – ' : '≤ ') + breaks[i] : '> ' + breaks[breaks.length - 1]}${ZM[zoneMetric].unit}</div>`);
      }
      const sub = zoneMetric === 'env_sensitivity' ? 'REAL data: Natural England protected sites, scored on fictional zones' : 'Fictional corridor zones';
      el.innerHTML = `<b>${ZM[zoneMetric].label}</b><span class="muted">${sub}</span>${items.join('')}`;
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
        // land access segments
        s.land_access_segments.forEach((st, i) => {
          L.polyline([ll[i], ll[i + 1]], { color: LAND_COL[st], weight: 5, dashArray: '2 8', lineCap: 'round', opacity: 1 })
            .bindTooltip(`${esc(m.short)} parcel group ${i + 1}: land access ${st}`, { sticky: true })
            .on('click', () => select(s.id))
            .addTo(groups.land);
        });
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

    // risks placed at deterministic positions along their section
    const hash = (str) => [...str].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 7) / 997;
    M.risks.open_list.forEach((r) => {
      const s = data.sections.find((x) => x.id === r.section_id);
      const ll = latlngsOf(s);
      let pos;
      if (ll.length === 1) pos = [ll[0][0] + (hash(r.id) - 0.5) * 0.3, ll[0][1] + (hash(r.id + 'x') - 0.5) * 0.4];
      else {
        const t = 0.1 + hash(r.id) * 0.8, seg = t * (ll.length - 1), k = Math.floor(seg), u = seg - k;
        pos = [ll[k][0] + (ll[k + 1][0] - ll[k][0]) * u + (hash(r.id + 'y') - 0.5) * 0.08,
               ll[k][1] + (ll[k + 1][1] - ll[k][1]) * u + (hash(r.id + 'x') - 0.5) * 0.16];
      }
      L.circleMarker(pos, { radius: 3 + r.score * 0.7, color: r.score >= 15 ? '#C00000' : '#374151', weight: 1.5, fillColor: r.score >= 15 ? '#C00000' : '#6B7280', fillOpacity: 0.35 })
        .bindTooltip(`<b>${r.id}</b> ${esc(r.title)}<br>Score ${r.score} · ${f.k(r.cost_exposure_gbpk)} exposure`)
        .on('click', () => select(r.section_id))
        .addTo(groups.risks);
    });

    // layer toggles
    document.querySelectorAll('#layer-toggles input[data-layer]').forEach((cb) => {
      const g = groups[cb.dataset.layer];
      if (!g) return;
      if (cb.checked) g.addTo(map);
      cb.addEventListener('change', () => { cb.checked ? g.addTo(map) : map.removeLayer(g); renderLegend(); });
    });
    function renderLegend() {
      const on = (n) => document.querySelector(`#layer-toggles input[data-layer="${n}"]`).checked;
      let h = '';
      if (on('sections')) h += ['Red', 'Amber', 'Green'].map((r) => `<div><i style="background:${DCR.RAG_COL[r]}"></i>Section ${r}</div>`).join('');
      if (on('land')) h += Object.entries(LAND_COL).map(([k, c]) => `<div><i style="background:repeating-linear-gradient(90deg,${c} 0 3px,transparent 3px 7px)"></i>Land ${k}</div>`).join('');
      if (on('interfaces')) h += `<div><i class="dot" style="background:#C00000;border-radius:0;transform:rotate(45deg)"></i>Interface (colour = status)</div>`;
      if (on('risks')) h += `<div><i class="dot" style="background:#6B728066;border:1px solid #374151"></i>Risk (size = score)</div>`;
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
      const k = f.k, r2 = f.r2, g = M.gis && M.gis[m.id], nm = m.next_milestone;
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
        ${step(5, 'Cost efficiency (CPI)', `${k(m.ev)} ÷ ${k(m.ac)} = <b>${r2(m.cpi)}</b>`, `Work done ÷ money spent. We get ${Math.round(m.cpi * 100)}p of work for every £1. Below 1 = over cost.`)}
        ${step(6, 'Schedule efficiency (SPI)', `${k(m.ev)} ÷ ${k(m.pv)} = <b>${r2(m.spi)}</b>`, `Work done ÷ work planned. ${Math.round(m.spi * 100)}% of the planned work is done. Below 1 = behind.`)}
        ${step(7, 'Budget used', `${k(m.ac)} ÷ ${k(m.allowance)} = <b>${f.pct(m.spent_pct)}</b>`, 'Share of the year’s budget already spent.')}
        ${step(8, 'Forecast final cost (EAC)', `${k(m.ac)} + (${k(m.allowance)} − ${k(m.ev)}) ÷ ${r2(m.cpi)} = <b>${k(m.eac)}</b>`, 'Spent so far, plus the work still to do at today’s cost efficiency.')}
        ${step(9, 'Forecast over / under (VAC)', `${k(m.allowance)} − ${k(m.eac)} = <b>${f.signedK(m.vac)}</b>`, m.vac < 0 ? 'Negative = expected to finish over budget.' : 'Positive = expected to finish under budget.')}
        ${step(10, 'Status (RAG)', `<b>${m.rag}</b>`, `${ragWhy} Rule: Red if either efficiency is below 0.90, Amber if below 0.95.`)}
        ${step(11, 'Land access', `<b>${m.land_access}</b>`, 'Worst status along the route: if any stretch is Refused the section shows Refused; if any is Pending it shows Pending.')}
        ${g ? step(12, 'GIS corridor zones', `${g.zones} zones · survey complete ${g.avg_survey}% (average) · ${g.high_env} with environmental sensitivity 4–5 · ${g.unknown} with no access status · ${g.refused} refused`, 'Counts and averages of the fictional map zones nearest this section.') : ''}
        ${nm ? step(13, 'Next milestone', `${esc(nm.name)}: forecast ${f.date(nm.forecast_date)} − baseline ${f.date(nm.baseline_date)} = <b>${nm.slip_days} days late</b>`, 'The next milestone not yet done. Baseline = originally agreed date; forecast = today’s expected date.') : ''}
        ${m.top_risks.length ? step(14, 'Top risks', m.top_risks.map((r) => `${esc(r.title)}: likelihood ${r.probability} × impact ${r.impact} = <b>${r.score}</b>`).join('<br>'), 'Open risks with the highest score (1–25). 15 or more = high.') : ''}
        ${step(15, 'Open interfaces', `${m.open_interfaces.length} not yet agreed`, 'Other organisations we depend on, where the agreement is still at risk or in discussion.')}
      </ol></details>`;
    }

    function openCard(id) {
      const m = M.byId[id];
      const nm = m.next_milestone;
      const html = `<h3>${esc(m.name)}</h3>
        <div><span class="rag ${m.rag}">${m.rag}</span> <span class="muted">${esc(m.type)} · ${esc(m.region)} · ${esc(m.stage)} · Design Partner ${m.partner}</span></div>
        <div class="metrics">
          <div><b>${f.r2(m.cpi)}</b><span>Cost efficiency (CPI)</span></div>
          <div><b>${f.r2(m.spi)}</b><span>Schedule efficiency (SPI)</span></div>
          <div><b>${f.pct(m.spent_pct)}</b><span>Budget used</span></div>
          <div><b>${f.k(m.allowance)}</b><span>Budget</span></div>
          <div><b>${f.k(m.eac)}</b><span>Forecast final cost (EAC)</span></div>
          <div><b>${f.signedK(m.vac)}</b><span>Forecast over/under (VAC)</span></div>
        </div>
        ${working(m)}
        <div class="muted">Land access: <b>${m.land_access}</b></div>
        ${M.gis && M.gis[id] ? `<h4>GIS – corridor zones (fictional)</h4><div>${M.gis[id].zones} zones · survey complete ${M.gis[id].avg_survey}% · ${M.gis[id].high_env} high environmental sensitivity · ${M.gis[id].unknown} without access status · ${M.gis[id].refused} refused</div>` : ''}
        <h4>Next milestone</h4>
        ${nm ? `<div>${esc(nm.name)} – ${f.date(nm.forecast_date)} <span class="pill ${nm.status === 'Late' ? 'bad' : nm.status === 'At risk' ? 'warn' : 'good'}">${nm.slip_days ? '+' + nm.slip_days + 'd' : 'on baseline'}</span></div>` : '<div class="muted">None open</div>'}
        <h4>Top risks</h4>
        ${m.top_risks.length ? '<ul>' + m.top_risks.map((r) => `<li>${esc(r.title)} <b>(score ${r.score})</b></li>`).join('') + '</ul>' : '<div class="muted">No open risks</div>'}
        <h4>Open interfaces</h4>
        ${m.open_interfaces.length ? '<ul>' + m.open_interfaces.map((i) => `<li>${esc(i.counterparty_type)} – need ${f.date(i.need_date)} <span class="pill ${i.status === 'At risk' ? 'bad' : 'warn'}">${i.status}</span></li>`).join('') + '</ul>' : '<div class="muted">None</div>'}`;
      document.getElementById('side-content').innerHTML = html;
      document.getElementById('side-card').hidden = false;
    }
    function closeCard() { document.getElementById('side-card').hidden = true; }
    document.getElementById('side-close').addEventListener('click', () => { closeCard(); resetStyles(); map.flyToBounds(mainBounds, { duration: 0.6 }); });

    DCR.map = { leaflet: map, select, highlight, reset: () => { closeCard(); resetStyles(); map.flyToBounds(mainBounds); }, showAll: () => map.flyToBounds(allBounds) };
  };
})();
