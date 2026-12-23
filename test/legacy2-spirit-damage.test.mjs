import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import Ruleset from "../module/systems/ruleset.mjs";
import { applyNumericResistances, isSpiritDamageType, scaleTypedDamage } from "../module/systems/legacy2-resistances.mjs";
import { absorbShieldDamage } from "../module/systems/legacy2-shield.mjs";

let version = "2.0";
let spiritDisabled = false;
let cancel = false;
const messages = [];
globalThis.game = { settings: { get: (_scope, key) => key === "disableSpiritAndTrauma" ? spiritDisabled : version } };
globalThis.CONFIG = { DND5E: {
  damageTypes: { slashing: { isPhysical: true }, psychic: {}, soul: {}, fire: {} },
  healingTypes: { healing: {}, temphp: {}, maximum: {} }
} };
globalThis.foundry = { utils: { deepClone: structuredClone } };
globalThis.Hooks = { on() {}, call: hook => !(cancel && hook === "dnd5e.preApplyDamage"), callAll() {} };
globalThis.ChatMessage = { create: async data => messages.push(data), getSpeaker: () => ({}) };
globalThis.ui = { notifications: { info() {}, warn() {} } };
Number.isNumeric ??= value => typeof value === "number" && Number.isFinite(value);
Math.clamp ??= (value, min, max) => Math.min(max, Math.max(min, value));

const { applyDamageToActor } = await import("../module/applications/actor/jj/damage-application.mjs");
const source = readFileSync(new URL("../module/documents/actor/actor.mjs", import.meta.url), "utf8");
const methods = source.slice(source.indexOf("  async applyDamage(damages, options={})"), source.indexOf("  async applyTempHP("));
const NativeActor = new Function("Ruleset", "applyNumericResistances", "absorbShieldDamage", "simplifyBonus",
  `return class { getRollData(){return {}} ${methods} }`)(Ruleset, applyNumericResistances, absorbShieldDamage, Number);

function actor(type = "character", flags = {}) {
  const a = new NativeActor();
  a.type = type;
  a.name = "Alvo";
  a.system = { legacy2: { espirito: { value: 40, max: 50, maxSemTrauma: 50 }, trauma: { value: 0 }, wounds: { value: 3 } },
    armorPoints: { value: 2 }, traits: {},
    attributes: { hp: { value: 100, max: 120, temp: 5, tempmax: 0, damage: 20 } },
    _source: { attributes: { hp: { tempmax: 0 } } } };
  a.getFlag = (scope, key) => flags[key];
  a.updates = [];
  a.update = async updates => {
    a.updates.push(updates);
    for (const [path, value] of Object.entries(updates)) {
      if (path.startsWith("flags.jujutsu-system.-=")) delete flags[path.split("-=")[1]];
      else {
        const parts = path.split("."), key = parts.pop();
        parts.reduce((obj, part) => obj[part] ??= {}, a)[key] = value;
      }
    }
    return a;
  };
  return a;
}

