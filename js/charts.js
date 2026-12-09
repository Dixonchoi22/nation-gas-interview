/* charts.js – Chart.js charts. Data comes from DCR.M only. */
(function () {
  'use strict';
  const DCR = (window.DCR = window.DCR || {});
  const ACCENT = '#0F766E', GREY = '#6B7280', DARK = '#1F2937', RED = '#C00000';

  DCR.initCharts = function (M, ext) {
    if (typeof Chart === 'undefined') return;
    const f = DCR.fmt;
    Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
    Chart.defaults.color = '#4B5563';
    Chart.defaults.plugins.legend.labels.boxWidth = 12;
    const monthLabel = (m) => new Date(m + '-01').toLocaleDateString('en-GB', { month: 'short', year: '2-digit' });

    // S-curve
    new Chart(document.getElementById('scurve'), {
      type: 'line',
      data: {
        labels: M.scurve.map((r) => monthLabel(r.month)),
        datasets: [
          { label: 'Planned work (PV)', data: M.scurve.map((r) => r.pv), borderColor: GREY, borderDash: [6, 4], pointRadius: 0, tension: 0.3 },
          { label: 'Value of work done (EV)', data: M.scurve.map((r) => r.ev), borderColor: ACCENT, backgroundColor: ACCENT, pointRadius: 3, tension: 0.3 },
          { label: 'Spent (AC)', data: M.scurve.map((r) => r.ac), borderColor: RED, backgroundColor: RED, pointRadius: 3, tension: 0.3 },
          { label: 'Year budget', data: M.scurve.map(() => M.P.allowance), borderColor: '#D1D5DB', borderWidth: 1, pointRadius: 0 },
        ],
      },
      options: {
        maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
        scales: { y: { beginAtZero: true, ticks: { callback: (v) => '£' + v.toLocaleString('en-GB') + 'k' } }, x: { grid: { display: false } } },
        plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.raw == null ? '–' : f.k(c.raw)}` } } },
      },
    });

    // partner performance
    const P = M.deliv.partners;
    if (document.getElementById('partner-chart')) new Chart(document.getElementById('partner-chart'), {
      type: 'bar',
      data: {
        labels: P.map((p) => p.label),
        datasets: [
          { label: 'On time %', data: P.map((p) => Math.round(p.on_time_pct * 100)), backgroundColor: ACCENT, yAxisID: 'y' },
          { label: 'Accepted first time %', data: P.map((p) => Math.round(p.first_time_accept_pct * 100)), backgroundColor: '#5EADA5', yAxisID: 'y' },
          { label: 'Sent back for rework (count)', data: P.map((p) => p.resubmissions), backgroundColor: '#9CA3AF', yAxisID: 'y2' },
        ],
      },
      options: {
        maintainAspectRatio: false,
        scales: { y: { min: 0, max: 100, ticks: { callback: (v) => v + '%' } }, y2: { position: 'right', beginAtZero: true, grid: { display: false }, title: { display: true, text: 'Resubmissions' } }, x: { grid: { display: false } } },
      },
    });

    // data quality (panel removed; kept guarded)
    if (document.getElementById('dq-chart')) new Chart(document.getElementById('dq-chart'), {
      type: 'bar',
      data: {
        labels: M.dq.map((q) => q.check),
        datasets: [{ label: 'Fail rate %', data: M.dq.map((q) => q.fail_rate_pct), backgroundColor: M.dq.map((q) => (q.fail_rate_pct >= 10 ? RED : q.fail_rate_pct >= 5 ? '#E3A100' : ACCENT)) }],
      },
      options: {
        indexAxis: 'y', maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { afterLabel: (c) => 'Source: ' + M.dq[c.dataIndex].source } } },
        scales: { x: { beginAtZero: true, ticks: { callback: (v) => v + '%' } }, y: { grid: { display: false } } },
      },
    });

    // improvement pipeline – value vs effort
    const quadrant = {
      id: 'quadrant',
      beforeDraw(chart) {
        const { ctx, chartArea: a, scales: { x, y } } = chart;
        ctx.save();
        ctx.fillStyle = '#E6F2F1';
        const x0 = x.getPixelForValue(0.5), x1 = x.getPixelForValue(2.5), y0 = y.getPixelForValue(5.5), y1 = y.getPixelForValue(3.5);
        ctx.fillRect(x0, y0, x1 - x0, y1 - y0);
        ctx.fillStyle = ACCENT; ctx.font = '600 12px sans-serif';
        ctx.fillText('QUICK WINS', x0 + 6, y0 + 16);
        ctx.fillStyle = '#9CA3AF'; ctx.font = '11px sans-serif';
        ctx.fillText('Big bets', x.getPixelForValue(4.6) - 40, y0 + 16);
        ctx.fillText('Low priority', x.getPixelForValue(4.6) - 60, a.bottom - 8);
        ctx.restore();
      },
    };
    const labelPlugin = {
      id: 'labels',
      afterDatasetsDraw(chart) {
        const { ctx } = chart;
        ctx.save(); ctx.font = '11px sans-serif'; ctx.fillStyle = DARK; ctx.textAlign = 'center';
        chart.getDatasetMeta(0).data.forEach((pt, i) => {
          const p = M.pipeline[i];
          ctx.fillText(p.id, pt.x, pt.y + 4);
        });
        ctx.restore();
      },
    };
    // jitter identical value/effort pairs so bubbles don't fully overlap
    const seen = {};
    const pts = M.pipeline.map((p) => {
      const k = p.effort + ':' + p.value; const n = (seen[k] = (seen[k] || 0) + 1) - 1;
      return { x: p.effort + n * 0.22, y: p.value - n * 0.12, r: 6 + Math.sqrt(p.hours_saved_per_month) * 2.4 };
    });
    if (document.getElementById('pipeline-chart')) new Chart(document.getElementById('pipeline-chart'), {
      type: 'bubble',
      data: { datasets: [{ label: 'Improvements', data: pts, backgroundColor: M.pipeline.map((p) => (p.quick_win ? 'rgba(15,118,110,.55)' : 'rgba(107,114,128,.35)')), borderColor: M.pipeline.map((p) => (p.quick_win ? ACCENT : GREY)) }] },
      options: {
        maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => { const p = M.pipeline[c.dataIndex]; return `${p.id} ${p.improvement} – value ${p.value}, effort ${p.effort}, ${p.hours_saved_per_month} h/mo, ${p.status}`; } } } },
        scales: {
          x: { min: 0.5, max: 5.5, title: { display: true, text: 'Effort (1 = low)' }, ticks: { stepSize: 1 } },
          y: { min: 0.5, max: 5.5, title: { display: true, text: 'Value (5 = high)' }, ticks: { stepSize: 1 } },
        },
      },
      plugins: [quadrant, labelPlugin],
    });

    // external public data
    if (ext && M.ext) {
      const lw = M.ext.low_window;
      const band = {
        id: 'lowband',
        beforeDraw(chart) {
          const { ctx, chartArea: a, scales: { x } } = chart;
          const i0 = ext.days.findIndex((d) => d.gas_day === lw.start), i1 = ext.days.findIndex((d) => d.gas_day === lw.end);
          if (i0 < 0 || i1 < 0) return;
          const x0 = x.getPixelForValue(i0), x1 = x.getPixelForValue(i1);
          ctx.save(); ctx.fillStyle = 'rgba(15,118,110,.12)'; ctx.fillRect(x0, a.top, x1 - x0, a.bottom - a.top);
          ctx.fillStyle = ACCENT; ctx.font = '600 11px sans-serif'; ctx.fillText('Lowest-demand week', x0 + 4, a.top + 12); ctx.restore();
        },
      };
      new Chart(document.getElementById('ext-chart'), {
        type: 'line',
        data: {
          labels: ext.days.map((d) => new Date(d.gas_day).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })),
          datasets: [
            { label: 'Easington entry', data: ext.days.map((d) => d.Easington), borderColor: '#1F2937', pointRadius: 0, borderWidth: 2, yAxisID: 'y' },
            { label: 'Teesside entry', data: ext.days.map((d) => d.Teesside), borderColor: ACCENT, pointRadius: 0, borderWidth: 2, yAxisID: 'y' },
            { label: 'NTS demand (right axis)', data: ext.days.map((d) => d['NTS demand']), borderColor: '#9CA3AF', borderDash: [5, 4], pointRadius: 0, borderWidth: 1.5, yAxisID: 'y2' },
          ],
        },
        options: {
          maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
          scales: {
            y: { beginAtZero: true, title: { display: true, text: 'Entry mcm/d' } },
            y2: { position: 'right', beginAtZero: true, grid: { display: false }, title: { display: true, text: 'NTS demand mcm/d' } },
            x: { grid: { display: false }, ticks: { maxTicksLimit: 10 } },
          },
          plugins: { tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${c.raw == null ? '–' : c.raw.toFixed(1)} mcm/d` } } },
        },
        plugins: [band],
      });
    }
  };
})();
