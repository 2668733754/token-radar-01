// Token Launch Radar — charts (inline SVG, no libraries). Split from
// app.js so the dossier text window can carry the board, coverage and
// evidence code whole; this file renders the three board charts from
// the same rows the board table shows.

(function () {
  'use strict';

  function svgOpen(w, h, label) { return '<svg viewBox="0 0 ' + w + ' ' + h + '" role="img" aria-label="' + label + '">'; }
  function txt(x, y, s, fill, size, anchor) {
    return '<text x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" fill="' + fill + '" font-size="' + size + '"' +
      (anchor ? ' text-anchor="' + anchor + '"' : '') + '>' + s + '</text>';
  }

  function renderCatChart(ui, rows) {
    var byCat = {};
    rows.forEach(function (r) {
      var c = r.cat || 'Uncategorized';
      if (!byCat[c]) byCat[c] = [c, 0, 0];
      byCat[c][1] += r.ev;
      byCat[c][2] += 1;
    });
    var top = Object.keys(byCat).map(function (k) { return byCat[k]; })
      .sort(function (a, b) { return b[1] - a[1] || (a[0] < b[0] ? -1 : 1); }).slice(0, 8);
    var max = top.length ? top[0][1] : 1, W = 640, rowH = 26, labelW = 190;
    var parts = [svgOpen(W, top.length * rowH + 8, 'Expected value by category')];
    top.forEach(function (c, i) {
      var y = i * rowH + 4, w = Math.max(2, ((W - labelW - 86) * c[1]) / max);
      parts.push(txt(0, y + 15, ui.esc(c[0]) + ' (' + c[2] + ')', '#93a4c0', 12));
      parts.push('<rect x="' + labelW + '" y="' + y + '" width="' + w.toFixed(1) + '" height="16" rx="3" fill="#2dd4bf" opacity="' + (1 - i * 0.06) + '"></rect>');
      parts.push(txt(labelW + w + 7, y + 14, ui.usd(c[1]), '#f5b544', 12));
    });
    ui.$('catchart').innerHTML = parts.join('') + '</svg>';
  }

  function renderHist(ui, rows) {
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
    ui.$('histchart').innerHTML = parts.join('');
  }

  function renderScatter(ui, rows) {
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
      parts.push('<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + (r.r <= 10 ? 5 : 3.4) + '" fill="' + colors[r.farm.verdict] + '" opacity="0.85"><title>#' + r.r + ' ' + ui.esc(r.n) + ' — ' + ui.usd(r.ev) + ' EV</title></circle>');
      if (r.r <= 5) parts.push(txt(x + (r.r % 2 ? -8 : 8), y + (r.r % 2 ? -8 : 13), '#' + r.r + ' ' + ui.esc(r.n), '#e7eef9', 10.5, r.r % 2 ? 'end' : 'start'));
    });
    parts.push('</svg><div class="legend">verdict:<i style="background:#2dd4bf"></i>farm<i style="background:#f5b544"></i>marginal<i style="background:#5f708f"></i>skip</div>');
    ui.$('scatterchart').innerHTML = parts.join('');
  }

  window.RADAR_CHARTS = {
    renderAll: function (ui, rows) {
      renderHist(ui, rows);
      renderScatter(ui, rows);
      renderCatChart(ui, rows);
    }
  };
})();
