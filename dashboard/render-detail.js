// Token Launch Radar — the protocol detail view: model breakdown,
// evidence card (nearest comparables, bridge, odds drivers, snapshot
// status, skeptic's case, repricing observable), value range, odds
// features, comparables and the costed farm plan. Split from app.js
// so the dossier text window can carry the board, coverage and
// evidence data whole; the detail view is shown in screenshot 2.

(function () {
  'use strict';

  function cardHtml(ui, r) {
    var card = ui.cards[r.s];
    if (!card) return '';
    var mlt = card.mult;
    var posTxt = mlt[0] < mlt[1] ? 'below the category p25' : mlt[0] < mlt[2] ? 'between p25 and the median' : mlt[0] <= mlt[3] ? 'between the median and p75' : 'above the category p75';
    var compsNear = card.comps.map(function (c) {
      return '<tr>' + ui.td('', ui.esc(c[0])) + ui.td('num', ui.usd(c[1] * 1e6)) + ui.td('num', c[2] + '×') + '</tr>';
    }).join('');
    var drv = card.drivers.map(function (dv) {
      return '<tr>' + ui.td('', ui.esc(ui.driverNames[dv[0]] || dv[0])) + ui.td('num', dv[1]) + ui.td('num', (dv[2] >= 0 ? '+' : '') + dv[2]) + '</tr>';
    }).join('');
    return '<div class="evcard"><h3>Evidence card — rank #' + card.r + ' of 198</h3>' +
      '<p><b>Nearest comparables by size</b> (same category first):</p>' +
      '<table class="mini"><thead><tr><th>Peer</th><th class="num">TVL</th><th class="num">mcap/TVL</th></tr></thead><tbody>' + compsNear + '</tbody></table>' +
      '<p style="margin-top:8px"><b>Multiple:</b> applied ' + card.mult[0] + '× sits ' + posTxt + ' (p25 ' + card.mult[1] + '×, median ' + card.mult[2] + '×, p75 ' + card.mult[3] + '×, ' + card.mult[4] + ' comps).</p>' +
      '<p><b>Bridge:</b> size $' + card.bridge[0] + 'M × category ' + card.bridge[1] + ' × growth ' + card.bridge[2] + ' × age ' + card.bridge[3] + ' = <b>$' + card.bridge[4] + 'M</b> (range ' + ui.usd(r.vlo) + '–' + ui.usd(r.vhi) + ').</p>' +
      '<p><b>Top odds drivers</b> (logistic component, 70% of blend):</p>' +
      '<table class="mini feat"><thead><tr><th>Feature</th><th class="num">Value</th><th class="num">Log-odds</th></tr></thead><tbody>' + drv + '</tbody></table>' +
      '<p style="margin-top:8px"><b>Farm:</b> ' + card.farm[0] + ' at ' + ui.usd(card.farm[1]) + '/h from ' + ui.usd(card.farm[2]) + ' min capital.</p>' +
      '<p class="snapstatus"><b>Snapshot status:</b> no token recorded as of ' + ui.meta.asOf + ' (no CoinGecko id, no symbol) — ranked as pre-token on that record.</p>' +
      (card.skeptic ? '<p class="skeptic"><b>The skeptic\'s case:</b> ' + ui.esc(card.skeptic) + '</p>' : '') +
      (card.mind ? '<p class="mind"><b>What would change our mind:</b> ' + ui.esc(card.mind) + '</p>' : '') + '</div>';
  }

  function renderDetail(ui, r) {
    var t = r.terms;
    var ageTxt = r.age == null ? 'not listed in snapshot' : r.age + ' days (' + (r.age / 365).toFixed(1) + 'y)';
    var compsHtml = r.comps.map(function (c) {
      return '<tr>' + ui.td('', ui.esc(c.name)) + ui.td('num', ui.usd(c.tvl)) + ui.td('num', ui.usd(c.mcap)) + ui.td('num', c.ratio + '×') + '</tr>';
    }).join('');
    var featsHtml = r.feats.map(function (f) {
      return '<tr>' + ui.td('', ui.esc(f[0])) + ui.td('num', f[1]) + ui.td('num', (f[2] >= 0 ? '+' : '') + f[2]) + '</tr>';
    }).join('');
    var stepsHtml = r.farm.steps.map(function (s) {
      return '<li>' + ui.esc(s[0]) + '<span class="meta">cost <b>' + ui.usd(s[1]) + '</b> · time <b>' + s[2] + ' min</b></span></li>';
    }).join('');
    var card = cardHtml(ui, r);
    ui.$('detail-empty').hidden = true;
    var body = ui.$('detail-body');
    body.hidden = false;
    body.innerHTML =
      '<div class="dhead"><div><h2>#' + r.r + ' ' + ui.esc(r.n) + '</h2><div class="dslug">' + ui.esc(r.s) + ' · ' + ui.esc(r.cat || 'Uncategorized') + '</div></div>' +
      '<div class="big"><b>' + ui.usd(r.ev) + '</b><span>expected value</span></div></div>' +
      '<dl class="kv">' + [
        ['Value if launched', ui.usd(r.v)], ['Launch odds', ui.oddsPct(r.o)], ['TVL', ui.usd(r.tvl)],
        ['7-day change', ui.pct(r.ch)], ['Age since listing', ageTxt], ['Chains', ui.esc(r.chains.join(', '))],
        ['Watchlist', r.wl ? 'yes' : 'no'], ['Confidence', r.conf + ' (' + r.compN + ' category comparables)']
      ].map(function (kv) { return '<dt>' + kv[0] + '</dt><dd>' + kv[1] + '</dd>'; }).join('') + '</dl>' + card +
      '<div class="dsec"><h3>Value model</h3>' +
      '<div class="eq">size curve ' + ui.usd(t.sizeBase) + ' × category <span class="t">' + t.factor + '</span> × growth <span class="t">' + t.growthMult + '</span> × age <span class="t">' + t.ageMult + '</span> = <b>' + ui.usd(r.v) + '</b></div>' +
      '<p class="fine" style="margin-top:6px">Multiple used: ' + t.blend + '× TVL (shrunk toward global ' + ui.meta.diagnostics.globalMedian + '). Category peer token rate: ' + ui.oddsPct(t.catRate) + '.</p>' +
      '<h3 style="margin-top:10px">Value range (category quartiles)</h3>' + ui.rangeBar(r.vlo, r.v, r.vhi) +
      '<p class="fine" style="margin-top:6px">Bootstrap rank range: <b>#' + r.rlo + '–#' + r.rhi + '</b> (p10–p90, 250 resamples).</p></div>' +
      '<div class="dsec"><h3>Launch-odds features (logistic component)</h3>' +
      '<table class="mini feat"><thead><tr><th>Feature</th><th class="num">Value</th><th class="num">Log-odds</th></tr></thead><tbody>' + featsHtml + '</tbody></table></div>' +
      (card ? '' : '<div class="dsec"><h3>Comparables pricing this row</h3>' +
      '<table class="mini"><thead><tr><th>Live-token peer</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">mcap/TVL</th></tr></thead><tbody>' + compsHtml + '</tbody></table></div>') +
      '<div class="dsec"><h3>Farm plan — <span class="chip ' + r.farm.verdict + '">' + r.farm.verdict + '</span></h3>' +
      '<dl class="kv">' +
      '<dt>Min viable capital</dt><dd>' + ui.usd(r.farm.mc) + ' (' + ui.esc(r.farm.tier) + ')</dd>' +
      '<dt>Primary chain</dt><dd>' + ui.esc(r.farm.chain) + '</dd>' +
      '<dt>Step cost</dt><dd>' + ui.usd(r.farm.tc) + '</dd>' +
      '<dt>Time (90 days)</dt><dd>' + r.farm.th + ' h</dd>' +
      '<dt>Expected reward</dt><dd>' + ui.usd(r.farm.er) + '</dd>' +
      '<dt>Net return</dt><dd>' + ui.usd(r.farm.ph) + '/h</dd></dl>' +
      '<ol class="farm">' + stepsHtml + '</ol>' +
      '<div class="risk"><b>Risk:</b> ' + ui.esc(r.farm.risk) + '</div></div>';
  }

  function renderThreeRank(ui, cov, rowBySlug) {
    ui.$('threerank').querySelector('tbody').innerHTML = cov.threeRank.map(function (line) {
      var f = line.split('|');
      var r = rowBySlug[f[1]];
      var note = f.slice(7).join('|');
      return '<tr data-slug="' + ui.esc(f[1]) + '">' + ui.td('num rank', f[0]) +
        ui.td('', '<span class="pname">' + ui.esc(r ? r.n : f[1]) + '</span><span class="pslug">' + ui.esc(f[1]) + '</span>') +
        ui.td('num ev', '$' + f[2] + 'M') + ui.td('num', '#' + f[3]) + ui.td('num', '$' + f[4] + 'M') +
        ui.td('num', '#' + f[5]) + ui.td('num', f[6] + '%') +
        ui.td('note', note ? ui.esc(note) : '<span class="fine">—</span>') + '</tr>';
    }).join('');
  }

  function renderHeader(ui, meta, rows) {
    var acc = meta.accounting, d = meta.diagnostics;
    ui.$('asof').textContent = meta.asOf;
    ui.$('asof2').textContent = meta.asOf;
    ui.$('lanes').innerHTML =
      '<div class="lane hot"><b>' + acc.ranked + '</b><span>ranked pre-token</span></div>' +
      '<div class="lane"><b>' + acc.liveToken + '</b><span>live token · comparables</span></div>' +
      '<div class="lane"><b>' + acc.derivativeExcluded + '</b><span>wrapped / staked / bridged</span></div>' +
      '<div class="lane"><b>' + acc.total + '</b><span>snapshot total</span></div>';
    ui.$('m-accounting').innerHTML =
      'The snapshot holds <b>' + acc.total + '</b> protocols: <b>' + acc.ranked + '</b> ranked (' +
      acc.watchlistCovered + ' watchlist + ' + acc.belowFloor + ' below the ' + ui.usd(meta.floorUsd) +
      ' floor + ' + acc.aboveFloorNotWatchlist + ' above-floor non-watchlist), <b>' + acc.liveToken +
      '</b> trading, <b>' + acc.derivativeExcluded + '</b> derivatives excluded.';
    ui.$('m-value').innerHTML =
      'Fitted on <b>' + d.comps + '</b> comparables (global median mcap/TVL <b>' + d.globalMedian +
      '</b>). Size slope <b>' + d.sizeFit.slope + '</b> (R² ' + d.sizeFit.r2 + ', n=' + d.sizeFit.n +
      '). Held-out log-RMSE: base ' + d.valueHoldout.rmseBase + ' → growth+age ' + d.valueHoldout.rmseBoth +
      ' (train ' + d.valueHoldout.trainN + ', test ' + d.valueHoldout.testN + '), so both terms stay.';
    var wf = d.odds.walkForward.map(function (w) { return w[0] + 'd: ' + w[1]; }).join(' · ');
    ui.$('m-odds').innerHTML =
      'Holdout (train ' + d.odds.trainN + ' ≥365d, test ' + d.odds.testN + ' younger): <b>AUC ' + d.odds.auc +
      '</b>, Brier ' + d.odds.brier + '. Walk-forward AUC — ' + wf +
      '. Logistic weights: ' + d.odds.weights.map(function (w) { return w.name + ' (' + (w.weight >= 0 ? '+' : '') + w.weight + ')'; }).join(', ') + '.';
    ui.$('m-uncertainty').innerHTML =
      'Value bands use each category’s comparable mcap/TVL quartiles; rank bands come from 250 seeded bootstrap resamples of the ' +
      d.comps + ' comparables with the full valuation refit each time. Farm verdicts: expected reward = 5% of EV × capital share vs 2%-of-TVL competing capital, net of step costs, over 90 days. Top-26 rows carry an evidence card in the detail view; the appendix below stress-tests the ranking.';
    ui.$('topstrip').innerHTML = rows.slice(0, 10).map(function (r) {
      return '<li><button data-slug="' + ui.esc(r.s) + '"><span class="rk">#' + r.r + '</span>' +
        '<span class="nm">' + ui.esc(r.n) + '</span><span class="ev">' + ui.usd(r.ev) + ' EV</span> ' +
        '<span class="od">odds ' + ui.oddsPct(r.o) + '</span></button></li>';
    }).join('');
  }

  window.RADAR_DETAIL = { render: renderDetail, renderThreeRank: renderThreeRank, renderHeader: renderHeader };
})();
