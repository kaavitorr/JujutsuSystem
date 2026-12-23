import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import FeiticoSheetMixin from "../module/applications/actor/jj/feitico-sheet.mjs";
import { checkedBatchStep, createReversals, isReversal, isReversalBatch, performReversalBatch,
  reversalCreationIssue, reversalEditIssue, reversalStatus, reversalUseIssue, updateReversals
} from "../module/systems/legacy2-spell-reversal.mjs";
import Ruleset from "../module/systems/ruleset.mjs";
import { energyConsumptionPlan } from "../module/applications/activity/legacy2-activation.mjs";

const ns = "jujutsu-system", root = "Energia Reversa", ability = "Reversão de Feitiço";
let version;
globalThis.game = { settings: { get: (_, key) => key === "rulesetVersion" ? version : false }, user: { isGM: false } };
globalThis.CONFIG = { JUJUTSU: {}, DND5E: { spellSchools: {}, abilities: {} } };
globalThis.foundry = { utils: { deepClone: structuredClone },
  applications: { api: { DialogV2: { confirm: async () => true } } } };
const activity = (value, reserve = 0) => ({ consumption: { targets: [
  { target: "energy.generated", value }, { target: "energy.total", value: reserve },
  { target: "legacy2.reverseEnergy.value", value: 1 }
] } });
function spell(id, cost, feitico = { parent: "inata" }) {
  return { id, name: id, type: "spell", flags: { [ns]: { feitico } },
    system: { level: 0, activities: cost === undefined ? {} : { attack: activity(cost) } },
    getFlag(scope, path) { return path.split(".").reduce((value, key) => value?.[key], this.flags[scope]); },
    async use() { return "activated"; },
    clone(changes) { return { ...this, ...changes }; },
    toObject() { return structuredClone({ type: this.type, flags: this.flags, system: this.system, name: this.name }); }
  };
}
function fixture(items = [], learned = [root, ability]) {
  version = "2.0";
  const warnings = [];
  globalThis.ui = { notifications: { warn: msg => warnings.push(msg), info() {}, error: assert.fail } };
  items.get = id => items.find(item => item.id === id);
  const actor = { type: "character", isOwner: true, system: { details: { level: 4 }, legacy2: {} },
    items, itemTypes: { class: [] }, getFlag: (_, key) => key === "especializacoesConcedidas" ? learned : undefined,
    async updateEmbeddedDocuments(_, updates) {
      for (const update of updates) {
        const association = items.get(update._id).flags[ns].feitico;
        for (const key of ["parent", "slot", "reversal", "reversalLevel"]) {
          if (`flags.${ns}.feitico.-=${key}` in update) delete association[key];
          if (`flags.${ns}.feitico.${key}` in update) association[key] = update[`flags.${ns}.feitico.${key}`];
        }
      }
    } };
  for (const item of items) item.parent = actor;
  globalThis.Item = { implementation: { create: async data => {
    const additions = (Array.isArray(data) ? data : [data]).map((d, i) =>
      Object.assign(spell("new" + (items.length + i)), d, { parent: actor }));
    items.push(...additions);
    return additions;
  } } };
  const sheet = new (FeiticoSheetMixin(class {}))();
  sheet.actor = actor;
  sheet.isEditable = true;
  return { sheet, actor, warnings };
}
const drop = { dataset: { feiticoDrop: "tecnica" }, closest: () => ({ dataset: { feiticoSlot: "inata" } }) };

