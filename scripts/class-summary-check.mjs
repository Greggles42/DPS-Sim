// Headless check for js/modules/classSummary.js — runs every class and prints the cross-class table.
// Usage: node scripts/class-summary-check.mjs [classId,classId,...] [--json out.json]
import { createRequire } from 'module';
import { writeFileSync } from 'fs';
const require = createRequire(import.meta.url);
const { load } = require('./_loader.cjs');
const g = load();
const CS = g.ClassSummary;
const args = process.argv.slice(2);
const jsonIdx = args.indexOf('--json');
const jsonOut = jsonIdx >= 0 ? args[jsonIdx + 1] : null;
const ids = args.filter((a, i) => !a.startsWith('--') && i !== jsonIdx + 1)[0];
const settings = CS.defaultSettings();
const t0 = Date.now();
const rows = await CS.runSummary(settings, null, ids ? ids.split(',') : undefined);
rows.sort((a, b) => b.totalFivemin - a.totalFivemin);
const f = (n) => (n == null ? '-' : n.toFixed(0)).padStart(6);
console.log('\nRank Class          Peak  5-min   Pet  Tot(5m)  Setup');
rows.forEach((r, i) => {
  console.log(String(i + 1).padStart(3), r.name.padEnd(13), f(r.player.peak), f(r.player.fivemin), f(r.pet && r.pet.dps), f(r.totalFivemin), ' ', r.error || r.player.setupLabel);
  (r.notes || []).forEach((n) => console.log('        note:', n));
});
console.log(`\n${((Date.now() - t0) / 1000).toFixed(1)}s total`);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(rows, null, 2));
