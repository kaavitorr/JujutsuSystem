import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import Ruleset from "../module/systems/ruleset.mjs";

const ns = "jujutsu-system";
const getProperty = (o, key) => key.split(".").reduce((entry, part) => entry?.[part], o);
function setProperty(o, key, value) {
  const parts = key.split("."), name = parts.pop();
  for (const part of parts) o = o[part] ??= {};
  if (name.startsWith("-=")) delete o[name.slice(2)];
  else o[name] = value;
}
function flattenObject(data, prefix = "", result = {}) {
  for (const [key, value] of Object.entries(data)) {
    if (value?.constructor === Object) flattenObject(value, prefix + key + ".", result);
    else result[prefix + key] = value;
  }
  return result;
}
const apply = (object, patch) => {
  for (const [key, value] of Object.entries(patch)) if (key !== "_id") setProperty(object, key, value);
};
const hooks = new Map();
globalThis.Hooks = {
  on(event, fn) { hooks.set(event, [...hooks.get(event) ?? [], fn]); },
  call(event, ...args) { return !(hooks.get(event) ?? []).some(fn => fn(...args) === false); }
};
globalThis.CONFIG = { DND5E: { abilities: {} } };
globalThis.ui = { notifications: { warn() {} } };
globalThis.foundry = { utils: { setProperty, getProperty, hasProperty: (o, key) => getProperty(o, key) !== undefined,
  flattenObject, deepClone: structuredClone,
  isEmpty: obj => !obj || !Object.keys(obj).length } };
globalThis.game = { user: {}, settings: { get: () => "2.0" } };
const activation = await import("../module/applications/activity/legacy2-activation.mjs");
const costs = await import("../module/systems/activity-resource-cost.mjs");
const { consumirPAItem } = await import("../module/systems/acoes-combate.mjs");

// Exercise both chat buttons with the same native delta calculation and activity methods as Foundry.
const read = file => readFileSync(new URL("../module/" + file, import.meta.url), "utf8");
const source = read("documents/activity/mixin.mjs");
const attribute = read("data/activity/fields/consumption-targets-field.mjs")
  .match(/async consumeAttribute\(config, updates\) \{[\s\S]*?\n  \}/)[0];
const consumeAttribute = new Function("getHumanReadableAttributeLabel", "ConsumptionError", "_loc", "formatNumber",
  "return ({" + attribute + "}).consumeAttribute")(String, Error, String, String);
const deltas = read("data/chat-message/fields/deltas-field.mjs");
const individual = new Function("return class {" + deltas.match(/  static getDeltas\(dataModel[\s\S]*?\n  \}/)[0] + "}")();
const ActorDeltasField = new Function("IndividualDeltaField",
  "return class {" + deltas.match(/  static getDeltas\(actor[\s\S]*?\n  \}/)[0] + "}")(individual);
const deps = { Ruleset, ...activation, ...costs, ActorDeltasField };
const methods = ["consume", "refund", "#applyUsageUpdates", "#consumeResource", "#refundResource",
  "_prepareConsumeResourceUsageConfig", "shouldHideChatButton"].map(name =>
  source.match(new RegExp("    (?:async )?" + name + "\\([^\\n]*?\\) \\{[\\s\\S]*?\\n    \\}"))[0]);
const Activity = new Function(...Object.keys(deps), "return class {" + methods.join("\n") + "\n"
  + "_mergeActivityUpdates() {} getLinkedActivity() {}"
  + "charge(m) {return this.#consumeResource(null, null, m)} reverse(m) {return this.#refundResource(null, null, m)}"
  + "} ")(...Object.values(deps));