for (const route of ["native", "custom"]) for (const type of ["character", "npc"]) {
  const apply = (a, damages, options = {}) => route === "native" ? a.applyDamage(damages, options)
    : applyDamageToActor(a, damages.reduce((sum, damage) => sum + damage.value, 0),
      { damages, damageTypes: damages.map(damage => damage.type), ...options });

  test(`${route}/${type}: disabling Spirit uses normal HP defenses unless the part is marked for Wounds`, async () => {
    spiritDisabled = true;
    try {
      for (const damageType of ["psychic", "soul"]) {
        const target = actor(type);
        target.system.legacy2.resistances = { [damageType]: { value: 3 } };
        await apply(target, [{ type: damageType, value: 15, applyToTrauma: true }]);
        assert.equal(target.system.attributes.hp.value, 97);
        assert.equal(target.system.attributes.hp.temp, 0);
        assert.equal(target.system.armorPoints.value, 0);
        assert.equal(target.system.legacy2.espirito.value, 40);
        assert.equal(target.system.legacy2.trauma.value, 0);
        assert.equal(target.system.legacy2.wounds.value, 3);

        const wounded = actor(type, { reducaoDano: { valor: 2 } });
        wounded.system.legacy2.resistances = target.system.legacy2.resistances;
        await apply(wounded, [{ type: damageType, value: 15, applyToWounds: true }]);
        assert.equal(wounded.system.legacy2.wounds.value, 13);
        assert.equal(wounded.system.attributes.hp.value, 100);
        assert.equal(wounded.system.attributes.hp.temp, 5);
        assert.equal(wounded.system.armorPoints.value, 2);
        assert.equal(wounded.system.legacy2.espirito.value, 40);
        assert.equal(wounded.system.legacy2.trauma.value, 0);
      }
    } finally { spiritDisabled = false; }
  });

  test(`${route}/${type}: only marked psychic and soul increase Wounds up to their cap`, async () => {
    spiritDisabled = true;
    try {
      const target = actor(type);
      target.system.legacy2.wounds.value = 238;
      await apply(target, [
        { type: "soul", value: 17, applyToWounds: true },
        { type: "soul", value: 6 },
        { type: "slashing", value: 6, applyToWounds: true }
      ]);
      assert.equal(target.system.legacy2.wounds.value, 240);
      assert.equal(target.system.attributes.hp.value, 97);
      assert.equal(target.system.legacy2.espirito.value, 40);
    } finally { spiritDisabled = false; }
  });

  test(`${route}/${type}: checked psychic and soul damage add Trauma and preserve Spirit and HP`, async () => {
    for (const damageType of ["psychic", "soul"]) {
      const a = actor(type);
      a.system.legacy2.trauma.value = 5;
      a.system.legacy2.resistances = { [damageType]: { value: 3 } };
      await apply(a, [{ type: damageType, value: 12, applyToTrauma: true }]);
      assert.equal(a.system.legacy2.trauma.value, 14);
      assert.equal(a.system.legacy2.espirito.value, 40);
      assert.equal(a.system.attributes.hp.value, 100);
      assert.equal(a.system.armorPoints.value, 2);
      assert(a.updates.every(update => !("system.legacy2.espirito.value" in update)));
    }
  });

  test(`${route}/${type}: psychic and soul damage lower only Spirit, bypassing shield and temporary HP`, async () => {
    version = "2.0";
    for (const damageType of ["psychic", "soul"]) {
      const a = actor(type);
      await apply(a, [{ type: damageType, value: 12 }]);
      assert.equal(a.system.legacy2.espirito.value, 28);
      assert.equal(a.system.attributes.hp.value, 100);
      assert.equal(a.system.attributes.hp.temp, 5);
      assert.equal(a.system.armorPoints.value, 2);
      assert.equal(a.system.legacy2.wounds.value, 3);
      assert(a.updates.every(update => !("system.attributes.hp.value" in update)));
    }
  });

  test(`${route}/${type}: mixed attacks route each damage part to its own resource`, async () => {
    const a = actor(type);
    await apply(a, [{ type: "slashing", value: 30 }, { type: "psychic", value: 10 }, { type: "soul", value: 6 }]);
    assert.equal(a.system.legacy2.espirito.value, 24);
    assert.equal(a.system.attributes.hp.value, 79);
    assert.equal(a.system.attributes.hp.temp, 0);
    assert.equal(a.system.armorPoints.value, 0);
  });

  test(`${route}/${type}: depleted Spirit never overflows into HP or physical defenses`, async () => {
    const a = actor(type);
    a.system.legacy2.espirito.value = 3;
    await apply(a, [{ type: "psychic", value: 12 }]);
    await apply(a, [{ type: "soul", value: 12 }]);
    assert.equal(a.system.legacy2.espirito.value, 0);
    assert.equal(a.system.attributes.hp.value, 100);
    assert.equal(a.system.attributes.hp.temp, 5);
    assert.equal(a.system.armorPoints.value, 2);
  });

  test(`${route}/${type}: resistance and immunity apply before Spirit loss`, async () => {
    const a = actor(type);
    a.system.legacy2.resistances = { psychic: { value: 3 }, soul: { immune: true } };
    await apply(a, [{ type: "psychic", value: 8 }, { type: "soul", value: 99 }]);
    assert.equal(a.system.legacy2.espirito.value, 35);
    assert.equal(a.system.attributes.hp.value, 100);
    assert.equal(a.system.armorPoints.value, 2);
  });

  test(`${route}/${type}: shared pending reduction protects both pools once before physical defenses`, async () => {
    const flags = { explosaoDefensivaPendente: { reducao: 4 }, reducaoDano: { valor: 2 } };
    const a = actor(type, flags);
    await apply(a, [{ type: "slashing", value: 12 }, { type: "psychic", value: 8 }, { type: "soul", value: 4 }]);
    assert.equal(a.system.legacy2.espirito.value, 31);
    assert.equal(a.system.attributes.hp.value, 100);
    assert.equal(a.system.attributes.hp.temp, 0);
    assert.equal(a.system.armorPoints.value, 0);
    assert.deepEqual(flags, {});
  });

  test(`${route}/${type}: the 1.0 rules keep psychic and soul damage on HP`, async () => {
    version = "1.0";
    try {
      const a = actor(type);
      a.system.armorPoints.value = 0;
      a.system.attributes.hp.temp = 0;
      await apply(a, [{ type: "psychic", value: 7 }, { type: "soul", value: 5 }]);
      assert.equal(a.system.attributes.hp.value, 88);
      assert.equal(a.system.legacy2.espirito.value, 40);
    } finally { version = "2.0"; }
  });
}

