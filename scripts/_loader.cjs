// Headless loader: evaluates the browser modules + data bundles in one shared global.
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..');
function load() {
  global.window = global;
  global.self = global;
  const files = [
    'threat.js','js/modules/eraConfig.js','js/modules/bisAdvisor.js','js/modules/abilityRegistry.js',
    'js/modules/buffs.js','js/modules/npcCombat.js','js/modules/playerDefense.js','js/modules/npcSpells.js',
    'js/modules/healChain.js','js/modules/tankingEngine.js','js/modules/rotationSpells.js',
    'js/modules/rotationResist.js','js/modules/itemFocus.js','js/modules/rotationEngine.js',
    'js/modules/petSpells.js','js/modules/petCombat.js','js/modules/classSummary.js','combat.js','skillCapsData.js',
    'weaponSkillCaps.js','itemSearch.js','resources/weapons-data.js','resources/items-data.js',
    'resources/procrates-data.js','resources/npc_types-data.js','resources/npc_spells-data.js','resources/spells-data.js','resources/weapon_shortlist-data.js',
    'resources/bis-presets-data.js','resources/altadv-names-data.js'
  ];
  for (const f of files) {
    const p = path.join(root, f);
    try { vm.runInThisContext(fs.readFileSync(p, 'utf8'), { filename: p }); }
    catch (e) { console.error('LOAD FAIL', f, e.message); }
  }
  return global;
}
module.exports = { load };
