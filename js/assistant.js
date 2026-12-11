/* assistant.js – assistant chat column with built-in answers.
 * Answers are built at runtime from DCR.M, so numbers always match the dashboard.
 * No external AI service and no API key are used.
 */
(function () {
  'use strict';
  const DCR = (window.DCR = window.DCR || {});
  // Old share links carried a key after #key=… : drop it from the address bar without reading it.
  if (/(?:^#|&)key=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search + '#map');

  DCR.initAssistant = function (M) {
    const f = DCR.fmt, esc = DCR.esc;
    const name = (id) => M.byId[id].short;
    const list = (arr) => arr.length <= 1 ? arr.join('') : arr.slice(0, -1).join(', ') + ' and ' + arr[arr.length - 1];

    // ---------- offline answers (template strings over computed metrics)
    const QUESTIONS = [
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

    // ---------- UI: chat column (like a chat app). Dashboard opens on the right when needed.
    const shell = document.getElementById('shell');
    const top = document.querySelector('.topbar');   // keep the chat column exactly below the header
    const setTop = () => document.documentElement.style.setProperty('--top-h', top.offsetHeight + 'px');
    setTop(); new ResizeObserver(setTop).observe(top);
    const log = document.getElementById('chat-log');
    const input = document.getElementById('ai-hero-input');
    const toggle = document.getElementById('chat-toggle');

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

    document.getElementById('chat-mode').textContent = 'Built-in answers';

    // Demo script: numbered steps to click in order, then the other examples underneath
    const STEPS = ['S4', 'S1', 'S2', 'S3', 'S5'].map((id) => `Which route should we take for ${M.byId[id].short}?`);   // D first, then A, B, C, E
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
    function routeAnswer(sid) {
      const R = DCR.routes.sections[sid], m = M.byId[sid], c = R[0];
      const best = DCR.bestRoute(R), o = R[best];
      lastRoute = { sid, idx: best };
      const ps = DCR.parcelSummary && DCR.parcelSummary[sid];
      const done = Math.round(100 * m.ev / m.allowance), plan = Math.round(100 * m.pv / m.allowance);
      const issues = [
        `done ${done}% vs ${plan}% expected`,
        c.protected_sites_crossed.length ? `crosses ${c.protected_sites_crossed.length} protected sites` : 'crosses no protected sites',
        `${c.households_within_2km.toLocaleString('en-GB')} homes within 2 km`,
        ps && ps.Refused ? `${ps.Refused.toLocaleString('en-GB')} land parcels refused access` : null,
        `objection rate ${c.objection_rate_pct}%`,
      ].filter(Boolean).join(', ');
      const vs = (k, lab) => `${lab} ${o[k]} vs ${c[k]}`;
      const why = best
        ? `${o.option.replace(' (~2.5 km)', '')}: ${o.protected_sites_crossed.length} protected sites crossed (current ${c.protected_sites_crossed.length}), ${o.households_within_2km.toLocaleString('en-GB')} homes within 2 km (current ${c.households_within_2km.toLocaleString('en-GB')}), ${vs('refused_access_share_pct', 'refused access %')}, for +£${o.feed_cost_change_gbpk}k and +${o.programme_change_days} days.`
        : `keep the current route. The alternatives do not avoid enough constraints (protected sites ${R.slice(1).map((x) => x.protected_sites_crossed.length).join(' / ')} vs ${c.protected_sites_crossed.length} now) to justify about +£${Math.min(...R.slice(1).map((x) => x.feed_cost_change_gbpk))}k and +${Math.min(...R.slice(1).map((x) => x.programme_change_days))} days.`;
      return { answer: `${m.short} today: ${issues}.\n\nRoute options:\n${R.map((x, i) => optLine(x, i, sid)).join('\n')}\n\nRecommendation: ${why}\nNext: check it with the environmental lead and land team before re-surveying.`, ids: [sid], acts: { route_options: sid, recommended_option: best } };
    }
    const STEP_ANSWERS = ['S4', 'S1', 'S2', 'S3', 'S5'].map((id) => () => routeAnswer(id));

    function offline(q, el, note) {
      const si = STEPS.indexOf(q);
      if (si >= 0 && DCR.routes) {
        const r = STEP_ANSWERS[si]();
        show(el, r.answer, [], note || 'Numbers calculated by the dashboard');
        applyActions(r.acts, r.ids, el);
        return;
      }
      const hit = QUESTIONS.find((x) => x.q === q);
      if (!hit) { show(el, 'I can answer the suggested questions. Pick one below, or press ↺ Reset to see them again.', [], note); return; }
      const r = hit.a();
      show(el, r.answer, r.ids, note);
    }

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
    function ask(q) {
      bubble('user', esc(q));
      const el = bubble('bot', '');
      offline(q, el);
    }
  };
})();
