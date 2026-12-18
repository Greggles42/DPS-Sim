/**
 * classSummaryUI.js — wires the "Class Summary" tab (#summary-tab) to ClassSummary (js/modules/classSummary.js).
 * Reads the tab's own controls only (it never touches the Melee/Ranged/Spells tab inputs).
 */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var running = false;
  var lastRows = null;
  var lastSettings = null;
  var rankBy = 'fivemin';   // 'fivemin' | 'peak'

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function num(id, fallback) {
    var el = $(id);
    var n = el ? parseFloat(el.value) : NaN;
    return isNaN(n) ? fallback : n;
  }
  function f0(n) { return n == null || isNaN(n) ? '—' : Math.round(n).toLocaleString('en-US'); }

  function readSettings() {
    var CS = window.ClassSummary;
    var res = num('cs-resists', 75);
    return CS.defaultSettings({
      target: { ac: num('cs-target-ac', 400), level: num('cs-mob-level', 65), mr: res, fr: res, cr: res, pr: res, dr: res,
        undead: !!($('cs-undead') && $('cs-undead').checked) },
      spellHaste: num('cs-spell-haste', 85),
      v3Haste: Math.max(0, Math.min(25, num('cs-v3-haste', 25))),
      includeNoDrop: !($('cs-nodrop') && !$('cs-nodrop').checked),
      medMode: ($('cs-med') && $('cs-med').value) || 'sit',
      fromBehind: !($('cs-front') && $('cs-front').checked),
      trueshot: !!($('cs-trueshot') && $('cs-trueshot').checked),
      allowWeave: !($('cs-weave') && !$('cs-weave').checked),
      includePets: !($('cs-pets') && !$('cs-pets').checked),
      petFocus: !($('cs-petfocus') && !$('cs-petfocus').checked),
      petAutoBuffs: !($('cs-petbuffs') && !$('cs-petbuffs').checked),
      petHastePct: num('cs-pet-haste', 0)
    });
  }

  function setProgress(text) { var el = $('cs-progress'); if (el) el.textContent = text || ''; }

  function totalFor(row, which) {
    var pet = (lastSettings && lastSettings.includePets === false) ? 0 : (row.pet ? row.pet.dps : 0);
    return (which === 'peak' ? row.player.peak : row.player.fivemin) + pet;
  }

  function roleBadge(row) {
    var map = { caster: 'Caster', melee: 'Melee', hybrid: 'Hybrid' };
    var kind = row.player && row.player.kind;
    var label = map[row.role] || row.role;
    if (kind === 'ranged') label = 'Archer';
    return '<span class="cs-badge cs-badge-' + esc(row.role) + '">' + esc(label) + '</span>';
  }

  function detailHtml(row) {
    var p = row.player || {};
    var h = [];
    if (row.error) return '<div class="cs-detail-body"><strong>Error:</strong> ' + esc(row.error) + '</div>';
    if (p.kind === 'caster') {
      function rotBlock(title, rot) {
        if (!rot) return '';
        var rows = rot.spells.map(function (x) {
          return '<li>' + esc(x.name) + ' — ' + x.castsPerMin.toFixed(1) + ' casts/min, ' + Math.round(x.damageShare * 100) + '% of damage <span class="cs-dim">(avg ' + f0(x.avgDamage) + ', ' + f0(x.manaPerCast) + ' mana)</span></li>';
        }).join('');
        var open = rot.opening.map(function (o) { return esc(o.name) + (o.count > 1 ? ' ×' + o.count : ''); }).join(' → ');
        var after = '';
        if (rot.afterStarve && rot.afterStarve.length) {
          after = '<div class="cs-dim" style="margin-top:0.25rem;">After running out of mana (~' + Math.round(rot.starvedAt) + 's) it casts: ' + rot.afterStarve.slice(0, 5).map(function (x) {
            return esc(x.name) + ' ' + x.castsPerMin.toFixed(1) + '/min';
          }).join(', ') + '.</div>';
        }
        return '<div class="cs-d-block"><strong>' + title + '</strong><ol class="cs-setups">' + rows + '</ol>' +
          '<div class="cs-dim">Opens: ' + open + '</div>' + after + '</div>';
      }
      h.push(rotBlock('Spell rotation — 5-minute fight (mana limited)', p.rotation));
      if (p.peakRotation && p.peakSpells && p.peakSpells.join() !== (p.fiveSpells || []).join()) h.push(rotBlock('Spell rotation — peak (unlimited mana)', p.peakRotation));
      var starve = p.ranOutOfManaAt != null
        ? ('Runs out of mana at ~' + Math.round(p.ranOutOfManaAt) + 's in ' + p.starvedRuns + ' of ' + p.runs + ' runs.')
        : 'Does not run out of mana in a 5-minute fight.';
      h.push('<div class="cs-d-block"><strong>Mana</strong><br>Max mana ' + f0(p.maxMana) + '. ' + starve + '</div>');
      if (p.gearLabel) h.push('<div class="cs-d-block"><strong>Gear used</strong><br>' + esc(p.gearLabel) + '</div>');
      if (p.presetWeapons) {
        var pw = ['Primary', 'Secondary', 'Range'].map(function (k) { return p.presetWeapons[k] ? (k + ': ' + esc(p.presetWeapons[k])) : null; }).filter(Boolean).join(' | ');
        h.push('<div class="cs-d-block"><strong>Preset gear</strong> (' + f0(p.presetPeak) + ' peak / ' + f0(p.presetFivemin) + ' 5-min)<br>' + pw + '</div>');
      }
      if (p.focus && p.focus.length) h.push('<div class="cs-d-block"><strong>Spell focus effects</strong><br>' + p.focus.map(esc).join(', ') + '</div>');
    } else {
      h.push('<div class="cs-d-block"><strong>Top setups</strong><ol class="cs-setups">' + (p.setups || []).map(function (s) {
        var split = (s.mainhandDps != null && s.offhandDps) ? (' <span class="cs-dim">(main ' + f0(s.mainhandDps) + ' + off ' + f0(s.offhandDps) + ')</span>') : '';
        var ts = (s.trueshotDps != null) ? (' <span class="cs-dim">(5-minute average; ' + f0(s.trueshotDps) + ' during the 2-minute Trueshot window, ' + f0(s.sustained) + ' without it)</span>') : '';
        return '<li>' + esc(s.label) + ' — <strong>' + f0(s.dps) + '</strong> DPS' + split + ts + '</li>';
      }).join('') + '</ol></div>');
      if (p.standard) h.push('<div class="cs-d-block"><strong>Without weaving</strong><br>' + esc(p.standard.label) + ' — ' + f0(p.standard.dps) + ' DPS</div>');
      if (row.meleeAlt) h.push('<div class="cs-d-block"><strong>Best melee instead</strong><br>' + esc(row.meleeAlt.label) + ' — ' + f0(row.meleeAlt.dps) + ' DPS</div>');
      if (p.bows) h.push('<div class="cs-d-block cs-dim">' + p.bows + ' bows and ' + p.arrows + ' arrows considered.</div>');
      if (p.candidates) h.push('<div class="cs-d-block cs-dim">' + p.candidates + ' usable weapons considered.</div>');
    }
    if (row.pet) {
      var pt = row.pet;
      var buffTxt = (pt.buffNames && pt.buffNames.length)
        ? ('<br>Buffs: ' + pt.buffNames.map(esc).join(', ') + '<br><span class="cs-dim">Haste ' + Math.round(pt.haste) + '%, +' + Math.round(pt.atk) + ' ATK, +' + Math.round(pt.str) + ' STR. Unbuffed: ' + f0(pt.unbuffedDps) + ' DPS.</span>')
        : '<br><span class="cs-dim">No pet buffs applied.</span>';
      buffTxt = (pt.focus ? '<br>Focus item: ' + esc(pt.focus) + ' (level ' + pt.level + ' pet)' : '') + '<br><span class="cs-dim">' + (pt.dualWield ? 'Dual wielding (' + Math.round(pt.offhandShare * 100) + '% of damage from the off-hand)' : 'Single wielding') + ', ' + pt.swingsPerSec.toFixed(2) + ' swings/s including double attacks.</span>' + buffTxt;
      h.push('<div class="cs-d-block"><strong>Pet</strong><br>' + esc(pt.name) + ' (' + esc(pt.spell) + ')' + (pt.procBuff ? ' with ' + esc(pt.procBuff) : '') + ' — ' + f0(pt.dps) + ' DPS' + buffTxt + '</div>');
    }
    (row.notes || []).forEach(function (n) { h.push('<div class="cs-d-block cs-dim">' + esc(n) + '</div>'); });
    if (row.missingGear && row.missingGear.length) h.push('<div class="cs-d-block cs-dim">Preset items missing from the item DB: ' + row.missingGear.map(esc).join(', ') + '</div>');
    return '<div class="cs-detail-body">' + h.join('') + '</div>';
  }

  function render() {
    var host = $('cs-results');
    if (!host || !lastRows) return;
    var rows = lastRows.slice().sort(function (a, b) { return totalFor(b, rankBy) - totalFor(a, rankBy); });
    var maxV = Math.max.apply(null, rows.map(function (r) { return totalFor(r, rankBy); }).concat([1]));
    var useMetric = rankBy;
    var html = ['<table class="cs-table"><thead><tr>',
      '<th>#</th><th>Class</th><th class="cs-barcol">' + (useMetric === 'peak' ? 'Peak DPS (no mana limit)' : '5-minute DPS (mana limited)') + '</th>',
      '<th class="r">Peak</th><th class="r">5-min</th><th class="r">Pet</th><th>Weapons / spell rotation</th></tr></thead><tbody>'];
    rows.forEach(function (r, i) {
      var pet = (lastSettings.includePets === false) ? 0 : (r.pet ? r.pet.dps : 0);
      var playerV = useMetric === 'peak' ? r.player.peak : r.player.fivemin;
      var wPlayer = Math.max(0, playerV / maxV * 100), wPet = Math.max(0, pet / maxV * 100);
      var hasDrop = r.player.kind === 'caster' && r.player.peak > 0 && r.player.fivemin < r.player.peak * 0.97;
      html.push('<tr class="cs-row" data-i="' + i + '">',
        '<td class="cs-rank">' + (i + 1) + '</td>',
        '<td><strong>' + esc(r.name) + '</strong> ' + roleBadge(r) + '</td>',
        '<td class="cs-barcol"><div class="cs-bar"><span class="cs-bar-player" style="width:' + wPlayer.toFixed(1) + '%"></span><span class="cs-bar-pet" style="width:' + wPet.toFixed(1) + '%"></span><span class="cs-bar-label">' + f0(playerV + pet) + '</span></div></td>',
        '<td class="r">' + f0(r.player.peak + pet) + '</td>',
        '<td class="r' + (hasDrop ? ' cs-drop' : '') + '">' + f0(r.player.fivemin + pet) + '</td>',
        '<td class="r">' + (pet ? f0(pet) : '—') + '</td>',
        '<td class="cs-setup">' + esc(r.player.setupLabel || '') + '</td></tr>',
        '<tr class="cs-detail hidden" data-for="' + i + '"><td></td><td colspan="6">' + detailHtml(r) + '</td></tr>');
    });
    html.push('</tbody></table>');
    host.innerHTML = html.join('');
    host.querySelectorAll('tr.cs-row').forEach(function (tr) {
      tr.addEventListener('click', function () {
        var d = host.querySelector('tr.cs-detail[data-for="' + tr.getAttribute('data-i') + '"]');
        if (d) d.classList.toggle('hidden');
      });
    });
    var exp = $('cs-export'); if (exp) exp.style.display = '';
    var tg = $('cs-rankby-wrap'); if (tg) tg.style.display = '';
  }

  function csv() {
    var rows = lastRows.slice().sort(function (a, b) { return totalFor(b, rankBy) - totalFor(a, rankBy); });
    function q(v) { v = String(v == null ? '' : v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }
    var out = [['Rank', 'Class', 'Role', 'Peak DPS', '5-min DPS', 'Pet DPS', 'Total peak', 'Total 5-min', 'Weapons / setup'].join(',')];
    rows.forEach(function (r, i) {
      var pet = r.pet ? r.pet.dps : 0;
      out.push([i + 1, r.name, r.role, r.player.peak.toFixed(1), r.player.fivemin.toFixed(1), pet.toFixed(1),
        (r.player.peak + pet).toFixed(1), (r.player.fivemin + pet).toFixed(1), r.player.setupLabel].map(q).join(','));
    });
    return out.join('\n');
  }

  function run() {
    if (running) return;
    if (!window.ClassSummary || !window.EQCombat || !window.RotationEngine) { setProgress('Simulation modules did not load.'); return; }
    running = true;
    var btn = $('btn-run-summary'); if (btn) btn.disabled = true;
    var settings = readSettings();
    lastSettings = settings;
    var t0 = Date.now();
    setProgress('Starting…');
    var host = $('cs-results'); if (host) host.innerHTML = '';
    window.ClassSummary.runSummary(settings, function (cid, idx, total) {
      setProgress('Simulating ' + (window.ClassSummary.CLASS_LABELS[cid] || cid) + ' (' + (idx + 1) + ' of ' + total + ')…');
    }).then(function (rows) {
      lastRows = rows;
      window._lastClassSummary = { rows: rows, settings: settings };
      setProgress('Done in ' + ((Date.now() - t0) / 1000).toFixed(1) + 's.');
      render();
    }).catch(function (e) {
      setProgress('Error: ' + (e && e.message ? e.message : String(e)));
    }).then(function () {
      running = false;
      if (btn) btn.disabled = false;
    });
  }

  function init() {
    var btn = $('btn-run-summary');
    if (!btn) return;
    btn.addEventListener('click', run);
    document.querySelectorAll('input[name="cs-rankby"]').forEach(function (r) {
      r.addEventListener('change', function () { rankBy = r.value; render(); });
    });
    var exp = $('cs-export');
    if (exp) exp.addEventListener('click', function () {
      if (!lastRows) return;
      var blob = new Blob([csv()], { type: 'text/csv' });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'gsim-class-summary.csv';
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
