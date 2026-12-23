import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { legacy2ShortRestRecovery } from "../module/systems/legacy2-resources.mjs";
import { handSealsRestUpdates } from "../module/systems/legacy2-hand-seals.mjs";
import { domainRestUpdates } from "../module/systems/legacy2-domain.mjs";

const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const pt = JSON.parse(read("lang/pt-br.json")).JUJUTSU.ShortRest;
const source = read("module/documents/actor/actor.mjs");
const methods = source.slice(source.indexOf("  async initiateRest("), source.indexOf("  createRestFlavor("));
const recovery = source.slice(source.indexOf("  _getRestHitDiceRecovery("), source.indexOf("  /*  Property Attribution"));
const getProperty = (obj, path) => path.split(".").reduce((v, k) => v?.[k], obj);

function fixture(version = "2.0") {
  const rules = { isV2: () => version === "2.0" };
  const env = {
    Ruleset: rules, legacy2ShortRestRecovery, handSealsRestUpdates, domainRestUpdates,
    CONFIG: { DND5E: { restTypes: { short: { duration: { normal: 60 }, dialogClass: {} } } } },
    game: { user: { isGM: true }, settings: { get: () => "normal" }, i18n: { lang: "pt-BR" } },
    foundry: { utils: { getProperty, mergeObject: Object.assign, getType: v => typeof v } },
    Hooks: { call() {}, callAll() {} }, preparePeculiarityRest() {},
    ChatMessage: { getSpeaker() {}, applyMode() {}, create: data => data },
    ActivationsField: { getActivations() {} }, ActorDeltasField: { getDeltas() {} },
    rollModeAtual() {}, formatNumber: String,
    _loc: (key, values) => (key === "JUJUTSU.ShortRest.Result" ? pt.Result : key)
      .replace(/{(\w+)}/g, (_, k) => values[k])
  };
  const Actor = new Function(...Object.keys(env),
    'return class {\n' + methods.replace("config.type.capitalize()", '"Short"') + '\n' + recovery + '\n}')( ...Object.values(env) );
  return Object.assign(new Actor(), {
    type: "character", name: "Teste", items: [],
    system: {
      attributes: { hp: { value: 5, max: 100, effectiveMax: 85 }, hd: { value: 4 } },
      energy: { max: 119, total: 30, generated: 4 }, energyDice: { value: 3, denomination: "d6" },
      legacy2: { wounds: { value: 30 } }
    },
    clone() { return { system: structuredClone(this.system) }; },
    createRestFlavor(config) { return config.duration; },
    performBulkUpdate(updates) { this.updates = updates.actor; },
    autoSpendHitDice() { this.system.attributes.hd.value--; },
    autoSpendEnergyDice() { this.system.energyDice.value--; }
  });
}

test("2.0 dialog shows recovery without offering dice, including for groups", async () => {
  const code = read("module/applications/actor/rest/short-rest-dialog.mjs")
    .replace(/^import .*$/gm, "").replace("export default class", "return class");
  class Base {
    async _prepareFields(context) { context.fields.push("newDay"); }
    async _prepareContext() {
      const context = { fields: [], isGroup: this.actor.type === "group" };
      await this._prepareFields(context);
      return context;
    }
  }
  const Dialog = new Function("BaseRestDialog", "Ruleset", "legacy2ShortRestRecovery", "foundry", code)(
    Base, { isV2: () => true }, legacy2ShortRestRecovery, { data: { fields: {} } }
  );
  const dialog = new Dialog();
  dialog.actor = fixture();
  const preview = await dialog._prepareContext();
  assert.deepEqual(preview.recovery, { life: 85, lifeRecovered: 80, energy: 41, energyRecovered: 11 });
  dialog.actor = { type: "group", system: {} };
  const group = await dialog._prepareContext();
  assert.equal(group.recovery, undefined);
  for (const context of [preview, group]) {
    assert.equal(context.legacy2, true);
    assert.deepEqual(context.fields, ["newDay"]);
    for (const key of ["hitDice", "energyDice", "autoRoll", "autoEnergyRoll"]) assert.ok(!context[key]);
  }
});

test("2.0 short rest matches the preview and never spends dice, including automatic group rests", async () => {
  for (const type of ["character", "npc"]) {
    const actor = fixture();
    actor.type = type;
    const result = await actor.shortRest({ dialog: false, autoHD: true, autoEnergyED: true });
    assert.deepEqual(actor.updates, { "system.attributes.hp.value": 85, "system.energy.total": 41 });
    assert.equal(result.dhd, 0);
    assert.equal(result.energyDiceSpent, 0);
    assert.equal(result.dhp, 80);
    assert.equal(result.energyRecovered, 11);
    assert.equal(result.message.flavor, 30);
    assert.match(result.message.content, /80 PV e 11 PA/);
    assert.doesNotMatch(result.message.content, /d6|dados|×/i);
    assert.deepEqual(result.rolls, []);
  }
});

test("2.0 respects zero effective HP and caps the reported recovery at missing energy", async () => {
  const actor = fixture();
  actor.system.attributes.hp.effectiveMax = actor.system.attributes.hp.value = 0;
  actor.system.energy.total = 117;
  const result = await actor.shortRest({ dialog: false });
  assert.equal(actor.updates["system.attributes.hp.value"], 0);
  assert.equal(actor.updates["system.energy.total"], 119);
  assert.match(result.message.content, /0 PV e 2 PA/);
  for (const max of [0, 9, 100]) {
    actor.system.energy = { max, total: max === 9 ? 0 : max };
    assert.equal(legacy2ShortRestRecovery(actor).energyRecovered, 0);
  }
});

test("cancelling leaves all pools unchanged, confirming recalculates from the current sheet", async () => {
  const actor = fixture();
  const before = structuredClone(actor.system);
  await actor.shortRest({ dialogClass: { configure() { throw new Error("cancel"); } } });
  assert.equal(actor.updates, undefined);
  assert.deepEqual(actor.system, before);
  const result = await actor.shortRest({ dialogClass: { configure() { actor.system.energy.total = 118; } } });
  assert.equal(result.energyRecovered, 1);
});

test("1.0 short rests keep both automatic dice options and original duration", async () => {
  const actor = fixture("1.0");
  const result = await actor.shortRest({ dialog: false, autoHD: true, autoEnergyED: true });
  assert.equal(result.dhd, -1);
  assert.equal(result.energyDiceSpent, 1);
  assert.equal(result.message.flavor, 60);
  assert.deepEqual(actor.updates, {});
});
