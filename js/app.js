/* app.js – loads data, computes ALL metrics once, renders panels.
 * Every number on cards, tables, charts and assistant answers comes from DCR.M.
 */
(function () {
  'use strict';
  const DCR = (window.DCR = window.DCR || {});

  // ---------- formatting helpers
  const f = {
    k: (v) => '£' + Math.round(v).toLocaleString('en-GB') + 'k',
    m: (v) => '£' + (v / 1000).toFixed(2) + 'm',
    r2: (v) => (v == null || !isFinite(v) ? '–' : v.toFixed(2)),
    pct: (v) => (v == null || !isFinite(v) ? '–' : Math.round(v * 100) + '%'),
    pct1: (v) => (v == null || !isFinite(v) ? '–' : (v * 100).toFixed(1) + '%'),
    date: (s) => (s ? new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '–'),
    signedK: (v) => (v >= 0 ? '+' : '−') + '£' + Math.abs(Math.round(v)).toLocaleString('en-GB') + 'k',
  };
  DCR.fmt = f;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  DCR.esc = esc;

  DCR.ZONE_METRICS = {
    env_sensitivity: { label: 'Environmental sensitivity (1–5)', unit: '' },
    survey_complete_pct: { label: 'Survey completion %', unit: '%' },
    objection_rate_pct: { label: 'Consultation objection rate %', unit: '%' },
    landowners: { label: 'Landowners per zone', unit: '' },
    consultation_responses: { label: 'Consultation responses', unit: '' },
    social_value_index: { label: 'Social value index', unit: '' },
    land_access: { label: 'Land access status', unit: '' },
  };

  const RAG_COL = { Red: '#C00000', Amber: '#FFC000', Green: '#00B050' };
  DCR.RAG_COL = RAG_COL;
  function rag(cpi, spi) {
    if (cpi < 0.9 || spi < 0.9) return 'Red';
    if (cpi < 0.95 || spi < 0.95) return 'Amber';
    return 'Green';
  }
  const daysBetween = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);

  // ---------- metrics
  function computeMetrics(d, gis, ext) {
    const dataDate = d.meta.data_date;
    const actualMonths = d.meta.months.slice(0, d.meta.months.indexOf(d.meta.actuals_to) + 1);
    const isActual = (m) => actualMonths.includes(m);
    const openRisk = (r) => r.status !== 'Closed';
    const riskExp = (r) => (r.cost_exposure_gbpk * r.probability) / 5;

    const sections = d.sections.map((s) => {
      const rows = d.monthly_cost.filter((r) => r.section_id === s.id);
      const pv = rows.filter((r) => isActual(r.month)).reduce((a, r) => a + r.planned_gbpk, 0);
      const ev = rows.reduce((a, r) => a + (r.earned_gbpk || 0), 0);
      const ac = rows.reduce((a, r) => a + (r.actual_gbpk || 0), 0);
      const cpi = ev / ac, spi = ev / pv;
      const eac = ac + (s.allowance_gbpk - ev) / cpi;
      const ms = d.milestones.filter((m) => m.section_id === s.id);
      const next = ms.filter((m) => !m.actual_date).sort((a, b) => a.forecast_date.localeCompare(b.forecast_date))[0] || null;
      const risks = d.risks.filter((r) => r.section_id === s.id && openRisk(r)).sort((a, b) => b.score - a.score || b.cost_exposure_gbpk - a.cost_exposure_gbpk);
      const ifs = d.interfaces.filter((i) => i.section_id === s.id && i.status !== 'Agreed');
      return {
        id: s.id, name: s.name, short: s.name.split(' – ')[0], type: s.type, region: s.region, stage: s.stage,
        partner: s.design_partner, land_access: s.land_access,
        allowance: s.allowance_gbpk, pv, ev, ac, cpi, spi, eac, vac: s.allowance_gbpk - eac,
        spent_pct: ac / s.allowance_gbpk, rag: rag(cpi, spi),
        next_milestone: next, late_milestones: ms.filter((m) => !m.actual_date && m.status === 'Late').length,
        max_slip: Math.max(0, ...ms.filter((m) => !m.actual_date).map((m) => m.slip_days)),
        top_risks: risks.slice(0, 3), open_risks: risks.length, open_interfaces: ifs,
      };
    });
    const byId = Object.fromEntries(sections.map((s) => [s.id, s]));

    // portfolio
    const sum = (k) => sections.reduce((a, s) => a + s[k], 0);
    const P = { allowance: sum('allowance'), pv: sum('pv'), ev: sum('ev'), ac: sum('ac'), eac: sum('eac') };
    P.cpi = P.ev / P.ac; P.spi = P.ev / P.pv; P.vac = P.allowance - P.eac; P.spent_pct = P.ac / P.allowance;
    P.rag = rag(P.cpi, P.spi);

    // S-curve
    const months = d.meta.months;
    let cpv = 0, cev = 0, cac = 0;
    const scurve = months.map((m) => {
      const rows = d.monthly_cost.filter((r) => r.month === m);
      cpv += rows.reduce((a, r) => a + r.planned_gbpk, 0);
      const act = isActual(m);
      if (act) { cev += rows.reduce((a, r) => a + r.earned_gbpk, 0); cac += rows.reduce((a, r) => a + r.actual_gbpk, 0); }
      return { month: m, pv: cpv, ev: act ? cev : null, ac: act ? cac : null };
    });

    // deliverables by partner
    const partners = ['A', 'B'].map((p) => {
      const ds = d.deliverables.filter((x) => x.partner === p);
      const submitted = ds.filter((x) => x.submitted_date);
      const onTime = ds.filter((x) => x.submitted_date && x.submitted_date <= x.due_date);
      const ftAccept = submitted.filter((x) => x.review_status === 'Accepted' && x.resubmissions === 0);
      return {
        partner: p, label: 'Design Partner ' + p, due: ds.length, submitted: submitted.length,
        on_time_pct: onTime.length / ds.length, first_time_accept_pct: ftAccept.length / submitted.length,
        resubmissions: ds.reduce((a, x) => a + x.resubmissions, 0),
        rejected: ds.filter((x) => x.review_status === 'Rejected').length,
        sections: [...new Set(ds.map((x) => x.section_id))],
      };
    });
    const late = d.deliverables
      .filter((x) => !x.submitted_date || x.submitted_date > x.due_date || x.review_status === 'Rejected')
      .map((x) => ({ ...x, days_late: x.submitted_date ? Math.max(0, daysBetween(x.due_date, x.submitted_date)) : daysBetween(x.due_date, dataDate) }))
      .sort((a, b) => b.days_late - a.days_late);
    const allD = d.deliverables, allSub = allD.filter((x) => x.submitted_date);
    const deliv = {
      on_time_pct: allD.filter((x) => x.submitted_date && x.submitted_date <= x.due_date).length / allD.length,
      first_time_accept_pct: allSub.filter((x) => x.review_status === 'Accepted' && x.resubmissions === 0).length / allSub.length,
      late, partners,
    };

    // risks
    const open = d.risks.filter(openRisk);
    const risks = {
      open: open.length, high: open.filter((r) => r.score >= 15).length,
      expected_exposure: open.reduce((a, r) => a + riskExp(r), 0),
      top10: open.slice().sort((a, b) => b.score - a.score || b.cost_exposure_gbpk - a.cost_exposure_gbpk).slice(0, 10),
      open_list: open,
      by_category: {},
      stale: open.filter((r) => daysBetween(r.last_reviewed, dataDate) > 60).length,
    };
    open.forEach((r) => {
      const c = (risks.by_category[r.category] = risks.by_category[r.category] || { count: 0, exposure: 0, ids: [] });
      c.count++; c.exposure += riskExp(r); c.ids.push(r.id);
    });
    risks.consent = open.filter((r) => r.category === 'Consent' || r.category === 'Land access' || r.category === 'Environmental')
      .sort((a, b) => b.score - a.score).slice(0, 5);

    // changes
    const pending = d.changes.filter((c) => c.status === 'Submitted' || c.status === 'Under assessment');
    const decided = d.changes.filter((c) => c.decision_date);
    const changes = {
      pending: pending.length, pending_cost: pending.reduce((a, c) => a + c.cost_impact_gbpk, 0),
      approved_cost: d.changes.filter((c) => c.status === 'Approved').reduce((a, c) => a + c.cost_impact_gbpk, 0),
      avg_days_to_decision: decided.length ? decided.reduce((a, c) => a + daysBetween(c.date_raised, c.decision_date), 0) / decided.length : null,
      list: d.changes.slice().sort((a, b) => b.date_raised.localeCompare(a.date_raised)),
    };

    // interfaces
    const interfaces = {
      at_risk: d.interfaces.filter((i) => i.status === 'At risk').sort((a, b) => a.need_date.localeCompare(b.need_date)),
      in_discussion: d.interfaces.filter((i) => i.status === 'In discussion'),
      all: d.interfaces,
    };

    // milestones
    const msOpen = d.milestones.filter((m) => !m.actual_date);
    const milestones = {
      late: msOpen.filter((m) => m.status === 'Late').sort((a, b) => b.slip_days - a.slip_days),
      at_risk: msOpen.filter((m) => m.status === 'At risk'),
      complete: d.milestones.filter((m) => m.actual_date).length,
      total: d.milestones.length,
      consent: msOpen.filter((m) => /consultation|Consent/.test(m.name)).sort((a, b) => b.slip_days - a.slip_days),
    };

    // data quality
    const dq = d.data_quality.slice().sort((a, b) => b.fail_rate_pct - a.fail_rate_pct);

    // pipeline
    const pipeline = d.improvement_pipeline.map((p) => ({ ...p, priority: p.value * 2 - p.effort, quick_win: p.value >= 4 && p.effort <= 2 }))
      .sort((a, b) => b.priority - a.priority || b.hours_saved_per_month - a.hours_saved_per_month);
    const pipeSummary = {
      total_hours: pipeline.reduce((a, p) => a + p.hours_saved_per_month, 0),
      live_hours: pipeline.filter((p) => p.status === 'Live' || p.status === 'In delivery').reduce((a, p) => a + p.hours_saved_per_month, 0),
      quick_wins: pipeline.filter((p) => p.quick_win),
    };

    // GIS zones (fictional) per section
    let gisM = null;
    if (gis) {
      gisM = {};
      sections.forEach((s) => {
        const z = gis.features.map((x) => x.properties).filter((p) => p.section_id === s.id);
        if (!z.length) return;
        gisM[s.id] = {
          zones: z.length,
          avg_survey: Math.round(z.reduce((a, p) => a + p.survey_complete_pct, 0) / z.length),
          high_env: z.filter((p) => p.env_sensitivity >= 4).length,
          unknown: z.filter((p) => p.land_access === 'Unknown').length,
          refused: z.filter((p) => p.land_access === 'Refused').length,
          avg_objection: z.reduce((a, p) => a + p.objection_rate_pct, 0) / z.length,
        };
      });
    }

    // External public data (National Gas Data Portal snapshot)
    let extM = null;
    if (ext && ext.days && ext.days.length) {
      const days = ext.days;
      const stat = (key) => {
        const v = days.filter((x) => x[key] != null);
        const vals = v.map((x) => x[key]);
        return { latest: vals[vals.length - 1], latest_day: v[v.length - 1].gas_day, avg: vals.reduce((a, b) => a + b, 0) / vals.length, min: Math.min(...vals), max: Math.max(...vals) };
      };
      const groups = { Easington: stat('Easington'), Teesside: stat('Teesside') };
      const demand = stat('NTS demand');
      const dem = days.filter((x) => x['NTS demand'] != null);
      const windows = [];
      for (let i = 0; i + 7 <= dem.length; i++) {
        const w = dem.slice(i, i + 7);
        windows.push({ start: w[0].gas_day, end: w[6].gas_day, avg: w.reduce((a, x) => a + x['NTS demand'], 0) / 7,
          entry: w.reduce((a, x) => a + (x.Easington || 0) + (x.Teesside || 0), 0) / 7 });
      }
      windows.sort((a, b) => a.avg - b.avg);
      const low = windows[0], high = windows[windows.length - 1];
      const latest7 = dem.slice(-7).reduce((a, x) => a + x['NTS demand'], 0) / Math.min(7, dem.length);
      extM = { days: days.length, from: ext.date_from, to: ext.date_to, snapshot: ext.snapshot_date, groups, demand, low_window: low, high_window: high, latest7, ratio: latest7 / low.avg,
        outage_risks: d.risks.filter((r) => /Outage window/i.test(r.title) && r.status !== 'Closed') };
    }

    return { dataDate, gis: gisM, ext: extM, sections, byId, P, scurve, deliv, risks, changes, interfaces, milestones, dq, pipeline, pipeSummary };
  }

  // ---------- renderers
  function kpi(label, value, meaning, cls, formula) {
    return `<div class="kpi ${cls || ''}"><div class="label">${label}</div><div class="value">${value}</div><div class="meaning">${meaning || ''}</div>${formula ? `<div class="formula">${formula}</div>` : ''}</div>`;
  }
  const ragOf = (v) => (v < 0.9 ? 'red' : v < 0.95 ? 'amber' : 'green');

  function renderKPIs(M) {
    const P = M.P;
    document.getElementById('kpi-note').textContent = `(year to date, actuals to ${f.date(M.dataDate)}, £k)`;
    const pence = Math.round(P.cpi * 100), donePct = Math.round(P.spi * 100);
    document.getElementById('kpi-grid').innerHTML = [
      kpi('Budget for the year<br><small>(allowance)</small>', f.k(P.allowance), 'Money approved by the regulator for this year’s work on 6 sections.'),
      kpi('Spent so far<br><small>(actual cost, AC)</small>', f.k(P.ac), 'What we have actually paid out to date.'),
      kpi('Value of work done<br><small>(earned value, EV)</small>', f.k(P.ev), `Budget value of the work actually finished. Plan by now was ${f.k(P.pv)} (planned value, PV).`),
      kpi('Cost efficiency<br><small>(CPI)</small>', f.r2(P.cpi), `We get ${pence}p of work for every £1 spent. ${P.cpi < 1 ? 'Below 1 = over cost.' : '1 or more = on or under cost.'}`, ragOf(P.cpi), '= value of work done ÷ spent so far'),
      kpi('Schedule efficiency<br><small>(SPI)</small>', f.r2(P.spi), `We have done ${donePct}% of the work planned by now. ${P.spi < 1 ? 'Below 1 = behind.' : '1 or more = on time.'}`, ragOf(P.spi), '= value of work done ÷ planned by now'),
      kpi('Forecast final cost<br><small>(estimate at completion, EAC)</small>', f.k(P.eac), `If today’s efficiency continues. ${P.vac < 0 ? 'Over' : 'Under'} budget by ${f.k(Math.abs(P.vac))} (variance at completion, VAC).`, P.vac < 0 ? 'red' : 'green', '= spent + remaining work ÷ cost efficiency'),
      kpi('Budget used', f.pct(P.spent_pct), `${f.k(P.allowance - P.ac)} of the year’s budget is left.`, '', '= spent so far ÷ budget'),
      kpi('Open risks', M.risks.open, `${M.risks.high} are high (score 15+). Likely cost if they happen, weighted by chance: ${f.k(M.risks.expected_exposure)}.`, M.risks.high ? 'amber' : ''),
      kpi('Changes awaiting decision', M.changes.pending, `Requests to change scope, cost or dates. Possible extra cost: ${f.k(M.changes.pending_cost)}.`, M.changes.pending > 3 ? 'amber' : ''),
    ].join('');
  }

  function renderSectionTable(M) {
    const rows = M.sections.map((s) => `<tr class="clickable" data-sid="${s.id}">
      <td>${esc(s.short)}</td><td>${esc(s.stage)}</td>
      <td class="num">${f.k(s.allowance)}</td><td class="num">${f.k(s.ac)}</td>
      <td class="num">${f.r2(s.cpi)}</td><td class="num">${f.r2(s.spi)}</td>
      <td class="num">${f.k(s.eac)}</td><td class="num">${f.signedK(s.vac)}</td>
      <td><span class="rag ${s.rag}">${s.rag}</span></td></tr>`).join('');
    const P = M.P;
    document.getElementById('section-table').innerHTML = `<thead><tr><th>Section</th><th>Stage</th><th class="num" title="Money approved for this section this year">Budget</th><th class="num" title="Actual cost: money paid out so far">Spent<br><small>(AC)</small></th><th class="num" title="Cost performance index: value of work done ÷ spent. Below 1 = over cost">Cost efficiency<br><small>(CPI)</small></th><th class="num" title="Schedule performance index: value of work done ÷ planned by now. Below 1 = behind">Schedule efficiency<br><small>(SPI)</small></th><th class="num" title="Estimate at completion: forecast final cost if today's efficiency continues">Forecast final cost<br><small>(EAC)</small></th><th class="num" title="Variance at completion: budget − forecast final cost. Negative = over budget">Forecast over / under<br><small>(VAC)</small></th><th title="Red / Amber / Green status">Status<br><small>(RAG)</small></th></tr></thead>
      <tbody>${rows}<tr style="font-weight:700"><td>All sections</td><td></td><td class="num">${f.k(P.allowance)}</td><td class="num">${f.k(P.ac)}</td><td class="num">${f.r2(P.cpi)}</td><td class="num">${f.r2(P.spi)}</td><td class="num">${f.k(P.eac)}</td><td class="num">${f.signedK(P.vac)}</td><td><span class="rag ${P.rag}">${P.rag}</span></td></tr></tbody>`;
    bindSectionClicks(document.getElementById('section-table'));
  }

  function bindSectionClicks(root) {
    root.querySelectorAll('[data-sid]').forEach((el) =>
      el.addEventListener('click', () => {
        DCR.map && DCR.map.select(el.dataset.sid);
        document.getElementById('map-section').scrollIntoView();
      }));
  }

  function renderTimeline(M, d) {
    const W = 1200, rowH = 46, left = 190, right = 20, top = 26;
    const t0 = new Date('2026-04-01'), t1 = new Date('2028-03-31');
    const x = (s) => left + ((new Date(s) - t0) / (t1 - t0)) * (W - left - right);
    const H = top + rowH * M.sections.length + 10;
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Milestone timeline">`;
    // month gridlines
    for (let dt = new Date(t0); dt <= t1; dt.setMonth(dt.getMonth() + 3)) {
      const iso = dt.toISOString().slice(0, 10), xx = x(iso);
      svg += `<line x1="${xx}" x2="${xx}" y1="${top - 6}" y2="${H}" stroke="#EEF0F2"/>`;
      svg += `<text class="axis" x="${xx}" y="14" text-anchor="middle">${dt.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' })}</text>`;
    }
    const xt = x(M.dataDate);
    svg += `<line x1="${xt}" x2="${xt}" y1="${top - 8}" y2="${H}" stroke="#111827" stroke-width="1.5" stroke-dasharray="4 3"/>`;
    M.sections.forEach((s, i) => {
      const y = top + i * rowH + rowH / 2;
      svg += `<rect x="0" y="${y - rowH / 2 + 2}" width="${W}" height="${rowH - 4}" fill="${i % 2 ? '#fff' : '#FAFBFB'}" opacity=".7"/>`;
      svg += `<circle cx="10" cy="${y}" r="5" fill="${RAG_COL[s.rag]}"/>`;
      svg += `<text class="row-label" data-sid="${s.id}" x="22" y="${y + 4}">${esc(s.short)} · ${esc(s.stage)}</text>`;
      d.milestones.filter((m) => m.section_id === s.id).forEach((m, j) => {
        const xb = x(m.baseline_date), xf = x(m.forecast_date);
        const slipped = m.slip_days > 0 && !m.actual_date && m.slip_days >= 1;
        const done = !!m.actual_date;
        const col = slipped ? (m.slip_days >= 30 ? '#C00000' : '#E07A00') : '#0F766E';
        const dy = (j % 2 ? 7 : -7);
        svg += `<line x1="${xb}" x2="${xf}" y1="${y + dy}" y2="${y + dy}" stroke="${slipped ? col : '#9CA3AF'}" stroke-width="2"/>`;
        svg += `<rect x="${xb - 4}" y="${y + dy - 4}" width="8" height="8" transform="rotate(45 ${xb} ${y + dy})" fill="#fff" stroke="#6B7280" stroke-width="1.5"><title>${esc(m.name)} – baseline ${f.date(m.baseline_date)}</title></rect>`;
        svg += `<rect x="${xf - 5}" y="${y + dy - 5}" width="10" height="10" transform="rotate(45 ${xf} ${y + dy})" fill="${done ? (m.slip_days > 0 ? '#9CA3AF' : '#0F766E') : col}" opacity="${done ? 0.7 : 1}"><title>${esc(s.short)}: ${esc(m.name)}
Baseline ${f.date(m.baseline_date)} · ${done ? 'Actual ' + f.date(m.actual_date) : 'Forecast ' + f.date(m.forecast_date)}
Slip ${m.slip_days} days · ${m.status}</title></rect>`;
      });
    });
    svg += '</svg>';
    const el = document.getElementById('timeline');
    el.innerHTML = svg + `<p class="note">Hover a diamond for detail. ${M.milestones.late.length} open milestones are 30+ days late; ${M.milestones.at_risk.length} more are slipping. Completed milestones are greyed.</p>`;
    bindSectionClicks(el);
  }

  function renderPartners(M) {
    document.getElementById('partner-kpis').innerHTML = M.deliv.partners.map((p) => `<div class="pk"><b>${p.label}</b>
      <div><span>On time</span><span>${f.pct(p.on_time_pct)}</span></div>
      <div><span>First-time acceptance</span><span>${f.pct(p.first_time_accept_pct)}</span></div>
      <div><span>Resubmissions</span><span>${p.resubmissions}</span></div>
      <div><span>Deliverables due</span><span>${p.due}</span></div></div>`).join('');
    const rows = M.deliv.late.slice(0, 14).map((x) => {
      const cls = x.review_status === 'Rejected' ? 'bad' : x.review_status === 'Comments' ? 'warn' : x.review_status === 'Accepted' ? 'good' : '';
      return `<tr class="clickable" data-sid="${x.section_id}"><td>${x.id}</td><td>${M.byId[x.section_id].short}</td><td>${x.partner}</td><td class="wrap">${esc(x.deliverable)}</td><td>${f.date(x.due_date)}</td><td class="num">${x.days_late}</td><td><span class="pill ${cls}">${x.review_status}</span></td></tr>`;
    }).join('');
    const t = document.getElementById('deliv-table');
    t.innerHTML = `<thead><tr><th>ID</th><th>Section</th><th>Partner</th><th>Deliverable</th><th>Due</th><th class="num">Days late</th><th>Review</th></tr></thead><tbody>${rows}</tbody>`;
    bindSectionClicks(t);
  }

  let heatSel = null;
  function heatColour(score) {
    if (score >= 15) return '#F4B6B6';
    if (score >= 8) return '#FFE7A3';
    return '#C9EED9';
  }
  function renderHeat(M) {
    const cells = [];
    for (let p = 5; p >= 1; p--) {
      cells.push(`<div class="axis-lab">${p}</div>`);
      for (let i = 1; i <= 5; i++) {
        const n = M.risks.open_list.filter((r) => r.probability === p && r.impact === i).length;
        const sel = heatSel && heatSel.p === p && heatSel.i === i ? ' sel' : '';
        cells.push(`<div class="cell${n ? '' : ' empty'}${sel}" data-p="${p}" data-i="${i}" style="background:${heatColour(p * i)}" title="P${p} × I${i} = ${p * i}">${n || ''}</div>`);
      }
    }
    cells.push('<div></div>');
    for (let i = 1; i <= 5; i++) cells.push(`<div class="axis-lab">${i}</div>`);
    const h = document.getElementById('heatmap');
    h.innerHTML = cells.join('');
    h.querySelectorAll('.cell:not(.empty)').forEach((c) => c.addEventListener('click', () => {
      const p = +c.dataset.p, i = +c.dataset.i;
      heatSel = heatSel && heatSel.p === p && heatSel.i === i ? null : { p, i };
      renderHeat(M); renderRiskTable(M);
    }));
  }

  function renderRiskTable(M) {
    let list = M.risks.top10, title = 'Top 10 risks (by score)';
    if (heatSel) {
      list = M.risks.open_list.filter((r) => r.probability === heatSel.p && r.impact === heatSel.i);
      title = `Risks at probability ${heatSel.p} × impact ${heatSel.i}`;
    }
    document.getElementById('risk-list-title').innerHTML = esc(title) + (heatSel ? ' <button class="link-btn" id="clear-heat">clear filter</button>' : '');
    const rows = list.map((r) => `<tr class="clickable" data-sid="${r.section_id}"><td>${r.id}</td><td>${M.byId[r.section_id].short}</td><td class="wrap">${esc(r.title)}</td><td>${r.category}</td><td class="num"><b>${r.score}</b></td><td class="num">${f.k(r.cost_exposure_gbpk)}</td><td>${r.owner_role}</td><td>${r.status}</td></tr>`).join('');
    const t = document.getElementById('risk-table');
    t.innerHTML = `<thead><tr><th>ID</th><th>Section</th><th>Risk</th><th>Category</th><th class="num">Score</th><th class="num">Exposure</th><th>Owner</th><th>Status</th></tr></thead><tbody>${rows}</tbody>`;
    bindSectionClicks(t);
    const c = document.getElementById('clear-heat');
    if (c) c.addEventListener('click', () => { heatSel = null; renderHeat(M); renderRiskTable(M); });
  }

  function renderChanges(M) {
    const C = M.changes;
    document.getElementById('change-kpis').innerHTML = `<span>Pending <b>${C.pending}</b></span><span>Approved cost impact <b>${f.k(C.approved_cost)}</b></span><span>Avg days to decision <b>${C.avg_days_to_decision == null ? '–' : Math.round(C.avg_days_to_decision)}</b></span>`;
    const cls = { Approved: 'good', Rejected: 'bad', 'Under assessment': 'warn', Submitted: 'warn' };
    const t = document.getElementById('change-table');
    t.innerHTML = `<thead><tr><th>ID</th><th>Section</th><th>Change</th><th>Raised</th><th>Status</th><th class="num">Cost</th><th class="num">Days</th></tr></thead><tbody>${C.list.map((c) =>
      `<tr class="clickable" data-sid="${c.section_id}"><td>${c.id}</td><td>${M.byId[c.section_id].short}</td><td class="wrap">${esc(c.title)}</td><td>${f.date(c.date_raised)}</td><td><span class="pill ${cls[c.status]}">${c.status}</span></td><td class="num">${f.k(c.cost_impact_gbpk)}</td><td class="num">${c.schedule_impact_days}</td></tr>`).join('')}</tbody>`;
    bindSectionClicks(t);

    const it = document.getElementById('interface-table');
    const ifs = M.interfaces.at_risk.concat(M.interfaces.in_discussion);
    it.innerHTML = `<thead><tr><th>ID</th><th>Section</th><th>Counterparty</th><th>Description</th><th>Need date</th><th>Status</th></tr></thead><tbody>${ifs.map((i) =>
      `<tr class="clickable" data-sid="${i.section_id}"><td>${i.id}</td><td>${M.byId[i.section_id].short}</td><td>${i.counterparty_type}</td><td class="wrap">${esc(i.description)}</td><td>${f.date(i.need_date)}</td><td><span class="pill ${i.status === 'At risk' ? 'bad' : 'warn'}">${i.status}</span></td></tr>`).join('')}</tbody>`;
    bindSectionClicks(it);
  }

  function renderQuality(M) {
    document.getElementById('dq-list').innerHTML = M.dq.slice(0, 3).map((q) => `<li><b>${q.fail_rate_pct}%</b> – ${esc(q.check)} <span class="muted">(${esc(q.source)})</span></li>`).join('');
  }

  function renderPipeline(M) {
    const cls = { Live: 'good', 'In delivery': 'good', Backlog: 'warn', Discovery: 'warn', Idea: '' };
    document.getElementById('pipeline-table').innerHTML = `<thead><tr><th>#</th><th>Improvement</th><th>Area</th><th class="num">Value</th><th class="num">Effort</th><th class="num">Priority</th><th class="num">Hrs/mo</th><th>Status</th></tr></thead><tbody>${M.pipeline.map((p, i) =>
      `<tr><td>${i + 1}</td><td class="wrap">${esc(p.improvement)}${p.quick_win ? ' <span class="pill good">quick win</span>' : ''}</td><td>${p.area}</td><td class="num">${p.value}</td><td class="num">${p.effort}</td><td class="num"><b>${p.priority}</b></td><td class="num">${p.hours_saved_per_month}</td><td><span class="pill ${cls[p.status]}">${p.status}</span></td></tr>`).join('')}
      <tr style="font-weight:700"><td></td><td>Total if all delivered</td><td></td><td></td><td></td><td></td><td class="num">${M.pipeSummary.total_hours}</td><td></td></tr></tbody>`;
  }

  function renderExternal(M, ext) {
    const sec = document.getElementById('external');
    if (!M.ext) { sec.querySelector('.two-col').innerHTML = '<p class="muted">External snapshot not available.</p>'; return; }
    const E = M.ext;
    document.getElementById('ext-snapshot').textContent = `(snapshot date ${f.date(E.snapshot)})`;
    document.getElementById('ext-source').innerHTML = `Source: <a href="${ext.source_url}" target="_blank" rel="noopener">National Gas Transmission Data Portal</a> – Find Gas Data API, D+1 physical entry volumes (Easington: Langeled, Dimlington, York, Amethyst; Teesside: CATS, PX) and NTS demand actual. Gas days ${f.date(E.from)} – ${f.date(E.to)}. <a href="${ext.disclaimer_url}" target="_blank" rel="noopener">Data disclaimer</a> · <a href="${ext.terms_url}" target="_blank" rel="noopener">Terms</a>.`;
    document.getElementById('ext-kpis').innerHTML = `<span>NTS demand, last 7 days <b>${E.latest7.toFixed(0)}</b> mcm/d</span><span>Lowest 7-day window <b>${E.low_window.avg.toFixed(0)}</b> mcm/d</span><span>Ratio <b>${E.ratio.toFixed(1)}×</b></span>`;
    const ins = [
      `Lowest-demand week in the snapshot: <b>${f.date(E.low_window.start)} – ${f.date(E.low_window.end)}</b> (NTS demand avg ${E.low_window.avg.toFixed(0)} mcm/d; Easington + Teesside entry avg ${E.low_window.entry.toFixed(0)} mcm/d).`,
      `Demand in the last 7 days is ${E.ratio.toFixed(1)}× that low point. A winter tie-in outage would remove capacity when the system needs it most.`,
      `Easington entry ranged ${E.groups.Easington.min.toFixed(0)}–${E.groups.Easington.max.toFixed(0)} mcm/d; Teesside ${E.groups.Teesside.min.toFixed(0)}–${E.groups.Teesside.max.toFixed(0)} mcm/d.`,
      `Action for the (fictional) programme: lock tie-in outage requests into the summer window early. Linked risk${E.outage_risks.length === 1 ? '' : 's'}: ${E.outage_risks.map((r) => `${r.id} (${M.byId[r.section_id].short}, score ${r.score})`).join(', ') || 'none open'}.`,
    ];
    document.getElementById('ext-insights').innerHTML = ins.map((x) => `<li>${x}</li>`).join('');
  }

  // ---------- key messages: one sentence per panel, read out when presenting
  function keyMessages(M) {
    const P = M.P, red = M.sections.filter((s) => s.rag === 'Red');
    const overCost = M.sections.filter((s) => s.cpi < 0.9), behind = M.sections.filter((s) => s.spi < 0.9);
    const pb = M.deliv.partners.slice().sort((a, b) => a.on_time_pct - b.on_time_pct);
    const worstD = M.sections.slice().sort((a, b) => a.spi - b.spi)[0];
    const gD = M.gis && M.gis[worstD.id];
    const bestG = M.gis && Object.entries(M.gis).sort((a, b) => b[1].avg_survey - a[1].avg_survey)[0];
    const msgs = {
      'map-section': `${red.length} of ${M.sections.length} sections are Red: ${red.map((s) => s.short).join(', ')}. ` + (gD ? `The map shows why ${worstD.short} is behind: only ${gD.avg_survey}% of surveys are complete there (vs ${bestG[1].avg_survey}% in ${M.byId[bestG[0]].short}), and land access has been refused in ${gD.refused} zones.` : ''),
      kpis: `We get ${Math.round(P.cpi * 100)}p of work for every £1 spent and have done ${Math.round(P.spi * 100)}% of the planned work. If that continues we will spend ${f.m(P.eac)} against a ${f.m(P.allowance)} budget: ${f.m(Math.abs(P.vac))} ${P.vac < 0 ? 'over' : 'under'}.`,
      cost: `${overCost.map((s) => s.short).join(' and ')} ${overCost.length === 1 ? 'is' : 'are'} the cost problem; ${behind.map((s) => s.short).join(' and ')} ${behind.length === 1 ? 'is' : 'are'} the schedule problem. The red line (spent) sits above the green line (value of work done), which means over cost.`,
      milestones: `${M.milestones.late.length} open milestones are more than 30 days late, mostly consultation and consent dates – the critical path in this design stage.`,
      partners: `${pb[0].label} delivers ${f.pct(pb[0].on_time_pct)} on time with ${f.pct(pb[0].first_time_accept_pct)} accepted first time, against ${f.pct(pb[1].on_time_pct)} / ${f.pct(pb[1].first_time_accept_pct)} for ${pb[1].label}. That is the evidence for a performance conversation.`,
      risk: `${M.risks.open} open risks, ${M.risks.high} of them high. Likely cost weighted by chance: ${f.k(M.risks.expected_exposure)}. ${M.changes.pending} change requests are waiting for a decision (${f.k(M.changes.pending_cost)}); ${M.interfaces.at_risk.length} interfaces with other parties are at risk.`,
      quality: `The dashboard is only as good as the data behind it. Weakest check: “${M.dq[0].check}” fails ${M.dq[0].fail_rate_pct}% of the time. Fixing data at source is cheaper than fixing the report every month.`,
      pipeline: `Ten improvement ideas, ranked by value against effort. Together they save about ${M.pipeSummary.total_hours} staff hours a month. Quick wins to start with: ${M.pipeSummary.quick_wins.map((q) => q.improvement.toLowerCase()).join('; ')}.`,
      external: M.ext ? `Real public data: national gas demand in the last 7 days was ${M.ext.ratio.toFixed(1)}× the lowest week (${f.date(M.ext.low_window.start)} – ${f.date(M.ext.low_window.end)}). So pipeline tie-in shutdowns should be booked for summer, and early.` : '',
    };
    return msgs;
  }
  function renderKeyMessages(M) {
    const msgs = (DCR.keyMessages = keyMessages(M));
    Object.entries(msgs).forEach(([id, txt]) => {
      const sec = document.getElementById(id);
      if (!sec || !txt) return;
      const el = document.createElement('div');
      el.className = 'key-msg';
      el.innerHTML = `<span class="km-tag">Key message</span> ${esc(txt)}`;
      const h = sec.querySelector('h2');
      h ? h.insertAdjacentElement('afterend', el) : sec.prepend(el);
    });
  }

  // ---------- boot
  async function boot() {
    let data, gis = null, ext = null;
    const getJSON = (u) => fetch(u, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(u); return r.json(); });
    try {
      [data, gis, ext] = await Promise.all([
        getJSON('data/data.json'),
        getJSON('data/gis_zones.geojson').catch(() => null),
        getJSON('data/external_nationalgas.json').catch(() => null),
      ]);
    } catch (e) {
      document.querySelector('main').insertAdjacentHTML('afterbegin', '<p class="warn" style="color:#C00000">Could not load data/data.json. Run a local server: python -m http.server</p>');
      throw e;
    }
    DCR.data = data;
    DCR.gis = gis; DCR.ext = ext;
    const M = (DCR.M = computeMetrics(data, gis, ext));
    document.getElementById('data-date').textContent = `Hydrogen & CO2 FEED portfolio (fictional) · data date ${f.date(M.dataDate)} · £k`;

    renderKPIs(M);
    renderSectionTable(M);
    renderTimeline(M, data);
    renderPartners(M);
    renderHeat(M);
    renderRiskTable(M);
    renderChanges(M);
    renderQuality(M);
    renderPipeline(M);
    renderExternal(M, ext);
    renderKeyMessages(M);

    // each module guarded so one failure (e.g. CDN offline) does not stop the rest
    try { DCR.initMap && DCR.initMap(data, M, gis, ext); } catch (e) { console.error('map', e); }
    try { DCR.initCharts && DCR.initCharts(M, ext); } catch (e) { console.error('charts', e); }
    try { DCR.initAssistant && DCR.initAssistant(M); } catch (e) { console.error('assistant', e); }
  }
  document.addEventListener('DOMContentLoaded', boot);
})();
