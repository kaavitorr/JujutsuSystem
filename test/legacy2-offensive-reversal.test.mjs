import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import Ruleset from "../module/systems/ruleset.mjs";
import { damageForReversalTarget } from "../module/systems/legacy2-spell-reversal.mjs";

const ns = "jujutsu-system";
const source = name => readFileSync(new URL(`../module/${name}.mjs`, import.meta.url), "utf8");
const callbacks = new Map();
const notices = [];
const messages = [];
const token = (id, curse = false) => ({
  id, isOwner: true,
  actor: {
    type: "npc", items: [], system: { legacy2: { taxonomia: curse ? "espirito" : "humano" } },
    calculateDamage(parts) {
      return Object.assign(parts.map(p => ({ ...p, active: {} })), {
        amount: parts.reduce((n, d) => n + d.value, 0), temp: 0, tempMax: 0
      });
    },
    async applyDamage(parts) { this.total = this.calculateDamage(parts).amount; }
  }
});
const tokens = [token("one"), token("two", true)];
globalThis.game = { settings: { get: () => "2.0" }, user: { isGM: true }, messages: new Map() };
globalThis.canvas = { tokens: { controlled: tokens } };
globalThis.fromUuidSync = id => tokens.find(t => t.id === id);
globalThis.ui = { notifications: { warn: m => notices.push(m) } };
globalThis.Hooks = { on: (name, callback) => callbacks.set(name, callback) };
globalThis.ChatMessage = { create: card => messages.push(card), getSpeaker: () => ({}) };
globalThis.foundry = {
  dice: { terms: { OperatorTerm: class {}, RollTerm: { fromData: term => term } } },
  utils: {
    deepClone: structuredClone, getType: () => "Object", escapeQuotes: text => text.replaceAll('"', '&quot;'),
    setProperty(object, path, value) {
      const keys = path.split("."), key = keys.pop();
      for (const k of keys) object = object[k] ??= {};
      object[key] = value;
    }
  }
};
globalThis.CONFIG = {
  DND5E: { aggregateDamageDisplay: true, damageTypes: { fire: { label: "Fogo" } }, healingTypes: {}, abilities: {} },
  Dice: { DamageRoll: { fromTerms(terms, options) {
    return { options, total: terms.reduce((sum, term) => sum + (term.total ?? 0), 0) };
  } } }
};
const { default: aggregate } = await import("../module/dice/aggregate-damage-rolls.mjs");
await import("../module/applications/actor/jj/native-cards.mjs");

test("one damage card previews and applies only the eligible dice, including from the context menu and Fulgor", async () => {
  const activity = {
    type: "save", damage: { parts: [{}] }, getRollData: () => ({}),
    item: { type: "spell", actor: { type: "npc", system: {}, items: [{ name: "Reversão Ofensiva", type: "feat" }] } }
  };
  const activation = { reversaoOfensiva: true };
  game.messages.set("origin", { flags: { [ns]: { activation } } });
  const message = { data: {} };
  const config = { subject: activity, jj2Origin: "origin", rolls: [
    { parts: ["1d6"], options: { type: "fire" } }
  ] };
  callbacks.get("dnd5e.preRollDamage")(config, {}, message);
  assert.equal(message.data.flags[ns].reversaoOfensiva, true);
  assert.deepEqual(config.rolls.map(roll => roll.parts), [["1d6"], ["2d6"]]);
  const rolls = config.rolls.map(({ options }, i) => ({
    options, terms: [{ toJSON: () => ({ options: {}, total: i ? 7 : 5 }) }]
  }));
  const parts = aggregate(rolls, { respectProperties: true }).map(r => ({ ...r.options, value: r.total }));
  assert.deepEqual(parts.map(p => p.value), [5, 7]);
  const chat = source("documents/chat-message");
  const apply = chat.match(/  applyChatCardDamage\(li, multiplier\) \{[\s\S]*?\n  \}/)[0];
  const Card = new Function("aggregateDamageRolls", "damageForReversalTarget", `return class { ${apply} }`)(aggregate, damageForReversalTarget);
  const card = Object.assign(new Card(), { rolls, flags: message.data.flags, isContentVisible: true });
  await card.applyChatCardDamage(null, 1);
  assert.deepEqual(tokens.map(t => t.actor.total), [5, 12]);
  const display = source("data/chat-message/damage-message-data");
  const methods = display.slice(display.indexOf("  _displayRolls()"), display.lastIndexOf("}"));
  const Display = new Function("aggregateDamageRolls", "Ruleset", "isSpiritDamageType",
    `return class { ${methods} }`)(aggregate, Ruleset, () => false);
  const model = Object.assign(new Display(), { parent: card });
  const context = await model._prepareContext({ combatCard: true });
  assert.equal(context.total, 5);
  assert.equal(context.reversalBonus, 7);
  assert.match(model.damagePresentation(true).components[1].label, /Reversão Ofensiva/);
  const tray = source("applications/components/damage-application");
  const preview = tray.match(/  calculateDamage\(actor, options\) \{[\s\S]*?\n  \}/)[0];
  const commit = tray.match(/  async _onApplyDamage\(event\) \{[\s\S]*?\n  \}/)[0];
  const Tray = new Function("damageForReversalTarget", `return class { ${preview} ${commit} }`)(damageForReversalTarget);
  const element = Object.assign(new Tray(), { damages: parts, chatMessage: card, getMergedOptions: () => ({}),
    targetList: { querySelectorAll: () => tokens.map(t => ({ value: t.id })) } });
  assert.deepEqual(tokens.map(t => element.calculateDamage(t.actor, {}).total), [5, 12]);
  tokens.forEach(t => delete t.actor.total);
  await element._onApplyDamage({ preventDefault() {} });
  assert.deepEqual(tokens.map(t => t.actor.total), [5, 12]);

  callbacks.get("dnd5e.rollDamage")(rolls, { subject: activity, config: { jj2CombatFulgor: true } });
  assert.match(messages.at(-1).content, /<strong>13<\/strong> · Espíritos amaldiçoados <strong>30<\/strong>/);
  assert.deepEqual(notices, []);
});

