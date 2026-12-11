// Token Launch Radar — methods appendix rendering: category deep-dives,
// the odds spec test, valuation holdout, ranking sensitivity, limits,
// and the category multiples table. Data: methods.js + meta.js +
// evidence.js (sensitivity). Split from app.js so the dossier text
// window can carry the board, coverage and evidence code whole.

(function () {
  'use strict';

  function renderDeepDives(ui, methods) {
    // Positional: [name, EV $, rows, compN, median, p25, p75, blend, launchRate, top, text]
    ui.$('deepdives').innerHTML = methods.deepDives.map(function (dv) {
      return '<div class="dive"><b class="dname">' + ui.esc(dv[0]) + '</b> <span class="dmeta">' + ui.usd(dv[1]) + ' EV · ' + dv[2] + ' rows · ' +
        dv[3] + ' comps · median ' + dv[4] + '× · launch ' + Math.round(dv[8] * 100) + '% · top: ' +
        dv[9].map(function (t) { return ui.esc(t[0]) + ' #' + t[1]; }).join(', ') + '</span><p>' + ui.esc(dv[10]) + '</p></div>';
    }).join('');
  }

  function renderAppendix(ui, methods, meta, evd) {
    var best = methods.oddsComparison.reduce(function (a, s) { return s.auc > a.auc ? s : a; }, methods.oddsComparison[0]);
    var specRows = methods.oddsComparison.map(function (s) {
      var wf = s.walkForward.map(function (w) { return w[0] + 'd ' + w[1]; }).join(' · ');
      return '<tr' + (s === best ? ' class="win"' : '') + '><td>' + ui.esc(s.name) + (s === best ? ' — board odds' : '') + '</td><td class="num">' + s.auc + '</td><td class="num">' + s.brier + '</td><td>' + wf + '</td></tr>';
    }).join('');
    var vh = meta.diagnostics.valueHoldout, sn = evd.sensitivity;
    ui.$('appendix').innerHTML =
      '<p><b>Odds spec test</b> (train ≥365d, test younger; walk-forward at other age cuts). The blend is kept: it beats both logistic specs on holdout AUC and Brier and degrades no walk-forward cut by more than 0.003.</p>' +
      '<div class="tablewrap"><table><thead><tr><th>Spec</th><th class="num">Holdout AUC</th><th class="num">Brier</th><th>Walk-forward AUC</th></tr></thead><tbody>' + specRows + '</tbody></table></div>' +
      '<p><b>Valuation holdout</b> (dated comps, log-RMSE): base ' + vh.rmseBase + ' · +growth ' + vh.rmseGrowth + ' · +age ' + vh.rmseAge + ' · both ' + vh.rmseBoth + ' (train ' + vh.trainN + ', test ' + vh.testN + '); growth coef ' + vh.growthCoef + ', age coef ' + vh.ageCoef + '/yr.</p>' +
      '<p><b>Ranking sensitivity</b> (Spearman ρ vs the board; top-40 overlap): global multiple only ρ=' + sn.globalOnlyRho + ' (' + sn.globalOnlyTop40 + '/40) — category calibration refines the order. Value alone, odds ignored: ρ=' + sn.valueOnlyRho + ' (' + sn.valueOnlyTop40 + '/40) — the odds model does real work. Odds thresholded (sub-0.5 at one-tenth weight): ρ=' + sn.thresholdRho + ' (' + sn.thresholdTop40 + '/40); ' + sn.top40BelowHalf + ' of the top 40 carry sub-coin-flip odds and stand on value.</p>' +
      '<p><b>Limits.</b> ' + ui.esc(methods.limitations) + '</p>';
  }

  function renderTables(ui, methods) {
    ui.$('multtable').querySelector('tbody').innerHTML = methods.multiples.map(function (m) {
      return '<tr><td>' + ui.esc(m[0]) + '</td><td class="num">' + m[1] + '</td><td class="num">' + m[2] + '×</td><td class="num">' + m[3] + '×</td><td class="num">' + m[4] + '–' + m[5] + '</td></tr>';
    }).join('');
  }

  window.RADAR_METHODS_VIEW = {
    renderAll: function (ui, methods, meta, evd) {
      renderDeepDives(ui, methods);
      renderAppendix(ui, methods, meta, evd);
      renderTables(ui, methods);
    }
  };
})();