function fixture({ per = 2, energy = 0, actions = 0, custom = false, summon = false } = {}) {
  game.combat = { id: "A", started: true, round: 2 };
  const getFlag = function(scope, key) { return this.flags[scope]?.[key]; };
  const make = id => ({
    id, uuid: "Actor." + id, type: "character", items: [], isOwner: true, getFlag,
    system: { details: { level: 2 }, energy: { generated: 20 },
      legacy2: { actions: { value: 2, max: 2 }, reverseEnergy: { max: 30, maxPerRound: 3, value: 10 } } },
    flags: { [ns]: { especializacoes: ["Energia Reversa"], customResources: [{ id: "f", current: 5, max: 6 }] } }
  });
  const actor = make("actor"), payer = summon ? make("sender") : actor;
  if (summon) actor.flags[ns].summon = { origin: payer.uuid, consumeSummoner: true };
  globalThis.fromUuidSync = uuid => uuid === payer.uuid ? payer : uuid === actor.uuid ? actor : undefined;
  const doc = Object.assign(new Activity(), {
    id: "act", name: "Técnica", actor, type: "attack", item: { type: "spell", actor, system: {} },
    activation: { value: actions }, damage: { parts: [{}] },
    flags: custom ? { [ns]: { resourceCost: { id: "f", amount: 2 } } } : {},
    consumption: { targets: [
      ...per ? [{ type: "attribute", target: "legacy2.reverseEnergy.value", value: per }] : [],
      ...energy ? [{ type: "attribute", target: "energy.generated", value: energy }] : []
    ] },
    async _prepareUsageUpdates(config) {
      const updates = { actor: {}, item: [], create: [], delete: [], rolls: [] };
      if (per) await consumeAttribute.call({
        actor, target: "legacy2.reverseEnergy.value", resolveCost: () => ({ total: per })
      }, config, updates);
      return updates;
    }
  });
  const message = { flags: {}, system: {}, getFlag, async update(data) { apply(this, data); return this; } };
  const behavior = { reject: false, partial: false };
  actor.performBulkUpdate = async batch => {
    await Promise.resolve();
    if (behavior.reject) return [];
    for (const op of batch.operations ?? []) apply(payer, op.updates[0]);
    if (!behavior.partial) apply(actor, batch.actor);
    return [[payer], [actor]];
  };
  return { actor, doc, payer, flags: actor.flags[ns], per: actor.system.legacy2.reverseEnergy, behavior, message };
}

test("rejected writes cannot mint receipts and rejected refunds remain retryable", async () => {
  const { doc, message, per, behavior } = fixture();
  behavior.reject = true;
  await doc.charge(message);
  assert.ok(!message.system.deltas);
  await doc.reverse(message);
  assert.equal(per.value, 10);
  behavior.reject = false;
  await doc.charge(message);
  behavior.reject = true;
  await doc.reverse(message);
  assert.equal(per.value, 8);
  assert.ok(message.system.deltas);
  behavior.reject = false;
  await doc.reverse(message);
  assert.equal(per.value, 10);
  assert.ok(!message.system.deltas);
});

test("partial refusal restores the summoner without authorizing the activation", async () => {
  const { doc, message, per, behavior, payer } = fixture({ summon: true, energy: 3 });
  behavior.partial = true;
  await doc.charge(message);
  assert.equal(payer.system.energy.generated, 20);
  assert.equal(per.value, 10);
  assert.ok(!message.system.deltas);
});

test("custom costs restore the matching ID even after reordering and do not stack on repeated clicks", async () => {
  const { doc, message, per, flags } = fixture({ custom: true });
  await Promise.all([doc.charge(message), doc.charge(message)]);
  assert.equal(per.value, 8);
  assert.equal(flags.customResources[0].current, 3);
  flags.customResources.unshift({ id: "other", current: 1 });
  await Promise.all([doc.reverse(message), doc.reverse(message)]);
  assert.equal(per.value, 10);
  assert.deepEqual(flags.customResources.map(r => r.current), [1, 5]);
  await doc.charge(message);
  assert.deepEqual(flags.customResources.map(r => r.current), [1, 3]);
});

test("external-only payment yields a refundable card and never charges twice", async () => {
  const { doc, message, payer, actor, flags } = fixture({ per: 0, summon: true, energy: 3 });
  await doc.charge(message);
  assert.equal(doc.shouldHideChatButton({ action: "refundResource" }, message), false);
  await doc.charge(message);
  assert.equal(payer.system.energy.generated, 17);
  delete flags.summon;
  await doc.reverse(message);
  assert.equal(payer.system.energy.generated, 20);
  assert.equal(actor.system.energy.generated, 20);
});

test("the original offensive burst is included when paying again", async () => {
  const { doc, message, actor } = fixture({ per: 0, energy: 3 });
  const config = {};
  await doc.consume({ consume: true, legacy2: { pa: 1 } }, config);
  await message.update(config.data);
  assert.equal(actor.system.energy.generated, 16);
  await doc.reverse(message);
  assert.equal(actor.system.energy.generated, 20);
  await doc.charge(message);
  assert.equal(actor.system.energy.generated, 16);
});

test("refund respects the PER cap and restores the same person's allowance across global rounds", async () => {
  const { doc, message, per, flags } = fixture();
  per.value = 30;
  await doc.charge(message);
  assert.equal(per.value, 28);
  per.value = 30;
  game.combat.round++;
  await doc.reverse(message);
  assert.equal(per.value, 30);
  assert.equal(flags.energiaReversaRodada.pontos, 0);
});

test("a reduced reserve counts only the actual two PER, not the previous surplus", async () => {
  const { doc, message, per, flags } = fixture();
  per.value = 50;
  await doc.charge(message);
  assert.equal(per.value, 28);
  assert.equal(flags.energiaReversaRodada.pontos, 2);
  await doc.reverse(message);
  assert.equal(per.value, 30);
});

