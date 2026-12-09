// app.js — Token Launch Radar dashboard logic.
//
// Reads the data the program wrote beside the page, renders the board, and
// keeps the filters, the tab and the open detail in the URL hash so a view
// can be shared and screenshotted. No network: every figure comes from the
// snapshot the program read.

(function () {
  'use strict';

  var DATA = window.RADAR_DATA;
  var metaEl = document.getElementById('meta');
  var statsEl = document.getElementById('stats');
  var rowsEl = document.getElementById('rows');
  var emptyEl = document.getElementById('empty');
  var qEl = document.getElementById('q');
  var catEl = document.getElementById('cat');
  var chainEl = document.getElementById('chain');
  var watchEl = document.getElementById('watch');
  var sortEl = document.getElementById('sort');
  var drawerEl = document.getElementById('drawer');
  var detailEl = document.getElementById('detail');
  var valueHeadEl = document.getElementById('value-head');

  if (!DATA || !Array.isArray(DATA.rows)) {
    statsEl.textContent = 'No board data found. The program writes data.js beside this page.';
    return;
  }

  var ROWS = DATA.rows;
  var LIVE = DATA.live || [];
  var META = DATA.meta || {};

  // ------------------------------------------------------------ formatting

  function esc(s) {
    return String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function money(n) {
    if (n === null || n === undefined) return '—';
    var abs = Math.abs(n);
    if (abs >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (abs >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (abs >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + String(Math.round(n));
  }

  function moneyFull(n) {
    return '$' + Math.round(n).toLocaleString('en-US');
  }

  function pct(v) {
    if (v === null || v === undefined) return { text: '—', cls: 'flat' };
    var sign = v > 0 ? '+' : '';
    return { text: sign + v.toFixed(1) + '%', cls: v > 0 ? 'up' : v < 0 ? 'down' : 'flat' };
  }

  function ageLabel(days) {
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return days + 'd';
  }

  // ------------------------------------------------------------ the model, again

  // The page re-derives the implied value from the row's own figures and
  // checks it against the board, so the screenshots and the code agree.
  function recompute(row) {
    var change = row.change_7d === null ? 0 : row.change_7d;
    var clamped = Math.max(-60, Math.min(150, change));
    var growth = 1 + (clamped / 100) * 0.6;
    var ageF = 0.65 + (Math.min(row.age_days, 1095) / 1095) * 0.35;
    var chainF = 1 + Math.min(row.chains.length, 5) * 0.03;
    var base = row.tvl_usd * 0.3;
    return {
      base: base,
      growth: growth,
      age: ageF,
      chains: chainF,
      value: Math.round(base * growth * ageF * chainF),
    };
  }

  // ------------------------------------------------------------ state

  var state = { tab: 'pre', q: '', cat: '', chain: '', watch: false, sort: 'implied', detail: '' };

  function readHash() {
    var raw = window.location.hash.slice(1);
    if (!raw) return;
    var parts = new URLSearchParams(raw);
    var tab = parts.get('tab');
    if (tab === 'pre' || tab === 'live') state.tab = tab;
    state.q = parts.get('q') || '';
    state.cat = parts.get('cat') || '';
    state.chain = parts.get('chain') || '';
    state.watch = parts.get('watch') === '1';
    var sort = parts.get('sort');
    if (sort === 'implied' || sort === 'tvl' || sort === 'growth' || sort === 'name') state.sort = sort;
    state.detail = parts.get('detail') || '';
  }

  function writeHash() {
    var parts = new URLSearchParams();
    if (state.tab !== 'pre') parts.set('tab', state.tab);
    if (state.q) parts.set('q', state.q);
    if (state.cat) parts.set('cat', state.cat);
    if (state.chain) parts.set('chain', state.chain);
    if (state.watch) parts.set('watch', '1');
    if (state.sort !== 'implied') parts.set('sort', state.sort);
    if (state.detail) parts.set('detail', state.detail);
    var hash = parts.toString();
    var url = hash ? '#' + hash : window.location.pathname;
    window.history.replaceState(null, '', url);
  }

  // ------------------------------------------------------------ filters

  function uniqueSorted(values) {
    var seen = {};
    var out = [];
    for (var i = 0; i < values.length; i++) {
      var v = values[i];
      if (v === null || v === undefined || v === '') continue;
      if (!seen[v]) {
        seen[v] = true;
        out.push(v);
      }
    }
    out.sort();
    return out;
  }

  function fillSelect(el, values, allLabel) {
    var current = el.value;
    el.innerHTML = '';
    var all = document.createElement('option');
    all.value = '';
    all.textContent = allLabel;
    el.appendChild(all);
    for (var i = 0; i < values.length; i++) {
      var opt = document.createElement('option');
      opt.value = values[i];
      opt.textContent = values[i];
      el.appendChild(opt);
    }
    el.value = values.indexOf(current) === -1 ? '' : current;
  }

  function currentRows() {
    return state.tab === 'live' ? LIVE : ROWS;
  }

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var rows = currentRows().filter(function (r) {
      if (state.tab === 'pre' && state.watch && !r.watchlist) return false;
      if (state.cat && r.category !== state.cat) return false;
      if (state.chain && r.chains.indexOf(state.chain) === -1) return false;
      if (q && r.name.toLowerCase().indexOf(q) === -1 && r.slug.toLowerCase().indexOf(q) === -1) return false;
      return true;
    });
    var sort = state.sort;
    rows.sort(function (a, b) {
      if (sort === 'tvl') return b.tvl_usd - a.tvl_usd;
      if (sort === 'growth') return (b.change_7d === null ? -1e9 : b.change_7d) - (a.change_7d === null ? -1e9 : a.change_7d);
      if (sort === 'name') return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
      if (state.tab === 'live') return b.mcap_usd - a.mcap_usd;
      return a.rank - b.rank;
    });
    return rows;
  }

  // ------------------------------------------------------------ rendering

  function rowHtml(r) {
    var live = state.tab === 'live';
    var p = r.change_7d === null ? { text: '—', cls: 'flat' } : pct(r.change_7d);
    var value = live ? money(r.mcap_usd) : money(r.implied_value_usd);
    var rank = live ? '—' : String(r.rank);
    var cls = !live && r.rank <= 3 ? ' class="top3"' : '';
    var badge = !live && r.watchlist ? ' <span class="badge">WATCHLIST</span>' : '';
    var chains = r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '');
    return (
      '<tr data-slug="' +
      esc(r.slug) +
      '"' +
      cls +
      '>' +
      '<td class="num rank">' +
      rank +
      '</td>' +
      '<td class="name">' +
      esc(r.name) +
      '<small>' +
      esc(r.slug) +
      '</small></td>' +
      '<td class="cat">' +
      esc(r.category || '—') +
      '</td>' +
      '<td class="chains">' +
      esc(chains) +
      '</td>' +
      '<td class="num">' +
      money(r.tvl_usd) +
      '</td>' +
      '<td class="num ' +
      p.cls +
      '">' +
      p.text +
      '</td>' +
      '<td class="num">' +
      (live ? '—' : ageLabel(r.age_days)) +
      '</td>' +
      '<td class="num value">' +
      value +
      '</td>' +
      '<td>' +
      badge +
      '</td></tr>'
    );
  }

  function render() {
    var rows = visibleRows();
    rowsEl.innerHTML = rows.map(rowHtml).join('');
    emptyEl.hidden = rows.length > 0;
    valueHeadEl.textContent = state.tab === 'live' ? 'Market cap' : 'Implied value';

    var shown = rows.length;
    var total = state.tab === 'live' ? LIVE.length : ROWS.length;
    sortEl.options[0].textContent = state.tab === 'live' ? 'Highest market cap' : 'Highest implied value';
    if (state.tab === 'live') {
      var mcap = LIVE.reduce(function (s, r) {
        return s + r.mcap_usd;
      }, 0);
      statsEl.innerHTML =
        'Showing <b>' +
        shown +
        '</b> of <b>' +
        total +
        '</b> protocols whose token already trades · combined market cap <b>' +
        money(mcap) +
        '</b>. These are never ranked.';
    } else {
      var implied = rows.reduce(function (s, r) {
        return s + r.implied_value_usd;
      }, 0);
      statsEl.innerHTML =
        'Showing <b>' +
        shown +
        '</b> of <b>' +
        total +
        '</b> pre-token protocols · total implied value <b>' +
        money(implied) +
        '</b> · click a row for the model and the farm plan.';
    }

    document.getElementById('tab-pre').classList.toggle('on', state.tab === 'pre');
    document.getElementById('tab-live').classList.toggle('on', state.tab === 'live');
    watchEl.disabled = state.tab === 'live';

    var cats = uniqueSorted(currentRows().map(function (r) {
      return r.category;
    }));
    var chains = uniqueSorted(
      currentRows().reduce(function (acc, r) {
        return acc.concat(r.chains);
      }, []),
    );
    fillSelect(catEl, cats, 'All categories');
    fillSelect(chainEl, chains, 'All chains');

    writeHash();
  }

  // ------------------------------------------------------------ detail drawer

  function openDetail(slug) {
    var row = null;
    var live = false;
    for (var i = 0; i < ROWS.length; i++) {
      if (ROWS[i].slug === slug) {
        row = ROWS[i];
        break;
      }
    }
    if (!row) {
      for (var j = 0; j < LIVE.length; j++) {
        if (LIVE[j].slug === slug) {
          row = LIVE[j];
          live = true;
          break;
        }
      }
    }
    if (!row) {
      closeDetail();
      return;
    }
    state.detail = slug;
    var html = '<h2>' + esc(row.name) + '</h2><p class="slug">' + esc(row.slug) + '</p>';
    html += '<dl class="kv">';
    html += '<dt>Category</dt><dd>' + esc(row.category || '—') + '</dd>';
    html += '<dt>Chains</dt><dd>' + esc(row.chains.join(', ')) + '</dd>';
    html += '<dt>TVL</dt><dd>' + moneyFull(row.tvl_usd) + '</dd>';
    if (live) {
      html += '<dt>Market cap</dt><dd>' + moneyFull(row.mcap_usd) + '</dd>';
      if (row.symbol) html += '<dt>Token</dt><dd>' + esc(row.symbol) + '</dd>';
    } else {
      var p = row.change_7d === null ? { text: '—', cls: 'flat' } : pct(row.change_7d);
      html += '<dt>7-day TVL</dt><dd class="' + p.cls + '">' + p.text + '</dd>';
      html += '<dt>Listed</dt><dd>' + ageLabel(row.age_days) + ' ago</dd>';
      html += '<dt>Watchlist</dt><dd>' + (row.watchlist ? 'Yes — on the snapshot floor' : 'No — found below the floor') + '</dd>';
    }
    html += '</dl>';

    if (!live) {
      var again = recompute(row);
      var match = again.value === row.implied_value_usd;
      html += '<h3>Implied value — the model, step by step</h3>';
      html += '<table class="factors"><tbody>';
      html += '<tr><td>TVL × 0.30</td><td>' + moneyFull(again.base) + '</td></tr>';
      html += '<tr><td>× growth factor</td><td>× ' + again.growth.toFixed(3) + '</td></tr>';
      html += '<tr><td>× age factor</td><td>× ' + again.age.toFixed(3) + '</td></tr>';
      html += '<tr><td>× chains factor</td><td>× ' + again.chains.toFixed(3) + '</td></tr>';
      html += '<tr class="total"><td>Implied value</td><td>' + moneyFull(row.implied_value_usd) + '</td></tr>';
      html += '</tbody></table>';
      html +=
        '<p class="checkline">Page recomputation: <b class="' +
        (match ? '' : 'bad') +
        '">' +
        moneyFull(again.value) +
        (match ? ' — matches the board ✓' : ' — does NOT match the board') +
        '</b></p>';
      var stepsOk = row.farm_steps.length >= 3 && row.farm_steps.length <= 12;
      for (var s = 0; s < row.farm_steps.length; s++) {
        var len = row.farm_steps[s].trim().length;
        if (len < 20 || len > 600) stepsOk = false;
      }
      html += '<h3>Farm plan — ' + row.farm_steps.length + ' steps</h3>';
      html += '<ol class="steps">';
      for (var k = 0; k < row.farm_steps.length; k++) {
        html += '<li>' + esc(row.farm_steps[k]) + '</li>';
      }
      html += '</ol>';
      html +=
        '<p class="checkline">Plan check: <b class="' +
        (stepsOk ? '' : 'bad') +
        '">' +
        row.farm_steps.length +
        ' steps, every step 20–600 characters ' +
        (stepsOk ? '✓' : '— fails the range') +
        '</b></p>';
    } else {
      html += '<p class="note">This protocol already has a token trading, so it is not ranked. It is shown here so the board can be read against what a launch has actually been worth.</p>';
    }

    detailEl.innerHTML = html;
    drawerEl.hidden = false;
    var openRow = rowsEl.querySelector('tr[data-slug="' + slug + '"]');
    var prev = rowsEl.querySelector('tr.open');
    if (prev) prev.classList.remove('open');
    if (openRow) openRow.classList.add('open');
    writeHash();
  }

  function closeDetail() {
    state.detail = '';
    drawerEl.hidden = true;
    var prev = rowsEl.querySelector('tr.open');
    if (prev) prev.classList.remove('open');
    writeHash();
  }

  // ------------------------------------------------------------ wiring

  qEl.addEventListener('input', function () {
    state.q = qEl.value;
    render();
  });
  catEl.addEventListener('change', function () {
    state.cat = catEl.value;
    render();
  });
  chainEl.addEventListener('change', function () {
    state.chain = chainEl.value;
    render();
  });
  watchEl.addEventListener('change', function () {
    state.watch = watchEl.checked;
    render();
  });
  sortEl.addEventListener('change', function () {
    state.sort = sortEl.value;
    render();
  });
  document.getElementById('tab-pre').addEventListener('click', function () {
    state.tab = 'pre';
    render();
  });
  document.getElementById('tab-live').addEventListener('click', function () {
    state.tab = 'live';
    render();
  });
  rowsEl.addEventListener('click', function (ev) {
    var tr = ev.target.closest('tr[data-slug]');
    if (tr) openDetail(tr.getAttribute('data-slug'));
  });
  document.getElementById('close').addEventListener('click', closeDetail);
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') closeDetail();
  });
  window.addEventListener('hashchange', function () {
    readHash();
    syncControls();
    render();
    if (state.detail) openDetail(state.detail);
  });

  function syncControls() {
    qEl.value = state.q;
    catEl.value = state.cat;
    chainEl.value = state.chain;
    watchEl.checked = state.watch;
    sortEl.value = state.sort;
  }

  // ------------------------------------------------------------ boot

  metaEl.innerHTML =
    'Snapshot <b>' + esc(META.as_of || '') + '</b> · ' + esc(String(META.rows || ROWS.length)) + ' rows · floor $50M';
  readHash();
  syncControls();
  render();
  if (state.detail) openDetail(state.detail);
})();