test("awakening alone and a loose feat do not authorize making, importing or using spell reversals", async () => {
  const learned = [];
  const old = spell("old", 3);
  const { actor, sheet, warnings } = fixture([old, { type: "feat", name: ability }], learned);
  assert.match(reversalStatus(actor).issue, /Desperte/);
  learned.push(root);
  assert.match(reversalStatus(actor).issue, /Aprenda/);
  assert.equal((await sheet._prepareFeiticoContext({})).feitico.slots[0].blocked, true);
  await sheet._onFeiticoCreateManif("inata");
  await sheet._onFeiticoCreateTecnica("inata");
  await sheet._onFeiticoDropSpell({}, spell("external", 2), drop);
  await sheet._installFeiticoItems([spell("import", 1).toObject()]);
  assert.equal(await sheet._onFeiticoRoll("old"), undefined);
  assert.equal(warnings.length, 5);
  assert.equal(actor.items.length, 2);
  learned.push(ability);
  assert.equal(await sheet._onFeiticoRoll("old"), "activated");
  learned.splice(0, 1);
  assert.match(reversalUseIssue(actor, old), /Desperte/);
  assert.equal(actor.items.get("old"), old);
});

test("three reversals may share 25 PA, with alternative actions counted only once", async () => {
  const first = spell("one", 10);
  first.system.activities = new Map([["normal", activity(7.2, 2)], ["reaction", activity(9)]]);
  const ordinary = spell("regular", 30, { parent: "m1" });
  const { actor, sheet } = fixture([first, spell("two", 14), spell("three", 1), ordinary]);
  await sheet._onFeiticoCreateManif("inata");
  await sheet._onFeiticoCreateTecnica("inata");
  assert.equal(actor.items.length, 5);
  assert.equal(await sheet._onFeiticoRoll("one"), "activated");
  const { reversal } = (await sheet._prepareFeiticoContext({})).feitico.slots[0];
  assert.deepEqual(reversal, { count: 3, maxCount: 3, total: 25, maxPA: 25, issue: null, full: true });
  await sheet._onFeiticoDropSpell({}, ordinary, drop);
  assert.equal(ordinary.getFlag(ns, "feitico.parent"), "m1");
  assert.match(reversalCreationIssue(actor, [spell("four", 0)]), /3 técnicas/);
  assert.match(reversalCreationIssue(actor, [spell("expensive", 2)], ["three"]), /26 PA/);
  assert.equal(reversalCreationIssue(actor, [spell("replacement", 1)], ["three"]), null);
  assert.match(reversalCreationIssue(actor, [spell("as-action", 0, { slot: "inata" })], [actor.items.at(-1).id]), /3 técnicas/);
});

test("whole templates replace the previous links, child-only imports append and invalid imports keep old links", async () => {
  const old = spell("old", 25), previous = spell("original", undefined, { slot: "inata" });
  const { sheet, warnings, actor } = fixture([previous, old]);
  const header = spell("new-header", undefined, { slot: "inata" }).toObject();
  const technique = spell("next", 14).toObject();
  await sheet._installFeiticoItems([technique]);
  await sheet._installFeiticoItems([header, technique, technique]);
  assert.equal(warnings.length, 2);
  assert.equal(actor.items.length, 2);
  assert.equal(old.getFlag(ns, "feitico.parent"), "inata");
  await sheet._installFeiticoItems([header, technique]);
  assert.equal(actor.items.length, 4);
  assert.equal(old.getFlag(ns, "feitico.parent"), undefined);
  assert.match(reversalUseIssue(actor, old), /vincul/i);
  assert.match(reversalUseIssue(actor, previous), /vincul/i);
  assert.equal(reversalStatus(actor).total, 14);
});

test("the manifestation's level and a curse origin also block shortcuts and activity uses on old sheets", async () => {
  const header = spell("header", undefined, { slot: "inata", requirements: [{ level: 15 }] });
  const skill = spell("technique", 3);
  const { actor, sheet } = fixture([header, skill]);
  for (const item of [header, skill]) {
    assert.match(reversalUseIssue(actor, item), /Nível 15/);
    assert.equal(reversalUseIssue(actor, item), sheet._isFeiticoItemBlocked(item));
  }
  actor.system.details.level = 15;
  assert.equal(reversalUseIssue(actor, skill), null);
  actor.itemTypes.race = [{ system: { identifier: "maldicao" } }];
  assert.match(reversalUseIssue(actor, skill), /Maldição/);
  assert.match(reversalCreationIssue(actor, [spell("another", 2)]), /Maldição/);
  assert.equal((await sheet._prepareFeiticoContext({})).feitico.slots[0].blocked, true);
  version = "1.0";
  assert.equal(reversalUseIssue(actor, skill), null);
});

