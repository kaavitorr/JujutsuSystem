import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import Ruleset from "../module/systems/ruleset.mjs";
import { buildLegacy2Context } from "../module/applications/actor/jj/legacy2-sheet.mjs";
import { buildNpc2Context } from "../module/applications/actor/jj/legacy2-npc-sheet.mjs";

let version = "2.0";
globalThis.game = { settings: { get: (_, key) => key === "regraSalvaguarda" ? false : version } };
const keys = ["str", "dex", "con", "int", "wis", "cha"];
const config = { abilities: Object.fromEntries(keys.map(key => [key, { label: key, abbreviation: key }])) };
globalThis.CONFIG = { JUJUTSU: {}, DND5E: config };
const helper = await import("../module/systems/legacy2-technique-dc.mjs").catch(e => {
  if (e.code === "ERR_MODULE_NOT_FOUND") return {}; throw e;
});
function fixture(type = "character") {
  const style = { atributoPrincipal: ["int", "wis"], energiaBase: 10, vidaBase: 5 };
  const actor = { type, items: [], itemTypes: { class: [{ name: "Estilo", getFlag: () => style }] },
    getFlag() {}, system: { abilities: Object.fromEntries(keys.map(key => [key, { value: key === "int" ? 7 : 3, mod: -4, dc: 99, attack: { value: 2 } }])),
      legacy2: { principalEscolhido: "int", nd: 5 }, details: { level: 5 }, attributes: {
        hp: { value: 40, max: 40 }, spellcasting: "con", prof: 20, movement: {} }, energy: {} } };
  return actor;
}
test("the player's technique DC uses the selected principal and Constitution scores", () => {
  const actor = fixture();
  assert.equal(buildLegacy2Context(actor, config, Ruleset).techniqueDC?.value, 15);
  actor.system.legacy2.principalEscolhido = "wis";actor.system.abilities.wis.value = 11;
  actor.system.abilities.con.value = 4;
  const data = buildLegacy2Context(actor, config, Ruleset).techniqueDC;
  assert.equal(data.value, 17);assert.equal(data.ability, "wis");
  assert.equal(data.tooltip, "10 + ⌊(wis (11) + con (4)) ÷ 2⌋ = 17");
});
test("the NPC's technique DC uses its archetype principal and refreshes after profile/attribute changes", () => {
  const actor = fixture("npc");actor.system.abilities.dex.value = 8;
  const archetype = { type: "archetype", id: "arch", name: "Ágil", system: { pesos: { str: 1, dex: 5, con: 2, int: 2, wis: 1, cha: 1 } } };
  actor.items.push(archetype);
  assert.equal(buildNpc2Context(actor, config, Ruleset).techniqueDC?.value, 15);
  archetype.system.pesos = { str: 1, dex: 1, con: 2, int: 1, wis: 2, cha: 5 };actor.system.abilities.cha.value = 9;
  const data = buildNpc2Context(actor, config, Ruleset).techniqueDC;
  assert.equal(data.value, 16);assert.equal(data.ability, "cha");
});

const saveBody = readFileSync(new URL("../module/data/activity/save-data.mjs", import.meta.url), "utf8")
  .match(/prepareFinalData\(rollData\) \{([\s\S]*?)\n  \}/)[1];
class Base { prepareFinalData() {} }
const Save = new Function("Base", "Ruleset", "techniqueDifficulty", "simplifyBonus", "CONFIG", "_loc",
  `return class extends Base {prepareFinalData(rollData){${saveBody}}}`)(Base, Ruleset,
  (...args) => helper.techniqueDifficulty?.(...args), value => Number(value) || 0, CONFIG, (_, data) => String(data.dc));
