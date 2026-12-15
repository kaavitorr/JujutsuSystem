import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import * as YAML from "js-yaml";
import { selosMax, selosAtuais } from "../module/applications/activity/legacy2-activation.mjs";
import { bindHandSealInput, configureHandSeals } from "../module/applications/actor/jj/hand-seal-counter.mjs";
import { HAND_SEALS_DESCRIPTION, HAND_SEALS_REQUIREMENT, HAND_SEALS_RULES_VERSION,
  handSealCounter, handSealEdits, handSealProgressUpdates, handSealsRestUpdates } from "../module/systems/legacy2-hand-seals.mjs";
import { specializationDocuments } from "../utils/especializacoes-2-0.mjs";

export function sealFeat(name = "Selos de Mão") {
  return { type: "feat", name, system: { identifier: name === "Selos de Mão" ? "selos-de-mao" : "" },
    flags: { "jujutsu-system": { especializacao: { caminho: "Selos e Encantamentos" } } },
    getFlag(scope, key) { return this.flags[scope]?.[key]; } };
}
const actor = (names = ["Selos de Mão"], bonus = 0) => ({ items: names.map(sealFeat), flags: { "jujutsu-system": { selosBonus: bonus } } });

test("Selos de Mão starts with eight uses and grows once per additional learned ability", () => {
  assert.equal(selosMax(actor()), 8);
  assert.equal(selosMax(actor(["Selos de Mão", "Selos Complexos"])), 9);
  assert.equal(selosMax(actor(["Selos de Mão", "Selos Complexos", "Encantamentos"])), 10);
  assert.equal(selosMax(actor(["Selos de Mão", "Selos Complexos", "Selos Complexos"])), 9);
});
test("hand seals require the base feature and retain configured positive and negative bonuses", () => {
  assert.equal(selosMax(actor([])), 0);
  assert.equal(selosMax(actor(["Encantamentos"])), 0);
  assert.equal(selosMax(actor(undefined, 6)), 14);
  assert.equal(selosMax(actor(undefined, -3)), 5);
  assert.equal(selosMax(actor(undefined, -30)), 0);
});
function apply(actor, updates) {
  for (const [path, value] of Object.entries(updates)) {
    const parts = path.split("."), key = parts.pop(); let target = actor;
    for (const part of parts) target = target[part] ??= {};
    target[key] = structuredClone(value);
  }
}
test("only the base specialization shows the counter, even with no uses left", () => {
  const a = actor(["Encantamentos"]);
  a.flags["jujutsu-system"].selos = 3;
  assert.equal(handSealCounter(a), null);
  assert.equal(handSealEdits(a, { max: 9 }), null);
  a.items.push(sealFeat());
  apply(a, handSealEdits(a, { max: 0 }));
  assert.deepEqual(handSealCounter(a), { value: 0, max: 0, automatic: 9, pct: 0 });
  assert.equal(selosAtuais(a), 0);
  apply(a, handSealEdits(a, { reset: true }));
  assert.equal(selosMax(a), 9);
  assert.equal(selosAtuais(a), 0);
});

test("a manual limit preserves modifiers, follows progression and is restored by rest", () => {
  for (const type of ["character", "npc"]) {
    const a = actor(undefined, -3);
    a.type = type;
    apply(a, handSealProgressUpdates(a, { learnedBase: true }));
    apply(a, handSealEdits(a, { value: 3 }));
    apply(a, handSealEdits(a, { max: 12 }));
    assert.deepEqual(handSealCounter(a), { value: 3, max: 12, automatic: 5, pct: 25 });
    assert.equal(a.flags["jujutsu-system"].selosBonus, -3);
    a.items.push(sealFeat("Selos Complexos"));
    apply(a, handSealProgressUpdates(a));
    assert.equal(selosMax(a), 13);
    assert.equal(selosAtuais(a), 4);
    apply(a, handSealsRestUpdates(a));
    assert.equal(selosAtuais(a), 13);
    apply(a, handSealEdits(a, { reset: true }));
    assert.equal(selosMax(a), 6);
    assert.equal(a.flags["jujutsu-system"].selos, 6);
    assert.deepEqual(handSealProgressUpdates(a), {});
  }
});

test("the sidebar and configuration use Portuguese seal labels in both Foundry locales", () => {
  const labels = lang => JSON.parse(readFileSync(new URL(`../lang/${lang}.json`, import.meta.url))).JUJUTSU.HandSeals;
  const pt = labels("pt-br");
  assert.equal(pt.Title, "Selos de Mão");
  assert.equal(pt.Configure, "Configurar Selos de Mão");
  assert.deepEqual(labels("en"), pt);
});