test("unbinding preserves reversal identity without charging PA until reattached", async () => {
  const skill = spell("technique", 3);
  const { actor, sheet } = fixture([skill]);
  const oldCopy = skill.toObject();
  oldCopy.id = skill.id;
  await sheet._onFeiticoUnassignTecnica(skill.id);
  assert.equal(reversalStatus(actor).count, 0);
  assert.match(reversalUseIssue(actor, skill), /vincul/i);
  assert.match(reversalUseIssue(actor, oldCopy), /vincul/i);
  await sheet._onFeiticoDropSpell({}, skill, { ...drop, closest: () => ({ dataset: { feiticoSlot: "m2" } }) });
  assert.equal(skill.getFlag(ns, "feitico.parent"), undefined);
  assert.match(reversalUseIssue(actor, skill), /vincul/i);
  await sheet._onFeiticoDropSpell({}, skill, drop);
  assert.equal(reversalStatus(actor).total, 3);
  assert.equal(reversalUseIssue(actor, skill), null);
  const old = spell("native", 3, {});
  old.system.method = "reversal";
  assert.match(reversalUseIssue(actor, old), /vincul/i);
  version = "1.0";
  assert.equal(reversalUseIssue(actor, old), null);
});

test("removing the heading keeps its level requirement on the linked children until replaced", async () => {
  const skill = spell("linked", 3);
  const header = spell("header", undefined, { slot: "inata", requirements: [{ level: 7 }, { level: 15 }] });
  const { actor, sheet } = fixture([skill, header]);
  await sheet._onFeiticoUnassign("inata");
  assert.match(reversalUseIssue(actor, skill), /Nível 15/);
  assert.equal((await sheet._prepareFeiticoContext({})).feitico.slots[0].tecnicas[0].blocked, true);
  await sheet._onFeiticoCreateManif("inata");
  assert.equal(reversalUseIssue(actor, skill), null);
  await sheet._onFeiticoUnassign("inata");
  assert.equal(reversalUseIssue(actor, skill), null);
});

test("detaching a technique before its heading keeps the latest level until a replacement is linked", async () => {
  const skill = spell("linked", 3, { parent: "inata", reversalLevel: 8 });
  const header = spell("header", undefined, { slot: "inata", requirements: [{ level: 15 }, { level: 5 }] });
  const { actor, sheet } = fixture([skill, header]);
  await sheet._onFeiticoUnassignTecnica(skill.id);
  await sheet._onFeiticoUnassign("inata");
  await sheet._onFeiticoDropSpell(null, skill, drop);
  assert.match(reversalUseIssue(actor, skill), /Nível 15/);
  assert.equal((await sheet._prepareFeiticoContext({})).feitico.slots[0].tecnicas[0].blocked, true);
  await sheet._onFeiticoCreateManif("inata");
  assert.equal(reversalUseIssue(actor, skill), null);
  await sheet._onFeiticoUnassignTecnica(skill.id);
  await sheet._onFeiticoUnassign("inata");
  await sheet._onFeiticoDropSpell(null, skill, drop);
  assert.equal(reversalUseIssue(actor, skill), null);
});