function save(actor, calculation, formula = "", bonus = "") {
  return Object.assign(new Save(), { actor, ability: "con", labels: {},
    save: { dc: { calculation, formula, bonus } }, getRollData: () => ({}), prepareDamageLabel() {} });
}
test("automatic saves use the rounded-down technique DC on both sheets, including bonuses", () => {
  for (const type of ["character", "npc"]) {
    const actor = fixture(type);
    if (type === "npc")actor.items.push({ type: "archetype", system: { pesos: { int: 12 } } });
    actor.system.abilities.con.value = 4;
    const automatic = save(actor, "spellcasting", "", "2");automatic.prepareFinalData();
    assert.equal(automatic.save.dc.value, 17);
    assert.equal(automatic.labels.save, "17");
    const noFormula = save(actor, "");noFormula.prepareFinalData();assert.equal(noFormula.save.dc.value, 15);
    const fractionalBonus = save(actor, "initial", "", "1.25");fractionalBonus.prepareFinalData();
    assert.equal(fractionalBonus.save.dc.value, 16);
  }
});
test("explicit custom DCs and the native 1.0 calculation remain available", () => {
  const custom = save(fixture(), "", "27", "2");custom.prepareFinalData();assert.equal(custom.save.dc.value, 29);
  const explicit = save(fixture(), "", "17.5");explicit.prepareFinalData();assert.equal(explicit.save.dc.value, 17.5);
  const vehicle = save(fixture("vehicle"), "spellcasting");vehicle.prepareFinalData();assert.equal(vehicle.save.dc.value, 99);
  version = "1.0";
  try { const native = save(fixture(), "spellcasting");native.prepareFinalData();assert.equal(native.save.dc.value, 99); }
  finally { version = "2.0"; }
});
test("the actor's prepared spell DC agrees with the technique metric", () => {
  const body = readFileSync(new URL("../module/data/actor/templates/attributes.mjs", import.meta.url), "utf8")
    .match(/static prepareSpellcastingAbility\(\) \{([\s\S]*?)\n  \}/)[1];
  const prepare = new Function("Ruleset", "techniqueDifficulty", "CONFIG", `return function(){${body}}`)(
    Ruleset, (...args) => helper.techniqueDifficulty?.(...args), CONFIG);
  const actor = fixture();actor.system.parent = actor;
  actor.system.abilities.con.value = 4;
  prepare.call(actor.system);assert.equal(actor.system.attributes.spell.dc, 15);
});

test("class spellcasting cards use the same technique DC in 2.0", () => {
  const body = readFileSync(new URL("../module/data/item/fields/spellcasting-field.mjs", import.meta.url), "utf8")
    .match(/static prepareData\(rollData\) \{([\s\S]*?)\n  \}/)[1];
  const prepare = new Function("Ruleset", "techniqueDifficulty", "simplifyBonus", "CONFIG",
    `return function(rollData){${body}}`)(Ruleset, helper.techniqueDifficulty, () => 0, {
    DND5E: { spellProgression: {}, spellcasting: {} }
  });
  const actor = fixture();
  actor.system.abilities.con.value = 4;
  const item = { parent: { actor }, spellcasting: { ability: "wis", preparation: {} } };
  prepare.call(item, {});
  assert.equal(item.spellcasting.save, 15);
  version = "1.0";
  try { prepare.call(item, {}); assert.equal(item.spellcasting.save, 99); }
  finally { version = "2.0"; }
});

test("summons configured to match saving throws use the summoner's automatic DC", async () => {
  const body = readFileSync(new URL("../module/documents/activity/summon.mjs", import.meta.url), "utf8")
    .match(/async getChanges\(actor, profile, options\) \{([\s\S]*?)\n  \}/)[1];
  class MockEffect {
    constructor(data) { this.data = data; }
    toObject() { return this.data; }
  }
  const prepare = new Function("Ruleset", "techniqueDifficulty", "CONFIG", "staticID", "ActiveEffect", "_loc",
    `return async function(actor, profile, options) {${body}}`)(Ruleset, helper.techniqueDifficulty,
    { Dice: { BasicRoll: { replaceFormulaData: () => "" } } }, key => key, MockEffect, key => key);
  const summoner = fixture();
  summoner.system.abilities.con.value = 4;
  const summon = { getRollData: () => ({}), items: [{
    id: "técnica", hasSave: true, effects: [], system: { activities: { size: 1 } }
  }] };
  const activity = {
    actor: summoner, ability: "int", item: {}, match: { saves: true }, bonuses: {},
    creatureSizes: new Set(), creatureTypes: new Set(), getApplicableEffects: () => [],
    getRollData: () => ({ abilities: { int: { dc: 99 } }, attributes: { spell: { dc: 9 } } })
  };
  const getDC = async () => {
    const { actorUpdates } = await prepare.call(activity, summon, {}, {});
    return actorUpdates.items[0].effects[0].system.changes[0].value;
  };
  assert.equal(await getDC(), 15);
  activity.flat = { save: 21 };
  assert.equal(await getDC(), 21);
  delete activity.flat;
  version = "1.0";
  try { assert.equal(await getDC(), 99); }
  finally { version = "2.0"; }
});
