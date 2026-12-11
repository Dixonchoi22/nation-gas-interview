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

    const groups = { sites: L.layerGroup(), zones: L.layerGroup(), sections: L.layerGroup(), land: L.layerGroup(), interfaces: L.layerGroup(), external: L.layerGroup() };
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
        + row('Survey complete', p.survey_complete_pct + '%', F)
        + row('Objection rate', p.objection_rate_pct + '%', F)
        + '</table>';
    }
    if (gis) {
      zoneLayer = L.geoJSON(gis, {
        style: zoneStyle,
        onEachFeature: (feat, layer) => {
          layer.bindTooltip(() => zoneTip(feat.properties), { sticky: true, className: 'zone-tooltip', direction: 'auto', offset: [14, 0] });
          layer.on('mouseover', () => { layer.setStyle({ color: '#111827', weight: 2.2 }); });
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
      el.hidden = !on('zones') || !gis;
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
      layer.bindTooltip(() => `<b>${esc(m.short)}</b> · ${m.rag}<br>Cost efficiency ${f.r2(m.cpi)} · Schedule efficiency ${f.r2(m.spi)}${biggest(s.id)}<br><span class="muted">Click for the full breakdown</span>`, { sticky: true });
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

    // map tabs: one view at a time, the sections (RAG) line is always shown
    const TABS = {
      areas: { layers: ['sections', 'zones'], help: 'Real ONS areas (LSOA 2021) near the route. Choose what to colour them by:' },
      parcels: { layers: ['sections', 'land'], help: 'Real HM Land Registry land parcels within 150 m of the route. Colour = access for surveys (fictional). Zoom in to see each parcel.' },
      environment: { layers: ['sections', 'sites'], help: 'Real Natural England protected sites near the route.' },
    };
    let tab = 'areas';
    const on = (n) => TABS[tab].layers.includes(n);
    // only one tooltip at a time: close the previous one whenever a new one opens, and all of them when the mouse leaves the map
    let tipLayer = null;
    map.on('tooltipopen', (e) => {
      if (tipLayer && tipLayer !== e.layer && tipLayer.getTooltip && tipLayer.getTooltip()) { tipLayer.closeTooltip(); if (zoneLayer && zoneLayer.hasLayer && zoneLayer.hasLayer(tipLayer)) zoneLayer.resetStyle(tipLayer); }
      tipLayer = e.layer;
    });
    map.getContainer().addEventListener('mouseleave', () => {
      map.eachLayer((l) => { if (l.getTooltip && l.getTooltip() && l.isTooltipOpen()) l.closeTooltip(); });
      if (zoneLayer && zoneLayer.resetStyle) zoneLayer.resetStyle();
      tipLayer = null;
    });
    const optParcels = L.layerGroup();   // parcels along the route options: only on the Land parcels tab
    function setTab(t) {
      tab = t;
      Object.entries(groups).forEach(([n, g]) => (on(n) ? g.addTo(map) : map.removeLayer(g)));
      document.querySelectorAll('.map-tabs button').forEach((btn) => btn.classList.toggle('on', btn.dataset.tab === t));
      document.getElementById('tab-help').textContent = TABS[t].help;
      document.getElementById('zone-metric').hidden = t !== 'areas';
      if (t === 'parcels') optParcels.addTo(map); else map.removeLayer(optParcels);
      if (t === 'parcels') { loadParcels(); if (map.getZoom() < 10) map.flyTo(map.getCenter(), 10.5); }
      renderLegend();
    }
    document.querySelectorAll('.map-tabs button').forEach((btn) => btn.addEventListener('click', () => setTab(btn.dataset.tab)));
    function renderLegend() {
      let h = ['Red', 'Amber', 'Green'].map((r) => `<div><i style="background:${DCR.RAG_COL[r]}"></i>Section ${r} <span class="tag fake">FICTIONAL</span></div>`).join('');
      if (on('land')) h += `<div class="muted" style="font-size:11px;margin-top:4px">Parcels <span class="tag real">REAL</span> · access <span class="tag fake">FICTIONAL</span></div>` + Object.entries(LAND_COL).map(([k, c]) => `<div><i style="background:${c}"></i>Access ${k === 'Granted' ? 'agreed' : k === 'Unknown' ? 'not recorded' : k.toLowerCase()}</div>`).join('');
      if (on('sites')) h += `<div class="muted" style="font-size:11px;margin-top:4px">Protected sites <span class="tag real">REAL</span></div><div><i style="background:#16A34A"></i>SSSI / National Nature Reserve</div><div><i style="background:#7C3AED"></i>SAC / SPA / Ramsar (international)</div><div><i style="background:repeating-linear-gradient(90deg,#A16207 0 3px,transparent 3px 6px)"></i>National Park / National Landscape</div>`;
      renderZoneLegend();
      document.getElementById('map-legend').innerHTML = h;
    }
    setZoneMetric(zoneMetric);
    setTab('areas');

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
      Object.entries(shapes).forEach(([id, l]) => {
        const sel = ids.includes(id);
        if (l instanceof L.CircleMarker) l.setStyle({ color: sel ? '#111827' : '#fff', fillOpacity: sel ? 1 : 0.3 });
        else l.setStyle({ opacity: sel ? 1 : 0.25, weight: sel ? 10 : 6 });
        if (sel) l.bringToFront();
      });
      const b = L.latLngBounds(ids.flatMap((id) => latlngsOf(data.sections.find((s) => s.id === id))));
      map.flyToBounds(b.pad(0.3), { maxZoom: 9, duration: 0.8, paddingTopLeft: opts && opts.keepCard ? [360, 20] : [20, 20] });
      if (!(opts && opts.keepCard)) closeCard();
    }

    function select(id) {
      highlight([id], { keepCard: true });
      openCard(id);
    }

    // biggest overspend by type of work (from the cost breakdown), for tooltips and the card
    function biggest(id) {
      const b = DCR.bd && DCR.bd.sections[id];
      if (!b) return '';
      const lab = Object.fromEntries(DCR.bd.types.map((t) => [t.id, t.label]));
      const w = b.rows.map((r) => ({ l: lab[r.type], g: r.ev - r.ac })).sort((a, c) => a.g - c.g)[0];
      return w.g < -1 ? `<br>Biggest overspend: <b>${esc(w.l)}</b> (${f.signedK(w.g)})` : '<br>No type of work is over cost';
    }

    // compact cost breakdown for the section card (ratios calculated here from the base figures)
    const SHORT_TYPE = { design: 'Engineering design', surveys: 'Surveys', env: 'Environmental assessment', land: 'Land referencing & access', consult: 'Public consultation', pm: 'Project management', digital: 'Digital, data & GIS' };
    function breakdownMini(id) {
      const b = DCR.bd && DCR.bd.sections[id];
      if (!b) return '';
      const pct = (x, y) => Math.round((100 * x) / y);
      const rows = b.rows.map((r) => ({ l: SHORT_TYPE[r.type], bud: r.budget, pv: r.pv, ev: r.ev, ac: r.ac, g: r.ev - r.ac })).sort((a, c) => a.g - c.g);
      const t = rows.reduce((a, r) => ({ bud: a.bud + r.bud, pv: a.pv + r.pv, ev: a.ev + r.ev, ac: a.ac + r.ac }), { bud: 0, pv: 0, ev: 0, ac: 0 });
      const exp = pct(t.pv, t.bud);
      const bars = (r) => {
        const sp = pct(r.ac, r.bud), dn = pct(r.ev, r.bud), over = r.ac - r.ev > 1;
        return `<div class="bd-bars">
          <div class="bd-bar"><span class="bd-k">Spent</span><span class="bd-track"><span class="bd-fill spent${over ? ' over' : ''}" style="width:${Math.min(sp, 100)}%"></span><span class="bd-exp" style="left:${exp}%"></span></span><span class="bd-v">${f.k(r.ac)} <b>${sp}%</b></span></div>
          <div class="bd-bar"><span class="bd-k">Done</span><span class="bd-track"><span class="bd-fill done" style="width:${Math.min(dn, 100)}%"></span><span class="bd-exp" style="left:${exp}%"></span></span><span class="bd-v">${f.k(r.ev)} <b>${dn}%</b></span></div>
        </div>`;
      };
      return `<h4 class="bd-h">Where the money went <span class="tag fake">FICTIONAL</span></h4>
        <div class="bd-legend">Each bar is a share of that budget. <i class="lg spent"></i> spent so far · <i class="lg done"></i> work done so far · <i class="lg exp"></i> expected by now (${exp}%). <b>Spent longer than done = over cost.</b></div>
        ${rows.map((r, i) => `<div class="bd-row${r.g < -1 ? (i === 0 ? ' worst' : ' overrow') : ''}">
          <div class="bd-t"><span>${r.l}</span><span class="bd-b">budget ${f.k(r.bud)}${r.g < -1 ? ` · <b>over ${f.k(-r.g)}</b>` : ' · on cost'}</span></div>${bars(r)}</div>`).join('')}
        <div class="bd-row tot"><div class="bd-t"><span>Total ${esc(M.byId[id].short)}</span><span class="bd-b">budget ${f.k(t.bud)} · <b>${t.ac - t.ev > 1 ? 'over ' + f.k(t.ac - t.ev) : 'on cost'}</b></span></div>${bars(t)}</div>
        <div class="bd-note">${esc(b.why)} <a href="#breakdown-card" data-bd-open="${id}">Full table</a></div>`;
    }

    function openCard(id) {
      const m = M.byId[id];
      const html = `<h3>${esc(m.name)}</h3>
        <div><span class="rag ${m.rag}">${m.rag}</span> <span class="muted">${esc(m.type)} · ${esc(m.region)} · Design Partner ${m.partner}</span></div>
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
        ${breakdownMini(id)}
`;
      document.getElementById('side-content').innerHTML = html;
      document.getElementById('side-card').hidden = false;
    }
    // ---------- route options (illustrative): current route + two alternative corridors, scored on real map layers
    const routeLayer = L.layerGroup().addTo(map);
    const optRenderer = L.canvas({ padding: 0.3 });
    let shownRoutes = null;
    const OPT_COL = ['#002B5C', '#00857A', '#7C3AED'];
    function showRoutes(sid, best) {
      routeLayer.clearLayers(); optParcels.clearLayers();
      const R = DCR.routes && DCR.routes.sections[sid];
      if (!R) return false;
      const b = L.latLngBounds([]);
      R.forEach((o, i) => {
        const ll = o.geometry.coordinates.map(([x, y]) => [y, x]);
        b.extend(ll);
        const rec = i === best;
        const line = L.polyline(ll, { color: OPT_COL[i], weight: rec ? 7 : 4, opacity: rec ? 1 : 0.85, dashArray: i ? '10 7' : null }).addTo(routeLayer);
        const tip = `<b>${esc(o.option)}</b>${rec ? ' <span class="tag real" style="background:#97D121;color:#1F2937;border:0">RECOMMENDED</span>' : ''}<br>`
          + `Protected sites crossed: <b>${o.protected_sites_crossed.length}</b> <span class="tag real">REAL</span>${o.protected_sites_crossed.length ? '<br><span style="color:#6B7280">' + esc(o.protected_sites_crossed.join(', ')) + '</span>' : ''}<br>`
          + `Households within 2 km: <b>${o.households_within_2km.toLocaleString('en-GB')}</b> <span class="tag real">REAL</span><br>`
          + `Objection rate: <b>${o.objection_rate_pct}%</b> · refused access: <b>${o.refused_access_share_pct}%</b> <span class="tag fake">FICTIONAL</span><br>`
          + `Length ${o.length_km} km · FEED cost +£${o.feed_cost_change_gbpk}k · +${o.programme_change_days} days <span class="tag fake">FICTIONAL</span>`;
        line.bindTooltip(tip + '<br><i style="color:#6B7280">Click for full comparison</i>', { sticky: true, className: 'zone-tooltip' });
        line.on('click', () => optionCard(sid, i, best));
        const mid = ll[Math.floor(ll.length / 2)];
        L.marker(mid, { icon: L.divIcon({ className: 'opt-label', html: `<span style="background:${OPT_COL[i]}">${i ? 'Option ' + i : 'Current'}${rec ? ' ★' : ''}</span>`, iconSize: null }) }).addTo(routeLayer);
      });
      // REAL land parcels along the alternative options (access status fictional), loaded per section on demand
      fetch(`data/route_parcels/${sid}.geojson`).then((r) => (r.ok ? r.json() : null)).then((gj) => {
        if (!gj || shownRoutes !== sid) return;
        L.geoJSON(gj, {
          renderer: optRenderer,
          style: (ft) => ({ color: LAND_COL[ft.properties.a], weight: 0.6, fillColor: LAND_COL[ft.properties.a], fillOpacity: 0.45 }),
          onEachFeature: (ft, l) => l.bindTooltip(`Land parcel on <b>Option ${ft.properties.o}</b> <span class="tag real">REAL</span><br>Access: <b>${ft.properties.a === 'Granted' ? 'agreed' : ft.properties.a === 'Unknown' ? 'not recorded' : ft.properties.a.toLowerCase()}</b> <span class="tag fake">FICTIONAL</span>`, { sticky: true }),
        }).addTo(optParcels);
      }).catch(() => {});
      shownRoutes = sid;
      closeCard();
      map.flyToBounds(b.pad(0.25), { duration: 0.8 });
      return true;
    }

    // full comparison of the route options for one section, clicked option highlighted
    function optionTable(sid, pick, best) {
      const R = DCR.routes.sections[sid], P = DCR.routes.parcels || {};
      const parcels = (i) => (i === 0 ? (DCR.parcelSummary && DCR.parcelSummary[sid] && DCR.parcelSummary[sid].parcels) : P[sid + ':' + i]);
      const n = (v) => (v == null ? '–' : v.toLocaleString('en-GB'));
      const rows = [
        ['Protected sites crossed', true, (o) => o.protected_sites_crossed.length, 'low'],
        ['International sites crossed (SAC/SPA/Ramsar)', true, (o) => o.international_sites_crossed, 'low'],
        ['Protected sites within 500 m', true, (o) => o.protected_sites_within_500m.length, 'low'],
        ['Households within 2 km', true, (o) => o.households_within_2km, 'low'],
        ['Areas (LSOAs) within 500 m', true, (o) => o.areas_within_500m, 'low'],
        ['High environmental sensitivity areas', true, (o) => o.high_env_areas_within_500m, 'low'],
        ['Land parcels within 150 m', true, (o, i) => parcels(i), 'low'],
        ['Survey completion %', false, (o) => o.survey_complete_pct, 'high'],
        ['Objection rate %', false, (o) => o.objection_rate_pct, 'low'],
        ['Refused land access %', false, (o) => o.refused_access_share_pct, 'low'],
        ['Length (km)', false, (o) => o.length_km, 'low'],
        ['Extra FEED cost (£k)', false, (o) => o.feed_cost_change_gbpk, 'low'],
        ['Extra programme time (days)', false, (o) => o.programme_change_days, 'low'],
      ];
      const head = R.map((o, i) => `<th class="${i === pick ? 'pick' : ''}">${i ? 'Option ' + i : 'Current'}</th>`).join('');
      const body = rows.map(([label, real, get, better]) => {
        const v = R.map((o, i) => get(o, i));
        const nums = v.filter((x) => x != null);
        const top = nums.length ? (better === 'low' ? Math.min(...nums) : Math.max(...nums)) : null;
        return `<tr><td>${label} <span class="tag ${real ? 'real' : 'fake'}">${real ? 'REAL' : 'FICT.'}</span></td>${v.map((x, i) => `<td class="num ${i === pick ? 'pick' : ''}">${n(x)}</td>`).join('')}</tr>`;
      }).join('');
      return `<table class="opt-table"><thead><tr><th></th>${head}</tr></thead><tbody>${body}</tbody></table>`;
    }
    DCR.routeTable = optionTable;
    function optionCard(sid, pick, best) {
      const R = DCR.routes.sections[sid];
      const o = R[pick];
      const list = (a) => (a.length ? a.map(esc).join(', ') : 'none');
      document.getElementById('side-content').innerHTML = `<h3>${esc(M.byId[sid].short)}: ${esc(o.option)}${pick === best ? ' <span class="rec">Recommended</span>' : ''}</h3>
        <p class="muted" style="margin:0 0 8px">Illustrative corridors, not real alignments.</p>
        ${optionTable(sid, pick, best)}
        <h4>Protected sites crossed by this option <span class="tag real">REAL</span></h4><p class="opt-list">${list(o.protected_sites_crossed)}</p>
        <h4>Within 500 m</h4><p class="opt-list">${list(o.protected_sites_within_500m)}</p>
        <p class="muted">Sources: Natural England, ONS Census 2021 / LSOA 2021, HM Land Registry INSPIRE (Crown copyright). Objection, survey, access, cost and time are fictional.</p>`;
      document.getElementById('side-card').hidden = false;
    }

    function closeCard() { document.getElementById('side-card').hidden = true; }
    document.getElementById('side-close').addEventListener('click', () => { closeCard(); resetStyles(); map.flyToBounds(mainBounds, { duration: 0.6 }); });

    DCR.map = { leaflet: map, select, highlight, setTab, showRoutes, clearRoutes: () => { routeLayer.clearLayers(); optParcels.clearLayers(); shownRoutes = null; }, setMetric: (k) => { if (!ZM[k]) return; const el = document.getElementById('zone-metric'); if (el) el.value = k; setZoneMetric(k); }, reset: () => { closeCard(); resetStyles(); routeLayer.clearLayers(); optParcels.clearLayers(); shownRoutes = null; setTab('areas'); const el = document.getElementById('zone-metric'); if (el) el.value = 'env_sensitivity'; setZoneMetric('env_sensitivity'); map.stop(); if (map.getContainer().offsetWidth) map.fitBounds(mainBounds, { animate: false }); }, showAll: () => map.flyToBounds(allBounds), fit: () => { map.stop(); map.invalidateSize(); map.fitBounds(mainBounds, { animate: false }); } };
    document.getElementById('map-reset').addEventListener('click', () => DCR.map.reset());
  };
})();