test("native deletion saves the level on surviving techniques and vetoes an unconfirmed update", async () => {
  const skill = spell("link", 3), removed = spell("removed", 1);
  const header = spell("header", undefined, { slot: "inata", requirements: [{ level: 15 }] });
  const { actor } = fixture([skill, removed, header]);
  const source = readFileSync(new URL("../module/documents/item.mjs", import.meta.url), "utf8");
  const method = source.match(/static async _preDeleteOperation\(documents, operation, user\) \{[\s\S]*?\n  \}/)[0];
  const { preserveReversalRequirements } = await import("../module/systems/feitico-associations.mjs");
  const { preserveMasterpieceUse } = await import("../module/systems/legacy2-creation-specialization-uses.mjs");
  class Boundary { static async _preDeleteOperation() {} }
  const Native = new Function("Boundary", "preserveReversalRequirements", "isReversalBatch", "preserveMasterpieceUse",
    `return class extends Boundary { ${method} }`)(Boundary, preserveReversalRequirements, isReversalBatch, preserveMasterpieceUse);
  const remove = () => Native._preDeleteOperation([header, removed], { parent: actor }, game.user);
  const save = actor.updateEmbeddedDocuments;
  actor.updateEmbeddedDocuments = async () => [];
  assert.equal(await remove(), false);
  actor.updateEmbeddedDocuments = save;
  assert.notEqual(await remove(), false);
  assert.equal(removed.getFlag(ns, "feitico.reversalLevel"), undefined);
  actor.items.splice(1);
  assert.match(reversalUseIssue(actor, skill), /Nível 15/);
});

test("a deleted reversal or activity cannot spend PA from a stale dialog, temporary spells still work", () => {
  const skill = spell("gone", 4);
  const { actor } = fixture([skill]);
  actor.system.energy = { generated: 20, total: 100 };
  const item = { ...skill, actor };
  const action = { ...skill.system.activities.attack, item, type: "save", id: "attack" };
  const plan = () => energyConsumptionPlan(action, { consume: true, legacy2: {} });
  assert.equal(plan().updates["system.energy.generated"], 16);
  delete skill.system.activities.attack;
  assert.throws(plan, /atividade/i);
  actor.items.pop();
  assert.match(reversalUseIssue(actor, item), /técnica/i);
  assert.throws(plan, /técnica/i);
  assert.equal(actor.system.energy.generated, 20);
  item.id = null;
  assert.equal(plan().updates["system.energy.generated"], 16);
});

test("separately loaded clients share the reversal budget and never save a fourth technique", async () => {
  const other = await import("../module/systems/legacy2-spell-reversal.mjs?session=other");
  const { actor } = fixture([spell("one", 10), spell("two", 10)]);
  const results = await Promise.all([createReversals, other.createReversals].map((create, index) => {
    const item = spell("new" + index, 5);
    return create(actor, [item], {}, async () => {
      await new Promise(resolve => setTimeout(resolve, 5));
      actor.items.push(item);
      return [item];
    });
  }));
  assert.equal(results.flat().length, 1);
  assert.deepEqual(reversalStatus(actor), { count: 3, total: 25, maxPA: 25, maxCount: 3, full: true, issue: null });
});

test("a batch reserves the net PA until it actually saves, including replacements and edits", { timeout: 1500 }, async () => {
  const { actor } = fixture([spell("one", 10), spell("two", 10), spell("three", 5)]);
  const addition = spell("new", 10);
  const steps = [
    { parent: actor, documentName: "Item", action: "create", data: [addition] },
    { parent: actor, documentName: "Item", action: "delete", ids: ["three"] },
    { parent: actor, documentName: "Item", action: "update", updates: [{ _id: "one", system: spell("one", 5).system }] }
  ];
  const commit = performReversalBatch(actor, steps, async () => {
    const [add, remove, edit] = steps;
    for (const step of steps) step.dryRun = true;
    await createReversals(actor, add.data, add, async () => []);
    await checkedBatchStep(remove, async () => []);
    await updateReversals(edit.updates, edit, async () => {
      assert.equal(reversalEditIssue([actor.items[0]], edit), null);
      return [];
    });
    await new Promise(resolve => setTimeout(resolve, 5));
    actor.items[0].system = edit.updates[0].system;
    actor.items.splice(2, 1, addition);
    return "saved";
  });
  const edit = updateReversals([{ _id: "one", system: spell("one", 6).system }], { parent: actor }, () => {
    assert.equal(actor.items[2], addition);
    return "after";
  });
  assert.deepEqual(await Promise.all([commit, edit]), ["saved", "after"]);
  assert.equal(reversalStatus(actor).total, 25);
  assert.equal(steps.some(isReversalBatch), false);
});

