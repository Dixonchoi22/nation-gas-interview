/* assistant.js – AI assistant chat column.
 * Mode A (default): offline. Pre-written answers built at runtime from DCR.M, so numbers always match the dashboard.
 * Mode B (optional): live call to the Claude Messages API with a key the user pastes at demo time.
 *   The key lives in a JS variable only: never localStorage, never committed, gone on reload.
 */
(function () {
  'use strict';
  const DCR = (window.DCR = window.DCR || {});
  const MODEL = 'claude-sonnet-5-5'; // change here if needed
  const SYSTEM_PROMPT = [
    'You are the project controls assistant in an interview demo dashboard for a hydrogen pipeline programme at FEED stage (front-end engineering design: route design, surveys, environmental assessment, public consultation, consent preparation).',
    'The project data is FICTIONAL. Some map data is real public data: it is labelled real in the JSON.',
    'Answer ONLY from the METRICS JSON. Never calculate new numbers: quote the numbers given. If the JSON does not answer the question, say so briefly and suggest what data would.',
    'Write plain English for a senior manager. The first time you use an abbreviation, give the full name (for example "cost efficiency (CPI) 0.85"). Money is in GBP thousands: write £741k, £1,575k.',
    'Be specific: name the sections, the numbers and the most likely cause, then one recommended action.',
    'You also control the dashboard next to the chat. Choose the view that best shows your answer.',
    'Reply ONLY as JSON: {"answer": string, "section_ids": string[], "actions": {"view": "map"|"dashboard"|"none", "map_tab": "areas"|"parcels"|"environment", "colour_by": "env_sensitivity"|"households"|"survey_complete_pct"|"objection_rate_pct", "focus_section": "S1".."S6", "dashboard_section": "kpis"|"cost"|"routes"|"milestones"|"partners"|"risk"|"pipeline"|"external"|"sources", "breakdown_section": "S1".."S6", "route_options": "S1".."S5", "recommended_option": 0|1|2}}.',
    'section_ids are the ids (S1–S6) the answer is about. All action fields are optional: use the map for places, land access, surveys, objections, environment and households (areas tab + colour_by; parcels tab for land access; environment tab for protected sites; focus_section to zoom in and open that section card); use the dashboard for budget, cost breakdown (dashboard_section "cost" + breakdown_section), key dates, design companies, risks and change requests.',
    'When the user wants to FIX a problem in a section: (1) diagnose the cause from the data (cost breakdown cause, land refusals, objections, protected sites, late dates); (2) if it is a route problem (land refusals, protected sites, objections, households), compare the options in route_options for that section and recommend one (normally the suggested_option_by_dashboard_score, so the chat and the dashboard agree; say why), quoting sites crossed, households, objection %, cost and days; set actions.route_options to the section id and actions.recommended_option to the option index; (3) if it is a cost problem, say a new route will not recover money already spent, and use cost_recovery_what_if plus the worst type of work to give 2–3 concrete actions; (4) end with "Recommendation:" and one line on what to check next.',
    'Keep the answer under 170 words; use short lines starting with "• " for lists.',
  ].join(' ');

  let apiKey = ''; // in-memory only
  // Share link: https://…/#key=AIza…  The part after # is never sent to the web server and is not in the repo.
  // Read it once into memory, then remove it from the address bar.
  const sharedKey = (() => {
    const m = location.hash.match(/(?:^#|&)key=([^&]+)/);
    if (!m) return (window.DCR_API_KEY || '').trim();   // optional key file js/config.js (owner's choice; see README)
    history.replaceState(null, '', location.pathname + location.search + '#map');
    return decodeURIComponent(m[1]).trim();
  })();

  DCR.initAssistant = function (M) {
    const f = DCR.fmt, esc = DCR.esc;
    const name = (id) => M.byId[id].short;
    const list = (arr) => arr.length <= 1 ? arr.join('') : arr.slice(0, -1).join(', ') + ' and ' + arr[arr.length - 1];

    // ---------- offline answers (template strings over computed metrics)
    const QUESTIONS = [
      {
        q: 'Section D is behind: which route option should we take to fix it?',
        a() {
          const R = DCR.routes && DCR.routes.sections.S4;
          if (!R) return { answer: 'Route options are not loaded.', ids: [] };
          const best = DCR.bestRoute(R);
          const line = (o, i) => `• ${o.option}: ${o.protected_sites_crossed.length} protected sites crossed, ${o.households_within_2km.toLocaleString('en-GB')} homes within 2 km, objections ${o.objection_rate_pct}%, refused access ${o.refused_access_share_pct}%${i ? `, +£${o.feed_cost_change_gbpk}k, +${o.programme_change_days} days` : ''}`;
          setTimeout(() => { DCR.setSplit(true); DCR.showPage('map'); DCR.map.setTab('environment'); setTimeout(() => DCR.map.showRoutes('S4', best), 120); }, 0);
          return { answer: `Section D is behind because surveys are blocked: 804 land parcels refused access, plus high objections.\n\n${R.map(line).join('\n')}\n\nRecommendation: ${best ? R[best].option + ' avoids the protected sites and more of the refusals, for a modest FEED cost and delay' : 'keep the current route and focus on land negotiations'}. Next: test it with the land team and the environmental lead before re-surveying.`, ids: [] };
        },
      },
      {
        q: 'Which sections are over cost or behind schedule?',
        a() {
          const over = M.sections.filter((s) => s.cpi < 0.95);
          const behind = M.sections.filter((s) => s.spi < 0.95);
          const lines = [];
          over.forEach((s) => lines.push(`• ${s.short} is over cost: cost efficiency (CPI) ${f.r2(s.cpi)} – ${Math.round(s.cpi * 100)}p of work per £1. Forecast final cost (EAC) ${f.k(s.eac)} vs budget ${f.k(s.allowance)} (${f.signedK(s.vac)}). RAG ${s.rag}.`));
          behind.forEach((s) => lines.push(`• ${s.short} is behind schedule: schedule efficiency (SPI) ${f.r2(s.spi)} – ${Math.round(s.spi * 100)}% of planned work done${s.max_slip ? `, worst open milestone slip ${s.max_slip} days` : ''}. RAG ${s.rag}.`));
          lines.push(`All sections: cost efficiency ${f.r2(M.P.cpi)}, schedule efficiency ${f.r2(M.P.spi)}, forecast final cost ${f.k(M.P.eac)} against ${f.k(M.P.allowance)} budget.`);
          return { answer: lines.join('\n'), ids: [...new Set(over.concat(behind).map((s) => s.id))] };
        },
      },
      {
        q: 'What are the top consent risks?',
        a() {
          const rs = M.risks.consent.slice(0, 4);
          const ms = M.milestones.consent.slice(0, 2);
          const lines = rs.map((r) => `• ${r.id} ${r.title} (${name(r.section_id)}, ${r.category}) – score ${r.score}, exposure ${f.k(r.cost_exposure_gbpk)}, owner ${r.owner_role}.`);
          if (ms.length) lines.push(`Consent milestones most at risk: ${ms.map((m) => `${m.name} on ${name(m.section_id)} (+${m.slip_days} days)`).join('; ')}.`);
          return { answer: lines.join('\n'), ids: [...new Set(rs.map((r) => r.section_id).concat(ms.map((m) => m.section_id)))] };
        },
      },
      {
        q: 'Which design partner deliverables are late?',
        a() {
          const late = M.deliv.late.filter((x) => x.days_late > 0);
          const top = late.slice(0, 5);
          const pa = M.deliv.partners;
          const lines = [`${late.length} deliverables were late or are overdue. Partner A on time ${f.pct(pa[0].on_time_pct)}, first-time acceptance ${f.pct(pa[0].first_time_accept_pct)}; Partner B on time ${f.pct(pa[1].on_time_pct)}, first-time acceptance ${f.pct(pa[1].first_time_accept_pct)}.`];
          top.forEach((x) => lines.push(`• ${x.id} ${x.deliverable} – ${name(x.section_id)}, Partner ${x.partner}, ${x.days_late} days late, ${x.review_status}.`));
          return { answer: lines.join('\n'), ids: [...new Set(top.map((x) => x.section_id))] };
        },
      },
      {
        q: 'Which interfaces could delay the programme?',
        a() {
          const ifs = M.interfaces.at_risk;
          const lines = [`${ifs.length} interfaces are At risk and ${M.interfaces.in_discussion.length} are still In discussion.`];
          ifs.forEach((i) => lines.push(`• ${i.id} ${i.counterparty_type} on ${name(i.section_id)} – need date ${f.date(i.need_date)}: ${i.description}.`));
          return { answer: lines.join('\n'), ids: [...new Set(ifs.map((i) => i.section_id))] };
        },
      },
      {
        q: 'Write a 5-line summary for the monthly board report.',
        a() {
          const red = M.sections.filter((s) => s.rag === 'Red');
          const pa = M.deliv.partners;
          const worstP = pa[0].on_time_pct < pa[1].on_time_pct ? pa[0] : pa[1];
          const lines = [
            `1. Cost: ${f.k(M.P.ac)} spent of ${f.k(M.P.allowance)} budget (${f.pct(M.P.spent_pct)}); cost efficiency (CPI) ${f.r2(M.P.cpi)}; forecast final cost ${f.k(M.P.eac)} (${f.signedK(M.P.vac)} vs budget).`,
            `2. Schedule: schedule efficiency (SPI) ${f.r2(M.P.spi)}; ${M.milestones.late.length} open milestones are 30+ days late, ${M.milestones.complete} of ${M.milestones.total} complete.`,
            `3. Hotspots: ${list(red.map((s) => `${s.short} (cost ${f.r2(s.cpi)}, schedule ${f.r2(s.spi)})`))} are Red.`,
            `4. Risk & change: ${M.risks.open} open risks, ${M.risks.high} high, expected exposure ${f.k(M.risks.expected_exposure)}; ${M.changes.pending} changes pending (${f.k(M.changes.pending_cost)}).`,
            `5. Supply chain & interfaces: ${worstP.label} on time ${f.pct(worstP.on_time_pct)}; ${M.interfaces.at_risk.length} interfaces At risk.`,
          ];
          return { answer: lines.join('\n'), ids: red.map((s) => s.id) };
        },
      },
      {
        q: 'When is the best window for a tie-in outage?',
        a() {
          const E = M.ext;
          if (!E) return { answer: 'The external data snapshot is not loaded, so I cannot answer this.', ids: [] };
          const rs = E.outage_risks;
          const lines = [
            `From the public National Gas Data Portal snapshot (${f.date(E.from)} – ${f.date(E.to)}), the lowest-demand week was ${f.date(E.low_window.start)} – ${f.date(E.low_window.end)}, averaging ${E.low_window.avg.toFixed(0)} mcm/d NTS demand.`,
            `The last 7 days averaged ${E.latest7.toFixed(0)} mcm/d, ${E.ratio.toFixed(1)}× higher, so winter outages are the hardest to secure.`,
          ];
          rs.forEach((r) => lines.push(`• ${r.id} ${r.title} on ${name(r.section_id)} – score ${r.score}, exposure ${f.k(r.cost_exposure_gbpk)}.`));
          lines.push('Recommendation: request summer outage windows early. Illustration only; real outages follow the NTS outage planning process.');
          return { answer: lines.join('\n'), ids: [...new Set(rs.map((r) => r.section_id))] };
        },
      },
    ];

    // ---------- compact metrics JSON for Mode B (no raw rows)
    function compactMetrics() {
      const r2 = (v) => Math.round(v * 100) / 100, k = (v) => Math.round(v);
      return {
        note: 'Fictional demo data. Money in GBP thousands.',
        data_date: M.dataDate,
        portfolio: { allowance: k(M.P.allowance), pv: k(M.P.pv), ev: k(M.P.ev), ac: k(M.P.ac), cpi: r2(M.P.cpi), spi: r2(M.P.spi), eac: k(M.P.eac), vac: k(M.P.vac), allowance_spent_pct: Math.round(M.P.spent_pct * 100), rag: M.P.rag },
        sections: M.sections.map((s) => ({ id: s.id, name: s.name, expected_done_pct: Math.round((100 * s.pv) / s.allowance), actually_done_pct: Math.round((100 * s.ev) / s.allowance), type: s.type, region: s.region, stage: s.stage, design_partner: s.partner, land_access: s.land_access, allowance: k(s.allowance), ac: k(s.ac), ev: k(s.ev), cpi: r2(s.cpi), spi: r2(s.spi), eac: k(s.eac), vac: k(s.vac), allowance_spent_pct: Math.round(s.spent_pct * 100), rag: s.rag, next_milestone: s.next_milestone && { name: s.next_milestone.name, forecast: s.next_milestone.forecast_date, slip_days: s.next_milestone.slip_days }, top_risks: s.top_risks.map((r) => ({ id: r.id, title: r.title, score: r.score, category: r.category })), open_interfaces: s.open_interfaces.map((i) => ({ id: i.id, type: i.counterparty_type, need_date: i.need_date, status: i.status })) })),
        late_milestones: M.milestones.late.map((m) => ({ section_id: m.section_id, name: m.name, slip_days: m.slip_days, forecast: m.forecast_date })),
        design_partners: M.deliv.partners.map((p) => ({ partner: p.label, on_time_pct: Math.round(p.on_time_pct * 100), first_time_acceptance_pct: Math.round(p.first_time_accept_pct * 100), resubmissions: p.resubmissions })),
        late_deliverables: M.deliv.late.slice(0, 10).map((x) => ({ id: x.id, section_id: x.section_id, partner: x.partner, deliverable: x.deliverable, days_late: x.days_late, review_status: x.review_status })),
        risks: { open: M.risks.open, high: M.risks.high, expected_exposure: k(M.risks.expected_exposure), not_reviewed_60_days: M.risks.stale, top10: M.risks.top10.map((r) => ({ id: r.id, section_id: r.section_id, title: r.title, category: r.category, score: r.score, exposure: r.cost_exposure_gbpk, status: r.status })) },
        changes: { pending: M.changes.pending, pending_cost: M.changes.pending_cost, approved_cost: M.changes.approved_cost, avg_days_to_decision: M.changes.avg_days_to_decision && Math.round(M.changes.avg_days_to_decision) },
        interfaces_at_risk: M.interfaces.at_risk.map((i) => ({ id: i.id, section_id: i.section_id, type: i.counterparty_type, need_date: i.need_date, description: i.description })),
        data_quality: M.dq,
        stage: 'FEED (front-end engineering design). Money tracked is the FEED budget, not the cost of building the pipeline.',
        section_letters: Object.fromEntries(M.sections.map((s) => [s.id, s.short])),
        cost_breakdown_by_type_of_work: DCR.bd && Object.fromEntries(Object.entries(DCR.bd.sections).map(([id, b]) => [id, { cause: b.why, rows: b.rows.map((r) => ({ type: (DCR.bd.types.find((t) => t.id === r.type) || {}).label, budget: k(r.budget), planned_by_now: k(r.pv), work_done: k(r.ev), spent: k(r.ac), cost_efficiency: r2(r.ev / r.ac), over_under_so_far: k(r.ev - r.ac) })) }])),
        land_parcels_within_150m: DCR.parcelSummary && { note: 'Parcel count is REAL (HM Land Registry); access status is fictional', by_section: DCR.parcelSummary },
        map_areas_near_route: M.gis && { note: 'Areas are REAL ONS LSOA 2021; households within 2 km are REAL Census 2021; survey %, objection rate and refusals are fictional; high_env = areas with REAL environmental sensitivity 4–5', by_section: Object.fromEntries(Object.entries(M.gis).map(([id, g]) => [id, { areas: g.zones, households_within_2km: g.households_2km, avg_survey_complete_pct: g.avg_survey, avg_objection_rate_pct: Math.round(g.avg_objection * 10) / 10, high_environmental_sensitivity_areas: g.high_env }])) },
        external_public_data: M.ext && { source: 'National Gas Data Portal (public)', from: M.ext.from, to: M.ext.to, unit: 'mcm/d', lowest_demand_week: { start: M.ext.low_window.start, end: M.ext.low_window.end, avg_demand: Math.round(M.ext.low_window.avg) }, last7_avg_demand: Math.round(M.ext.latest7), ratio: Math.round(M.ext.ratio * 10) / 10, outage_risks: M.ext.outage_risks.map((r) => ({ id: r.id, section_id: r.section_id, score: r.score })) },
        route_options: DCR.routes && { note: 'Illustrative route options (0 = current route). protected sites and households are REAL; objection, refused access, FEED cost and programme change are FICTIONAL estimates. Changing route fixes land, environment and objection problems, not cost overspend on work already done.', suggested_option_by_dashboard_score: Object.fromEntries(Object.entries(DCR.routes.sections).map(([id, R]) => [id, DCR.bestRoute(R)])), by_section: Object.fromEntries(Object.entries(DCR.routes.sections).map(([id, R]) => [id, R.map((o, i) => ({ index: i, option: o.option, length_km: o.length_km, protected_sites_crossed: o.protected_sites_crossed, international_sites_crossed: o.international_sites_crossed, protected_sites_within_500m: o.protected_sites_within_500m.length, households_within_2km: o.households_within_2km, land_parcels_within_150m_real: i ? (DCR.routes.parcels || {})[id + ':' + i] : DCR.parcelSummary && DCR.parcelSummary[id] && DCR.parcelSummary[id].parcels, areas_within_500m: o.areas_within_500m, high_env_areas_within_500m: o.high_env_areas_within_500m, objection_rate_pct: o.objection_rate_pct, refused_access_share_pct: o.refused_access_share_pct, feed_cost_change_gbpk: o.feed_cost_change_gbpk, programme_change_days: o.programme_change_days }))])) },
        cost_recovery_what_if: Object.fromEntries(M.sections.map((s) => [s.id, { forecast_final_cost_now: k(s.eac), forecast_if_remaining_work_on_budget: k(s.ac + (s.allowance - s.ev)), saving_if_fixed_now: k(s.eac - (s.ac + (s.allowance - s.ev))), remaining_budget_value_of_work: k(s.allowance - s.ev) }])),
        improvement_pipeline: M.pipeline.map((p) => ({ id: p.id, improvement: p.improvement, value: p.value, effort: p.effort, priority: p.priority, hours_saved_per_month: p.hours_saved_per_month, status: p.status, quick_win: p.quick_win })),
      };
    }

    // ---------- UI: chat column (like a chat app). Dashboard opens on the right when needed.
    const shell = document.getElementById('shell');
    const top = document.querySelector('.topbar');   // keep the chat column exactly below the header
    const setTop = () => document.documentElement.style.setProperty('--top-h', top.offsetHeight + 'px');
    setTop(); new ResizeObserver(setTop).observe(top);
    const log = document.getElementById('chat-log');
    const input = document.getElementById('ai-hero-input');
    const toggle = document.getElementById('chat-toggle');
    const convo = [];   // conversation turns {role:'user'|'model', text}, in memory only

    let fitted = false;
    DCR.setSplit = (on) => {
      shell.classList.toggle('chat-only', !on);
      toggle.textContent = on ? '← Chat only' : 'Show dashboard →';
      if (on && DCR.map && DCR.map.leaflet) setTimeout(() => {
        // the map was built while hidden (size 0): fit it to the route the first time it is shown
        const lm = DCR.map.leaflet;
        if (!lm.getContainer().offsetWidth || shell.classList.contains('chat-only')) return;   // hidden again meanwhile
        lm.invalidateSize();
        // fit again if the map has never been shown, or if it lost its view while hidden (zoomed out to the world)
        if ((!fitted || !(lm.getZoom() >= 6)) && DCR.map.fit) { DCR.map.fit(); fitted = true; }
      }, 30);
    };
    toggle.addEventListener('click', () => DCR.setSplit(shell.classList.contains('chat-only')));
    if (DCR.wantSplit) DCR.setSplit(true);

    const keyInput = document.getElementById('api-key');
    // take the last full key in the box, in case a new key was pasted next to an old one
    const readKey = () => { const v = keyInput.value.trim(); const g = v.match(/AIza[0-9A-Za-z_-]{35}/g); const a = v.match(/sk-ant-[0-9A-Za-z_-]+/g); return g ? g[g.length - 1] : a ? a[a.length - 1] : v.split(/\s+/).pop().replace(/^['"]|['"]$/g, ''); };
    keyInput.addEventListener('input', () => { apiKey = readKey(); keyFailed = ''; document.getElementById('key-error').hidden = true; modeLabel(); });
    keyInput.addEventListener('focus', () => { if (keyFailed) keyInput.select(); });
    const mode = () => document.querySelector('input[name=mode]:checked').value;
    let keyFailed = '';
    function modeLabel() {
      const live = mode() === 'live' && apiKey;
      const el = document.getElementById('chat-mode');
      el.textContent = live ? (!apiKey.startsWith('sk-ant-') ? 'Live · Gemini' : 'Live · Claude') : mode() === 'live' ? (keyFailed ? 'Key rejected – paste a new one in ⚙' : 'Live · paste a key in ⚙') : 'Offline demo';
      el.classList.toggle('warn', mode() === 'live' && !apiKey);
    }
    document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', () => {
      document.getElementById('ap-live').hidden = mode() !== 'live';
      modeLabel();
    }));
    if (sharedKey) {   // key from share link or js/config.js: switch to live mode
      apiKey = sharedKey;
      keyInput.value = sharedKey;
      document.querySelector('input[name=mode][value=live]').checked = true;
      document.getElementById('ap-live').hidden = false;
    }
    modeLabel();

    // Demo script: numbered steps to click in order, then the other examples underneath
    const STEPS = [
      'I want to fix the problems in Section D. Which route should we go?',
      'Section C is over budget. Will changing the route help, or what else should we do?',
      'Which route option for Section A avoids the most protected sites?',
      'Compare the route options for Section B: which one affects the fewest homes?',
      'What are the risks of that option?',
      'What would you tell the board?',
    ];
    const chips = document.getElementById('ai-hero-chips');
    // starter suggestions: our first question mixed in random order with a few other examples
    const extra = QUESTIONS.map((x, i) => i).slice(1).sort(() => Math.random() - 0.5).slice(0, 3);
    const starters = [{ step: 0 }].concat(extra.map((i) => ({ i }))).sort(() => Math.random() - 0.5);
    chips.innerHTML = `<div class="starter">${starters.map((x) => x.step === 0
        ? `<button type="button" data-start="0">${esc(STEPS[0])}</button>`
        : `<button type="button" data-i="${x.i}">${esc(QUESTIONS[x.i].q)}</button>`).join('')}</div>
      <ol class="steps" hidden>${STEPS.map((q, i) => `<li><button type="button" data-step="${i}"><b>${i + 1}</b><span>${esc(q)}</span></button></li>`).join('')}</ol>
      <details class="more-q"><summary>More example questions</summary><div>${QUESTIONS.map((x, i) => `<button type="button" data-i="${i}">${esc(x.q)}</button>`).join('')}</div></details>`;
    // once the chat has started, the list goes away and only the next suggested question sits above the input box
    const nextBox = document.getElementById('next-q');
    const markNext = () => {
      const next = chips.querySelector('.steps button:not(.done)');
      chips.querySelectorAll('.steps button').forEach((b) => b.classList.toggle('next', b === next));
      const started = !!log.querySelector('.msg');
      nextBox.hidden = !started || !next;
      if (started && next) nextBox.innerHTML = `<span>Suggested</span><button type="button">${esc(STEPS[+next.dataset.step])}</button>`;
      if (started && next) nextBox.querySelector('button').onclick = () => next.click();
    };
    markNext();
    chips.querySelectorAll('.steps button').forEach((b) => b.addEventListener('click', () => {
      b.classList.add('done'); markNext();
      // offline mode: step 1 has a prepared answer; the others need Live mode
      const q = STEPS[+b.dataset.step];
      ask(q);
    }));
    chips.querySelectorAll('.starter button[data-start]').forEach((b) => b.addEventListener('click', () => chips.querySelector('.steps button[data-step="0"]').click()));
    chips.querySelectorAll('.starter button[data-i]').forEach((b) => b.addEventListener('click', () => ask(QUESTIONS[+b.dataset.i].q)));
    chips.querySelectorAll('.more-q button').forEach((b) => b.addEventListener('click', () => ask(QUESTIONS[+b.dataset.i].q)));
    document.getElementById('ai-hero-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const q = input.value.trim();
      if (q) { input.value = ''; autosize(); ask(q); }
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); document.getElementById('ai-hero-form').requestSubmit(); }
    });
    function autosize() { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 160) + 'px'; }
    input.addEventListener('input', autosize);
    DCR.askAssistant = (q) => ask(q);

    // Reset: clear the conversation, bring back the demo steps, put the map back to its default view
    const welcome = document.getElementById('chat-welcome');
    document.getElementById('chat-reset').addEventListener('click', () => {
      convo.length = 0;
      log.innerHTML = '';
      welcome.classList.remove('small');
      chips.querySelectorAll('.steps button').forEach((b) => b.classList.remove('done'));
      markNext();
      log.appendChild(welcome);
      if (DCR.map) DCR.map.reset();
      DCR.showPage('map');
      DCR.setSplit(false);
      fitted = false;   // refit the map next time it is shown
      input.value = ''; input.focus();
    });

    function bubble(cls, html) {
      const w = document.getElementById('chat-welcome');
      if (w) w.classList.add('small');
      setTimeout(markNext, 0);
      const d = document.createElement('div');
      d.className = 'msg ' + cls;
      d.innerHTML = html;
      log.appendChild(d);
      log.scrollTop = log.scrollHeight;
      return d;
    }

    function show(el, answer, ids, note) {
      const names = ids.map((id) => M.byId[id] ? M.byId[id].short : id);
      el.innerHTML = `<div class="txt">${esc(answer)}</div>`
        + (ids.length ? `<button type="button" class="see-map">Show ${esc(names.join(', '))} on the map →</button>` : '')
        + (note ? `<div class="msg-note">${esc(note)}</div>` : '');
      const btn = el.querySelector('.see-map');
      if (btn) btn.addEventListener('click', () => openOnMap(ids));
      if (ids.length) openOnMap(ids);
      log.scrollTop = log.scrollHeight;
    }
    function openOnMap(ids) {
      if (!DCR.map) return;
      DCR.setSplit(true);
      DCR.showPage('map');
      setTimeout(() => DCR.map.highlight(ids), 80);
    }

    // ---------- offline answers for the suggested questions (computed here, so the demo works without an API key)
    let lastRoute = { sid: 'S4', idx: 1 };
    const K = (v) => '£' + Math.round(v).toLocaleString('en-GB') + 'k';
    const optLine = (o, i, sid) => {
      const parcels = i ? (DCR.routes.parcels || {})[sid + ':' + i] : DCR.parcelSummary && DCR.parcelSummary[sid] && DCR.parcelSummary[sid].parcels;
      return `• ${i ? 'Option ' + i : 'Current'}: ${o.protected_sites_crossed.length} protected sites crossed, ${o.households_within_2km.toLocaleString('en-GB')} homes within 2 km${parcels ? ', ' + parcels.toLocaleString('en-GB') + ' land parcels' : ''}${i ? `, +£${o.feed_cost_change_gbpk}k, +${o.programme_change_days} days` : ''}`;
    };
    function routeAnswer(sid, pickBy, intro) {
      const R = DCR.routes.sections[sid];
      const best = pickBy(R);
      lastRoute = { sid, idx: best };
      const o = R[best];
      return { answer: `${intro}\n${R.map((x, i) => optLine(x, i, sid)).join('\n')}\n\nRecommendation: ${best ? o.option.replace(' (~2.5 km)', '') : 'keep the current route'}. Check it with the environmental lead and land team before re-surveying.`, ids: [sid], acts: { route_options: sid, recommended_option: best } };
    }
    const STEP_ANSWERS = [
      () => routeAnswer('S4', DCR.bestRoute, `${M.byId.S4.short} is behind (done ${Math.round(100 * M.byId.S4.ev / M.byId.S4.allowance)}% vs ${Math.round(100 * M.byId.S4.pv / M.byId.S4.allowance)}% expected) because surveys are blocked: ${DCR.parcelSummary && DCR.parcelSummary.S4 ? DCR.parcelSummary.S4.Refused.toLocaleString('en-GB') + ' land parcels refused access' : 'land access refused'}, plus high objections.`),
      () => {
        const s3 = M.byId.S3, b = DCR.bd && DCR.bd.sections.S3;
        const lab = (t) => (DCR.bd.types.find((x) => x.id === t) || {}).label || t;
        const worst = b ? b.rows.map((r) => ({ l: lab(r.type), g: r.ev - r.ac, cpi: r.ev / r.ac })).sort((a, c) => a.g - c.g) : [];
        const fixed = s3.ac + (s3.allowance - s3.ev);
        return { answer: `${s3.short}: cost efficiency (CPI) ${s3.cpi.toFixed(2)}, forecast ${K(-s3.vac)} over budget. ${b ? 'Cause: ' + b.why : ''}\n\nChanging the route will not help: the money is already spent, and a new corridor adds FEED cost and time. Instead:\n${worst.slice(0, 2).map((w) => `• ${w.l}: ${K(-w.g)} over so far (CPI ${w.cpi.toFixed(2)}). Review scope and re-price the remaining work.`).join('\n')}\n• If the remaining work runs on budget, the forecast drops from ${K(s3.eac)} to ${K(fixed)} (saves ${K(s3.eac - fixed)}).\n\nRecommendation: hold a cost review with the design partner this month and agree a recovery plan.`, ids: ['S3'], acts: { view: 'dashboard', dashboard_section: 'cost', breakdown_section: 'S3' } };
      },
      () => routeAnswer('S1', (R) => R.map((o, i) => [o.protected_sites_crossed.length * 1000 + o.households_within_2km / 1000, i]).sort((a, b) => a[0] - b[0])[0][1], `${M.byId.S1.short}: the option that crosses the fewest protected sites (REAL Natural England data):`),
      () => routeAnswer('S2', (R) => R.map((o, i) => [o.households_within_2km, i]).sort((a, b) => a[0] - b[0])[0][1], `${M.byId.S2.short}: homes within 2 km of each option (REAL Census 2021):`),
      () => {
        const { sid, idx } = lastRoute, o = DCR.routes.sections[sid][idx], R0 = DCR.routes.sections[sid][0];
        const risks = M.risks.top10.filter((r) => r.section_id === sid).slice(0, 2);
        const parcels = idx ? (DCR.routes.parcels || {})[sid + ':' + idx] : null;
        return { answer: `Risks of ${idx ? o.option : 'keeping the current route'} for ${M.byId[sid].short}:\n${idx ? `• Cost and time: +£${o.feed_cost_change_gbpk}k FEED and +${o.programme_change_days} days to re-survey and redesign the new corridor.\n• New landowners: ${parcels ? parcels.toLocaleString('en-GB') + ' parcels to contact, ' : ''}consultation must be repeated for the changed stretch.\n` : ''}• Environment: ${o.protected_sites_within_500m.length ? o.protected_sites_within_500m.join(', ') + ' within 500 m' : 'no protected sites within 500 m'}; ${o.high_env_areas_within_500m} high-sensitivity areas nearby (current ${R0.high_env_areas_within_500m}).\n• Objections: ${o.objection_rate_pct}% expected (current ${R0.objection_rate_pct}%).\n${risks.map((r) => `• Existing risk still applies: ${r.title} (score ${r.score}).`).join('\n')}\n\nRecommendation: add these to the risk register before the route decision.`, ids: [sid], acts: { route_options: sid, recommended_option: idx } };
      },
      () => {
        const P = M.P, worst = M.sections.slice().sort((a, b) => a.spi - b.spi)[0], over = M.sections.slice().sort((a, b) => a.vac - b.vac)[0];
        return { answer: `Board summary (FEED stage):\n• Overall ${P.rag}: cost efficiency ${P.cpi.toFixed(2)}, schedule efficiency ${P.spi.toFixed(2)}; forecast ${K(P.eac)} against ${K(P.allowance)} (${P.vac < 0 ? 'over' : 'under'} by ${K(Math.abs(P.vac))}).\n• ${worst.short} is most behind: land access refusals are blocking surveys. Decision needed: approve route option ${lastRoute.sid === worst.id && lastRoute.idx ? lastRoute.idx : DCR.bestRoute(DCR.routes.sections[worst.id])} for detailed assessment.\n• ${over.short} has the biggest overspend (${K(-over.vac)}): cost review and recovery plan this month.\n• ${M.risks.high} high risks open; ${M.changes.pending} change requests (${K(M.changes.pending_cost)}) awaiting decision.\n\nAsk of the board: approve the route study and the cost recovery plan.`, ids: [worst.id, over.id], acts: { view: 'dashboard', dashboard_section: 'kpis' } };
      },
    ];

    function offline(q, el, note) {
      const si = STEPS.indexOf(q);
      if (si >= 0 && DCR.routes) {
        const r = STEP_ANSWERS[si]();
        show(el, r.answer, [], note || 'Offline answer · numbers calculated by the dashboard');
        applyActions(r.acts, r.ids, el);
        return;
      }
      const hit = QUESTIONS.find((x) => x.q === q);
      if (!hit) { show(el, 'Offline mode only answers the example questions. Open ⚙ settings and choose Live to ask anything.', [], note); return; }
      const r = hit.a();
      show(el, r.answer, r.ids, note);
    }

    // Claude Messages API (key starting sk-ant-)
    async function askClaude(userText) {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'anthropic-dangerous-direct-browser-access': 'true' },
        body: JSON.stringify({ model: MODEL, max_tokens: 800, system: SYSTEM_PROMPT, messages: turns(userText).map((t) => ({ role: t.role === 'model' ? 'assistant' : 'user', content: t.text })) }),
      });
      if (!res.ok) throw new Error('API error ' + res.status);
      const body = await res.json();
      return (body.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    }
    // Google Gemini API (key starting AIza). Cheapest model first ("Flash-Lite"); later names are fallbacks if one is retired.
    // Streams the reply so the model's thinking summary appears live; the final answer is shown when it is complete.
    const GEMINI_MODELS = ['gemini-flash-lite-latest', 'gemini-2.5-flash-lite', 'gemini-2.0-flash-lite', 'gemini-2.5-flash'];
    async function askGemini(userText, onThought) {
      let last = '';
      for (const model of GEMINI_MODELS) {
        for (const thinking of [true, false]) {   // older models reject thinkingConfig: retry the same model without it
          const gen = { maxOutputTokens: 4096, temperature: 0.2, responseMimeType: 'application/json' };
          if (thinking) gen.thinkingConfig = { thinkingBudget: 1024, includeThoughts: true };
          const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
              contents: turns(userText).map((t) => ({ role: t.role, parts: [{ text: t.text }] })),
              generationConfig: gen,
            }),
          });
          if (res.status === 404) { last = 'model not found'; break; }
          if (res.status === 400 && thinking) { last = 'bad request'; continue; }
          if (!res.ok) { let msg = ''; try { msg = (await res.json()).error.message; } catch (e) { /* ignore */ } throw new Error(`Gemini error ${res.status}${msg ? ': ' + msg : ''}`); }
          let answer = '', thought = '', buf = '';
          const take = (line) => {
            if (!line.startsWith('data:')) return;
            let j; try { j = JSON.parse(line.slice(5)); } catch (e) { return; }
            const parts = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || [];
            parts.forEach((p) => {
              if (p.thought) { thought += p.text || ''; if (onThought) onThought(thought, model); }
              else answer += p.text || '';
            });
          };
          const reader = res.body.getReader(), dec = new TextDecoder();
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true });
            const lines = buf.split(/\r?\n/); buf = lines.pop();
            lines.forEach(take);
          }
          take(buf.trim());
          return { text: answer, thought, model };
        }
      }
      throw new Error('Gemini ' + last);
    }

    // The model can steer the dashboard: switch view, map tab, area colouring, zoom to a section, jump to a dashboard part.
    const TAB_NAMES = { areas: 'Areas', parcels: 'Land parcels', environment: 'Environment' };
    const DASH_IDS = ['kpis', 'cost', 'routes', 'milestones', 'partners', 'risk', 'pipeline', 'external', 'sources'];
    function applyActions(a, ids, el) {
      const done = [];
      const sid = M.byId[a.focus_section] ? a.focus_section : null;
      if (DCR.map && DCR.map.clearRoutes) DCR.map.clearRoutes();
      const view = a.view === 'dashboard' || (a.dashboard_section && a.view !== 'map') ? 'dash' : (a.view === 'map' || a.map_tab || a.colour_by || sid) ? 'map' : null;
      if (a.route_options && DCR.map && DCR.routes && DCR.routes.sections[a.route_options]) {
        DCR.setSplit(true); DCR.showPage('map'); DCR.map.setTab('environment');
        const best = Number.isInteger(a.recommended_option) ? a.recommended_option : -1;
        setTimeout(() => DCR.map.showRoutes(a.route_options, best), 120);
        done.push('Route options for ' + M.byId[a.route_options].short + (best > 0 ? ' · Option ' + best + ' recommended' : best === 0 ? ' · keep current route' : ''));
      } else if (view === 'map' && DCR.map) {
        DCR.setSplit(true); DCR.showPage('map');
        if (TAB_NAMES[a.map_tab]) { DCR.map.setTab(a.map_tab); done.push('Map tab: ' + TAB_NAMES[a.map_tab]); }
        if (DCR.ZONE_METRICS[a.colour_by]) { DCR.map.setTab('areas'); DCR.map.setMetric(a.colour_by); done.push('Areas coloured by ' + DCR.ZONE_METRICS[a.colour_by].label.replace(/^(REAL|FICTIONAL) · /, '')); }
        setTimeout(() => {
          if (sid) { DCR.map.select(sid); } else if (ids.length) DCR.map.highlight(ids);
        }, 120);
        if (sid) done.push('Zoomed to ' + M.byId[sid].short);
        else if (ids.length) done.push('Highlighted ' + ids.map((i) => M.byId[i].short).join(', '));
      } else if (view === 'dash') {
        DCR.setSplit(true);
        if (a.dashboard_section === 'routes' && DCR.showRouteOptions && a.route_options) DCR.showRouteOptions(a.route_options);
        if (M.byId[a.breakdown_section] && DCR.bd) { DCR.renderBreakdown(M, DCR.bd, a.breakdown_section); done.push('Cost breakdown: ' + M.byId[a.breakdown_section].short); }
        const anchor = a.breakdown_section && !a.dashboard_section ? 'breakdown-card' : DASH_IDS.includes(a.dashboard_section) ? (a.dashboard_section === 'cost' && a.breakdown_section ? 'breakdown-card' : a.dashboard_section) : undefined;
        DCR.showPage('dash', anchor);
        done.unshift('Opened dashboard' + (anchor ? ' › ' + anchor.replace('breakdown-card', 'cost breakdown') : ''));
      }
      if (done.length) el.insertAdjacentHTML('beforeend', `<div class="acts">${done.map((d) => `<span>✓ ${esc(d)}</span>`).join('')}</div>`);
    }

    // last few turns give the model context for follow-up questions ("why?", "and Section C?")
    function turns(userText) { return convo.slice(-6).concat([{ role: 'user', text: userText }]); }

    async function ask(q) {
      bubble('user', esc(q));
      const el = bubble('bot', '<span class="typing">Thinking…</span>');
      if (mode() !== 'live') return offline(q, el);
      if (!apiKey) return offline(q, el, 'Live mode needs an API key – showing the offline answer.');
      const google = !apiKey.startsWith('sk-ant-');   // any key that is not an Anthropic key goes to Gemini
      try {
        const userText = `METRICS JSON:\n${JSON.stringify(compactMetrics())}\n\nQUESTION: ${q}`;
        const onThought = (t, model) => {
          el.innerHTML = `<details class="think" open><summary>Thinking · ${esc(model)}</summary><div>${esc(t)}</div></details>`;
          log.scrollTop = log.scrollHeight;
        };
        const r = google ? await askGemini(userText, onThought) : { text: await askClaude(userText), thought: '', model: MODEL };
        const text = r.text;
        const m = text.match(/\{[\s\S]*\}/);
        if (!m) throw new Error('Reply was not JSON');
        const parsed = JSON.parse(m[0]);
        if (typeof parsed.answer !== 'string') throw new Error('Reply missing answer');
        const ids = Array.isArray(parsed.section_ids) ? parsed.section_ids.filter((id) => M.byId[id]) : [];
        convo.push({ role: 'user', text: 'QUESTION: ' + q }, { role: 'model', text: JSON.stringify({ answer: parsed.answer, section_ids: ids }) });
        const acts = parsed.actions && typeof parsed.actions === 'object' ? parsed.actions : null;
        show(el, parsed.answer, acts ? [] : ids, `Live answer from ${google ? 'Gemini' : 'Claude'} (${r.model}) · numbers from the dashboard metrics`);
        if (acts && acts.route_options && Number.isInteger(acts.recommended_option)) lastRoute = { sid: acts.route_options, idx: acts.recommended_option };
        if (acts) applyActions(acts, ids, el);
        if (r.thought) el.insertAdjacentHTML('afterbegin', `<details class="think"><summary>Thinking · ${esc(r.model)}</summary><div>${esc(r.thought)}</div></details>`);
      } catch (err) {
        console.warn(err);
        // a rejected key (401/403) will keep failing: switch to the built-in answers for the rest of the session
        if (/\b40[13]\b/.test(err.message) || /API key/i.test(err.message)) { apiKey = ''; keyFailed = err.message; keyInput.value = ''; modeLabel(); const ke = document.getElementById('key-error'); ke.textContent = 'Google said: ' + err.message.replace(/^Gemini error /, ''); ke.hidden = false; }
        offline(q, el, 'Live AI unavailable – showing the built-in answer. (' + err.message.replace(/^Gemini error /, 'Google: ').replace(/^API error /, 'Claude API: ').slice(0, 160) + ')');
      }
    }
  };
})();
