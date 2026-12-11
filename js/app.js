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
    env_sensitivity: { label: 'REAL · Environmental sensitivity (1–5)', unit: '', real: true, src: 'Natural England protected sites' },
    households: { label: 'REAL · Households (Census 2021)', unit: '', real: true, src: 'ONS Census 2021 (Nomis TS041)' },
    survey_complete_pct: { label: 'FICTIONAL · Survey completion %', unit: '%' },
    objection_rate_pct: { label: 'FICTIONAL · Consultation objection rate %', unit: '%' },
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
          households_2km: z.filter((p) => p.distance_to_route_km <= 2).reduce((a, p) => a + (p.households || 0), 0),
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
  // KPI tile: label, big number, one short line. The longer explanation and the sum sit in the hover tooltip.
  function kpi(label, value, sub, cls, why) {
    return `<div class="kpi ${cls || ''}" title="${esc(why || '')}"><div class="label">${label}</div><div class="value">${value}</div><div class="sub">${sub || ''}</div></div>`;
  }
  const ragOf = (v) => (v < 0.9 ? 'red' : v < 0.95 ? 'amber' : 'green');

  function renderKPIs(M) {
    const P = M.P;
    document.getElementById('kpi-note').textContent = `£k · to ${f.date(M.dataDate)}`;
    document.getElementById('kpi-grid').innerHTML = [
      kpi('Budget', f.k(P.allowance), 'this year', '', 'FEED budget approved for this year, 6 sections'),
      kpi('Spent', f.k(P.ac), `${f.pct(P.spent_pct)} used`, '', `Actual cost (AC). ${f.k(P.allowance - P.ac)} left`),
      kpi('Work done', f.k(P.ev), `plan ${f.k(P.pv)}`, '', 'Earned value (EV) vs planned value (PV)'),
      kpi('Cost efficiency', f.r2(P.cpi), `${Math.round(P.cpi * 100)}p per £1`, ragOf(P.cpi), `CPI = EV ÷ AC = ${f.k(P.ev)} ÷ ${f.k(P.ac)}. Below 1 = over cost`),
      kpi('Schedule efficiency', f.r2(P.spi), `${Math.round(P.spi * 100)}% of plan`, ragOf(P.spi), `SPI = EV ÷ PV = ${f.k(P.ev)} ÷ ${f.k(P.pv)}. Below 1 = behind`),
      kpi('Forecast cost', f.k(P.eac), `${P.vac < 0 ? 'over' : 'under'} by ${f.k(Math.abs(P.vac))}`, P.vac < 0 ? 'red' : 'green', `EAC = AC + (budget − EV) ÷ CPI, if today's efficiency continues`),
      kpi('Open risks', M.risks.open, `${M.risks.high} high`, M.risks.high ? 'amber' : '', `Expected exposure ${f.k(M.risks.expected_exposure)} (cost × chance)`),
      kpi('Pending changes', M.changes.pending, f.k(M.changes.pending_cost), M.changes.pending > 3 ? 'amber' : '', 'Change requests awaiting a decision, possible extra cost'),
    ].join('');
    // at a glance: three plain statements a manager can read in five seconds
    const worst = M.sections.slice().sort((a, b) => a.spi - b.spi)[0];
    const over = M.sections.slice().sort((a, b) => a.vac - b.vac)[0];
    const pv = (x) => Math.round((100 * x.pv) / x.allowance), ev = (x) => Math.round((100 * x.ev) / x.allowance);
    document.getElementById('glance').innerHTML = `
      <div class="gl ${P.rag}"><span>Overall</span><b>${P.rag}</b><em>${P.vac < 0 ? 'Forecast over budget by ' + f.k(-P.vac) : 'On budget'}</em></div>
      <a class="gl Red" href="#map" data-sid="${worst.id}"><span>Most behind</span><b>${esc(worst.short)}</b><em>Done ${ev(worst)}% vs ${pv(worst)}% expected →</em></a>
      <a class="gl Amber" href="#map" data-sid="${over.id}"><span>Biggest overspend</span><b>${esc(over.short)}</b><em>Forecast ${f.signedK(over.vac)} →</em></a>`;
    document.querySelectorAll('#glance a[data-sid]').forEach((a) => a.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation(); DCR.showPage('map'); setTimeout(() => DCR.map.select(a.dataset.sid), 120);
    }));
  }

  // Planned vs actually done, as % of the year's work (planned = PV ÷ budget, done = EV ÷ budget)
  function progress(pv, ev, allowance, big) {
    const plan = Math.round((100 * pv) / allowance), done = Math.round((100 * ev) / allowance), gap = done - plan;
    const col = gap <= -10 ? '#C00000' : gap <= -5 ? '#D97706' : '#00B050';
    return `<div class="prog${big ? ' big' : ''}" title="Planned by now ${plan}% · actually done ${done}%">
      <div class="prog-bar"><span class="prog-done" style="width:${Math.min(done, 100)}%;background:${col}"></span><span class="prog-plan" style="left:${Math.min(plan, 100)}%"></span></div>
      <div class="prog-txt">Expected <b>${plan}%</b> · Done <b style="color:${col}">${done}%</b>${gap < 0 ? ` <span class="prog-gap" style="color:${col}">(${gap} pts)</span>` : ''}</div></div>`;
  }
  DCR.progress = progress;
  // simple, explainable score for route options (lower is better): protected sites weigh most, then refusals, objections, homes, cost
  DCR.bestRoute = (R) => R.map((o, i) => [o.protected_sites_crossed.length * 3 + o.international_sites_crossed * 5 + o.refused_access_share_pct / 2 + o.objection_rate_pct / 5 + o.households_within_2km / 20000 + o.feed_cost_change_gbpk / 200, i]).sort((a, b) => a[0] - b[0])[0][1];
  document.querySelectorAll('p.explain').forEach((p) => {
    const d = document.createElement('details'); d.className = 'howto';
    d.innerHTML = '<summary>How to read</summary>';
    p.replaceWith(d); d.appendChild(p);
  });

  function renderSectionTable(M) {
    const rows = M.sections.map((s) => `<tr class="clickable" data-sid="${s.id}">
      <td>${esc(s.short)}</td><td>${progress(s.pv, s.ev, s.allowance)}</td>
      <td class="num">${f.k(s.allowance)}</td><td class="num">${f.k(s.ac)}</td>
      <td class="num">${f.r2(s.cpi)}</td><td class="num">${f.r2(s.spi)}</td>
      <td class="num">${f.k(s.eac)}</td><td class="num">${f.signedK(s.vac)}</td>
      <td><span class="rag ${s.rag}">${s.rag}</span></td></tr>`).join('');
    const P = M.P;
    document.getElementById('section-table').innerHTML = `<thead><tr><th>Section</th><th title="Black line = how much should be done by now. Coloured bar = how much is actually done.">Progress this year<br><small>(expected vs done)</small></th><th class="num" title="Money approved for this section this year">Budget</th><th class="num" title="Actual cost: money paid out so far">Spent<br><small>(AC)</small></th><th class="num" title="Cost performance index: value of work done ÷ spent. Below 1 = over cost">Cost efficiency<br><small>(CPI)</small></th><th class="num" title="Schedule performance index: value of work done ÷ planned by now. Below 1 = behind">Schedule efficiency<br><small>(SPI)</small></th><th class="num" title="Estimate at completion: forecast final cost if today's efficiency continues">Forecast final cost<br><small>(EAC)</small></th><th class="num" title="Variance at completion: budget − forecast final cost. Negative = over budget">Forecast over / under<br><small>(VAC)</small></th><th title="Red / Amber / Green status">Status<br><small>(RAG)</small></th></tr></thead>
      <tbody>${rows}<tr style="font-weight:700"><td>All sections</td><td>${progress(P.pv, P.ev, P.allowance)}</td><td class="num">${f.k(P.allowance)}</td><td class="num">${f.k(P.ac)}</td><td class="num">${f.r2(P.cpi)}</td><td class="num">${f.r2(P.spi)}</td><td class="num">${f.k(P.eac)}</td><td class="num">${f.signedK(P.vac)}</td><td><span class="rag ${P.rag}">${P.rag}</span></td></tr></tbody>`;
    bindSectionClicks(document.getElementById('section-table'));
  }

  // Cost breakdown by type of work: base figures from data/cost_breakdown.json, all ratios calculated here
  function renderBreakdown(M, bd, sid) {
    if (!bd) { document.getElementById('breakdown-card').hidden = true; return; }
    const ids = M.sections.map((s) => s.id);
    document.getElementById('bd-pick').innerHTML = ids.map((id) => `<button data-bd="${id}" class="${id === sid ? 'on' : ''}">${esc(M.byId[id].short)}</button>`).join('');
    document.querySelectorAll('#bd-pick button').forEach((b) => b.addEventListener('click', () => renderBreakdown(M, bd, b.dataset.bd)));
    const label = Object.fromEntries(bd.types.map((t) => [t.id, t.label]));
    const rows = bd.sections[sid].rows.map((r) => ({ ...r, label: label[r.type], cpi: r.ev / r.ac, gap: r.ev - r.ac }));
    const tot = rows.reduce((a, r) => ({ budget: a.budget + r.budget, pv: a.pv + r.pv, ev: a.ev + r.ev, ac: a.ac + r.ac }), { budget: 0, pv: 0, ev: 0, ac: 0 });
    const worst = rows.slice().sort((a, b) => a.gap - b.gap)[0];
    const s = M.byId[sid];
    document.getElementById('bd-why').innerHTML = `<b>${esc(s.short)}</b>: cost efficiency ${f.r2(s.cpi)}, ${s.ev - s.ac < 0 ? `${f.k(s.ac - s.ev)} more spent than the work is worth so far` : `${f.k(s.ev - s.ac)} under so far`}.`
      + (worst.gap < -1 ? ` Biggest overspend: <b>${esc(worst.label)}</b> (${f.signedK(worst.gap)}). ` : ' ') + esc(bd.sections[sid].why);
    const cell = (r) => `<td class="num">${f.k(r.budget)}</td><td class="num">${f.k(r.pv)}</td><td class="num">${f.k(r.ev)}</td><td class="num">${f.k(r.ac)}</td>`;
    document.getElementById('bd-table').innerHTML = `<thead><tr><th>Type of work</th><th class="num">Budget</th><th class="num">Planned by now</th><th class="num">Value of work done</th><th class="num">Spent</th><th class="num">Cost efficiency</th><th class="num">Over (−) / under so far</th></tr></thead><tbody>`
      + rows.map((r) => `<tr${r.gap < -1 && r === worst ? ' class="bd-worst"' : ''}><td>${esc(r.label)}</td>${cell(r)}<td class="num" style="${r.cpi < 0.9 ? 'color:#C00000;font-weight:700' : ''}">${f.r2(r.cpi)}</td><td class="num" style="${r.gap < -1 ? 'color:#C00000' : ''}">${f.signedK(r.gap)}</td></tr>`).join('')
      + `<tr style="font-weight:700"><td>Total ${esc(s.short)}</td>${cell(tot)}<td class="num">${f.r2(tot.ev / tot.ac)}</td><td class="num">${f.signedK(tot.ev - tot.ac)}</td></tr></tbody>`;
  }
  DCR.renderBreakdown = renderBreakdown;

  function bindSectionClicks(root) {
    root.querySelectorAll('[data-sid]').forEach((el) =>
      el.addEventListener('click', () => {
        DCR.showPage('map');
        DCR.map && DCR.map.select(el.dataset.sid);
      }));
  }

  // Two pages: the map, and the dashboard. Section links switch to the dashboard page.
  DCR.showPage = function (name, anchor) {
    if (DCR.setSplit) DCR.setSplit(true); else DCR.wantSplit = true;
    document.getElementById('page-map').hidden = name !== 'map';
    document.getElementById('page-dash').hidden = name !== 'dash';
    document.getElementById('dash-links').hidden = name !== 'dash';
    document.querySelectorAll('.page-tabs button').forEach((b) => b.classList.toggle('on', b.dataset.page === name));
    if (name === 'map' && DCR.map && DCR.map.leaflet) setTimeout(() => DCR.map.leaflet.invalidateSize(), 0);
    if (anchor) { const el = document.getElementById(anchor); if (el) el.scrollIntoView(); } else window.scrollTo(0, 0);
    history.replaceState(null, '', name === 'map' ? '#map' : '#' + (anchor || 'dashboard'));
  };
  document.querySelectorAll('.page-tabs button').forEach((b) => b.addEventListener('click', () => DCR.showPage(b.dataset.page)));
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    const id = a.getAttribute('href').slice(1);
    if (a.dataset.bdOpen && DCR.bd) DCR.renderBreakdown(DCR.M, DCR.bd, a.dataset.bdOpen);
    const el = document.getElementById(id);
    if (!el) return;
    e.preventDefault();
    DCR.showPage(el.closest('#page-map') ? 'map' : 'dash', id);
  });

  // Route options on the dashboard: pick a section, compare the three corridors, open them on the map
  function renderRouteOptions(M) {
    const card = document.getElementById('routes');
    if (!DCR.routes || !DCR.routeTable) { if (card) card.hidden = true; return; }
    const ids = Object.keys(DCR.routes.sections);
    const pick = document.getElementById('ro-pick');
    let sid = 'S4';
    const draw = () => {
      const R = DCR.routes.sections[sid], best = DCR.bestRoute(R);
      pick.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.sid === sid));
      const o = R[best];
      document.getElementById('ro-why').innerHTML = best
        ? `<b>Suggested: ${esc(o.option)}</b>: ${o.protected_sites_crossed.length} protected sites crossed (current ${R[0].protected_sites_crossed.length}), ${o.households_within_2km.toLocaleString('en-GB')} homes within 2 km (current ${R[0].households_within_2km.toLocaleString('en-GB')}), +£${o.feed_cost_change_gbpk}k and +${o.programme_change_days} days.`
        : '<b>Suggested: keep the current route.</b> The alternatives do not avoid enough constraints to justify the extra FEED cost and time.';
      document.getElementById('ro-table').innerHTML = DCR.routeTable(sid, best, best);
    };
    pick.innerHTML = ids.map((id) => `<button type="button" data-sid="${id}">${esc(M.byId[id].short)} <span class="rag ${M.byId[id].rag}">${M.byId[id].rag}</span></button>`).join('');
    pick.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => { sid = b.dataset.sid; draw(); }));
    document.getElementById('ro-map').addEventListener('click', () => {
      DCR.showPage('map'); DCR.map.setTab('environment');
      setTimeout(() => DCR.map.showRoutes(sid, DCR.bestRoute(DCR.routes.sections[sid])), 150);
    });
    DCR.showRouteOptions = (id) => { if (DCR.routes.sections[id]) { sid = id; draw(); } };
    draw();
  }

  function renderMilestones(M, d) {
    const open = d.milestones.filter((m) => !m.actual_date).sort((a, b) => b.slip_days - a.slip_days || a.forecast_date.localeCompare(b.forecast_date));
    const done = d.milestones.length - open.length;
    const late = open.filter((m) => m.slip_days > 30).length, slipping = open.filter((m) => m.slip_days > 0 && m.slip_days <= 30).length;
    document.getElementById('ms-summary').innerHTML = `<b>${done} of ${d.milestones.length}</b> key dates are done. Of the ${open.length} still to come, <b>${late} are late</b> (more than 30 days), ${slipping} are slipping, and ${open.length - late - slipping} are on time.`;
    const st = (m) => (m.slip_days > 30 ? ['Late', 'bad'] : m.slip_days > 0 ? ['Slipping', 'warn'] : ['On time', 'good']);
    const t = document.getElementById('ms-table');
    t.innerHTML = `<thead><tr><th>Section</th><th>What</th><th>Originally due</th><th>Now expected</th><th class="num">Days late</th><th>Status</th></tr></thead><tbody>${open.map((m) => {
      const [lab, cls] = st(m);
      return `<tr class="clickable" data-sid="${m.section_id}"><td>${M.byId[m.section_id].short}</td><td class="wrap">${esc(m.name)}</td><td>${f.date(m.baseline_date)}</td><td>${f.date(m.forecast_date)}</td><td class="num"><b>${m.slip_days}</b></td><td><span class="pill ${cls}">${lab}</span></td></tr>`;
    }).join('')}</tbody>`;
    bindSectionClicks(t);
  }

  function renderPartners(M) {
    document.getElementById('partner-big').innerHTML = M.deliv.partners.map((p) => `<div class="pb">
      <div class="pb-name">${p.label}</div>
      <div class="pb-row"><span class="pb-num ${p.on_time_pct < 0.7 ? 'bad' : ''}">${f.pct(p.on_time_pct)}</span><span>of documents sent <b>on time</b></span></div>
      <div class="pb-row"><span class="pb-num ${p.first_time_accept_pct < 0.5 ? 'bad' : ''}">${f.pct(p.first_time_accept_pct)}</span><span>accepted <b>first time</b> (no rework needed)</span></div>
      <div class="pb-row"><span class="pb-num">${p.resubmissions}</span><span>times we <b>sent a document back</b> to be fixed</span></div>
    </div>`).join('') + `<p class="explain">Design Partner B is later and needs more rework than A. That is the evidence to raise with them.</p>`;
    const res = { Accepted: ['Accepted', 'good'], Comments: ['Needs changes', 'warn'], Rejected: ['Rejected', 'bad'], 'Not submitted': ['Not sent yet', 'bad'] };
    const rows = M.deliv.late.filter((x) => x.days_late > 0).map((x) => {
      const [lab, cls] = res[x.review_status] || [x.review_status, ''];
      return `<tr class="clickable" data-sid="${x.section_id}"><td>${x.partner}</td><td class="wrap">${esc(x.deliverable)}</td><td>${M.byId[x.section_id].short}</td><td>${f.date(x.due_date)}</td><td class="num"><b>${x.days_late}</b></td><td><span class="pill ${cls}">${lab}</span></td></tr>`;
    }).join('');
    const t = document.getElementById('deliv-table');
    t.innerHTML = `<thead><tr><th>Partner</th><th>Document</th><th>Section</th><th>Due</th><th class="num">Days late</th><th>Result</th></tr></thead><tbody>${rows}</tbody>`;
    bindSectionClicks(t);
  }

  function renderRiskTable(M) {
    const lvl = (s) => (s >= 15 ? ['High', 'bad'] : s >= 8 ? ['Medium', 'warn'] : ['Low', 'good']);
    document.getElementById('risk-summary').innerHTML = `There are <b>${M.risks.open} open risks</b>; <b>${M.risks.high} are high</b>. These are the 10 most serious.`;
    const t = document.getElementById('risk-table');
    t.innerHTML = `<thead><tr><th>Risk</th><th>Section</th><th>Type</th><th class="num">Score (out of 25)</th><th>Level</th><th class="num">Cost if it happens</th><th>Owner</th></tr></thead><tbody>${M.risks.top10.map((r) => {
      const [lab, cls] = lvl(r.score);
      return `<tr class="clickable" data-sid="${r.section_id}"><td class="wrap">${esc(r.title)}</td><td>${M.byId[r.section_id].short}</td><td>${r.category}</td><td class="num"><b>${r.score}</b> <span class="muted">(${r.probability}×${r.impact})</span></td><td><span class="pill ${cls}">${lab}</span></td><td class="num">${f.k(r.cost_exposure_gbpk)}</td><td>${r.owner_role}</td></tr>`;
    }).join('')}</tbody>`;
    bindSectionClicks(t);
  }

  function renderChanges(M) {
    const C = M.changes;
    document.getElementById('change-summary').innerHTML = `<b>${C.pending}</b> are waiting for a decision (possible extra cost ${f.k(C.pending_cost)}). Approved so far: ${f.k(C.approved_cost)}.`;
    const lab = { Approved: ['Approved', 'good'], Rejected: ['Rejected', ''], 'Under assessment': ['Waiting', 'warn'], Submitted: ['Waiting', 'warn'] };
    const t = document.getElementById('change-table');
    t.innerHTML = `<thead><tr><th>Change</th><th>Section</th><th>Decision</th><th class="num">Extra cost</th><th class="num">Delay (days)</th></tr></thead><tbody>${C.list.map((c) =>
      `<tr class="clickable" data-sid="${c.section_id}"><td class="wrap">${esc(c.title)}</td><td>${M.byId[c.section_id].short}</td><td><span class="pill ${lab[c.status][1]}">${lab[c.status][0]}</span></td><td class="num">${f.k(c.cost_impact_gbpk)}</td><td class="num">${c.schedule_impact_days}</td></tr>`).join('')}</tbody>`;
    bindSectionClicks(t);

    const it = document.getElementById('interface-table');
    const ifs = M.interfaces.at_risk.concat(M.interfaces.in_discussion);
    it.innerHTML = `<thead><tr><th>Who</th><th>What</th><th>Section</th><th>We need it by</th><th>Status</th></tr></thead><tbody>${ifs.map((i) =>
      `<tr class="clickable" data-sid="${i.section_id}"><td>${i.counterparty_type}</td><td class="wrap">${esc(i.description)}</td><td>${M.byId[i.section_id].short}</td><td>${f.date(i.need_date)}</td><td><span class="pill ${i.status === 'At risk' ? 'bad' : 'warn'}">${i.status === 'At risk' ? 'At risk' : 'Still talking'}</span></td></tr>`).join('')}</tbody>`;
    bindSectionClicks(it);
  }

  function renderQuality(M) {
    if (!document.getElementById('dq-list')) return;
    document.getElementById('dq-list').innerHTML = M.dq.slice(0, 3).map((q) => `<li><b>${q.fail_rate_pct}%</b> – ${esc(q.check)} <span class="muted">(${esc(q.source)})</span></li>`).join('');
  }

  function renderPipeline(M) {
    const cls = { Live: 'good', 'In delivery': 'good', Backlog: 'warn', Discovery: 'warn', Idea: '' };
    const statusTxt = { Live: 'Live', 'In delivery': 'Being built', Backlog: 'Agreed, not started', Discovery: 'Exploring', Idea: 'Idea' };
    document.getElementById('pipe-summary').innerHTML = `Ten ideas to cut manual work and improve reporting. Together they would save about <b>${M.pipeSummary.total_hours} staff hours a month</b>. Start with the <b>${M.pipeSummary.quick_wins.length} quick wins</b>.`;
    document.getElementById('pipeline-table').innerHTML = `<thead><tr><th>Rank</th><th>Improvement</th><th class="num">Benefit (1–5)</th><th class="num">Effort (1–5)</th><th class="num">Hours saved / month</th><th>Status</th></tr></thead><tbody>${M.pipeline.map((p, i) =>
      `<tr><td><b>${i + 1}</b></td><td class="wrap">${esc(p.improvement)}${p.quick_win ? ' <span class="pill good">quick win</span>' : ''}</td><td class="num">${p.value}</td><td class="num">${p.effort}</td><td class="num"><b>${p.hours_saved_per_month}</b></td><td><span class="pill ${cls[p.status]}">${statusTxt[p.status]}</span></td></tr>`).join('')}
      <tr style="font-weight:700"><td></td><td>Total</td><td></td><td></td><td class="num">${M.pipeSummary.total_hours}</td><td></td></tr></tbody>`;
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

  // ---------- boot
  async function boot() {
    let data, gis = null, ext = null, sites = null, parcels = null, bd = null, routes = null, routeParcels = null;
    const getJSON = (u) => fetch(u, { cache: 'no-cache' }).then((r) => { if (!r.ok) throw new Error(u); return r.json(); });
    try {
      [data, gis, ext, sites, parcels, bd, routes, routeParcels] = await Promise.all([
        getJSON('data/data.json'),
        getJSON('data/gis_zones.geojson').catch(() => null),
        getJSON('data/external_nationalgas.json').catch(() => null),
        getJSON('data/protected_sites_map.geojson').catch(() => null),
        getJSON('data/parcels_summary.json').catch(() => null),
        getJSON('data/cost_breakdown.json').catch(() => null),
        getJSON('data/route_options.json').catch(() => null),
        getJSON('data/route_option_parcels.json').catch(() => null),
      ]);
    } catch (e) {
      document.querySelector('main').insertAdjacentHTML('afterbegin', '<p class="warn" style="color:#C00000">Could not load data/data.json. Run a local server: python -m http.server</p>');
      throw e;
    }
    DCR.data = data;
    DCR.gis = gis; DCR.ext = ext; DCR.sites = sites; DCR.parcelSummary = parcels; DCR.routes = routes; if (routes) routes.parcels = routeParcels;
    const M = (DCR.M = computeMetrics(data, gis, ext));
    (document.getElementById('data-date') || {}).textContent = `Hydrogen pipeline FEED programme (fictional) · data date ${f.date(M.dataDate)} · £k`;

    { const h = location.hash.slice(1); if (h && h !== 'map') { const el = document.getElementById(h); DCR.showPage(h === 'dashboard' || (el && el.closest('#page-dash')) ? 'dash' : 'map', el && h !== 'dashboard' ? h : undefined); } }
    renderKPIs(M);
    renderSectionTable(M);
    DCR.bd = bd;
    renderBreakdown(M, bd, 'S1');
    renderMilestones(M, data);
    renderPartners(M);
    renderRiskTable(M);
    renderChanges(M);
    renderQuality(M);
    renderPipeline(M);
    renderExternal(M, ext);

    // each module guarded so one failure (e.g. CDN offline) does not stop the rest
    try { DCR.initMap && DCR.initMap(data, M, gis, ext); } catch (e) { console.error('map', e); }
    try { DCR.initCharts && DCR.initCharts(M, ext); } catch (e) { console.error('charts', e); }
    try { renderRouteOptions(M); } catch (e) { console.error('routes', e); }
    try { DCR.initAssistant && DCR.initAssistant(M); } catch (e) { console.error('assistant', e); }
  }
  document.addEventListener('DOMContentLoaded', boot);
})();