test("Corpo Frágil counts the curse-only dice on the eligible target, including the Fulgor mini-card", async t => {
  const { preparePeculiarityDamage } = await import("../module/systems/peculiaridades-automacao.mjs");
  const oldRoll = globalThis.Roll;
  t.after(() => { globalThis.Roll = oldRoll; });
  const formulas = [];
  globalThis.Roll = class {
    constructor(formula) { formulas.push(formula); this.total = 4; }
    async evaluate() { return this; }
    async toMessage() {}
  };
  const activity = { item: { type: "spell" } };
  const rolls = [3, 2].map((number, index) => ({
    dice: [{ faces: 6, number }],
    options: { type: "fire", jj2ReversaoOfensiva: index === 1 },
    terms: [{ toJSON: () => ({ options: {}, total: number * 3 }) }]
  }));
  const parts = aggregate(rolls).map(r => ({ ...r.options, value: r.total }));
  callbacks.get("dnd5e.rollDamage")(rolls, { subject: activity, config: { jj2CombatFulgor: true } });
  const mini = messages.at(-1);
  for (const origin of [{ item: activity.item, rolls }, mini]) {
    for (const [i, { actor }] of tokens.entries()) {
      const target = { ...actor, items: [{ type: "feat", flags: { [ns]: { peculiaridade: "corpo-fragil" } } }] };
      const eligible = damageForReversalTarget(target, parts);
      const expanded = await preparePeculiarityDamage(target, eligible, { origin });
      assert.equal(expanded.length, eligible.length + 1);
      assert.equal(formulas.at(-1), i ? "2d6" : "1d6");
    }
  }
});

test("offensive reversal inherits the first die's formula type and active destination, even without a type selector", t => {
  const original = game.settings.get;
  t.after(() => { game.settings.get = original; });
  for (const type of ["psychic", "soul"]) {
    CONFIG.DND5E.damageTypes[type] = { label: type };
    for (const destination of ["spirit", "trauma", "wounds"]) {
      game.settings.get = (_, key) => key === "rulesetVersion" ? "2.0" : destination === "wounds";
      const base = { applyToTrauma: destination === "trauma", applyToWounds: destination === "wounds" };
      const rolls = [
        { options: base, terms: [{ toJSON: () => ({ faces: 8, options: {}, flavor: type, total: 11 }) }] },
        { options: { type: "fire" }, terms: [{ toJSON: () => ({ options: {}, total: 4 }) }] },
        { options: { jj2InheritDamageType: true, jj2ReversaoOfensiva: true },
          terms: [{ toJSON: () => ({ faces: 8, options: {}, total: 7 }) }] }
      ];
      const parts = aggregate(rolls, { respectProperties: true }).map(r => ({ ...r.options, value: r.total }));
      assert.equal(parts.at(-1).type, type);
      for (const [i, { actor }] of tokens.entries()) {
        const eligible = damageForReversalTarget(actor, parts);
        const pools = Ruleset.damagePools(actor, eligible, eligible.reduce((n, d) => n + d.value, 0));
        assert.equal(pools[destination], i ? 18 : 11);
        assert.equal(pools.hp, 4);
      }
      assert.equal(base.type, undefined, "the original roll stays intact");
    }
  }
});

test("a pending Fulgor mini-card belongs to the same synthetic actor and encounter as its attack", async t => {
  const { postJJAttackRoll, fulgorAtivoPara } = await import("../module/applications/actor/jj/native-cards.mjs");
  const { document, Audio } = globalThis;
  const previousCombat = game.combat;
  t.after(() => {
    Object.assign(globalThis, { document, Audio });
    game.combat = previousCombat;
    delete Hooks.callAll;
  });
  globalThis.document = {
    createElement: () => ({ style: {}, appendChild() {} }),
    getElementById: () => true, body: { appendChild() {} }
  };
  globalThis.Audio = class { async play() {} };
  t.mock.method(globalThis, "setTimeout", () => {});
  Hooks.callAll = () => {};
  game.combat = { id: "first", started: true };
  const activity = uuid => ({
    id: "attack", item: { id: "spell", type: "spell", actor: {
      id: "base", uuid, items: [], type: "character", system: {},
      itemTypes: { subclass: [{ identifier: "mestre-do-fulgor" }] },
      getFlag: (_, key) => key === "especializacoes" ? ["Energia Reversa", "Regeneração por Fulgor"] : undefined,
      async setFlag() {}
    } }
  });
  const a = activity("Scene.s.Token.a.Actor.base"), b = activity("Scene.s.Token.b.Actor.base");
  await postJJAttackRoll(a, [{ isCritical: true, dice: [{ results: [{ result: 20 }] }] }]);
  assert.equal(fulgorAtivoPara(a), true);
  assert.equal(fulgorAtivoPara(b), false);
  const count = messages.length;
  const damage = subject => callbacks.get("dnd5e.rollDamage")([], { subject, config: {} });
  damage(b);
  assert.equal(messages.length, count);
  game.combat = { id: "second", started: true };
  assert.equal(fulgorAtivoPara(a), false);
  damage(a);
  assert.equal(messages.length, count);
  game.combat = { id: "first", started: true };
  damage(a);
  damage(a);
  assert.equal(messages.length, count + 1);
});