test("a filtered batch deletion cannot leave four reversals and two additions cannot overspend together", async () => {
  const { actor } = fixture([spell("a", 10), spell("b", 10), spell("c", 5)]);
  const add = { parent: actor, documentName: "Item", action: "create", data: [spell("replace", 5)] };
  const remove = { parent: actor, documentName: "Item", action: "delete", ids: ["c"] };
  await assert.rejects(performReversalBatch(actor, [add, remove], () =>
    checkedBatchStep(remove, async () => { remove.ids = []; })), /3 técnicas/);
  assert.equal(isReversalBatch(add), false);
  actor.items.splice(1);
  await assert.rejects(performReversalBatch(actor, [add, { ...add, data: [spell("over", 11)] }], assert.fail), /26 PA/);
});

test("batch deletion carries the level forward in the same request and aborts if that update is refused", async () => {
  const child = spell("child", 5);
  const header = spell("header", undefined, { slot: "inata", requirements: [{ level: 15 }] });
  const { actor } = fixture([child, header]);
  const path = "flags." + ns + ".feitico.reversalLevel";
  child.clone = function(changes) {
    return spell(this.id, 5, { parent: "inata", reversalLevel: changes[path] });
  };
  const ops = [{ parent: actor, documentName: "Item", action: "delete", ids: [header.id] }];
  await assert.rejects(performReversalBatch(actor, ops, async () => {
    assert.deepEqual(ops[1].updates, [{ _id: child.id, [path]: 15 }]);
    assert.equal(child.getFlag(ns, "feitico.reversalLevel"), undefined);
    return checkedBatchStep(ops[1], async () => { ops[1].updates = []; });
  }), /requisito de nível/);
  assert.equal(actor.items.length, 2);
});

test("condition surcharges apply to a heading and its children once, separately from the base PA budget", () => {
  for (const slot of ["inata", "m1", "m2", "m3", "inerente"]) {
    const header = spell("header", 3, { slot }), child = spell("child", 3, { parent: slot });
    const { actor } = fixture([header, child]);
    actor.system.energy = { generated: 10, total: 100 };
    for (const [condition, extra] of [["impedido", 4], ["lento", 3], ["estremecido", 3], ["concussao", 3]]) {
      actor.statuses = new Set(["jj-" + condition]);
      for (const item of [header, child]) {
        const a = { ...item.system.activities.attack, type: "save", item: Object.assign(item, { actor }) };
        const plan = energyConsumptionPlan(a, { consume: true, legacy2: {} });
        assert.equal(plan.updates["system.energy.generated"], slot === "inerente" ? 7 : 7 - extra);
      }
      assert.equal(reversalStatus(actor).total, slot === "inata" ? 6 : 0);
    }
  }
});

test("a vetoed fourth reversal on an empty heading does not try to open a missing activity", async () => {
  const source = readFileSync(new URL("../module/documents/item.mjs", import.meta.url), "utf8");
  const method = source.match(/async createActivity\(type, data=\{\}, \{ renderSheet=true \}=\{\}\) \{[\s\S]*?\n  \}/)[0];
  class MockActivity {
    id = "new";
    _preCreate() { return true; }
    toObject() { return activity(1); }
  }
  const Creator = new Function("CONFIG", `return class { ${method} }`)({
    DND5E: { activityTypes: { attack: { documentClass: MockActivity } } }
  });
  const header = Object.assign(new Creator(), spell("header", undefined, { slot: "inata" }));
  const { actor } = fixture([header, spell("one", 1), spell("two", 2), spell("three", 3)]);
  header.system.activities = new Map();
  header.update = async patch => {
    const system = { activities: { new: patch["system.activities.new"] } };
    assert.match(reversalEditIssue([header], { parent: actor, updates: [{ system }] }), /3 técnicas/);
  };
  await header.createActivity("attack");
  assert.equal(header.system.activities.size, 0);
});