test("the same hit can route the same damage type to Spirit and Trauma, with no overflow from full Trauma", async () => {
  for (const route of ["native", "custom"]) {
    const a = actor("npc", { reducaoDano: { valor: 6 } });
    a.system.legacy2.trauma.value = 97;
    a.system.legacy2.espirito.max = 2;
    a.system.legacy2.espirito.value = 2;
    const damages = [
      { type: "psychic", value: 12, applyToTrauma: true },
      { type: "psychic", value: 6 },
      { type: "slashing", value: 6, applyToTrauma: true }
    ];
    if (route === "native") await a.applyDamage(damages);
    else await applyDamageToActor(a, 24, { damages });
    assert.equal(a.system.legacy2.trauma.value, 100);
    assert.equal(a.system.legacy2.espirito.value, 0);
    assert.equal(a.system.attributes.hp.value, 100);
    assert.equal(a.system.attributes.hp.temp, 4);
    assert.equal(a.system.armorPoints.value, 0);
  }
});

test("chat aggregation and Fulgor keep two destinations for the same damage type", async () => {
  class OperatorTerm { constructor({ operator }) { this.operator = operator; } }
  const numericTerm = (total, flavor) => ({ total, flavor, options: {}, toJSON: () => ({ total, flavor, options: {} }) });
  foundry.dice = { terms: { OperatorTerm, RollTerm: { fromData: term => term } } };
  CONFIG.Dice = { DamageRoll: { fromTerms: (terms, options) => ({
    options, total: terms.reduce((sum, term) => sum + (term.total ?? 0), 0)
  }) } };
  const { default: aggregate } = await import("../module/dice/aggregate-damage-rolls.mjs");
  try {
    const rolls = [
      { options: { type: "soul", applyToTrauma: true, applyToWounds: true },
        terms: [numericTerm(8), new OperatorTerm({ operator: "+" }), numericTerm(2, "fire")] },
      { options: { type: "soul" }, terms: [numericTerm(4)] }
    ];
    const parts = aggregate(rolls, { respectProperties: true }).map(roll => ({
      type: roll.options.type, value: roll.total, applyToTrauma: roll.options.applyToTrauma,
      applyToWounds: roll.options.applyToWounds
    }));
    const damages = scaleTypedDamage(parts, 2.5);
    assert.deepEqual(damages, [
      { type: "soul", value: 20, applyToTrauma: true, applyToWounds: true },
      { type: "fire", value: 5, applyToTrauma: undefined, applyToWounds: undefined },
      { type: "soul", value: 10, applyToTrauma: undefined, applyToWounds: undefined }
    ]);
    const a = actor();
    // The single resistance of 6 is distributed across both parcels of soul damage.
    a.system.legacy2.resistances = { soul: { value: 6 } };
    await applyDamageToActor(a, 35, { damages });
    assert.equal(a.system.legacy2.trauma.value, 16);
    assert.equal(a.system.legacy2.espirito.value, 32);
    assert.equal(a.system.attributes.hp.temp, 4);
    spiritDisabled = true;
    const b = actor();
    b.system.legacy2.resistances = { soul: { value: 6 } };
    await applyDamageToActor(b, 35, { damages });
    assert.equal(b.system.legacy2.wounds.value, 19);
    assert.equal(b.system.legacy2.trauma.value, 0);
    assert.equal(b.system.legacy2.espirito.value, 40);
    assert.equal(b.system.attributes.hp.value, 96);
  } finally {
    spiritDisabled = false;
    delete foundry.dice;
    delete CONFIG.Dice;
  }
});

