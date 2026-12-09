/* map.js – Leaflet map. Routes are ILLUSTRATIVE ONLY, not real alignments. */
(function () {
  'use strict';
  const DCR = (window.DCR = window.DCR || {});
  const LAND_COL = { Granted: '#00B050', Pending: '#FFC000', Refused: '#C00000' };
  const IF_COL = { 'At risk': '#C00000', 'In discussion': '#FFC000', Agreed: '#00B050' };

  DCR.initMap = function (data, M) {
    if (typeof L === 'undefined') {
      document.getElementById('map').innerHTML = '<p style="padding:20px">Map library could not load (offline?). The rest of the dashboard still works.</p>';
      return;
    }
    const f = DCR.fmt, esc = DCR.esc;
    const map = L.map('map', { zoomSnap: 0.25, scrollWheelZoom: false });
    L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
      maxZoom: 12, subdomains: 'abcd',
      attribution: '© OpenStreetMap contributors © CARTO · Illustrative routes, not real alignments',
    }).addTo(map);
    map.on('focus', () => map.scrollWheelZoom.enable());
    map.on('blur', () => map.scrollWheelZoom.disable());

    const groups = { sections: L.layerGroup(), land: L.layerGroup(), interfaces: L.layerGroup(), risks: L.layerGroup() };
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
      layer.bindTooltip(`<b>${esc(m.short)}</b> · ${m.rag}<br>CPI ${f.r2(m.cpi)} · SPI ${f.r2(m.spi)}`, { sticky: true });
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
      document.getElementById('map-legend').innerHTML = h;
    }
    renderLegend();

    const allBounds = L.latLngBounds(data.sections.flatMap(latlngsOf)).pad(0.08);
    const mainBounds = L.latLngBounds(data.sections.filter((s) => s.geometry.type === 'LineString').flatMap(latlngsOf)).pad(0.15);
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

    function openCard(id) {
      const m = M.byId[id];
      const nm = m.next_milestone;
      const html = `<h3>${esc(m.name)}</h3>
        <div><span class="rag ${m.rag}">${m.rag}</span> <span class="muted">${esc(m.type)} · ${esc(m.region)} · ${esc(m.stage)} · Design Partner ${m.partner}</span></div>
        <div class="metrics">
          <div><b>${f.r2(m.cpi)}</b><span>CPI</span></div>
          <div><b>${f.r2(m.spi)}</b><span>SPI</span></div>
          <div><b>${f.pct(m.spent_pct)}</b><span>Allowance spent</span></div>
          <div><b>${f.k(m.allowance)}</b><span>Allowance</span></div>
          <div><b>${f.k(m.eac)}</b><span>EAC</span></div>
          <div><b>${f.signedK(m.vac)}</b><span>VAC</span></div>
        </div>
        <div class="muted">Land access: <b>${m.land_access}</b></div>
        <h4>Next milestone</h4>
        ${nm ? `<div>${esc(nm.name)} – ${f.date(nm.forecast_date)} <span class="pill ${nm.status === 'Late' ? 'bad' : nm.status === 'At risk' ? 'warn' : 'good'}">${nm.slip_days ? '+' + nm.slip_days + 'd' : 'on baseline'}</span></div>` : '<div class="muted">None open</div>'}
        <h4>Top risks</h4>
        ${m.top_risks.length ? '<ul>' + m.top_risks.map((r) => `<li>${esc(r.title)} <b>(${r.score})</b></li>`).join('') + '</ul>' : '<div class="muted">No open risks</div>'}
        <h4>Open interfaces</h4>
        ${m.open_interfaces.length ? '<ul>' + m.open_interfaces.map((i) => `<li>${esc(i.counterparty_type)} – need ${f.date(i.need_date)} <span class="pill ${i.status === 'At risk' ? 'bad' : 'warn'}">${i.status}</span></li>`).join('') + '</ul>' : '<div class="muted">None</div>'}`;
      document.getElementById('side-content').innerHTML = html;
      document.getElementById('side-card').hidden = false;
    }
    function closeCard() { document.getElementById('side-card').hidden = true; }
    document.getElementById('side-close').addEventListener('click', () => { closeCard(); resetStyles(); map.flyToBounds(mainBounds, { duration: 0.6 }); });

    DCR.map = { select, highlight, reset: () => { closeCard(); resetStyles(); map.flyToBounds(mainBounds); }, showAll: () => map.flyToBounds(allBounds) };
  };
})();