test("the quick PA field only confirms a persisted cost when the shared budget allows it", async () => {
  const source = readFileSync(new URL("../module/applications/actor/jj/energy-consumption.mjs", import.meta.url), "utf8");
  const method = source.match(/async function _saveCost\(\) \{[\s\S]*?\n      \}/)[0];
  const readCost = source.match(/function _getExistingPaCost\(activity\) \{[\s\S]*?\n  \}/)[0];
  const item = spell("technique", 0);
  const { actor } = fixture([spell("previous", 24), item]);
  const infos = [];
  ui.notifications.info = message => infos.push(message);
  const a = { name: "attack", consumption: { targets: [] }, async update(patch) {
    const next = { consumption: { targets: patch["consumption.targets"] } };
    const edit = { system: { activities: { attack: next } } };
    if (reversalEditIssue([item], { parent: actor, updates: [edit] })) return;
    this.consumption = next.consumption;
    return item;
  } };
  item.system.activities = new Map([["attack", a]]);
  const input = { value: "2" };
  const save = new Function("item", "activityId", "activity", "input", "select", "amount",
    `${readCost}\n${method}\nreturn _saveCost;`)(item, "attack", a, input, { value: "generated" }, "");
  await save();
  assert.equal(reversalStatus(actor).total, 24);
  assert.equal(infos.length, 0);
  assert.equal(input.value, "");
  input.value = "1";
  await save();
  assert.equal(reversalStatus(actor).total, 25);
  assert.equal(infos.length, 1);
});

test("edited costs are checked as a batch and legacy overages can be corrected without deleting items", async () => {
  const a = spell("a", 10), b = spell("b", 10);
  const { actor, sheet } = fixture([a, b]);
  const edit = (x, y) => reversalEditIssue([a, b], { parent: actor,
    updates: [x, y].map(cost => ({ system: { activities: { attack: activity(cost) } } })) });
  assert.match(edit(13, 13), /26 PA/);
  assert.equal(edit(24, 1), null);
  assert.match(edit(5, "1d4"), /sem rolar dados/);
  a.system.activities.attack = activity(25);
  assert.equal(await sheet._onFeiticoRoll("b"), undefined);
  assert.equal(edit(21, 10), null);
  await sheet._onFeiticoUnassignTecnica("a");
  assert.equal(actor.items.length, 2);
  assert.equal(await sheet._onFeiticoRoll("b"), "activated");
});

test("native duplicates recheck concurrent creation and aborted dry runs never create a fourth reversal", async () => {
  const { actor } = fixture([spell("first", 5), spell("second", 5)]);
  const source = readFileSync(new URL("../module/documents/item.mjs", import.meta.url), "utf8");
  const method = source.match(/static async createDocuments\(data, context=\{\}\) \{[\s\S]*?\n  \}/)[0];
  class Boundary {
    static async createDocuments(data, { parent }) {
      await Promise.resolve();
      parent.items.push(...data);
      return data;
    }
  }
  const Native = new Function("Boundary", "Ruleset", "customizationCategory", "createReversals", "isReversal",
    `return class extends Boundary { ${method} }`)(Boundary, Ruleset, () => null, createReversals, isReversal);
  const add = (id, dryRun = false) => Native.createDocuments([spell(id, 4).toObject()], { parent: actor, dryRun });
  const results = await Promise.all([add("third"), add("fourth")]);
  assert.equal(results.flat().length, 1);
  await assert.rejects(add("fifth", true), /3 técnicas/);
  assert.equal(actor.items.length, 3);
});