test("simultaneous ordinary techniques cannot share the same action points", async () => {
  for (const per of [0, 1]) {
    const { doc, actor } = fixture({ per, actions: 2 });
    const results = await Promise.all([1, 2].map(() => doc.consume({ consume: true }, {})));
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(actor.system.legacy2.actions.value, 0);
    assert.equal(actor.system.legacy2.reverseEnergy.value, 10 - per);
  }
});

test("an item with no activity competes for actions in the same queue and needs a saved debit", async () => {
  const { doc, actor, per } = fixture({ per: 1, actions: 2 });
  const item = { actor, name: "Outra técnica", system: { activation: { value: 2 } } };
  actor.update = async () => false;
  assert.equal(await consumirPAItem(item), false);
  actor.update = async changes => { await Promise.resolve(); apply(actor, changes); return actor; };
  const results = await Promise.all([consumirPAItem(item), doc.consume({ consume: true }, {})]);
  assert.deepEqual(results, [true, false]);
  assert.equal(actor.system.legacy2.actions.value, 0);
  assert.equal(per.value, 10);
});

test("recharging a refunded card refuses changes to the payer, custom resource or configured cost", async () => {
  for (const change of ["payer", "cost", "custom", "local"]) {
    const { doc, message, actor, payer, flags } = fixture({ per: 0, energy: 3, custom: true, summon: change !== "local" });
    await doc.charge(message);
    await doc.reverse(message);
    if (change === "payer") delete flags.summon;
    if (change === "cost") doc.consumption.targets[0].value = 4;
    if (change === "custom") doc.flags[ns].resourceCost.amount = 1;
    if (change === "local") {
      const other = { ...actor, uuid: "Actor.another", id: "another" };
      flags.summon = { origin: other.uuid, consumeSummoner: true };
      globalThis.fromUuidSync = () => other;
    }
    await doc.charge(message);
    assert.ok(!message.system.deltas, change);
    assert.equal(payer.system.energy.generated, 20);
    assert.equal(actor.system.energy.generated, 20);
    assert.equal(payer.flags[ns].customResources[0].current, 5);
  }
});

test("a refused card transition rolls back the debit and keeps the original receipt on a failed refund", async () => {
  const { doc, message, per, flags } = fixture();
  const save = message.update;
  message.update = async () => false;
  await doc.charge(message);
  assert.equal(per.value, 10);
  assert.ok(!message.system.deltas);
  message.update = save;
  await doc.charge(message);
  const receipt = message.flags[ns].usageReceipt;
  message.update = async () => false;
  await doc.reverse(message);
  assert.equal(per.value, 8);
  assert.equal(flags.energiaReversaRodada.pontos, 2);
  assert.ok(message.system.deltas);
  message.update = save;
  await doc.reverse(message);
  game.combat = null;
  await doc.charge(message);
  assert.equal(per.value, 8);
  assert.equal(message.flags[ns].perReceipt, undefined);
  assert.deepEqual(message.flags[ns].usageReceipt, receipt);
});

test("deleted permanent activities abort before debiting, temporary ones still work", async () => {
  const { doc, actor, per } = fixture();
  doc.item.id = "spell";
  doc.item.system.activities = new Map([[doc.id, doc]]);
  actor.items.get = id => id === doc.item.id ? doc.item : undefined;
  const config = { consume: true, jjOwnedActivity: true };
  const prepare = doc._prepareUsageUpdates;
  doc._prepareUsageUpdates = async () => {
    doc.item.system.activities.clear();
    return prepare();
  };
  assert.equal(await doc.consume(config, {}), false);
  assert.equal(per.value, 10);
  actor.items.get = () => undefined;
  assert.equal(await doc.consume(config, {}), false);
  assert.equal(per.value, 10);
  delete doc.item.id;
  assert.ok(await doc.consume({ consume: true }, {}));
  assert.equal(per.value, 8);
});

test("an ordinary spell debits the seal and its discounted actions together, with no later charge", async () => {
  const { actor, doc, flags } = fixture({ per: 0, actions: 2 });
  actor.items.push({ type: "feat", name: "Selos de Mão" });
  flags.selos = 1;
  actor.update = () => assert.fail("the post-use hook must not spend actions a second time");
  const usage = { consume: true, legacy2: { selos: 1 } };
  const paid = await doc.consume(usage, {});
  assert.equal(paid.actor["flags.jujutsu-system.selos"], 0);
  assert.equal(paid.actor["system.legacy2.actions.value"], 1);
  Hooks.call("dnd5e.postUseActivity", doc, usage);
  assert.equal(flags.selos, 0);
  assert.equal(actor.system.legacy2.actions.value, 1);
});