test("damage cards only label the direct destination active in the current ruleset", async () => {
  const source = readFileSync(new URL("../module/data/chat-message/damage-message-data.mjs", import.meta.url), "utf8");
  const methods = source.slice(source.indexOf("  _displayRolls()"), source.lastIndexOf("}"));
  const DamageCard = new Function("Ruleset", "isSpiritDamageType", "dnd5e", "combatBreakdown",
    `return class { ${methods} }`)(Ruleset, isSpiritDamageType, { settings: { allowPlayerDamageTray: false } },
    (_, label) => ({ label }));
  const card = new DamageCard();
  card._getDamageProperties = () => [];
  let reads = 0;
  card.parent = {
    rolls: [{ formula: "8", total: 8, get options() {
      reads++;
      return { type: "soul", applyToTrauma: true, applyToWounds: true };
    } }],
    isContentVisible: true,
    getAssociatedActivity: () => null,
    getAssociatedItem: () => null
  };
  game.user = { isGM: true };
  game.i18n = { format: key => key };
  try {
    assert.equal((await card._prepareContext({})).total, 8);
    assert.equal((await card._prepareContext({ combatCard: true })).total, 8);
    assert.equal(reads, 0);
    const label = () => card.damagePresentation(true).components[0].label;
    assert.equal(label(), "JUJUTSU.Damage.TraumaDestination");
    spiritDisabled = true;
    assert.equal(label(), "JUJUTSU.Damage.WoundsDestination");
    version = "1.0";
    assert.equal(label(), "Dano");
    spiritDisabled = false;
    assert.equal(label(), "Dano");
  } finally {
    version = "2.0";
    spiritDisabled = false;
    delete game.user;
    delete game.i18n;
  }
});

test("native multipliers and healing retain separate Spirit and HP deltas", async () => {
  const a = actor();
  await a.applyDamage([{ type: "psychic", value: 9 }], { multiplier: 0.5 });
  assert.equal(a.system.legacy2.espirito.value, 36);
  await a.applyDamage([{ type: "psychic", value: 10 }, { type: "healing", value: 5 }]);
  assert.equal(a.system.legacy2.espirito.value, 26);
  assert.equal(a.system.attributes.hp.value, 105);
  assert.equal(a.system.attributes.hp.temp, 5);
  assert.equal(a.system.armorPoints.value, 2);
});

test("native cancellation changes neither pool nor pending defense", async () => {
  const flags = { reducaoDano: { valor: 2 } };
  const a = actor("npc", flags);
  cancel = true;
  try { await a.applyDamage([{ type: "soul", value: 10 }]); }
  finally { cancel = false; }
  assert.equal(a.updates.length, 0);
  assert.equal(a.system.legacy2.espirito.value, 40);
  assert.equal(flags.reducaoDano.valor, 2);
});

test("a custom single-type card routes to Spirit even without a per-part breakdown", async () => {
  const a = actor("npc");
  await applyDamageToActor(a, 7, { damageTypes: ["psychic"] });
  assert.equal(a.system.legacy2.espirito.value, 33);
  assert.equal(a.system.attributes.hp.value, 100);
  assert.equal(a.system.armorPoints.value, 2);
  assert(messages.at(-1).content.includes("Espírito"));
});

test("fully resisted Spirit damage preserves the pending reduction in both routes", async () => {
  for (const native of [true, false]) {
    const flags = { explosaoDefensivaPendente: { reducao: 8 } };
    const a = actor("character", flags);
    a.system.legacy2.resistances = { soul: { immune: true } };
    if (native) await a.applyDamage([{ type: "soul", value: 10 }]);
    else await applyDamageToActor(a, 10, { damageTypes: ["soul"] });
    assert.equal(a.system.legacy2.espirito.value, 40);
    assert.equal(a.system.attributes.hp.value, 100);
    assert.equal(flags.explosaoDefensivaPendente.reducao, 8);
  }
});

test("untyped token damage and direct HP costs keep their existing target", async () => {
  const a = actor();
  await a.applyDamage(12);
  assert.equal(a.system.attributes.hp.value, 97);
  assert.equal(a.system.legacy2.espirito.value, 40);
  await applyDamageToActor(a, 7, { diretoNaVida: true });
  assert.equal(a.system.attributes.hp.value, 90);
  assert.equal(a.system.legacy2.espirito.value, 40);
});
