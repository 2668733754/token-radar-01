// Token Launch Radar — board, charts, filters, detail drawer. Data: meta.js, evidence.js, rows.js. Offline.
(function () {
  'use strict';
  var rows = window.RADAR_ROWS;
  var meta = window.RADAR_META;
  var evd = window.RADAR_EVIDENCE;
  var cards = {};
  evd.cards.forEach(function (c, i) { c.r = i + 1; cards[c.s] = c; });
  var DRIVER_NAMES = {
    catRate: 'logit(category token-rate)', age: 'age (years)', logTVL: 'log10 TVL',
    chg7d: '7d change (%)', rateXage: 'category rate x age', rateXtvl: 'category rate x log10 TVL', age2: 'age^2 (years)'
  };
  var state = { q: '', cat: '', chain: '', verdict: '', wlOnly: false, sortKey: 'r', sortDir: 1, selected: null };
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function usd(x) {
    if (x == null) return '—';
    var a = Math.abs(x);
    if (a >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (x / 1e6).toFixed(1) + 'M';
    if (a >= 1e3) return '$' + (x / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(x);
  }
  function pct(x) { return x == null ? '—' : (x >= 0 ? '+' : '') + x.toFixed(1) + '%'; }
  function oddsPct(o) { return Math.round(o * 100) + '%'; }
  $('asof').textContent = meta.asOf;
  var acc = meta.accounting;
  $('lanes').innerHTML =
    '<div class="lane hot"><b>' + acc.ranked + '</b><span>ranked pre-token</span></div>' +
    '<div class="lane"><b>' + acc.liveToken + '</b><span>live token · comparables</span></div>' +
    '<div class="lane"><b>' + acc.derivativeExcluded + '</b><span>wrapped / staked / bridged</span></div>' +
    '<div class="lane"><b>' + acc.total + '</b><span>snapshot total</span></div>';
  var d = meta.diagnostics;
  $('m-accounting').innerHTML =
    'The snapshot holds <b>' + acc.total + '</b> protocols: <b>' + acc.ranked + '</b> ranked (' +
    acc.watchlistCovered + ' watchlist + ' + acc.belowFloor + ' below the ' + usd(meta.floorUsd) +
    ' floor + ' + acc.aboveFloorNotWatchlist + ' above-floor non-watchlist), <b>' + acc.liveToken +
    '</b> trading, <b>' + acc.derivativeExcluded + '</b> derivatives excluded.';
  $('m-value').innerHTML =
    'Fitted on <b>' + d.comps + '</b> comparables (global median mcap/TVL <b>' + d.globalMedian +
    '</b>). Size slope <b>' + d.sizeFit.slope + '</b> (R² ' + d.sizeFit.r2 + ', n=' + d.sizeFit.n +
    '). Held-out log-RMSE: base ' + d.valueHoldout.rmseBase + ' → growth+age ' + d.valueHoldout.rmseBoth +
    ' (train ' + d.valueHoldout.trainN + ', test ' + d.valueHoldout.testN + '), so both terms stay.';
  var wf = d.odds.walkForward.map(function (w) { return w[0] + 'd: ' + w[1]; }).join(' · ');
  $('m-odds').innerHTML =
    'Holdout (train ' + d.odds.trainN + ' ≥365d, test ' + d.odds.testN + ' younger): <b>AUC ' + d.odds.auc +
    '</b>, Brier ' + d.odds.brier + '. Walk-forward AUC — ' + wf +
    '. Logistic weights: ' + d.odds.weights.map(function (w) { return w.name + ' (' + (w.weight >= 0 ? '+' : '') + w.weight + ')'; }).join(', ') + '.';
  $('m-uncertainty').innerHTML =
    'Value bands use each category’s comparable mcap/TVL quartiles; rank bands come from 250 seeded bootstrap resamples of the comparables, refitting valuation each time. Farm verdicts: expected reward = 5% of EV × capital share vs 2%-of-TVL competing capital, net of step costs, over 90 days. Top-40 rows carry an evidence card in the detail view.';
  $('topstrip').innerHTML = rows.slice(0, 10).map(function (r) {
    return '<li><button data-slug="' + esc(r.s) + '"><span class="rk">#' + r.r + '</span>' +
      '<span class="nm">' + esc(r.n) + '</span><span class="ev">' + usd(r.ev) + ' EV</span> ' +
      '<span class="od">odds ' + oddsPct(r.o) + '</span></button></li>';
  }).join('');
  var catSet = {};
  rows.forEach(function (r) { catSet[r.cat || 'Uncategorized'] = 1; });
  var cats = Object.keys(catSet).sort();
  $('cat').innerHTML = '<option value="">All categories</option>' + cats.map(function (c) {
    return '<option value="' + esc(c) + '">' + esc(c) + '</option>';
  }).join('');
  var chainSet = {};
  rows.forEach(function (r) { r.chains.forEach(function (c) { chainSet[c] = 1; }); });
  $('chain').innerHTML = '<option value="">All chains</option>' + Object.keys(chainSet).sort().map(function (c) {
    return '<option value="' + esc(c) + '">' + esc(c) + '</option>';
  }).join('');
  function filtered() {
    var q = state.q.toLowerCase();
    var out = rows.filter(function (r) {
      if (q && r.n.toLowerCase().indexOf(q) < 0 && r.s.toLowerCase().indexOf(q) < 0) return false;
      if (state.cat && (r.cat || 'Uncategorized') !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.verdict && r.farm.verdict !== state.verdict) return false;
      if (state.wlOnly && !r.wl) return false;
      return true;
    });
    var k = state.sortKey, dir = state.sortDir;
    out.sort(function (a, b) {
      var va = a[k], vb = b[k];
      if (va == null) va = -Infinity;
      if (vb == null) vb = -Infinity;
      if (typeof va === 'string') return dir * va.localeCompare(vb);
      return dir * (va - vb);
    });
    return out;
  }
  function chgCell(ch) {
    if (ch == null) return '<span class="fine">—</span>';
    var w = Math.min(100, Math.abs(ch) * 4);
    var cls = ch < 0 ? 'bar chg neg' : 'bar chg';
    return '<span class="' + cls + '"><i style="width:' + w + '%"></i></span><span class="' + (ch < 0 ? 'neg' : 'pos') + '">' + pct(ch) + '</span>';
  }
  function td(cls, inner) { return '<td class="' + cls + '">' + inner + '</td>'; }
  function renderBoard() {
    var list = filtered();
    $('count').textContent = list.length + ' of ' + rows.length + ' protocols';
    $('rows').innerHTML = list.map(function (r) {
      return '<tr data-slug="' + esc(r.s) + '"' + (state.selected === r.s ? ' class="sel"' : '') + '>' +
        td('num rank', r.r) +
        td('', '<span class="pname">' + esc(r.n) + (r.wl ? '<span class="wl" title="House watchlist">★ watchlist</span>' : '') + (r.ls ? '<span class="ls" title="Long shot: launch odds under the 30% headline floor">long shot</span>' : '') + (r.si ? '<span class="si" title="Stablecoin issuer: screened out of the headline ranks">stablecoin issuer</span>' : '') + '</span><span class="pslug">' + esc(r.s) + '</span>') +
        td('num ev', usd(r.ev)) + td('num', usd(r.v)) +
        td('num', '<span class="bar"><i style="width:' + Math.round(r.o * 100) + '%"></i></span>' + oddsPct(r.o)) +
        td('num', usd(r.tvl)) + td('num', chgCell(r.ch)) +
        td('catcell', esc(r.cat || 'Uncategorized') + ' <span class="chip conf-' + r.conf + '" title="' + r.compN + ' comparables in category">' + r.conf + ' · ' + r.compN + '</span>') +
        td('num rrange', r.rlo + '–' + r.rhi) +
        td('', '<span class="chip ' + r.farm.verdict + '">' + r.farm.verdict + '</span>') + '</tr>';
    }).join('');
    document.querySelectorAll('#board th.sortable').forEach(function (th) {
      var base = th.getAttribute('data-label');
      if (!base) { base = th.textContent; th.setAttribute('data-label', base); }
      th.innerHTML = base + (th.getAttribute('data-sort') === state.sortKey
        ? ' <span class="arr">' + (state.sortDir === 1 ? '▲' : '▼') + '</span>' : '');
    });
  }
  function rangeBar(lo, mid, hi) {
    var span = Math.max(1, hi - lo);
    var midPct = Math.min(100, Math.max(0, ((mid - lo) / span) * 100));
    return '<div class="rangebar"><i style="left:0;width:100%"></i><em style="left:calc(' + midPct + '% - 1px)"></em></div>' +
      '<div class="rangelabels"><span>' + usd(lo) + '</span><span>point ' + usd(mid) + '</span><span>' + usd(hi) + '</span></div>';
  }
  function renderDetail(r) {
    var t = r.terms;
    var ageTxt = r.age == null ? 'not listed in snapshot' : r.age + ' days (' + (r.age / 365).toFixed(1) + 'y)';
    var compsHtml = r.comps.map(function (c) {
      return '<tr>' + td('', esc(c.name)) + td('num', usd(c.tvl)) + td('num', usd(c.mcap)) + td('num', c.ratio + '×') + '</tr>';
    }).join('');
    var featsHtml = r.feats.map(function (f) {
      return '<tr>' + td('', esc(f[0])) + td('num', f[1]) + td('num', (f[2] >= 0 ? '+' : '') + f[2]) + '</tr>';
    }).join('');
    var stepsHtml = r.farm.steps.map(function (s) {
      return '<li>' + esc(s[0]) + '<span class="meta">cost <b>' + usd(s[1]) + '</b> · time <b>' + s[2] + ' min</b></span></li>';
    }).join('');
    var card = cards[r.s], cardHtml = '';
    if (card) {
      var posTxt = ['below the category p25', 'between p25 and the median', 'between the median and p75', 'above the category p75'][card.mult[5]];
      var compsNear = card.comps.map(function (c) {
        return '<tr>' + td('', esc(c[0])) + td('num', usd(c[1] * 1e6)) + td('num', c[2] + '×') + '</tr>';
      }).join('');
      var drv = card.drivers.map(function (dv) {
        return '<tr>' + td('', esc(DRIVER_NAMES[dv[0]] || dv[0])) + td('num', dv[1]) + td('num', (dv[2] >= 0 ? '+' : '') + dv[2]) + '</tr>';
      }).join('');
      cardHtml = '<div class="evcard"><h3>Evidence card — rank #' + card.r + ' of 198</h3>' +
        '<p><b>Nearest comparables by size</b> (same category first):</p>' +
        '<table class="mini"><thead><tr><th>Peer</th><th class="num">TVL</th><th class="num">mcap/TVL</th></tr></thead><tbody>' + compsNear + '</tbody></table>' +
        '<p style="margin-top:8px"><b>Multiple:</b> applied ' + card.mult[0] + '× sits ' + posTxt + ' (p25 ' + card.mult[1] + '×, median ' + card.mult[2] + '×, p75 ' + card.mult[3] + '×, ' + card.mult[4] + ' comps).</p>' +
        '<p><b>Bridge:</b> size $' + card.bridge[0] + 'M × category ' + card.bridge[1] + ' × growth ' + card.bridge[2] + ' × age ' + card.bridge[3] + ' = <b>$' + card.bridge[4] + 'M</b> (range $' + card.bridge[5] + 'M–$' + card.bridge[6] + 'M).</p>' +
        '<p><b>Top odds drivers</b> (logistic component, 70% of blend):</p>' +
        '<table class="mini feat"><thead><tr><th>Feature</th><th class="num">Value</th><th class="num">Log-odds</th></tr></thead><tbody>' + drv + '</tbody></table>' +
        '<p style="margin-top:8px"><b>Farm:</b> ' + card.farm[0] + ' at ' + usd(card.farm[1]) + '/h from ' + usd(card.farm[2]) + ' min capital.</p>' +
        (card.ls ? '<p class="mind"><b>Long shot:</b> launch odds under the 30% headline floor, so this row ranks by expected value below the top 10.</p>' : '') +
        (card.si ? '<p class="mind"><b>Stablecoin issuer:</b> this protocol\'s product is a stablecoin it issues, so it is screened out of the headline ranks and ranks by expected value below the top 10.</p>' : '') +
        (card.mind ? '<p class="mind"><b>What would change our mind:</b> ' + esc(card.mind) + '</p>' : '') + '</div>';
    }
    $('detail-empty').hidden = true;
    var body = $('detail-body');
    body.hidden = false;
    body.innerHTML =
      '<div class="dhead"><div><h2>#' + r.r + ' ' + esc(r.n) + '</h2><div class="dslug">' + esc(r.s) + ' · ' + esc(r.cat || 'Uncategorized') + (r.ls ? ' · <span class="ls">long shot</span>' : '') + (r.si ? ' · <span class="si">stablecoin issuer</span>' : '') + '</div></div>' +
      '<div class="big"><b>' + usd(r.ev) + '</b><span>expected value</span></div></div>' +
      '<dl class="kv">' + [
        ['Value if launched', usd(r.v)], ['Launch odds', oddsPct(r.o)], ['TVL', usd(r.tvl)],
        ['7-day change', pct(r.ch)], ['Age since listing', ageTxt], ['Chains', esc(r.chains.join(', '))],
        ['Watchlist', r.wl ? 'yes' : 'no'], ['Confidence', r.conf + ' (' + r.compN + ' category comparables)']
      ].map(function (kv) { return '<dt>' + kv[0] + '</dt><dd>' + kv[1] + '</dd>'; }).join('') + '</dl>' + cardHtml +
      '<div class="dsec"><h3>Value model</h3>' +
      '<div class="eq">size curve ' + usd(t.sizeBase) + ' × category <span class="t">' + t.factor + '</span> × growth <span class="t">' + t.growthMult + '</span> × age <span class="t">' + t.ageMult + '</span> = <b>' + usd(r.v) + '</b></div>' +
      '<p class="fine" style="margin-top:6px">Multiple used: ' + t.blend + '× TVL (shrunk toward global ' + meta.diagnostics.globalMedian + '). Category peer token rate: ' + oddsPct(t.catRate) + '.</p>' +
      '<h3 style="margin-top:10px">Value range (category quartiles)</h3>' + rangeBar(r.vlo, r.v, r.vhi) +
      '<p class="fine" style="margin-top:6px">Bootstrap rank range: <b>#' + r.rlo + '–#' + r.rhi + '</b> (p10–p90, 250 resamples).</p></div>' +
      '<div class="dsec"><h3>Launch-odds features (logistic component)</h3>' +
      '<table class="mini feat"><thead><tr><th>Feature</th><th class="num">Value</th><th class="num">Log-odds</th></tr></thead><tbody>' + featsHtml + '</tbody></table></div>' +
      (card ? '' : '<div class="dsec"><h3>Comparables pricing this row</h3>' +
      '<table class="mini"><thead><tr><th>Live-token peer</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">mcap/TVL</th></tr></thead><tbody>' + compsHtml + '</tbody></table></div>') +
      '<div class="dsec"><h3>Farm plan — <span class="chip ' + r.farm.verdict + '">' + r.farm.verdict + '</span></h3>' +
      '<dl class="kv">' +
      '<dt>Min viable capital</dt><dd>' + usd(r.farm.mc) + ' (' + esc(r.farm.tier) + ')</dd>' +
      '<dt>Primary chain</dt><dd>' + esc(r.farm.chain) + '</dd>' +
      '<dt>Step cost</dt><dd>' + usd(r.farm.tc) + '</dd>' +
      '<dt>Time (90 days)</dt><dd>' + r.farm.th + ' h</dd>' +
      '<dt>Expected reward</dt><dd>' + usd(r.farm.er) + '</dd>' +
      '<dt>Net return</dt><dd>' + usd(r.farm.ph) + '/h</dd></dl>' +
      '<ol class="farm">' + stepsHtml + '</ol>' +
      '<div class="risk"><b>Risk:</b> ' + esc(r.farm.risk) + '</div></div>';
  }
  function select(slug, pushHash) {
    var r = null;
    for (var i = 0; i < rows.length; i++) if (rows[i].s === slug) { r = rows[i]; break; }
    if (!r) return;
    state.selected = slug;
    renderDetail(r);
    renderBoard();
    document.querySelectorAll('#topstrip button').forEach(function (b) {
      b.classList.toggle('sel', b.getAttribute('data-slug') === slug);
    });
    if (pushHash) history.replaceState(null, '', '#d=' + encodeURIComponent(slug));
  }
  function svgOpen(w, h, label) { return '<svg viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + label + '">'; }
  function txt(x, y, s, fill, size, anchor) {
    return '<text x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" fill="' + fill + '" font-size="' + size + '"' +
      (anchor ? ' text-anchor="' + anchor + '"' : '') + '>' + s + '</text>';
  }
  function renderCatChart() {
    var top = evd.categories.slice(0, 8), max = top.length ? top[0][1] : 1, W = 640, rowH = 26, labelW = 190;
    var parts = [svgOpen(W, top.length * rowH + 8, 'Expected value by category')];
    top.forEach(function (c, i) {
      var y = i * rowH + 4, w = Math.max(2, ((W - labelW - 86) * c[1]) / max);
      parts.push(txt(0, y + 15, esc(c[0]) + ' (' + c[2] + ')', '#93a4c0', 12));
      parts.push('<rect x="' + labelW + '" y="' + y + '" width="' + w.toFixed(1) + '" height="16" rx="3" fill="#2dd4bf" opacity="' + (1 - i * 0.06) + '"></rect>');
      parts.push(txt(labelW + w + 7, y + 14, usd(c[1]), '#f5b544', 12));
    });
    $('catchart').innerHTML = parts.join('') + '</svg>';
  }
  function renderHist() {
    var edges = [0, 0.1, 0.25, 0.5, 1, 2, 4, 7, 11, 16, 26];
    var bins = edges.slice(1).map(function () { return 0; });
    rows.forEach(function (r) {
      for (var i = 0; i < bins.length; i++) if (r.ev / 1e6 <= edges[i + 1]) { bins[i]++; break; }
    });
    var max = Math.max.apply(null, bins.concat([1])), W = 640, H = 215, base = H - 26, bw = (W - 40) / bins.length;
    var parts = [svgOpen(W, H, 'Expected value distribution')];
    bins.forEach(function (n, i) {
      var h = ((base - 14) * n) / max, x = 20 + i * bw;
      parts.push('<rect x="' + x.toFixed(1) + '" y="' + (base - h).toFixed(1) + '" width="' + (bw - 5).toFixed(1) + '" height="' + h.toFixed(1) + '" rx="3" fill="#2dd4bf" opacity="' + (0.45 + 0.55 * i / bins.length) + '"></rect>');
      parts.push(txt(x + bw / 2 - 2, base - h - 4, n, '#e7eef9', 11, 'middle'));
      parts.push(txt(x + bw / 2 - 2, base + 14, '≤' + edges[i + 1] + 'M', '#93a4c0', 9.5, 'middle'));
    });
    parts.push(txt(W - 4, base + 24, 'expected value', '#5f708f', 10, 'end') + '</svg>');
    $('histchart').innerHTML = parts.join('');
  }
  function renderScatter() {
    var top = rows.slice(0, 60), W = 640, H = 235, L = 52, R = 14, T = 12, B = 30;
    var lv = top.map(function (r) { return Math.log10(Math.max(r.v, 1)); });
    var lo = Math.floor(Math.min.apply(null, lv)), hi = Math.ceil(Math.max.apply(null, lv));
    var colors = { farm: '#2dd4bf', marginal: '#f5b544', skip: '#5f708f' };
    var parts = [svgOpen(W, H, 'Launch odds versus value if launched')];
    for (var g = lo; g <= hi; g++) {
      var gy = T + ((hi - g) / (hi - lo)) * (H - T - B);
      parts.push('<line x1="' + L + '" y1="' + gy.toFixed(1) + '" x2="' + (W - R) + '" y2="' + gy.toFixed(1) + '" stroke="#1a2740"></line>');
      parts.push(txt(L - 6, gy + 4, '$' + (g >= 9 ? Math.pow(10, g - 9) + 'B' : Math.pow(10, g - 6) + 'M'), '#93a4c0', 10, 'end'));
    }
    [0, 0.25, 0.5, 0.75, 1].forEach(function (o) {
      parts.push(txt(L + o * (W - L - R), H - 8, Math.round(o * 100) + '%', '#93a4c0', 10, 'middle'));
    });
    parts.push(txt(W - R, H - 20, 'launch odds →', '#5f708f', 10, 'end'));
    top.forEach(function (r) {
      var x = L + r.o * (W - L - R), y = T + ((hi - Math.log10(Math.max(r.v, 1))) / (hi - lo)) * (H - T - B);
      parts.push('<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + (r.r <= 10 ? 5 : 3.4) + '" fill="' + colors[r.farm.verdict] + '" opacity="0.85"><title>#' + r.r + ' ' + esc(r.n) + ' — ' + usd(r.ev) + ' EV</title></circle>');
      if (r.r <= 5) parts.push(txt(x + (r.r % 2 ? -8 : 8), y + (r.r % 2 ? -8 : 13), '#' + r.r + ' ' + esc(r.n), '#e7eef9', 10.5, r.r % 2 ? 'end' : 'start'));
    });
    parts.push('</svg><div class="legend">verdict:<i style="background:#2dd4bf"></i>farm<i style="background:#f5b544"></i>marginal<i style="background:#5f708f"></i>skip</div>');
    $('scatterchart').innerHTML = parts.join('');
  }
  function renderDeepDives() {
    $('deepdives').innerHTML = evd.deepDives.map(function (dv) {
      return '<div class="dive"><b class="dname">' + esc(dv.name) + '</b> <span class="dmeta">' + usd(dv.ev) + ' EV · ' + dv.rows + ' rows · ' +
        dv.compN + ' comps · median ' + dv.median + '× · launch ' + Math.round(dv.launchRate * 100) + '% · top: ' +
        dv.top.map(function (t) { return esc(t[0]) + ' #' + t[1]; }).join(', ') + '</span><p>' + esc(dv.text) + '</p></div>';
    }).join('');
  }
  function renderAppendix() {
    var best = evd.oddsComparison.reduce(function (a, s) { return s.auc > a.auc ? s : a; }, evd.oddsComparison[0]);
    var specRows = evd.oddsComparison.map(function (s) {
      var wf = s.walkForward.map(function (w) { return w[0] + 'd ' + w[1]; }).join(' · ');
      return '<tr' + (s === best ? ' class="win"' : '') + '><td>' + esc(s.name) + (s === best ? ' — board odds' : '') + '</td><td class="num">' + s.auc + '</td><td class="num">' + s.brier + '</td><td>' + wf + '</td></tr>';
    }).join('');
    var vh = evd.valueHoldout, sn = evd.sensitivity;
    $('appendix').innerHTML =
      '<p><b>Odds spec test</b> (train ≥365d, test younger; walk-forward at other age cuts). The blend beats both logistic specs on holdout AUC and Brier, degrading no walk-forward cut by more than 0.003.</p>' +
      '<div class="tablewrap"><table><thead><tr><th>Spec</th><th class="num">Holdout AUC</th><th class="num">Brier</th><th>Walk-forward AUC</th></tr></thead><tbody>' + specRows + '</tbody></table></div>' +
      '<p><b>Valuation holdout</b> (dated comps, log-RMSE): base ' + vh.rmseBase + ' · +growth ' + vh.rmseGrowth + ' · +age ' + vh.rmseAge + ' · both ' + vh.rmseBoth + ' (train ' + vh.trainN + ', test ' + vh.testN + '); growth coef ' + vh.growthCoef + ', age coef ' + vh.ageCoef + '/yr.</p>' +
      '<p><b>Ranking sensitivity</b> (Spearman ρ vs board; top-40 overlap): global multiple only ρ=' + sn.globalOnlyRho + ' (' + sn.globalOnlyTop40 + '/40) — category calibration refines the order. Value alone: ρ=' + sn.valueOnlyRho + ' (' + sn.valueOnlyTop40 + '/40) — the odds model does real work. Odds thresholded (sub-0.5 at one-tenth weight): ρ=' + sn.thresholdRho + ' (' + sn.thresholdTop40 + '/40); ' + sn.top40BelowHalf + ' of the top 40 carry sub-coin-flip odds.</p>' +
      '<p><b>Limits.</b> ' + esc(evd.limitations) + '</p>';
  }
  function renderTables() {
    $('multtable').querySelector('tbody').innerHTML = evd.multiples.map(function (m) {
      return '<tr><td>' + esc(m[0]) + '</td><td class="num">' + m[1] + '</td><td class="num">' + m[2] + '×</td><td class="num">' + m[3] + '×</td><td class="num">' + m[4] + '–' + m[5] + '</td></tr>';
    }).join('');
    $('livetable').querySelector('tbody').innerHTML = meta.liveLane.map(function (p) {
      return '<tr><td>' + esc(p.name) + '</td><td>' + esc(p.cat || '—') + '</td><td class="num">' + usd(p.tvl) + '</td><td class="num">' + usd(p.mcap) + '</td><td class="num">' + p.ratio + '×</td></tr>';
    }).join('');
  }
  $('q').addEventListener('input', function (e) { state.q = e.target.value; renderBoard(); });
  $('cat').addEventListener('change', function (e) { state.cat = e.target.value; renderBoard(); });
  $('chain').addEventListener('change', function (e) { state.chain = e.target.value; renderBoard(); });
  $('verdict').addEventListener('change', function (e) { state.verdict = e.target.value; renderBoard(); });
  $('wlonly').addEventListener('change', function (e) { state.wlOnly = e.target.checked; renderBoard(); });
  $('rows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (tr) select(tr.getAttribute('data-slug'), true);
  });
  $('topstrip').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-slug]');
    if (b) select(b.getAttribute('data-slug'), true);
  });
  document.querySelectorAll('#board th.sortable').forEach(function (th) {
    th.addEventListener('click', function () {
      var k = th.getAttribute('data-sort');
      if (state.sortKey === k) state.sortDir = -state.sortDir;
      else { state.sortKey = k; state.sortDir = k === 'n' ? 1 : -1; }
      renderBoard();
    });
  });
  function applyHash() {
    var h = location.hash.replace(/^#/, '');
    h.split('&').forEach(function (part) {
      var kv = part.split('=');
      if (kv.length !== 2) return;
      var v = decodeURIComponent(kv[1]);
      if (kv[0] === 'cat') { state.cat = v; $('cat').value = v; }
      if (kv[0] === 'chain') { state.chain = v; $('chain').value = v; }
      if (kv[0] === 'v') { state.verdict = v; $('verdict').value = v; }
      if (kv[0] === 'q') { state.q = v; $('q').value = v; }
      if (kv[0] === 'wl') { state.wlOnly = v === '1'; $('wlonly').checked = state.wlOnly; }
      if (kv[0] === 'd') state.selected = v;
    });
  }
  applyHash();
  renderBoard();
  renderHist();
  renderScatter();
  renderCatChart();
  renderDeepDives();
  renderAppendix();
  renderTables();
  if (state.selected) select(state.selected, false);
})();
