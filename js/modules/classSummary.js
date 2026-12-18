/**
 * classSummary.js — headless cross-class DPS summary.
 *
 * Builds a consistent baseline (level 65, preset BiS gear, all AAs maxed, shared target/buffs) for any class
 * WITHOUT touching the DOM, then runs the existing engines (EQCombat.runFight / RotationEngine.simulateRotation)
 * to find each class's DPS ceiling and the weapons needed to reach it.
 *
 * Works in the browser (window.ClassSummary) and in Node (see scripts/_loader.cjs).
 * Ports of DOM-bound logic in index.html are marked "PORT:" with the original function name.
 */
(function (global) {
  'use strict';

  var CLASS_IDS = ['warrior', 'cleric', 'paladin', 'ranger', 'shadowknight', 'druid', 'monk', 'bard', 'rogue',
    'shaman', 'necromancer', 'wizard', 'magician', 'enchanter', 'beastlord'];

  // PORT: CLASSES (index.html) — DA / DW skill caps and to-hit bonus per class.
  var CLASSES = {
    warrior:   { toHitBonus: 24, doubleAttack: 250, dualWield: 245 },
    cleric:    { toHitBonus: 0,  doubleAttack: 0,   dualWield: 0 },
    paladin:   { toHitBonus: 0,  doubleAttack: 200, dualWield: 0 },
    ranger:    { toHitBonus: 0,  doubleAttack: 200, dualWield: 252 },
    shadowknight: { toHitBonus: 0, doubleAttack: 200, dualWield: 0 },
    druid:     { toHitBonus: 0,  doubleAttack: 0,   dualWield: 0 },
    monk:      { toHitBonus: 0,  doubleAttack: 250, dualWield: 252 },
    bard:      { toHitBonus: 0,  doubleAttack: 0,   dualWield: 245 },
    rogue:     { toHitBonus: 0,  doubleAttack: 252, dualWield: 252 },
    shaman:    { toHitBonus: 0,  doubleAttack: 0,   dualWield: 0 },
    necromancer: { toHitBonus: 0, doubleAttack: 0,  dualWield: 0 },
    wizard:    { toHitBonus: 0,  doubleAttack: 0,   dualWield: 0 },
    magician:  { toHitBonus: 0,  doubleAttack: 0,   dualWield: 0 },
    enchanter: { toHitBonus: 0,  doubleAttack: 0,   dualWield: 0 },
    beastlord: { toHitBonus: 0,  doubleAttack: 0,   dualWield: 252 }
  };
  var PURE_CASTERS = ['cleric', 'druid', 'enchanter', 'magician', 'necromancer', 'shaman', 'wizard'];
  var CLASS_BITMASK = { warrior: 1, cleric: 2, paladin: 4, ranger: 8, shadowknight: 16, druid: 32, monk: 64, bard: 128,
    rogue: 256, shaman: 512, necromancer: 1024, wizard: 2048, magician: 4096, enchanter: 8192, beastlord: 16384 };
  var MANAGER_SLOT_KEYS = ['Head', 'Face', 'Ear', 'Ear2', 'Neck', 'Shoulders', 'Back', 'Arms', 'Wrist', 'Wrist2', 'Hands',
    'Fingers', 'Fingers2', 'Chest', 'Legs', 'Feet', 'Waist', 'Primary', 'Secondary', 'Range', 'Ammo'];

  var SKILL_ID_FOR_KEY = { '1hb': 0, '1hs': 1, '2hb': 2, '2hs': 3, '1hp': 36, 'h2h': 28 };
  var SKILL_ID_TO_MELEE_KEY = { 0: '1hb', 1: '1hs', 2: '2hb', 3: '2hs', 36: '1hp' };
  var OTHER_SKILL_ID_TO_KEY = { 11: 'block', 15: 'defense', 19: 'dodge', 20: 'doubleattack', 22: 'dualwield', 33: 'offense',
    34: 'parry', 37: 'riposte', 10: 'bash', 30: 'kick', 26: 'flyingkick', 21: 'dragonpunch', 23: 'eaglestrike',
    52: 'tigerclaw', 38: 'roundkick' };
  var SPECIAL_TYPE_SKILL_KEY = { kick: 'kick', bash: 'bash', flying_kick: 'flyingkick', dragon_punch: 'dragonpunch',
    eagle_strike: 'eaglestrike', tiger_claw: 'tigerclaw', round_kick: 'roundkick' };
  var SKILL_TYPE_ALIASES = { '2hp': '1hp', 'bow': 'archery' };
  var VALID_SKILL_KEYS = ['1hb', '1hs', '1hp', '2hb', '2hs', 'h2h', 'archery', 'throwing', 'undefined'];
  var RANK_ITEM_TYPE_NUM_TO_TYPE = { 0: '1hs', 1: '2hs', 2: '1hp', 3: '1hb', 4: '2hb', 7: 'h2h', 35: '2hp', 45: 'h2h' };
  var OFFHAND_BLOCKED_TYPES = { '2hb': 1, '2hs': 1, '2hp': 1, 'archery': 1, 'bow': 1 };
  var SLOT_PRIMARY_BIT = 8192;
  var SLOT_SECONDARY_BIT = 16384;
  var CUSTOM_MONK_WEAPONS = [{ id: 'custom-epic-fists', Name: 'Epic Fists', damage: 9, delay: 16, reqlevel: 46, itemtype: 7, classes: 64, slots: 24576 }];
  var EXCLUDED_NAMES = { 'fist of steel': 1, 'dagger of the disciple': 1 };
  var GM_ITEM_IDS = { '2660': 'The Ban Hammer', '2697': 'Oakwynd' };
  /** GM/test items (e.g. "The Ban Hammer": level 0, 15000 HP, 10000 AC) that are not obtainable by players. */
  function isGmJunk(raw) {
    if (!raw) return false;
    var ac = parseInt(raw.ac, 10) || 0, hp = parseInt(raw.hp, 10) || 0, mana = parseInt(raw.mana, 10) || 0;
    var rq = parseInt(raw.reqlevel, 10) || 0;
    if (GM_ITEM_IDS[String(raw.id)]) return true;
    if (rq === 0 && (parseInt(raw.damage, 10) || 0) >= 100) return true;   // e.g. Oakwynd (175 dmg / 20 delay, level 0)
    if (parseInt(raw.minstatus, 10) > 0 || parseInt(raw.gmflag, 10) > 0) return true;
    return rq === 0 && (ac >= 1000 || hp >= 8000 || mana >= 5000);
  }

  /** ItemSearch needs the spell table before any proc lookup works (index.html does this in ensureLocalSpellDataLoaded). */
  function ensureSpellData() {
    var IS = global.ItemSearch;
    if (IS && IS.setSpellData && global.__DPS_SPELLS_EN__) IS.setSpellData(global.__DPS_SPELLS_EN__);
  }

  // ── Settings ──────────────────────────────────────────────────────────────────────────────────────────────
  /**
   * Shared baseline for every class. Defaults mirror Easy-mode "Raid" assumptions
   * (index.html getEasyAssumptionsByLevel + runEasyModeSimulation).
   */
  function defaultSettings(over) {
    var s = {
      level: 65,
      era: 'pop',
      target: { ac: 400, level: 65, mr: 75, fr: 75, cr: 75, pr: 75, dr: 75, undead: false },
      fromBehind: true,        // matches the UI default (Behind)
      durationSec: 6000,       // melee validation length (project memory: 6000s, not 30s)
      runs: 3,                 // runs averaged for the final top-N confirmation
      screenRuns: 1,           // runs for the first-pass screen
      includeNoDrop: true,
      archeryAccuracy: 'eagle', // fixed: Eagle Eye (+40% to-hit) for the bow (not exposed in the UI)
      trueshot: false,         // measure the ranger's bow inside its 2-minute Trueshot window
      allowWeave: true,        // 2H weave (monk, warrior, ranger, beastlord) allowed in the ranking
      // Buffs/assumptions (Easy-mode numbers at level>=60). "buffIds" adds resolved Buffs.* on top.
      wornHasteFallback: 41,   // used only when the gear has no worn haste effect
      spellHaste: 85,          // V1 spell haste %
      v3Haste: 25,             // V3 (over-haste) % added after the V1+worn cap, max 25 at level 51+
      spellAttackMelee: 200,
      spellAttackCaster: 150,
      wornAttack: 150,         // floor; gear worn ATK is added up to the 250 cap
      planarPowerRank: 5,
      buffIds: ['voice_of_quellious'],   // fixed: caster mana-pool/regen/INT-WIS buff (not exposed in the UI)
      topN: 3,
      petAutoBuffs: true,      // search the raid pet-buff set for the best ATK/STR/haste combination
      petFocus: true,          // owner wears the pet focus item (Symbol of Ancient Summoning / Gloves of Dark Summoning)
      petHastePct: 0,          // manual pet haste % (only used when petAutoBuffs is off)
      casterDurationSec: 300,  // 5-minute fight
      casterSeeds: 5,          // rotation sims averaged per measurement
      medMode: 'sit',          // 'sit' | 'mounted' | 'ignore' (Rotation tab default is sit)
      screenDurationSec: 1200, // first-pass sim length per candidate
      finalists: 40            // combos promoted from the coarse phase to a full-length sim
    };
    over = over || {};
    Object.keys(over).forEach(function (k) {
      if (k === 'target' && over.target) s.target = Object.assign({}, s.target, over.target);
      else s[k] = over[k];
    });
    return s;
  }

  function statCapForLevel(level, ppRank) {
    var lvl = level || 60;
    var levelBonus = lvl > 60 ? (Math.min(lvl, 65) - 60) * 5 : 0;
    return 255 + levelBonus + (ppRank || 0) * 5;
  }

  // ── Item / gear helpers (PORT: decodeWornSpell, calcRecLevelBonus, scaleStatByRecLevel, lookupItem) ──────────
  function lookupItem(id) {
    var db = global.__DPS_ITEMS__;
    var item = db && (db[id] || db[String(id)]);
    var wdb = global.__DPS_WEAPONS_MERGED__;
    if (!item) item = wdb && (wdb[id] || wdb[String(id)]);
    if (item && item.proceffect === undefined) {
      var w = wdb && (wdb[id] || wdb[String(id)]);
      if (w) item = Object.assign({}, item, w);
    }
    return item || null;
  }
  function decodeWornSpell(spellId, itemWornLevel) {
    var spells = global.__DPS_SPELLS_EN__;
    var out = { haste: 0, atk: 0, regen: 0, ft: 0, ds: 0, spellName: '' };
    if (!spells || !spellId) return out;
    var s = spells[spellId] || spells[String(spellId)];
    if (!s) return out;
    for (var i = 1; i <= 12; i++) {
      var eid = parseInt(s['effectid' + i], 10);
      var bv = parseInt(s['effect_base_value' + i], 10);
      if (isNaN(eid) || eid === 254) continue;
      var fm = parseInt(s['formula' + i], 10);
      var lv = parseInt(s['effect_limit_value' + i], 10);
      var ev = (fm === 101 && !isNaN(lv) && lv > bv) ? lv : bv;
      if (eid === 11 && bv > 100) {
        var h = bv > 101 ? (bv - 100) : ((itemWornLevel || 0) + 1);
        out.haste = Math.max(out.haste, h);
      }
      if (eid === 2 && ev > 0) out.atk = Math.max(out.atk, ev);
      if (eid === 0 && ev > 0) out.regen = Math.max(out.regen, ev);
      if (eid === 15 && ev > 0) out.ft = Math.max(out.ft, ev);
      if (eid === 59 && ev < 0) out.ds = Math.max(out.ds, -ev);
    }
    out.spellName = s.name || '';
    return out;
  }
  function calcRecLevelBonus(level, reclevel, basestat) {
    if (!(reclevel > 0) || !(level < reclevel) || !basestat) return 0;
    var statmod = Math.trunc(level * 10000 / reclevel) * basestat;
    statmod += statmod < 0 ? -5000 : 5000;
    return Math.trunc(statmod / 10000);
  }
  function scaleStat(raw, level, reclevel) {
    var v = parseInt(raw, 10) || 0;
    if (v === 0 || !(reclevel > 0) || !(level < reclevel)) return v;
    return calcRecLevelBonus(level, reclevel, v);
  }
  /** Spell-based ATK on a raw item (PORT: getWornAttackBonusFromRawItem). */
  function spellAtkBonus(spellId) {
    var spells = global.__DPS_SPELLS_EN__;
    if (!spells || !spellId) return 0;
    var sp = spells[String(spellId)] || spells[spellId];
    if (!sp) return 0;
    var total = 0;
    for (var i = 1; i <= 12; i++) {
      if (parseInt(sp['effectid' + i], 10) !== 2) continue;
      var b = parseInt(sp['effect_base_value' + i], 10);
      if (!isNaN(b) && b > 0) total += b;
    }
    return total;
  }
  function wornAttackBonusFromRaw(raw) {
    if (!raw || typeof raw !== 'object') return 0;
    var direct = parseInt(raw.attack != null ? raw.attack : (raw.atk != null ? raw.atk : raw.aatk), 10);
    if (isNaN(direct) || direct < 0) direct = 0;
    var we = parseInt(raw.worneffect != null ? raw.worneffect : raw.wornEffect, 10);
    var sp = (!isNaN(we) && we > 0) ? spellAtkBonus(we) : 0;
    var itemFx = 0;
    for (var i = 1; i <= 12; i++) {
      var eid = parseInt(raw['effectid' + i] != null ? raw['effectid' + i] : raw['EffectID' + i], 10);
      if (eid !== 2) continue;
      var b = parseInt(raw['effect_base_value' + i] != null ? raw['effect_base_value' + i] : raw['Effect_Base_Value' + i], 10);
      if (!isNaN(b) && b > 0) itemFx += b;
    }
    return Math.max(0, direct) + Math.max(0, sp) + Math.max(0, itemFx);
  }
  function backstabModFromRaw(raw) {
    if (!raw) return null;
    var t = parseInt(raw.skillmodtype != null ? raw.skillmodtype : raw.skillmodType, 10);
    if (t !== 8) return null;
    var v = parseInt(raw.skillmodvalue != null ? raw.skillmodvalue : raw.skillmodValue, 10);
    return (isNaN(v) || v <= 0) ? null : v;
  }
  function weaponSkillModFromRaw(raw, skillKey) {
    if (!raw) return null;
    var expected = SKILL_ID_FOR_KEY[skillKey];
    if (expected == null) return null;
    var t = parseInt(raw.skillmodtype != null ? raw.skillmodtype : raw.skillmodType, 10);
    if (t !== expected) return null;
    var v = parseInt(raw.skillmodvalue != null ? raw.skillmodvalue : raw.skillmodValue, 10);
    return (isNaN(v) || v <= 0) ? null : v;
  }
  function applySkillModPercent(base, mod) {
    if (base == null || isNaN(Number(base))) return base;
    mod = Number(mod) || 0;
    if (mod <= 0) return base;
    return Math.min(252, Math.floor(Number(base) * (100 + mod) / 100));
  }
  function skillKeyForCap(typeOrNull, is2H) {
    var t = (typeOrNull || '').toLowerCase();
    if (t === 'undefined') return 'undefined';
    var key = SKILL_TYPE_ALIASES[t] || t;
    if (VALID_SKILL_KEYS.indexOf(key) >= 0) return key;
    return is2H ? '2hb' : '1hb';
  }

  // ── Gear aggregation (PORT: _applyInventoryFromEquippedSlotsImpl, DOM writes removed) ─────────────────────
  function aggregateGear(slots, level, overrides) {
    var t = { ac: 0, str: 0, dex: 0, agi: 0, sta: 0, wis: 0, int: 0, cha: 0, hp: 0, mana: 0, atk: 0, regen: 0, ft: 0 };
    var gearMeleeSkillMods = {}, gearOtherSkillMods = {};
    var mod2Raw = { strikethrough: 0, stunresist: 0, combateffects: 0, accuracy: 0, avoidance: 0, spellshield: 0, shielding: 0, damageshield: 0 };
    var caps = (global.Mod2Inputs && global.Mod2Inputs.CAPS) || { strikethrough: 35, stunresist: 35, combateffects: 100, accuracy: 150, avoidance: 100, spellshield: 35, shielding: 35, damageshield: 30 };
    var wornHaste = 0;
    var archeryMod = 0, archeryModGearOnly = 0;
    var items = {};
    MANAGER_SLOT_KEYS.forEach(function (slot) {
      var e = slots[slot];
      var item = null;
      if (overrides && Object.prototype.hasOwnProperty.call(overrides, slot)) item = overrides[slot];
      else if (e) item = lookupItem(e.id);
      if (!item) return;
      items[slot] = item;
      var rl = parseInt(item.reclevel, 10) || 0;
      ['ac', 'hp', 'mana'].forEach(function (k) { t[k] += scaleStat(item[k], level, rl); });
      [['str', 'astr'], ['dex', 'adex'], ['agi', 'aagi'], ['sta', 'asta'], ['wis', 'awis'], ['int', 'aint'], ['cha', 'acha']]
        .forEach(function (p) { t[p[0]] += scaleStat(item[p[1]], level, rl); });
      var we = parseInt(item.worneffect, 10);
      if (we > 0) {
        var fx = decodeWornSpell(we, parseInt(item.wornlevel, 10) || 0);
        if (fx.haste > wornHaste) wornHaste = fx.haste;
        if (fx.atk > 0) t.atk += fx.atk;
        if (fx.regen > 0) t.regen += fx.regen;
        if (fx.ft > 0) t.ft += fx.ft;
      }
      var smt = parseInt(item.skillmodtype, 10);
      var smv = parseInt(item.skillmodvalue, 10) || 0;
      if (smt === 7 && smv > archeryMod) archeryMod = smv;
      if (smt === 7 && slot !== 'Range' && smv > archeryModGearOnly) archeryModGearOnly = smv;
      if (SKILL_ID_TO_MELEE_KEY[smt] != null && smv > (gearMeleeSkillMods[smt] || 0)) gearMeleeSkillMods[smt] = smv;
      var ok = OTHER_SKILL_ID_TO_KEY[smt];
      if (ok != null && smv > (gearOtherSkillMods[ok] || 0)) gearOtherSkillMods[ok] = smv;
      Object.keys(mod2Raw).forEach(function (k) { mod2Raw[k] += parseInt(item[k], 10) || 0; });
    });
    var gearMod2 = {};
    Object.keys(mod2Raw).forEach(function (k) { gearMod2[k] = Math.min(mod2Raw[k], caps[k] != null ? caps[k] : mod2Raw[k]); });
    return { totals: t, wornHaste: wornHaste, gearMeleeSkillMods: gearMeleeSkillMods, gearOtherSkillMods: gearOtherSkillMods,
      gearMod2: gearMod2, archeryMod: archeryMod, archeryModGearOnly: archeryModGearOnly, items: items };
  }

  // ── AA options (PORT: buildAASimOptions) ──────────────────────────────────────────────────────────────────
  function maxAARanks(classId, era) {
    var AR = global.AbilityRegistry;
    var ranks = {};
    if (!AR) return ranks;
    AR.getAvailableAAs(era, classId).forEach(function (aa) { ranks[aa.id] = aa.ranks; });
    return ranks;
  }
  function buildAAOpts(classId, aaRanks, era, level) {
    var AR = global.AbilityRegistry, EC = global.EraConfig;
    var cls = classId.toLowerCase();
    function aaVal(id) {
      if (!AR) return 0;
      var def = AR.AA_DEFINITIONS.find(function (a) { return a.id === id; });
      if (!def) return 0;
      if (EC && !EC.isAvailableInEra(def.era, era)) return 0;
      if (def.classes.length > 0 && def.classes.indexOf(cls) < 0) return 0;
      return aaRanks[id] || 0;
    }
    var cf = aaVal('combatFury');
    return {
      critChanceMult: global.EQCombat.aaCritChanceMult(cf, aaVal('furyOfTheAges')),
      ambidexterity: aaVal('ambidexterity') ? 32 : 0,
      flurryRank: aaVal('flurry'), masterWuRank: aaVal('masterWu'), slayUndead: aaVal('slayUndead'),
      archeryMastery: aaVal('archeryMastery') || 1,
      spellCastingFury: aaVal('spellCastingFury'), ingenuityRank: aaVal('ingenuity'),
      spellCastingFuryMasteryRank: aaVal('spellCastingFuryMastery'), quickDamageRank: aaVal('quickDamage'),
      furyOfTheAgesRank: aaVal('furyOfTheAges'), ferocityRank: aaVal('ferocity'), bestialFrenzyRank: aaVal('bestialFrenzy'),
      harmoniousAttackRank: aaVal('harmoniousAttack'), punishingBladeRank: aaVal('punishingBlade'),
      twoHandBash: aaVal('twoHandBash') > 0, soulAbrasionRank: aaVal('soulAbrasion'),
      knightsAdvantageRank: aaVal('knightsAdvantage'), speedOfTheKnightRank: aaVal('speedOfTheKnight'),
      ragingFlurryRank: aaVal('ragingFlurry'), tacticalMasteryRank: aaVal('tacticalMastery'),
      planarPowerRank: aaVal('planarPower'),
      mentalClarityRank: aaVal('mentalClarity'), channelingFocusRank: aaVal('channelingFocus'),
      spellCastingReinforcementRank: aaVal('spellCastingReinforcement'), spellCastingMasteryRank: aaVal('spellCastingMastery'),
      spellCastingExpertiseRank: aaVal('spellCastingExpertise'), spellCastingDeftnessRank: aaVal('spellCastingDeftness'),
      spellCastingSubtletyRank: aaVal('spellCastingSubtlety'), innateEnlightenmentRank: aaVal('innateEnlightenment'),
      furyOfMagicRank: aaVal('furyOfMagic')
    };
  }

  // ── Baseline ──────────────────────────────────────────────────────────────────────────────────────────────
  function presetSlots(classId) {
    var preset = (global.__DPS_BIS_PRESETS__ || {})[classId];
    var slots = {}, missing = [];
    if (!preset) return { slots: slots, missing: ['no preset'], quiverWR: 0 };
    MANAGER_SLOT_KEYS.forEach(function (k) {
      var e = preset[k];
      if (!e) return;
      if (!lookupItem(e.id)) { missing.push(e.name || ('#' + e.id)); return; }
      slots[k] = { id: e.id, name: e.name };
    });
    return { slots: slots, missing: missing, quiverWR: preset._quiverWR || 0 };
  }

  /**
   * Everything about the character that does NOT depend on which weapons are chosen.
   */
  function buildBaseline(classId, settings) {
    settings = settings || defaultSettings();
    var level = settings.level;
    var ps = presetSlots(classId);
    var gear = aggregateGear(ps.slots, level);
    var aaRanks = maxAARanks(classId, settings.era);
    var aaOpts = buildAAOpts(classId, aaRanks, settings.era, level);
    var ppRank = aaOpts.planarPowerRank || settings.planarPowerRank || 0;
    var statCap = statCapForLevel(level, ppRank);
    var isPure = PURE_CASTERS.indexOf(classId) >= 0;
    var buffFx = null;
    if (settings.buffIds && settings.buffIds.length && global.Buffs && global.Buffs.resolveBuffEffects) {
      buffFx = global.Buffs.resolveBuffEffects(settings.buffIds, level, {}, {});
    }
    var wornHaste = gear.wornHaste > 0 ? gear.wornHaste : settings.wornHasteFallback;
    var v1 = settings.spellHaste;
    var hastePercent = global.EQCombat.composeHastePercent(level, { worn: wornHaste, v1: v1, v3: settings.v3Haste || 0 });
    var wornAttack = Math.min(250, Math.max(settings.wornAttack, gear.totals.atk) + (buffFx ? buffFx.wornAtk || 0 : 0));
    var spellAttack = (isPure ? settings.spellAttackCaster : settings.spellAttackMelee) + (buffFx ? buffFx.atk || 0 : 0);
    return {
      classId: classId, level: level, era: settings.era, slots: ps.slots, missing: ps.missing, quiverWR: ps.quiverWR,
      gear: gear, aaRanks: aaRanks, aaOpts: aaOpts, statCap: statCap, buffFx: buffFx,
      str: statCap, dex: statCap,            // Easy-mode assumption: stats at cap (305 with Planar Power 5)
      wornHaste: wornHaste, hastePercent: hastePercent, wornAttack: wornAttack, spellAttack: spellAttack,
      isPureCaster: isPure
    };
  }

  // ── Weapon candidates (PORT: normalizeWeaponFromList / normalizedToWeapon1 / addToRankMap) ──────────────────
  function applyProcSpellData(target, spellData) {
    target.proc = spellData.name || '';
    target.procDamage = (spellData.damage != null && spellData.damage > 0) ? spellData.damage : 0;
    if (spellData.buffdurationTicks != null && spellData.buffdurationTicks > 0) target.procBuffDurationTicks = spellData.buffdurationTicks;
    if (spellData.bonusHate != null && spellData.bonusHate !== 0) target.procSpellBonusHate = spellData.bonusHate;
    if (spellData.nonDamagingDetrimental) target.procSpellNonDamagingDetrimental = true;
    if (spellData.ccAddsMobHpThreat) target.procSpellCcAddsMobHpThreat = true;
    if (spellData.runeValue != null && spellData.runeValue > 0) { target.procSpellIsSelfRune = true; target.procSpellRuneValue = spellData.runeValue; }
  }
  function normalizeWeapon(id, raw) {
    if (!raw || typeof raw !== 'object') return null;
    var dmg = parseInt(raw.damage, 10), dly = parseInt(raw.delay, 10);
    if (isNaN(dmg) || dmg < 1 || isNaN(dly) || dly < 1) return null;
    var IS = global.ItemSearch;
    var item = { id: id, Name: raw.Name, name: raw.Name, damage: raw.damage, delay: raw.delay, itemtype: raw.itemtype, slots: raw.slots,
      classes: raw.classes, lore: raw.lore, proceffect: raw.proceffect, procrate: raw.procrate, proclevel: raw.proclevel,
      elemdmgtype: raw.elemdmgtype, elemdmgamt: raw.elemdmgamt, banedmgamt: raw.banedmgamt, banedmgbody: raw.banedmgbody,
      banedmgrace: raw.banedmgrace, eleDmgType: raw.elemdmgtype, eleDmgAmt: raw.elemdmgamt, baneDmgAmt: raw.banedmgamt,
      baneDmgBody: raw.banedmgbody, baneDmgRace: raw.banedmgrace, skillmodtype: raw.skillmodtype, skillmodvalue: raw.skillmodvalue,
      skillmodType: raw.skillmodType, skillmodValue: raw.skillmodValue };
    var norm = (IS && IS.normalizeItemForWeapon) ? IS.normalizeItemForWeapon(item) : null;
    var it = raw.itemtype != null ? parseInt(raw.itemtype, 10) : NaN;
    if (norm && norm.damage >= 1 && norm.delay >= 1) {
      if (!isNaN(it) && RANK_ITEM_TYPE_NUM_TO_TYPE[it]) {
        norm.type = RANK_ITEM_TYPE_NUM_TO_TYPE[it];
        norm.is2H = (norm.type === '2hb' || norm.type === '2hs' || norm.type === '2hp');
      }
      if (norm.backstabModPercent == null) { var bs = backstabModFromRaw(raw); if (bs != null) norm.backstabModPercent = bs; }
      if (norm.wornAttackBonus == null) { var wa = wornAttackBonusFromRaw(raw); if (wa > 0) norm.wornAttackBonus = wa; }
      var pl = raw.proclevel != null ? parseInt(raw.proclevel, 10) : NaN;
      norm.procLevel = (!isNaN(pl) && pl > 0) ? pl : undefined;
      var pid = norm.procSpellId != null ? norm.procSpellId : (raw.proceffect != null ? parseInt(raw.proceffect, 10) : NaN);
      if (!isNaN(pid) && pid > 0 && IS && IS.getSpellFromLocalData) {
        var sd = IS.getSpellFromLocalData(pid);
        if (sd) {
          if (!norm.proc || norm.procDamage == null || norm.procDamage === 0) {
            norm.proc = sd.name || '';
            norm.procDamage = (sd.damage != null && sd.damage > 0) ? sd.damage : 0;
            if (sd.buffdurationTicks != null && sd.buffdurationTicks > 0) norm.procBuffDurationTicks = sd.buffdurationTicks;
          }
          if (sd.bonusHate != null && sd.bonusHate !== 0) norm.procSpellBonusHate = sd.bonusHate;
          if (sd.nonDamagingDetrimental) norm.procSpellNonDamagingDetrimental = true;
          if (sd.ccAddsMobHpThreat) norm.procSpellCcAddsMobHpThreat = true;
        }
      }
      return norm;
    }
    var typeStr = !isNaN(it) && RANK_ITEM_TYPE_NUM_TO_TYPE[it] ? RANK_ITEM_TYPE_NUM_TO_TYPE[it] : '1hb';
    var elemType = '', elemDamage = 0;
    if (raw.elemdmgtype != null && raw.elemdmgamt != null) {
      var et = { 1: 'magic', 2: 'fire', 3: 'cold', 4: 'poison', 5: 'disease' }[parseInt(raw.elemdmgtype, 10)];
      if (et) { elemType = et; elemDamage = parseInt(raw.elemdmgamt, 10) || 0; }
    }
    var result = {
      name: (raw.Name != null ? String(raw.Name) : '') || String(id), damage: dmg, delay: dly, proc: '', procDamage: 0,
      procRate: (raw.procrate != null && !isNaN(Number(raw.procrate))) ? Number(raw.procrate) : 0,
      procLevel: (raw.proclevel != null && Number(raw.proclevel) > 0) ? Number(raw.proclevel) : undefined,
      elemType: elemType || undefined, elemDamage: elemDamage,
      baneDamage: (raw.banedmgamt != null ? parseInt(raw.banedmgamt, 10) : 0) || 0,
      baneDamageBody: (raw.banedmgbody != null && !isNaN(parseInt(raw.banedmgbody, 10))) ? parseInt(raw.banedmgbody, 10) : undefined,
      baneDamageRace: (raw.banedmgrace != null ? parseInt(raw.banedmgrace, 10) : 0) || 0,
      backstabModPercent: backstabModFromRaw(raw), wornAttackBonus: wornAttackBonusFromRaw(raw),
      is2H: (typeStr === '2hb' || typeStr === '2hs' || typeStr === '2hp'), type: typeStr
    };
    if (raw.proceffect != null && IS && IS.getSpellFromLocalData) {
      var pid2 = parseInt(raw.proceffect, 10);
      if (!isNaN(pid2)) { var sd2 = IS.getSpellFromLocalData(pid2); if (sd2) applyProcSpellData(result, sd2); }
    }
    return result;
  }
  function toWeaponOpt(norm) {
    var is2H = !!(norm.is2H || (norm.type && /^2h/.test(norm.type.toLowerCase())));
    var w = {
      damage: norm.damage, delay: norm.delay,
      procSpell: (norm.proc != null ? norm.proc : '') || (norm.procSpell != null ? norm.procSpell : ''),
      procSpellDamage: norm.procDamage || 0,
      procRate: (norm.procRate != null && !isNaN(Number(norm.procRate))) ? Number(norm.procRate) : 0,
      procLevel: (norm.procLevel != null && Number(norm.procLevel) > 0) ? Number(norm.procLevel) : undefined,
      is2H: is2H, elemType: norm.elemType || undefined, elemDamage: (norm.elemDamage != null ? norm.elemDamage : 0) || 0,
      type: norm.type || undefined
    };
    if (norm.procBuffDurationTicks > 0) w.procBuffDurationTicks = norm.procBuffDurationTicks;
    if (norm.procSpellBonusHate) w.procSpellBonusHate = norm.procSpellBonusHate;
    if (norm.procSpellNonDamagingDetrimental) w.procSpellNonDamagingDetrimental = true;
    if (norm.procSpellCcAddsMobHpThreat) w.procSpellCcAddsMobHpThreat = true;
    if (norm.procSpellIsSelfRune) { w.procSpellIsSelfRune = true; w.procSpellRuneValue = norm.procSpellRuneValue; }
    return w;
  }
  /** Fill proc resist metadata like run()/rankWeapons does (index.html run()). */
  function decorateProc(w, classId) {
    var IS = global.ItemSearch;
    if (!w || !w.procSpellId && !w._procSpellId) return w;
    return w;
  }

  var _exclusions = null;
  function exclusions() {
    if (_exclusions) return _exclusions;
    var e = global.__DPS_WEAPON_EXCLUSIONS__ || { global: [], fromRank: [] };
    _exclusions = { global: (e.global || []).map(String), fromRank: (e.fromRank || []).map(String) };
    return _exclusions;
  }

  /** All weapons this class can use at this level (PORT: rankWeapons addToRankMap). */
  function buildCandidatePool(classId, settings) {
    ensureSpellData();
    var level = settings.level;
    var WSC = global.WeaponSkillCaps;
    var data = global.__DPS_WEAPONS_MERGED__ || {};
    var ex = exclusions();
    var mask = CLASS_BITMASK[classId];
    var map = {}, ids = [];
    function consider(id, raw) {
      if (map[id]) return;
      if (!raw || raw.damage < 1 || raw.delay < 1) return;
      var sid = String(id);
      if (ex.global.indexOf(sid) >= 0 || ex.fromRank.indexOf(sid) >= 0) return;
      var d = Number(raw.damage), del = Number(raw.delay);
      if (!isFinite(d) || !isFinite(del) || (d / del) < 0.5) return;
      var nm = raw.Name != null ? String(raw.Name).trim().toLowerCase() : '';
      if (EXCLUDED_NAMES[nm] || isGmJunk(raw)) return;
      var rq = raw.reqlevel != null ? parseInt(raw.reqlevel, 10) : NaN;
      if (!isNaN(rq) && rq > 0 && level < rq) return;
      var races = raw.races != null ? parseInt(raw.races, 10) : NaN;
      if (!isNaN(races) && races === 0) return;
      var nodrop = raw.nodrop != null ? parseInt(raw.nodrop, 10) : NaN;
      if (settings.includeNoDrop === false && !isNaN(nodrop) && nodrop === 0) return;
      var classes = raw.classes != null ? parseInt(raw.classes, 10) : NaN;
      if (isNaN(classes) || (classes & mask) === 0) return;
      var it = raw.itemtype != null ? parseInt(raw.itemtype, 10) : NaN;
      if (!isNaN(it) && (it === 5 || it === 6)) return;
      var norm = normalizeWeapon(id, raw);
      if (!norm) return;
      norm.isLore = (raw.lore != null ? String(raw.lore) : '').indexOf('*') >= 0;   // lore item: only one can be carried
      var sk = skillKeyForCap(norm.type, !!(norm.is2H || (norm.type && OFFHAND_BLOCKED_TYPES[norm.type])));
      var wsm = weaponSkillModFromRaw(raw, sk);
      if (wsm != null && wsm > 0) norm.weaponSkillMod = wsm;
      if (WSC.getCapForSimClass(classId, sk, level) <= 0) return;
      norm.id = id;
      if (norm.procSpellId == null && raw.proceffect != null && parseInt(raw.proceffect, 10) > 0) norm.procSpellId = parseInt(raw.proceffect, 10);
      norm._slots = (raw.slots != null && !isNaN(parseInt(raw.slots, 10))) ? parseInt(raw.slots, 10) : null;
      norm._skillKey = sk;
      map[id] = norm; ids.push(id);
    }
    Object.keys(data).forEach(function (id) {
      var raw = data[id];
      if (raw && raw.id == null) raw = Object.assign({ id: id }, raw);
      var expTier = { classic: 0, luclin: 1, pop: 2 }[raw && raw.expansion || 'classic'];
      if (settings.era !== 'pop' && expTier >= 2) return;
      consider(id, raw);
    });
    if (classId === 'monk') {
      CUSTOM_MONK_WEAPONS.forEach(function (item) {
        if (map[item.id]) return;
        var norm = normalizeWeapon(item.id, item);
        if (!norm) return;
        var sk = skillKeyForCap(norm.type, !!norm.is2H);
        if (WSC.getCapForSimClass(classId, sk, level) <= 0) return;
        norm.id = item.id; norm._slots = item.slots; norm._skillKey = sk;
        map[item.id] = norm; ids.push(item.id);
      });
    }
    var primary = [], secondary = [];
    ids.forEach(function (id) {
      var n = map[id];
      var is2H = !!(n.is2H || (n.type && OFFHAND_BLOCKED_TYPES[n.type]));
      var slots = n._slots;
      var primOk = is2H ? (slots == null || (slots & SLOT_PRIMARY_BIT) !== 0) : (slots == null || (slots & SLOT_PRIMARY_BIT) !== 0);
      var secOk = !is2H && !(n.type && OFFHAND_BLOCKED_TYPES[n.type]) && (slots == null || (slots & SLOT_SECONDARY_BIT) !== 0);
      if (primOk) primary.push(id);
      if (secOk) secondary.push(id);
    });
    return { map: map, ids: ids, primary: primary, secondary: secondary };
  }


  // ── Melee simulation (PORT: rankWeapons baseOptions + per-combo option building) ──────────────────────────
  var SPECIAL_DEFAULTS = { rogue: 'backstab', monk: 'flying_kick', warrior: 'kick', ranger: 'kick', beastlord: 'kick',
    paladin: 'bash', shadowknight: 'bash', cleric: 'bash' };

  function meleeContext(classId, settings, baseline) {
    var level = settings.level, t = settings.target, gear = baseline.gear, aa = baseline.aaOpts;
    var cls = CLASSES[classId];
    var specialType = SPECIAL_DEFAULTS[classId] || 'none';
    var specialAttacks = specialType !== 'none';
    var specialSkill = undefined;
    if (specialAttacks && SPECIAL_TYPE_SKILL_KEY[specialType]) {
      specialSkill = applySkillModPercent(252, gear.gearOtherSkillMods[SPECIAL_TYPE_SKILL_KEY[specialType]] || 0);
    }
    var offense = applySkillModPercent(252, gear.gearOtherSkillMods.offense || 0);
    var da = applySkillModPercent(cls.doubleAttack, gear.gearOtherSkillMods.doubleattack || 0);
    var dw = applySkillModPercent(cls.dualWield, gear.gearOtherSkillMods.dualwield || 0);
    var base = {
      hastePercent: baseline.hastePercent, offenseSkill: offense, wornAttack: baseline.wornAttack, spellAttack: baseline.spellAttack,
      toHitBonus: cls.toHitBonus || 0, ambidexterity: aa.ambidexterity, doubleAttackSkill: da, level: level,
      targetAC: t.ac, mobLevel: t.level, avoidance: global.EQCombat.getAvoidanceNPC(t.level),
      targetBodyType: t.undead ? 3 : null, targetMR: t.mr, targetFR: t.fr, targetCR: t.cr, targetPR: t.pr, targetDR: t.dr,
      mobClass: null, mobCanBlock: false, mobUseWarriorSkills: false, dex: baseline.dex, str: baseline.str,
      fromBehind: !!settings.fromBehind, specialAttacks: specialAttacks, specialAttackType: specialAttacks ? specialType : undefined,
      specialSkill: specialSkill, bashShieldAC: specialType === 'bash' ? 0 : undefined, classId: classId,
      backstabModPercent: classId === 'rogue' ? 0 : undefined, backstabSkill: classId === 'rogue' ? 225 : undefined,
      duelist: false, innerFlame: false, duelistPermanent: false, innerFlamePermanent: false,
      spellCastingFury: aa.spellCastingFury || 0, ingenuityRank: aa.ingenuityRank || 0, slayUndead: aa.slayUndead || 0,
      flurryRank: aa.flurryRank || 0, masterWuRank: aa.masterWuRank || 0, furyOfTheAgesRank: aa.furyOfTheAgesRank || 0,
      ferocityRank: aa.ferocityRank || 0, bestialFrenzyRank: aa.bestialFrenzyRank || 0,
      harmoniousAttackRank: aa.harmoniousAttackRank || 0, punishingBladeRank: aa.punishingBladeRank || 0,
      speedOfTheKnightRank: aa.speedOfTheKnightRank || 0, ragingFlurryRank: aa.ragingFlurryRank || 0,
      knightsAdvantageRank: aa.knightsAdvantageRank || 0, tacticalMasteryRank: aa.tacticalMasteryRank || 0,
      soulAbrasionRank: aa.soulAbrasionRank || 0, twoHandBash: aa.twoHandBash || false,
      critChanceMult: aa.critChanceMult || undefined, fistweavingNonEpic: true, twoHandWeave: false,
      fistweavingReactionDelayMs: 200, gearMod2: gear.gearMod2
    };
    return { classId: classId, level: level, settings: settings, baseline: baseline, base: base, dw: dw,
      canDualWield: cls.dualWield > 0, gear: gear };
  }

  function weaponSkillFor(ctx, norm, is2H) {
    var key = skillKeyForCap(norm.type, is2H);
    var cap = global.WeaponSkillCaps.getCapForSimClass(ctx.classId, key, ctx.level) || 252;
    var mod = Math.max(norm.weaponSkillMod || 0, ctx.gear.gearMeleeSkillMods[SKILL_ID_FOR_KEY[key]] || 0);
    return { key: key, skill: mod > 0 ? applySkillModPercent(cap, mod) : cap };
  }

  /** Proc resist metadata, as run() adds it before calling runFight. */
  function withProcMeta(w, norm, classId) {
    var IS = global.ItemSearch;
    var pid = norm.procSpellId;
    if (!pid || !IS || !IS.getSpellFromLocalData) return w;
    var sd = IS.getSpellFromLocalData(pid);
    if (!sd) return w;
    if (sd.resisttype != null) w.procSpellResistType = sd.resisttype;
    if (sd.resistModifier != null) w.procSpellResistModifier = sd.resistModifier;
    w.procSpellNoPartialResist = sd.noPartialResist;
    w.procSpellMovementEffect = sd.movementEffect;
    if (sd.targettype != null) w.procSpellTargetType = sd.targettype;
    if (sd.runeValue != null && sd.runeValue > 0) { w.procSpellIsSelfRune = true; w.procSpellRuneValue = sd.runeValue; }
    else if (sd.beneficial && (sd.damage == null || sd.damage <= 0)) { w.procSpell = null; w.procSpellId = undefined; }
    if (sd.classesMask != null && IS.CLASS_BITMASK) {
      var m = IS.CLASS_BITMASK[classId];
      w.procThreatCap = (m && (sd.classesMask & m) !== 0) ? undefined : 400;
    }
    return w;
  }

  /**
   * One melee sim. spec = { p1, p2, mode }; p1 = mainhand norm (or null), p2 = offhand norm (or null),
   * mode: 'normal' | 'fistweave' (monk 2H + offhand) | 'twweave' (2H + offhand).
   * Returns { dps, mh, oh, tps }.
   */
  function simMelee(ctx, spec, runs, durationSec, seedBase) {
    var p1 = spec.p1, p2 = spec.p2, mode = spec.mode || 'normal', classId = ctx.classId;
    var is2H1 = p1 ? !!(p1.is2H || (p1.type && OFFHAND_BLOCKED_TYPES[p1.type])) : false;
    var o = Object.assign({}, ctx.base);
    var w1 = p1 ? withProcMeta(toWeaponOpt(p1), p1, classId) : undefined;
    var w2 = p2 ? withProcMeta(toWeaponOpt(p2), p2, classId) : undefined;
    var worn = ctx.base.wornAttack + (p1 ? (p1.wornAttackBonus || 0) : 0) + (p2 ? (p2.wornAttackBonus || 0) : 0);
    var bs = classId === 'rogue' ? Math.max(0, p1 && p1.backstabModPercent || 0, p2 && p2.backstabModPercent || 0) : undefined;
    var sk1 = p1 ? weaponSkillFor(ctx, p1, is2H1) : null;
    var sk2 = p2 ? weaponSkillFor(ctx, p2, false) : null;
    var weaving = (mode === 'fistweave' || mode === 'twweave') && is2H1 && !!p2;
    Object.assign(o, {
      weapon1: w1, weapon2: p2 ? w2 : undefined, weapon1Type: p1 ? (p1.type || undefined) : undefined,
      weapon2Type: p2 ? (p2.type || undefined) : undefined,
      dualWieldSkill: p2 ? ctx.dw : 0,
      weaponSkillForToHit: p1 ? sk1.skill : sk2.skill, weaponSkillKeyForToHit: p1 ? sk1.key : sk2.key,
      wornAttack: Math.min(250, worn), backstabModPercent: bs,
      fistweaving: weaving && mode === 'fistweave' && classId === 'monk',
      twoHandWeave: weaving && mode === 'twweave',
      fistweavingOffhandLabel: weaving ? (p2.name || 'offhand') : undefined
    });
    if (p1 && p2 && !is2H1 && sk2) {   // genuine dual wield: distinct offhand skill (run() offhandIsDistinctWeapon)
      o.weaponSkillForToHitOffhand = sk2.skill; o.weaponSkillKeyForToHitOffhand = sk2.key;
    }
    o.fightDurationSec = durationSec;
    var totDmg = 0, totThr = 0, mh = 0, oh = 0, n = 0;
    for (var i = 0; i < runs; i++) {
      o.seed = (seedBase || 1000) + i * 7919;
      var r = global.EQCombat.runFight(o);
      if (r.error) return { dps: 0, mh: 0, oh: 0, tps: 0, error: r.error };
      totDmg += r.totalDamage; totThr += (r.totalThreat || 0);
      mh += slotDmg(r.weapon1); oh += slotDmg(r.weapon2); n++;
    }
    var d = durationSec * n;
    return { dps: totDmg / d, tps: totThr / d, mh: mh / d, oh: oh / d };
  }
  function slotDmg(w) {
    if (!w || typeof w !== 'object') return 0;
    return (Number(w.totalDamage) || 0) + (Number(w.procDamageTotal) || 0) + (Number(w.fistweaveAttributedDamage) || 0);
  }

  function weaveModesFor(classId, settings) {
    if (settings && settings.allowWeave === false) return ['normal'];
    if (classId === 'monk') return ['normal', 'fistweave'];
    if (['warrior', 'ranger', 'beastlord'].indexOf(classId) >= 0) return ['normal', 'twweave'];
    return ['normal'];
  }

  /**
   * Rank weapon setups for one melee-capable class. Phases mirror rankWeapons: solo mainhand, solo offhand,
   * coarse (sum) ordering, then a full-length sim of the best combos.
   * progress(label) is optional.
   */
  function rankMeleeWeapons(classId, settings, baseline, pool, progress) {
    var ctx = meleeContext(classId, settings, baseline);
    var map = pool.map, scr = settings.screenDurationSec, say = progress || function () {};
    var is2H = function (n) { return !!(n.is2H || (n.type && OFFHAND_BLOCKED_TYPES[n.type])); };
    var mh = {}, oh = {};
    var i;
    say('mainhand ' + pool.primary.length);
    pool.primary.forEach(function (id) { mh[id] = simMelee(ctx, { p1: map[id], p2: null }, 1, scr, 11).dps; });
    var combos = [];
    var modes = weaveModesFor(classId, settings);
    pool.primary.forEach(function (id) {
      combos.push({ p1: id, p2: null, mode: 'normal', score: mh[id] });
    });
    if (ctx.canDualWield) {
      say('offhand ' + pool.secondary.length);
      pool.secondary.forEach(function (id) { oh[id] = simMelee(ctx, { p1: null, p2: map[id] }, 1, scr, 13).dps; });
      // weave modes: marginal offhand value measured against the best 2H reference
      var ref2H = null, best = -1;
      pool.primary.forEach(function (id) { if (is2H(map[id]) && mh[id] > best) { best = mh[id]; ref2H = id; } });
      var wOh = {};
      modes.forEach(function (m) {
        if (m === 'normal' || ref2H == null) return;
        wOh[m] = {};
        pool.secondary.forEach(function (sid) {
          var r = simMelee(ctx, { p1: map[ref2H], p2: map[sid], mode: m }, 1, scr, 17);
          wOh[m][sid] = Math.max(0, r.dps - mh[ref2H]);
        });
      });
      pool.primary.forEach(function (pid) {
        var n1 = map[pid];
        if (is2H(n1)) {
          modes.forEach(function (m) {
            if (m === 'normal' || !wOh[m]) return;
            pool.secondary.forEach(function (sid) { combos.push({ p1: pid, p2: sid, mode: m, score: mh[pid] + wOh[m][sid] }); });
          });
        } else {
          pool.secondary.forEach(function (sid) {
            if (pid === sid && n1.isLore) return;
            combos.push({ p1: pid, p2: sid, mode: 'normal', score: mh[pid] + oh[sid] });
          });
        }
      });
      pool.secondary.forEach(function (sid) { combos.push({ p1: null, p2: sid, mode: 'normal', score: oh[sid] }); });
    }
    combos.sort(function (a, b) { return b.score - a.score; });
    var finalists = combos.slice(0, settings.finalists);
    // always keep the best of each structural shape so a mis-ordered coarse estimate cannot drop it
    ['normal', 'fistweave', 'twweave'].forEach(function (m) {
      var bestOfMode = combos.filter(function (c) { return c.mode === m && c.p2 != null; }).slice(0, 8);
      bestOfMode.forEach(function (c) { if (finalists.indexOf(c) < 0) finalists.push(c); });
    });
    say('finalists ' + finalists.length);
    var results = finalists.map(function (c) {
      var r = simMelee(ctx, { p1: c.p1 != null ? map[c.p1] : null, p2: c.p2 != null ? map[c.p2] : null, mode: c.mode },
        settings.runs, settings.durationSec, 5000);
      return { primaryId: c.p1, secondaryId: c.p2, mode: c.mode,
        primary: c.p1 != null ? map[c.p1].name : null, secondary: c.p2 != null ? map[c.p2].name : null,
        dps: r.dps, tps: r.tps, mainhandDps: r.mh, offhandDps: r.oh, coarse: c.score };
    });
    results.sort(function (a, b) { return b.dps - a.dps; });
    return { results: results, candidates: pool.ids.length, simmed: pool.primary.length + (ctx.canDualWield ? pool.secondary.length : 0) + finalists.length };
  }


  // ── Ranged (ranger bow) — PORT: normalizeBowFromList / normalizeArrowFromList / runRanged ──────────────────
  function buildBowArrowPool(settings) {
    ensureSpellData();
    var data = global.__DPS_WEAPONS_MERGED__ || {}, ex = exclusions(), IS = global.ItemSearch;
    var bows = [], arrows = [];
    var includePop = settings.era === 'pop';
    var allItems = global.__DPS_ITEMS__ || {};
    Object.keys(data).forEach(function (id) {
      var raw = data[id];
      if (!raw) return;
      if (raw.id == null) raw = Object.assign({ id: id }, raw);
      var sid = String(id);
      if (ex.global.indexOf(sid) >= 0 || ex.fromRank.indexOf(sid) >= 0 || isGmJunk(raw)) return;
      var exp = { classic: 0, luclin: 1, pop: 2 }[raw.expansion || 'classic'];
      if (!includePop && exp >= 2) return;
      var it = raw.itemtype != null ? parseInt(raw.itemtype, 10) : NaN;
      if (it !== 5) return;
      var nm = (raw.Name != null ? String(raw.Name) : '');
      if (/crossbow/i.test(nm)) return;
      var classes = parseInt(raw.classes, 10);
      if (!isNaN(classes) && (classes & 8) === 0) return;
      var races = parseInt(raw.races, 10);
      if (!isNaN(races) && races === 0) return;
      var rq = parseInt(raw.reqlevel, 10);
      if (!isNaN(rq) && rq > 0 && settings.level < rq) return;
      if (settings.includeNoDrop === false && parseInt(raw.nodrop, 10) === 0) return;
      var dmg = parseInt(raw.damage, 10), dly = parseInt(raw.delay, 10);
      if (isNaN(dmg) || dmg < 1 || isNaN(dly) || dly < 1) return;
      var b = { id: id, name: nm, damage: dmg, delay: dly,
        procRate: parseInt(raw.procrate, 10) || 0, procLevel: parseInt(raw.proclevel, 10) || undefined,
        archeryModPercent: (parseInt(raw.skillmodtype, 10) === 7) ? (parseInt(raw.skillmodvalue, 10) || 0) : 0 };
      var et = { 1: 'magic', 2: 'fire', 3: 'cold', 4: 'poison', 5: 'disease' }[parseInt(raw.elemdmgtype, 10)];
      if (et && parseInt(raw.elemdmgamt, 10) > 0) { b.elemType = et; b.elemDamage = parseInt(raw.elemdmgamt, 10); }
      var pid = parseInt(raw.proceffect, 10);
      if (pid > 0 && IS && IS.getSpellFromLocalData) {
        var sd = IS.getSpellFromLocalData(pid);
        if (sd) {
          b.procSpell = sd.name || undefined; b.procSpellDamage = (sd.damage > 0) ? sd.damage : 0;
          if (sd.bonusHate) b.procSpellBonusHate = sd.bonusHate;
          if (sd.nonDamagingDetrimental) b.procSpellNonDamagingDetrimental = true;
          if (sd.ccAddsMobHpThreat) b.procSpellCcAddsMobHpThreat = true;
          if (sd.resisttype > 0) b.procSpellResistType = sd.resisttype;
          if (sd.resistModifier != null) b.procSpellResistModifier = sd.resistModifier;
        }
      }
      bows.push(b);
    });
    // Arrows (itemtype 27) live in the broader item DB as well as the weapon DB.
    var seen = {};
    [data, allItems].forEach(function (src) {
      Object.keys(src).forEach(function (id) {
        if (seen[id]) return;
        var raw = src[id];
        if (!raw || parseInt(raw.itemtype, 10) !== 27) return;
        var nm = raw.Name != null ? String(raw.Name) : (raw.name != null ? String(raw.name) : '');
        if (!/arrow/i.test(nm)) return;
        var classes = parseInt(raw.classes, 10);
        if (!isNaN(classes) && classes !== 0 && (classes & 8) === 0) return;
        var dmg = parseInt(raw.damage, 10);
        if (isNaN(dmg) || dmg < 0) return;
        if (dmg < 6 && !/^Summoned:\s*Arrow$/i.test(nm.trim())) return;
        var rq = parseInt(raw.reqlevel, 10);
        if (!isNaN(rq) && rq > 0 && settings.level < rq) return;
        if (settings.includeNoDrop === false && parseInt(raw.nodrop, 10) === 0) return;
        seen[id] = true;
        var a = { id: id, name: nm, damage: dmg };
        var et = { 1: 'magic', 2: 'fire', 3: 'cold', 4: 'poison', 5: 'disease' }[parseInt(raw.elemdmgtype, 10)];
        if (et && parseInt(raw.elemdmgamt, 10) > 0) { a.elemType = et; a.elemDamage = parseInt(raw.elemdmgamt, 10); }
        arrows.push(a);
      });
    });
    return { bows: bows, arrows: arrows };
  }

  var QUIVER_WR = 60;   // fixed: a BIS ranger's quiver (60% weight reduction = 15% quiver haste)
  function simRanged(classId, settings, baseline, bow, arrow, runs, durationSec, seedBase, trueshot) {
    var t = settings.target, aa = baseline.aaOpts, gear = baseline.gear;
    var rw = Object.assign({}, bow);
    rw.archeryModPercent = Math.max(bow.archeryModPercent || 0, gear.archeryModGearOnly || 0);
    var ar = { damage: arrow.damage };
    if (arrow.elemType) { ar.elemType = arrow.elemType; ar.elemDamage = arrow.elemDamage; }
    var o = {
      rangedWeapon: rw, arrow: ar, hastePercent: baseline.hastePercent, quiverHaste: QUIVER_WR / 400,
      level: settings.level, targetAC: t.ac, mobLevel: t.level, avoidance: global.EQCombat.getAvoidanceNPC(t.level),
      targetBodyType: t.undead ? 3 : null, targetMR: t.mr, targetFR: t.fr, targetCR: t.cr, targetPR: t.pr, targetDR: t.dr,
      mobClass: null, mobCanBlock: false, fromBehind: !!settings.fromBehind, fightDurationSec: durationSec,
      offenseSkill: 252, archerySkill: 240, archerySkillFixed: false,
      wornAttack: baseline.wornAttack, spellAttack: baseline.spellAttack, maxDex: baseline.statCap, dex: baseline.dex,
      classId: classId, critChanceMult: aa.critChanceMult, archeryMastery: aa.archeryMastery || 1,
      archeryAccuracy: settings.archeryAccuracy || 'eagle', mobStationary: true, trueshot: !!trueshot,
      spellCastingFury: aa.spellCastingFury || 0, gearMod2: gear.gearMod2
    };
    var tot = 0, thr = 0;
    for (var i = 0; i < runs; i++) {
      o.seed = (seedBase || 2000) + i * 104729;
      var r = global.EQCombat.runRangedFight(o);
      if (r.error) return { dps: 0, tps: 0, error: r.error };
      tot += r.totalDamage; thr += (r.totalThreat || 0);
    }
    return { dps: tot / (durationSec * runs), tps: thr / (durationSec * runs) };
  }

  /** Bow x arrow ranking for rangers: best arrow per bow first, then best bow per arrow, then the top pairs. */
  function rankRangedWeapons(classId, settings, baseline, progress) {
    var pool = buildBowArrowPool(settings);
    if (!pool.bows.length || !pool.arrows.length) return { results: [], bows: pool.bows.length, arrows: pool.arrows.length };
    var scr = settings.screenDurationSec;
    // Reference: the preset's own bow/arrow where present, else the highest-damage entries.
    var refBow = pool.bows.slice().sort(function (a, b) { return (b.damage / b.delay) - (a.damage / a.delay); })[0];
    var refArrow = pool.arrows.slice().sort(function (a, b) { return (b.damage + (b.elemDamage || 0)) - (a.damage + (a.elemDamage || 0)); })[0];
    var bowScore = pool.bows.map(function (b) { return { b: b, dps: simRanged(classId, settings, baseline, b, refArrow, 1, scr, 21).dps }; })
      .sort(function (a, b) { return b.dps - a.dps; });
    var arrowScore = pool.arrows.map(function (a) { return { a: a, dps: simRanged(classId, settings, baseline, bowScore[0].b, a, 1, scr, 23).dps }; })
      .sort(function (a, b) { return b.dps - a.dps; });
    var topBows = bowScore.slice(0, 12).map(function (x) { return x.b; });
    var topArrows = arrowScore.slice(0, 8).map(function (x) { return x.a; });
    var results = [];
    var ts = !!settings.trueshot;
    var TS_WINDOW_SEC = 120;   // Trueshot is one 2-minute window; a fight of exactly that length measures DPS inside it
    topBows.forEach(function (b) {
      topArrows.forEach(function (a) {
        var r = simRanged(classId, settings, baseline, b, a, settings.runs, settings.durationSec, 4000, false);
        var row = { bow: b.name, arrow: a.name, bowId: b.id, arrowId: a.id, dps: r.dps, sustained: r.dps, tps: r.tps };
        if (ts) {
          // DPS inside the 2-minute Trueshot window, then the 5-minute fight average: only 120 s of it is Trueshot, the rest is normal archery.
          row.trueshotDps = simRanged(classId, settings, baseline, b, a, 25, TS_WINDOW_SEC, 6000, true).dps;
          var fightSec = settings.casterDurationSec || 300, tsSec = Math.min(TS_WINDOW_SEC, fightSec);
          row.fightDps = (row.trueshotDps * tsSec + row.sustained * (fightSec - tsSec)) / fightSec;
          row.dps = row.fightDps;     // ranking key = the 5-minute average, not the window burst
        }
        results.push(row);
      });
    });
    results.sort(function (a, b) { return b.dps - a.dps; });
    return { results: results, bows: pool.bows.length, arrows: pool.arrows.length, trueshot: ts };
  }


  // ── Casters (PORT: getRotationGearAndAA + Rotation tab run handler, DOM reads removed) ──────────────────────
  var SLOT_RANGE_BIT = 2048;
  function isLoreItem(it) { return !!it && String(it.lore != null ? it.lore : '').indexOf('*') >= 0; }

  function chooseRotationPool(classId, level, gearAA, resistCfg, priorityMode) {
    var RS = global.RotationSpells, RE = global.RotationEngine;
    var full = RS.getCasterNukePool(classId, level);
    var pool = RS.filterPoolForTarget(full, null);
    if (!pool.length) return { pool: [], full: full };
    var max = RE.MAX_MEMORIZED_SPELLS || 8;
    var ranked = RE.rankSpellPool(pool, resistCfg, priorityMode, gearAA.focusEffects, gearAA.spellCritRank, gearAA.caster,
      gearAA.spellCritMasteryRank, gearAA.quickDamageRank, gearAA.specialization).slice();
    var topScore = ranked.length ? ranked[0].score : 0;
    var floor = topScore > 0 ? topScore * 0.25 : -Infinity;
    ranked = ranked.filter(function (r) { return r.score >= floor; });
    var ids = {}, count = 0, seenKind = {};
    ranked.forEach(function (r) {            // first pass: best spell of each kind (resist type + nuke/rain/DoT)
      if (count >= max) return;
      var sp = r.spell, kind = (sp.resistTypeId || 0) + '|' + (sp.type || '');
      if (seenKind[kind]) return;
      seenKind[kind] = true; ids[sp.id] = true; count++;
    });
    ranked.forEach(function (r) {            // second pass: highest remaining scores
      if (count >= max || ids[r.spell.id]) return;
      ids[r.spell.id] = true; count++;
    });
    var recommended = pool.filter(function (sp) { return ids[sp.id]; });
    var topDamage = pool.slice().sort(function (a, b) { return b.damage - a.damage; }).slice(0, max);
    return { pool: pool, full: full, recommended: recommended, topDamage: topDamage };
  }

  /** Everything the rotation engine needs about the caster, for a given set of equipped items. */
  function casterGearAA(classId, settings, baseline, overrides) {
    var level = settings.level, IF = global.ItemFocus, RE = global.RotationEngine;
    var gear = overrides ? aggregateGear(baseline.slots, level, overrides) : baseline.gear;
    var itemList = Object.keys(gear.items).map(function (k) { return gear.items[k]; });
    var focusEffects = IF ? IF.getEquippedFocusEffects(itemList, settings.era) : [];
    var itemManaRegen = IF ? IF.getEquippedManaRegen(itemList, settings.era, IF.ITEM_MANA_REGEN_CAP) : 0;
    var aa = baseline.aaOpts, bfx = baseline.buffFx || {};
    var cap = baseline.statCap;
    var caster = { classId: classId, level: level, dex: Math.min(cap, baseline.dex + (bfx.dex || 0)),
      int: Math.min(cap, cap + (bfx.int || 0)), wis: Math.min(cap, cap + (bfx.wis || 0)) };
    var statKey = RE.casterStatKeyForClass(classId);
    var finalStat = statKey ? cap : 0;                       // BiS gear + creation points exceed the cap for every caster
    var buffStat = statKey ? (bfx[statKey] || 0) : 0;
    var flatMana = (gear.totals.mana || 0) + (bfx.manaPool || 0);
    var maxMana = RE.computeMaxManaPool(classId, level, finalStat + buffStat, flatMana);
    return { gear: gear, focusEffects: focusEffects, itemManaRegen: itemManaRegen, buffManaRegen: bfx.manaRegen || 0,
      caster: caster, maxMana: maxMana, aa: aa };
  }

  function rotationConfig(classId, settings, baseline, ga, spells, unlimited) {
    var RE = global.RotationEngine, aa = ga.aa, level = settings.level, t = settings.target;
    var schoolCounts = {}, school = '', best = 0;
    spells.forEach(function (sp) { if (sp.specCategory) schoolCounts[sp.specCategory] = (schoolCounts[sp.specCategory] || 0) + 1; });
    Object.keys(schoolCounts).forEach(function (k) { if (schoolCounts[k] > best) { best = schoolCounts[k]; school = k; } });
    var specSkill = school ? Math.min(200, level * 5 + 5) : 0;
    var extra = (aa.mentalClarityRank || 0) + ga.itemManaRegen + ga.buffManaRegen;
    var med = settings.medMode || 'sit';
    return {
      pool: spells, offGlobalSpellId: null, fightDurationSec: settings.casterDurationSec,
      maxMana: unlimited ? 0 : ga.maxMana,
      manaRegenPerTick: extra + RE.computeBaseManaRegenPerTick(level, false),
      manaRegenPerTickSitting: extra + RE.computeBaseManaRegenPerTick(level, true),
      resist: { mode: 'statBased', casterLevel: level, casterClass: classId, mobLevel: t.level,
        mobResists: { mr: t.mr, fr: t.fr, cr: t.cr, pr: t.pr, dr: t.dr } },
      priorityMode: 'dps', manualOrder: null,
      spellCritRank: aa.spellCastingFury || 0, spellCritMasteryRank: aa.spellCastingFuryMasteryRank || 0,
      quickDamageRank: aa.quickDamageRank || 0, focusEffects: ga.focusEffects, caster: ga.caster,
      specialization: { school: school || null, skill: specSkill, masteryRank: aa.spellCastingMasteryRank || 0 },
      sitForMedTicks: med === 'sit', maxTickWaitSec: 6, mounted: med === 'mounted', gcdClicky: false, gcdClickyDelaySec: 0.2
    };
  }

  /** Collapse a cast log into the spell mix, casts per minute and the opening sequence (aggregated over several seeded runs). */
  function rotationFromRuns(runs, durationSec) {
    var agg = {}, order = [], n = runs.length, totalDmg = 0;
    var after = {}, starvedRuns = 0, starveSum = 0;
    runs.forEach(function (r) {
      var out = r.ranOutOfManaAt;
      if (out != null) { starvedRuns++; starveSum += out; }
      r.log.forEach(function (c) {
        var a = agg[c.spellName];
        if (!a) { a = agg[c.spellName] = { name: c.spellName, casts: 0, damage: 0, mana: 0 }; order.push(c.spellName); }
        a.casts++; a.damage += c.effectiveDamage; a.mana += c.manaCost; totalDmg += c.effectiveDamage;
        if (out != null && c.time >= out) {
          var x = after[c.spellName] || (after[c.spellName] = { name: c.spellName, casts: 0, damage: 0 });
          x.casts++; x.damage += c.effectiveDamage;
        }
      });
    });
    var min = durationSec / 60;
    var spells = Object.keys(agg).map(function (k) {
      var a = agg[k];
      return { name: a.name, castsPerMin: a.casts / n / min, damageShare: totalDmg > 0 ? a.damage / totalDmg : 0,
        avgDamage: a.casts ? a.damage / a.casts : 0, manaPerCast: a.casts ? a.mana / a.casts : 0 };
    }).sort(function (x, y) { return y.damageShare - x.damageShare; });
    // opening: first ten casts of the first run, consecutive repeats collapsed ("A x2")
    var opening = [], seq = runs[0].log.slice(0, 10).map(function (c) { return c.spellName; });
    seq.forEach(function (nm) {
      var last = opening[opening.length - 1];
      if (last && last.name === nm) last.count++; else opening.push({ name: nm, count: 1 });
    });
    var out = { spells: spells, opening: opening };
    if (starvedRuns) {
      var sx = starveSum / starvedRuns;
      var afterTotal = Object.keys(after).reduce(function (t, k) { return t + after[k].damage; }, 0);
      out.starvedAt = sx;
      out.afterStarve = Object.keys(after).map(function (k) {
        var a = after[k];
        return { name: a.name, castsPerMin: a.casts / starvedRuns / Math.max(1 / 60, (durationSec - sx) / 60), damageShare: afterTotal > 0 ? a.damage / afterTotal : 0 };
      }).sort(function (x, y) { return y.damageShare - x.damageShare; });
    }
    return out;
  }

  function avgRotation(cfg, seeds, seedBase) {
    var dps = 0, tot = 0, mana = 0, outAt = [], n = 0, last = null, runs = [];
    for (var i = 0; i < seeds; i++) {
      var c = Object.assign({}, cfg, { seed: (seedBase || 777) + i * 15485863 });
      var r = global.RotationEngine.simulateRotation(c);
      if (!r || r.error) continue;
      dps += r.dps; tot += r.totalDamage; mana += (r.manaRemaining || 0); n++; last = r; runs.push(r);
      if (r.ranOutOfManaAt != null) outAt.push(r.ranOutOfManaAt);
    }
    if (!n) return { dps: 0 };
    return { dps: dps / n, manaRemaining: mana / n,
      ranOutOfManaAt: outAt.length ? outAt.reduce(function (a, b) { return a + b; }, 0) / outAt.length : null,
      starvedRuns: outAt.length, runs: n, castCount: last && last.castCount,
      rotation: rotationFromRuns(runs, cfg.fightDurationSec) };
  }

  /**
   * Two numbers for a caster with this gear:
   *   peak   — unlimited mana (non-starved rotation ceiling), best of the candidate spell books
   *   fivemin — finite mana pool over the fight length (starvation included), best of the candidate spell books
   */
  function evalCaster(classId, settings, baseline, overrides, quick) {
    var level = settings.level;
    var ga = casterGearAA(classId, settings, baseline, overrides);
    var resist = { mode: 'statBased', casterLevel: level, casterClass: classId, mobLevel: settings.target.level,
      mobResists: { mr: settings.target.mr, fr: settings.target.fr, cr: settings.target.cr, pr: settings.target.pr, dr: settings.target.dr } };
    var gearAA = { focusEffects: ga.focusEffects, spellCritRank: ga.aa.spellCastingFury || 0, caster: ga.caster,
      spellCritMasteryRank: ga.aa.spellCastingFuryMasteryRank || 0, quickDamageRank: ga.aa.quickDamageRank || 0,
      specialization: { school: null, skill: 0, masteryRank: 0 } };
    var sel = chooseRotationPool(classId, level, gearAA, resist, 'dps');
    if (!sel.pool.length) return null;
    var books = [sel.recommended];
    if (sel.topDamage.map(function (x) { return x.id; }).sort().join() !== sel.recommended.map(function (x) { return x.id; }).sort().join()) books.push(sel.topDamage);
    var seeds = quick ? 1 : settings.casterSeeds;
    var peak = null, five = null;
    books.forEach(function (book, bi) {
      var rp = avgRotation(rotationConfig(classId, settings, baseline, ga, book, true), seeds, 777);
      var rf = avgRotation(rotationConfig(classId, settings, baseline, ga, book, false), seeds, 777);
      rp.book = bi; rf.book = bi;
      if (!peak || rp.dps > peak.dps) { peak = rp; peak.spells = book.map(function (x) { return x.name; }); }
      if (!five || rf.dps > five.dps) { five = rf; five.spells = book.map(function (x) { return x.name; }); }
    });
    return { peak: peak, fivemin: five, maxMana: ga.maxMana, focus: ga.focusEffects.map(function (f) { return f.name || f.itemName; }),
      itemManaRegen: ga.itemManaRegen, buffManaRegen: ga.buffManaRegen };
  }

  /** Items that could plausibly matter to a caster in Primary / Secondary / Range (focus, mana, INT/WIS, regen, haste...). */
  function casterWeaponCandidates(classId, settings) {
    var items = global.__DPS_ITEMS__ || {}, mask = CLASS_BITMASK[classId];
    var out = { Primary: [], Secondary: [], Range: [] };
    var eraOrder = (global.EraConfig && global.EraConfig.getEra(settings.era)) ? global.EraConfig.getEra(settings.era).order : 99;
    Object.keys(items).forEach(function (id) {
      var it = items[id];
      if (isGmJunk(it.id == null ? Object.assign({ id: id }, it) : it)) return;
      var slots = parseInt(it.slots, 10) || 0;
      var fits = { Primary: (slots & SLOT_PRIMARY_BIT) !== 0, Secondary: (slots & SLOT_SECONDARY_BIT) !== 0, Range: (slots & SLOT_RANGE_BIT) !== 0 };
      if (!fits.Primary && !fits.Secondary && !fits.Range) return;
      var classes = parseInt(it.classes, 10);
      if (isNaN(classes) || (classes & mask) === 0) return;
      var races = parseInt(it.races, 10);
      if (!isNaN(races) && races === 0) return;
      var rq = parseInt(it.reqlevel, 10);
      if (!isNaN(rq) && rq > settings.level) return;
      if (it.min_expansion != null && Number(it.min_expansion) > eraOrder) return;
      if (settings.includeNoDrop === false && parseInt(it.nodrop, 10) === 0) return;
      var relevant = (parseInt(it.focuseffect, 10) > 0) || (parseInt(it.mana, 10) > 0) || (parseInt(it.aint, 10) > 0) ||
        (parseInt(it.awis, 10) > 0) || (parseInt(it.worneffect, 10) > 0);
      if (!relevant) return;
      var raw = lookupItem(id);
      if (fits.Primary) out.Primary.push(raw);
      if (fits.Secondary) out.Secondary.push(raw);
      if (fits.Range) out.Range.push(raw);
    });
    return out;
  }

  /**
   * Coordinate ascent over Primary / Secondary / Range: for each slot, try every candidate with the other slots fixed,
   * keep the best by the 5-minute DPS (ties broken by peak), repeat once. `objective` = 'fivemin' | 'peak'.
   */
  function rankCasterWeapons(classId, settings, baseline, progress) {
    var cand = casterWeaponCandidates(classId, settings);
    var current = {};
    ['Primary', 'Secondary', 'Range'].forEach(function (k) { current[k] = baseline.slots[k] ? lookupItem(baseline.slots[k].id) : null; });
    // A pet class that wears the Symbol of Ancient Summoning keeps it in the Range slot (it is the pet focus item).
    var lockRange = false;
    if (settings.petFocus !== false && PET_CLASSES.indexOf(classId) >= 0) {
      var sym = petFocusFor(classId, 60, null);
      if (sym && sym.slot === 'Range') { current.Range = lookupItem(sym.id); lockRange = true; }
    }
    var base = evalCaster(classId, settings, baseline, Object.assign({}, current), true);
    if (!base) return null;
    var score = function (r) { return r.fivemin.dps + r.peak.dps * 1e-4; };
    var bestScore = score(base);
    var evaluated = 0, tried = {};
    for (var pass = 0; pass < 2; pass++) {
      var changed = false;
      ['Primary', 'Secondary', 'Range'].forEach(function (slot) {
        if (slot === 'Range' && lockRange) return;
        var bestItem = current[slot], bestHere = bestScore;
        cand[slot].forEach(function (it) {
          if (!it || (current[slot] && String(it.id) === String(current[slot].id))) return;
          // a 2H primary forbids a secondary; skip pairings the game would not allow
          if (slot === 'Secondary' && current.Primary && [1, 4, 35].indexOf(parseInt(current.Primary.itemtype, 10)) >= 0) return;
          if (isLoreItem(it) && ['Primary', 'Secondary', 'Range'].some(function (k) { return k !== slot && current[k] && String(current[k].id) === String(it.id); })) return;
          var ov = Object.assign({}, current); ov[slot] = it;
          var key = slot + ':' + it.id + '|' + ['Primary', 'Secondary', 'Range'].map(function (k) { return ov[k] ? ov[k].id : '-'; }).join(',');
          if (tried[key]) return; tried[key] = true;
          var r = evalCaster(classId, settings, baseline, ov, true);
          evaluated++;
          if (!r) return;
          var sc = score(r);
          if (sc > bestHere + 1e-9) { bestHere = sc; bestItem = it; }
        });
        if (bestItem !== current[slot]) { current[slot] = bestItem; bestScore = bestHere; changed = true; }
      });
      if (!changed) break;
    }
    var finalR = evalCaster(classId, settings, baseline, Object.assign({}, current), false);
    var presetR = evalCaster(classId, settings, baseline, Object.assign({}, (function () {
      var p = {}; ['Primary', 'Secondary', 'Range'].forEach(function (k) { p[k] = baseline.slots[k] ? lookupItem(baseline.slots[k].id) : null; }); return p; })()), false);
    function nm(it) { return it ? (it.Name || it.name) : null; }
    return { best: finalR, preset: presetR, evaluated: evaluated,
      weapons: { Primary: nm(current.Primary), Secondary: nm(current.Secondary), Range: nm(current.Range) },
      presetWeapons: { Primary: baseline.slots.Primary && baseline.slots.Primary.name, Secondary: baseline.slots.Secondary && baseline.slots.Secondary.name,
        Range: baseline.slots.Range && baseline.slots.Range.name } };
  }


  // ── Pets (PORT: runPetSimIfEnabled) ───────────────────────────────────────────────────────────────────────
  var PET_CLASSES = ['magician', 'necromancer', 'shaman', 'shadowknight', 'beastlord'];
  /**
   * A realistic raid pet-buff set: the haste/ATK/STR buffs an Enchanter, Shaman, Ranger and Druid would put on a pet, plus the
   * Beastlord's own warder buffs when the owner is a Beastlord. The search below picks the best non-conflicting subset.
   */
  var PET_RAID_BUFFS = ['speed_of_vallon', 'visions_of_grandeur', 'speed_of_brood',            // Enchanter haste
    'ferine_avatar', 'feral_avatar', 'avatar', 'focus_of_seventh', 'khura_focusing', 'spiritual_strength', 'spirit_of_bihli',  // Shaman
    'protection_of_wild',                                                                    // Ranger
    'strength_of_tunare'];                                                                   // Druid
  var PET_OWN_BUFFS = { beastlord: ['shas_ferocity', 'ferocity', 'savagery'] };
  function petBuffCandidates(classId) {
    var known = {};
    (global.Buffs && global.Buffs.BUFFS || []).forEach(function (b) { known[b.id] = true; });
    return PET_RAID_BUFFS.concat(PET_OWN_BUFFS[classId] || []).filter(function (id) { return known[id]; });
  }

  /**
   * Pet focus items (zone/pets.cpp Pet::focusItems + MakePoweredPet, applied because every pet row has petpower -1):
   * the first item in the server's list that the owner wears and whose level range includes the pet gets its bonuses.
   * Symbol of Ancient Summoning (Range slot; Necromancer, Magician, Beastlord) and Gloves of Dark Summoning (Necromancer,
   * Magician). The elemental staffs / Soltemple items need an element-matched pet and are not modeled.
   */
  var PET_FOCUS_ITEMS = [
    { id: 20508, min: 25, max: 60, slot: 'Range', lvl: 1, ac: 30, atk: 25, hpPct: 30,
      dmg: { magician: [4, 11], necromancer: [2, 8], beastlord: [1, 9] } },
    { id: 28144, min: 20, max: 60, slot: 'Hands', lvl: 1, ac: 20, atk: 20, hpPct: 15,
      dmg: { magician: [1, 3], necromancer: [1, 3] }, epicSpellId: '1936', epicMax: 1 }
  ];
  function petFocusFor(classId, petLevel, spellId) {
    var mask = CLASS_BITMASK[classId];
    for (var i = 0; i < PET_FOCUS_ITEMS.length; i++) {
      var f = PET_FOCUS_ITEMS[i];
      var item = lookupItem(f.id);
      if (!item || !f.dmg[classId]) continue;
      if ((parseInt(item.classes, 10) & mask) === 0) continue;
      if (petLevel < f.min || petLevel > f.max) continue;
      var d = f.dmg[classId];
      return { id: f.id, name: item.Name || item.name, slot: f.slot, lvl: f.lvl, ac: f.ac, atk: f.atk, hpPct: f.hpPct,
        minDmg: d[0], maxDmg: d[1] + ((f.epicSpellId && String(spellId) === f.epicSpellId) ? f.epicMax : 0) };
    }
    return null;
  }

  function petFightOptions(e, settings, buffIds, duration, seed, procBuff, classId) {
    var t = settings.target, fx = null;
    var focus = settings.petFocus === false ? null : petFocusFor(classId, e.level, e.spellId);
    var level = e.level + (focus ? focus.lvl : 0);
    var hastePct = settings.petHastePct || 0, atk = (e.atk || 0) + (focus ? focus.atk : 0), str = 0;
    if (buffIds && buffIds.length && global.Buffs) {
      fx = global.Buffs.resolveBuffEffects(buffIds, level, {}, {});
      hastePct = global.EQCombat.composeHastePercent(level, { v1: fx.hasteV1, v3: fx.hasteBard });
      atk += fx.atk || 0;
      str = fx.str || 0;
    }
    return {
      petLevel: level, petClassId: e.npcClassId,
      petMinDamage: e.minDamage + (focus ? focus.minDmg : 0), petMaxDamage: e.maxDamage + (focus ? focus.maxDmg : 0),
      petAttackDelayMs: e.attackDelayMs, petAttackCount: e.attackCount, petAc: (e.ac || 0) + (focus ? focus.ac : 0),
      petAtk: atk, petStrBonus: str, petAccuracy: e.accuracy, petDex: e.dex, petHastePct: hastePct,
      forceDualWield: true,     // pets are assumed to dual wield (the sim rolls the off-hand like the server's CheckDualWield)
      procDamage: procBuff ? procBuff.procDamage : 0, procRatePct: procBuff ? procBuff.procRatePct : 0,
      targetLevel: t.level, targetAc: t.ac, targetAvoidance: 0, targetClassId: 1,
      targetFromBehind: !!settings.fromBehind, fightDurationSec: duration, seed: seed
    };
  }

  /**
   * Best pet for the class at this level with its focus item and the best subset of the raid pet buffs (settings.petAutoBuffs).
   * Top three pets by unbuffed DPS each get buffs added one at a time while DPS keeps improving; stacking is resolved by
   * Buffs.resolveBuffEffects. Beastlord pets also get the strongest "Spirit of" proc buff.
   */
  function simBestPet(classId, settings) {
    var PS = global.PetSpells, PC = global.PetCombat;
    if (!PS || !PC || PET_CLASSES.indexOf(classId) < 0) return null;
    var pool = PS.getPetSummonPool(classId, settings.level);
    if (!pool.length) return null;
    var procBuffs = classId === 'beastlord' ? PS.getPetProcBuffPool(classId, settings.level) : [];
    var procBuff = procBuffs.length ? procBuffs[procBuffs.length - 1] : null;
    var auto = settings.petAutoBuffs !== false;
    var cands = auto ? petBuffCandidates(classId) : [];
    var SCREEN = Math.min(3000, settings.durationSec), SEED = 31337;
    function run(e, ids, dur, seed) {
      return PC.simulatePetFight(petFightOptions(e, settings, ids, dur, seed, procBuff, classId));
    }
    function dps(e, ids, dur, seed) { var r = run(e, ids, dur, seed); return r.error ? 0 : r.dps; }
    var scored = pool.map(function (e) { return { e: e, d: dps(e, [], SCREEN, SEED) }; }).sort(function (a, b) { return b.d - a.d; }).slice(0, 3);
    var best = null;
    scored.forEach(function (sc) {
      var ids = [], cur = sc.d, improved = true;
      while (auto && improved && ids.length < 12) {
        improved = false;
        var pick = null, pickD = cur;
        cands.forEach(function (c) {
          if (ids.indexOf(c) >= 0) return;
          var d = dps(sc.e, ids.concat([c]), SCREEN, SEED);
          if (d > pickD * 1.002) { pickD = d; pick = c; }
        });
        if (pick) { ids.push(pick); cur = pickD; improved = true; }
      }
      var finalRun = run(sc.e, ids, settings.durationSec, 4242);
      if (finalRun.error) return;
      if (!best || finalRun.dps > best.dps) {
        var focus = settings.petFocus === false ? null : petFocusFor(classId, sc.e.level, sc.e.spellId);
        var lvl = sc.e.level + (focus ? focus.lvl : 0);
        var fx = ids.length && global.Buffs ? global.Buffs.resolveBuffEffects(ids, lvl, {}, {}) : null;
        best = { dps: finalRun.dps, unbuffedDps: dps(sc.e, [], settings.durationSec, 4242), name: sc.e.petName, spell: sc.e.spellName,
          level: lvl, procBuff: procBuff ? procBuff.spellName : null, buffIds: ids,
          buffNames: ids.map(function (id) { var b = global.Buffs.BUFFS.filter(function (x) { return x.id === id; })[0]; return b ? b.name : id; }),
          haste: fx ? global.EQCombat.composeHastePercent(lvl, { v1: fx.hasteV1, v3: fx.hasteBard }) : (settings.petHastePct || 0),
          atk: fx ? fx.atk : 0, str: fx ? fx.str : 0, focus: focus ? focus.name : null,
          dualWield: !!finalRun.dualWieldActive, offhandShare: finalRun.dps > 0 ? (finalRun.offhandDamage / finalRun.totalDamage) : 0,
          swingsPerSec: (finalRun.mainhandSwings + finalRun.offhandSwings) / settings.durationSec };
      }
    });
    return best;
  }

  // ── Class summary assembly ────────────────────────────────────────────────────────────────────────────────
  var CLASS_LABELS = { warrior: 'Warrior', cleric: 'Cleric', paladin: 'Paladin', ranger: 'Ranger', shadowknight: 'Shadow Knight',
    druid: 'Druid', monk: 'Monk', bard: 'Bard', rogue: 'Rogue', shaman: 'Shaman', necromancer: 'Necromancer', wizard: 'Wizard',
    magician: 'Magician', enchanter: 'Enchanter', beastlord: 'Beastlord' };
  var MODE_LABELS = { normal: '', fistweave: ' (2H weave)', twweave: ' (2H weave)' };

  function setupLabel(r) {
    var base = r.primary && r.secondary ? (r.primary + ' + ' + r.secondary) : (r.primary || ('Offhand only: ' + r.secondary));
    return base + (MODE_LABELS[r.mode] || '');
  }

  /** Short table label: the spells that make up the rotation, biggest damage share first, with casts per minute. */
  function rotationLabel(rot) {
    if (!rot || !rot.spells.length) return '(no rotation)';
    return rot.spells.filter(function (x) { return x.damageShare >= 0.04; }).slice(0, 5).map(function (x) {
      return x.name + ' ' + x.castsPerMin.toFixed(1) + '/min';
    }).join(' · ');
  }

  function summarizeClass(classId, settings) {
    ensureSpellData();
    var baseline = buildBaseline(classId, settings);
    var row = { classId: classId, name: classId === 'ranger' ? 'Ranger (Melee)' : CLASS_LABELS[classId], notes: [], missingGear: baseline.missing.slice() };
    var pureCaster = PURE_CASTERS.indexOf(classId) >= 0;
    if (pureCaster) {
      row.role = 'caster';
      var r = rankCasterWeapons(classId, settings, baseline);
      if (r) {
        row.player = {
          kind: 'caster', peak: r.best.peak.dps, fivemin: r.best.fivemin.dps,
          gearLabel: ['Primary', 'Secondary', 'Range'].map(function (k) { return r.weapons[k] ? (k + ': ' + r.weapons[k]) : null; }).filter(Boolean).join(' | '),
          setupLabel: rotationLabel(r.best.fivemin.rotation),
          weapons: r.weapons, presetWeapons: r.presetWeapons, presetPeak: r.preset.peak.dps, presetFivemin: r.preset.fivemin.dps,
          maxMana: r.best.maxMana, ranOutOfManaAt: r.best.fivemin.ranOutOfManaAt, starvedRuns: r.best.fivemin.starvedRuns,
          runs: r.best.fivemin.runs, peakSpells: r.best.peak.spells, fiveSpells: r.best.fivemin.spells, focus: r.best.focus,
          rotation: r.best.fivemin.rotation, peakRotation: r.best.peak.rotation,
          itemManaRegen: r.best.itemManaRegen, buffManaRegen: r.best.buffManaRegen, evaluated: r.evaluated
        };
      } else {
        row.player = { kind: 'caster', peak: 0, fivemin: 0, setupLabel: '(no damage spells)' };
        row.notes.push('No direct-damage or DoT spells found for this class.');
      }
    } else {
      row.role = ['paladin', 'shadowknight', 'ranger', 'beastlord', 'bard'].indexOf(classId) >= 0 ? 'hybrid' : 'melee';
      var pool = buildCandidatePool(classId, settings);
      var m = rankMeleeWeapons(classId, settings, baseline, pool);
      var top = m.results.slice(0, settings.topN);
      var bestStd = m.results.filter(function (x) { return x.mode === 'normal'; })[0];
      var player = { kind: 'melee', peak: top.length ? top[0].dps : 0, fivemin: top.length ? top[0].dps : 0,
        setups: top.map(function (x) { return { label: setupLabel(x), dps: x.dps, tps: x.tps, mode: x.mode, primary: x.primary, secondary: x.secondary,
          mainhandDps: x.mainhandDps, offhandDps: x.offhandDps }; }),
        candidates: m.candidates };
      player.setupLabel = top.length ? setupLabel(top[0]) : '(none)';
      if (bestStd && top.length && top[0].mode !== 'normal') {
        player.standard = { label: setupLabel(bestStd), dps: bestStd.dps };
      }
      row.player = player;
      if (row.role === 'hybrid') row.notes.push('Spell damage (nukes/DoTs/songs) is not included for hybrid classes.');
    }
    var pet = settings.includePets === false ? null : simBestPet(classId, settings);
    if (pet) row.pet = pet;
    var petDps = pet ? pet.dps : 0;
    row.totalPeak = (row.player.peak || 0) + petDps;
    row.totalFivemin = (row.player.fivemin || 0) + petDps;
    return row;
  }

  /** Separate row for a Ranger who shoots: best bow + arrow, optionally measured inside a Trueshot window. */
  function summarizeRangerBow(settings) {
    ensureSpellData();
    var baseline = buildBaseline('ranger', settings);
    var row = { classId: 'ranger_bow', name: 'Ranger (Bow)', role: 'hybrid', notes: [], missingGear: [] };
    var rg = rankRangedWeapons('ranger', settings, baseline);
    if (!rg.results.length) {
      row.player = { kind: 'ranged', peak: 0, fivemin: 0, setupLabel: '(no usable bow)' };
      row.totalPeak = row.totalFivemin = 0;
      return row;
    }
    var top = rg.results[0];
    var ts = !!rg.trueshot;
    row.player = { kind: 'ranged', peak: ts ? top.trueshotDps : top.dps, fivemin: top.dps,
      setupLabel: top.bow + ' + ' + top.arrow + (ts ? ' (Trueshot)' : ''),
      trueshot: ts, sustained: top.sustained, trueshotDps: top.trueshotDps, bows: rg.bows, arrows: rg.arrows,
      setups: rg.results.slice(0, settings.topN).map(function (x) {
        return { label: x.bow + ' + ' + x.arrow, dps: x.dps, sustained: x.sustained, trueshotDps: x.trueshotDps };
      }) };
    row.notes.push(ts
      ? 'Trueshot lasts 2 minutes. Peak is the DPS inside that 2-minute window; the 5-minute figure averages 2 minutes of Trueshot with 3 minutes of normal archery.'
      : 'Trueshot is off; tick "Enable Trueshot for rangers" to include its 2-minute window.');
    row.totalPeak = row.player.peak; row.totalFivemin = row.player.fivemin;
    return row;
  }

  /** Runs every class. onProgress(classId, index, total) is called before each class; async so a UI can repaint. */
  function runSummary(settings, onProgress, classIds) {
    settings = settings || defaultSettings();
    var ids = (classIds || CLASS_IDS).reduce(function (acc, id) { acc.push(id); if (id === 'ranger' && acc.indexOf('ranger_bow') < 0 && !classIds) acc.push('ranger_bow'); return acc; }, []);
    if (classIds && classIds.indexOf('ranger') >= 0 && ids.indexOf('ranger_bow') < 0) ids.push('ranger_bow');
    var rows = [];
    var chain = Promise.resolve();
    ids.forEach(function (cid, idx) {
      chain = chain.then(function () {
        if (onProgress) onProgress(cid, idx, ids.length);
        return new Promise(function (resolve) {
          setTimeout(function () {
            var row;
            try {
              row = cid === 'ranger_bow' ? summarizeRangerBow(settings) : summarizeClass(cid, settings);
            }
            catch (e) { row = { classId: cid, name: CLASS_LABELS[cid], error: String(e && e.message || e), notes: [], player: { peak: 0, fivemin: 0 }, totalPeak: 0, totalFivemin: 0 }; }
            rows.push(row);
            resolve();
          }, 0);
        });
      });
    });
    return chain.then(function () { return rows; });
  }

  global.ClassSummary = {
    ensureSpellData: ensureSpellData,
    CLASS_IDS: CLASS_IDS, CLASSES: CLASSES, CLASS_BITMASK: CLASS_BITMASK, PURE_CASTERS: PURE_CASTERS,
    defaultSettings: defaultSettings, buildBaseline: buildBaseline, rankMeleeWeapons: rankMeleeWeapons, rankRangedWeapons: rankRangedWeapons, simRanged: simRanged, summarizeRangerBow: summarizeRangerBow, summarizeClass: summarizeClass, runSummary: runSummary, simBestPet: simBestPet, CLASS_LABELS: CLASS_LABELS, evalCaster: evalCaster, rankCasterWeapons: rankCasterWeapons, casterWeaponCandidates: casterWeaponCandidates, simMelee: simMelee, meleeContext: meleeContext, buildCandidatePool: buildCandidatePool,
    normalizeWeapon: normalizeWeapon, toWeaponOpt: toWeaponOpt, lookupItem: lookupItem, presetSlots: presetSlots,
    statCapForLevel: statCapForLevel, applySkillModPercent: applySkillModPercent, skillKeyForCap: skillKeyForCap,
    SPECIAL_TYPE_SKILL_KEY: SPECIAL_TYPE_SKILL_KEY, OFFHAND_BLOCKED_TYPES: OFFHAND_BLOCKED_TYPES,
    MANAGER_SLOT_KEYS: MANAGER_SLOT_KEYS, _internal: { weaponSkillModFromRaw: weaponSkillModFromRaw, decorateProc: decorateProc }
  };
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : this));