test("sidebar edits only the seal flag and checks permissions, bounds, cancel and reset", async t => {
  const a = actor(), writes = [], warnings = [], input = {};
  a.isOwner = true;
  a.update = async updates => { writes.push(updates); apply(a, updates); };
  const sheet = { actor: a, isEditable: true, element: { querySelector: () => input } };
  let choice = "save", version = "2.0";
  const wait = async options => {
    assert.equal(options.position.width, 380);
    assert.ok(options.classes.includes("jj2-hand-seal-dialog"));
    return options.buttons.find(b => b.action === choice).callback(null, null,
      { element: { querySelector: () => ({ valueAsNumber: 4 }) } });
  };
  const globals = { game: { settings: { get: () => version } }, _loc: key => key,
    ui: { notifications: { warn: msg => warnings.push(msg) } }, foundry: { applications: { api: { DialogV2: { wait } } } } };
  for (const [key, value] of Object.entries(globals)) {
    const old = globalThis[key];
    t.after(() => { if (old === undefined) delete globalThis[key]; else globalThis[key] = old; });
    globalThis[key] = value;
  }
  bindHandSealInput(sheet);
  const change = async value => {
    input.valueAsNumber = value;
    let stopped = false;
    await input.onchange({ stopPropagation() { stopped = true; } });
    assert.ok(stopped);
  };
  await change(7);
  for (const value of [-1, 1.5, NaN, 9]) await change(value);
  assert.equal(warnings.length, 4);
  assert.deepEqual(writes, [{ "flags.jujutsu-system.selos": 7 }]);
  await configureHandSeals(sheet);
  assert.deepEqual(writes[1], { "flags.jujutsu-system.selosAjuste": -4, "flags.jujutsu-system.selos": 4 });
  choice = "cancel";
  await configureHandSeals(sheet);
  assert.equal(writes.length, 2);
  choice = "reset";
  await configureHandSeals(sheet);
  assert.equal(selosMax(a), 8);
  assert.equal(selosAtuais(a), 4);
  a.isOwner = false;
  await change(2);
  await configureHandSeals(sheet);
  a.isOwner = true;
  version = "1.0";
  await change(1);
  await configureHandSeals(sheet);
  assert.equal(writes.length, 3);
});

test("upgrading three to eight preserves spent uses and never grants the five extra uses twice", () => {
  const a = actor(); a.flags["jujutsu-system"].selos = 1;
  const updates = handSealProgressUpdates(a); assert.equal(updates["flags.jujutsu-system.selos"], 6);
  apply(a, updates); assert.deepEqual(handSealProgressUpdates(a), {});
  a.flags["jujutsu-system"].selos = 0; assert.deepEqual(handSealProgressUpdates(a), {});
});
test("learning grants eight initially and only one for a new distinct path ability", () => {
  const a = actor(); apply(a, handSealProgressUpdates(a, { learnedBase: true }));
  assert.equal(a.flags["jujutsu-system"].selos, 8); a.flags["jujutsu-system"].selos = 2;
  a.items.push(sealFeat("Selos Complexos")); apply(a, handSealProgressUpdates(a));
  assert.equal(a.flags["jujutsu-system"].selos, 3);
  a.items.push(sealFeat("Selos Complexos")); assert.deepEqual(handSealProgressUpdates(a), {});
});
test("both actor types recover the exact current capacity, including configured bonuses", () => {
  for (const type of ["character", "npc"]) {
    const a = actor(["Selos de Mão", "Selos Complexos", "Encantamentos"], -3); a.type = type;
    a.flags["jujutsu-system"].selos = 0; const updates = handSealsRestUpdates(a);
    assert.equal(updates["flags.jujutsu-system.selos"], 7); apply(a, updates);
    assert.deepEqual(handSealProgressUpdates(a), {});
  }
});
test("the shipped feat and generator contain the eight-use rule with the same stable identity", () => {
  const source = YAML.load(readFileSync(new URL("../packs/_source/geral-2-0/jj2a000000000002.yml", import.meta.url), "utf8"));
  const generated = specializationDocuments.find(item => item.name === "Selos de Mão");
  for (const item of [source, generated]) {
    assert.equal(item._id, "jj2a000000000002"); assert(item.system.description.value.includes(HAND_SEALS_DESCRIPTION));
    assert.equal(item.flags["jujutsu-system"].handSealsRulesVersion, HAND_SEALS_RULES_VERSION);
    assert.deepEqual(item.flags["jujutsu-system"].especializacao.requisitos, [HAND_SEALS_REQUIREMENT]);
  }
});
test("forgetting and relearning an ability cannot restore spent seals", () => {
  const a = actor(["Selos de Mão", "Selos Complexos"]); apply(a, handSealProgressUpdates(a, { learnedBase: true }));
  a.flags["jujutsu-system"].selos = 0; const extra = a.items.pop(); apply(a, handSealProgressUpdates(a));
  a.items.push(extra); apply(a, handSealProgressUpdates(a)); assert.equal(a.flags["jujutsu-system"].selos, 0);
  const base = a.items.shift(); apply(a, handSealProgressUpdates(a));
  a.items.unshift(base); apply(a, handSealProgressUpdates(a, { learnedBase: true })); assert.equal(a.flags["jujutsu-system"].selos, 0);
});
