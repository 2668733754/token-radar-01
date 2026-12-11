// Token Launch Radar — the Universe tab: every snapshot protocol with
// its disposition (ranked pre-token, token already trades, excluded
// derivative), built from coverage.js lines merged with board rows and
// the non-ranked names/TVLs in rows.js. Split from app.js so the
// dossier text window can carry the board, coverage and evidence code
// whole; app.js wires this view through window.RADAR_UNIVERSE.

(function () {
  'use strict';

  var REASONS = {
    B: 'bridged product', S: 'staked / restaked product', E: 'exchange product',
    W: 'wrapped / staked by name', V: 'versioned product of a traded token'
  };
  var CHIP = { ranked: 'ranked pre-token', launched: 'token trades', excluded: 'excluded derivative' };

  function build(ui) {
    var cov = window.RADAR_COVERAGE;
    var names = window.RADAR_NAMES || {};
    var universe = [];
    cov.launched.forEach(function (line) {
      var f = line.split('|');
      var comp = f[2].slice(-1) === '*';
      var ratio = comp ? f[2].slice(0, -1) : f[2];
      var nm = names[f[0]] || [f[0], 0];
      universe.push({
        s: f[0], n: nm[0], cat: cov.cats[+f[1]], tvl: nm[1], disp: 'launched',
        detail: ratio === '-' ? 'token trades · no market cap recorded' : 'mcap/TVL ' + ratio + '×' + (comp ? ' · ★ comparable' : '')
      });
    });
    cov.excluded.forEach(function (line) {
      var f = line.split('|');
      var nm = names[f[0]] || [f[0], 0];
      universe.push({
        s: f[0], n: nm[0], cat: cov.cats[+f[1]], tvl: nm[1], disp: 'excluded',
        detail: REASONS[f[2]] || f[2]
      });
    });
    ui.rows.forEach(function (r) {
      universe.push({
        s: r.s, n: r.n, cat: r.cat || 'Uncategorized', tvl: r.tvl, disp: 'ranked',
        detail: '#' + r.r + ' · EV ' + ui.usd(r.ev) + ' · odds ' + ui.oddsPct(r.o) + ' · value ' + ui.usd(r.v)
      });
    });
    universe.sort(function (a, b) { return b.tvl - a.tvl || (a.s < b.s ? -1 : 1); });
    return universe;
  }

  function init(ui, acc) {
    var universe = build(ui);
    var ustate = { q: '', cat: '', disp: '' };
    function render() {
      var q = ustate.q.toLowerCase();
      var list = universe.filter(function (u) {
        if (q && u.n.toLowerCase().indexOf(q) < 0 && u.s.toLowerCase().indexOf(q) < 0) return false;
        if (ustate.cat && u.cat !== ustate.cat) return false;
        if (ustate.disp && u.disp !== ustate.disp) return false;
        return true;
      });
      ui.$('ucount').textContent = list.length + ' of ' + universe.length + ' protocols';
      ui.$('urows').innerHTML = list.map(function (u) {
        return '<tr data-slug="' + ui.esc(u.s) + '" data-disp="' + u.disp + '"' + (u.disp === 'ranked' ? ' class="clickable"' : '') + '>' +
          ui.td('', '<span class="pname">' + ui.esc(u.n) + '</span><span class="pslug">' + ui.esc(u.s) + '</span>') +
          ui.td('catcell', ui.esc(u.cat)) + ui.td('num', ui.usd(u.tvl)) +
          ui.td('', '<span class="chip disp-' + u.disp + '">' + CHIP[u.disp] + '</span>') +
          ui.td('note', ui.esc(u.detail)) + '</tr>';
      }).join('');
    }
    ui.$('u-summary').innerHTML =
      'The snapshot holds <b>' + acc.total + '</b> protocols. <b>' + acc.ranked + '</b> record no token and are ranked on the board; <b>' +
      acc.liveToken + '</b> already trade and are never ranked — of those, the ★ rows are the comparables whose market caps price the board; <b>' +
      acc.derivativeExcluded + '</b> record no token but are wrapped, staked, bridged, versioned or exchange products of traded tokens, excluded by the house rules. Every protocol appears below exactly once.';
    ui.$('ucat').innerHTML = '<option value="">All categories</option>' + window.RADAR_COVERAGE.cats.map(function (c) {
      return '<option value="' + ui.esc(c) + '">' + ui.esc(c) + '</option>';
    }).join('');
    ui.$('uq').addEventListener('input', function (e) { ustate.q = e.target.value; render(); });
    ui.$('ucat').addEventListener('change', function (e) { ustate.cat = e.target.value; render(); });
    ui.$('udisp').addEventListener('change', function (e) { ustate.disp = e.target.value; render(); });
    ui.$('urows').addEventListener('click', function (e) {
      var tr = e.target.closest('tr[data-disp="ranked"]');
      if (tr) { ui.setView(false); ui.select(tr.getAttribute('data-slug'), true); }
    });
    render();
    return {
      setDisp: function (v) { ustate.disp = v; ui.$('udisp').value = v; render(); }
    };
  }

  window.RADAR_UNIVERSE = { init: init };
})();