test("double-clicking Create Manifestation creates only one heading and still allows replacing it", async () => {
  const { actor } = fixture();
  const create = id => {
    const header = spell(id, undefined, { slot: "inata" });
    return createReversals(actor, [header], {}, async () => {
      await Promise.resolve();
      actor.items.push(header);
      return [header];
    });
  };
  const copies = await Promise.all([create("one"), create("two")]);
  assert.equal(copies.flat().length, 1);
  assert.equal(actor.items.length, 1);
  const heading = spell("incoming", undefined, { slot: "inata" });
  assert.equal(reversalCreationIssue(actor, [heading], ["one"]), null);
  assert.match(reversalCreationIssue(actor, [heading, heading], ["one"]), /manifestação/);
});

test("overlapping edits and creation share the native write queue without waiting on unrelated updates", { timeout: 1500 }, async () => {
  const { actor, warnings } = fixture([spell("a", 10), spell("b", 10)]);
  const source = readFileSync(new URL("../module/documents/item.mjs", import.meta.url), "utf8");
  const methods = source.match(/static async updateDocuments\(updates=\[\], operation=\{\}\) \{[\s\S]*?static async _preUpdateOperation[\s\S]*?\n  \}/)[0];
  class Boundary {
    static async _preUpdateOperation() {}
    static async updateDocuments(updates, operation) {
      const item = actor.items.get(updates[0]._id);
      const system = updates[0].system;
      if (!system) return [];
      if (await this._preUpdateOperation([item], { ...operation, updates }) === false) return [];
      await this.updateDocuments([{ _id: item.id, name: "cosmetic" }], operation);
      item.system = system;
      return [item];
    }
  }
  const Native = new Function("Boundary", "updateReversals", "reversalEditIssue",
    `return class extends Boundary { ${methods} }`)(Boundary, updateReversals, reversalEditIssue);
  const edit = id => Native.updateDocuments([{ _id: id, system: spell(id, 15).system }], { parent: actor });
  const third = spell("third", 1);
  const results = await Promise.all([edit("a"), edit("b"), createReversals(actor, [third], {}, () => assert.fail())]);
  assert.equal(results.flat().length, 1);
  assert.equal(reversalStatus(actor).total, 25);
  assert.equal(warnings.length, 2);
});

test("native shortcuts and activity calls check the same lock before rolling or spending", async () => {
  const { actor, warnings } = fixture([spell("locked", 1)], []);
  const read = name => readFileSync(new URL(`../module/documents/${name}.mjs`, import.meta.url), "utf8");
  const source = read("item");
  const getter = source.match(/get reversalIssue\(\) \{[\s\S]*?\n  \}/)[0];
  const use = source.match(/async use\(config=\{\}, dialog=\{\}, message=\{\}\) \{[\s\S]*?\n  \}/)[0];
  const Item = new Function("reversalUseIssue", "impedimentoEsgotamento", `return class { ${getter} ${use} }`)(reversalUseIssue, () => null);
  const item = Object.assign(new Item(), actor.items[0].toObject(), { actor, isEmbedded: true, isOwner: true });
  await item.use();
  const activity = read("activity/mixin").match(/async use\(usage=\{\}, dialog=\{\}, message=\{\}\) \{[\s\S]*?\n    \}/)[0];
  const Activity = new Function(`return class { ${activity} }`)();
  await Object.assign(new Activity(), { item, canUse: true }).use();
  assert.equal(warnings.length, 2);
  assert.ok(warnings.every(msg => /Desperte/.test(msg)));
});

test("unrelated spells, 1.0 and NPCs with the actual feat remain usable", async () => {
  const item = spell("existing", 14);
  const { actor, sheet } = fixture([item, spell("other", 45, { parent: "inerente" })], []);
  assert.equal(await sheet._onFeiticoRoll("other"), "activated");
  actor.type = "npc";
  assert.match(reversalUseIssue(actor, item), /Adicione/);
  actor.items.push({ type: "feat", name: ability });
  assert.equal(await sheet._onFeiticoRoll("existing"), "activated");
  actor.type = "character";
  version = "1.0";
  assert.equal(await sheet._onFeiticoRoll("existing"), "activated");
  await sheet._onFeiticoCreateTecnica("inata");
  assert.equal(actor.items.length, 4);
});
