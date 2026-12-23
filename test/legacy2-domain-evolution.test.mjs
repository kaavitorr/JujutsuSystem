import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { offerDomainEvolution } from "../module/applications/actor/jj/domain-evolution-2.mjs";
import { feiticoProgression2 } from "../module/applications/actor/jj/legacy2-feitico.mjs";
import { COMPLETE, OPEN, availableDomainStages, domainAttempt, domainRestUpdates, expansionStage } from "../module/systems/legacy2-domain.mjs";
import * as tree from "../module/systems/especializacoes-2.mjs";
import { domainShortcut, useDomainShortcut, canEndDomain, endDomainShortcut, refreshDomainShortcuts } from "../module/applications/actor/jj/domain-shortcut-2.mjs";
import { encerrarDominio } from "../module/applications/actor/jj/domain-exhaustion.mjs";

const ns = "jujutsu-system", incomplete = "Domínio Incompleto", empty = "Barreira Vazia";
const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const graph = JSON.parse(read("test/fixtures/creation-combat-styles.json")).graph;
const docs = graph.map(node => ({
  name: node.nome, uuid: "Compendium." + node.nome, flags: { [ns]: { especializacao: node } },
  toObject() { return { type: "feat", name: this.name, flags: structuredClone(this.flags), system: {} }; }
}));
const feat = (actor, name) => ({ actor, type: "feat", name, canUse: true, system: {} });
const available = actor => tree.escolhasRestritas(actor).find(group => group.id === "progressao-dominio")?.disponiveis;

async function fixture(level = 6, learned = [incomplete, empty]) {
  const flags = { especializacoes: learned, custosEspecializacoes: learned.map(nome => ({ nome, custo: "normal" })) };
  const env = { version: "2.0", accept: true, faces: [20], prompts: [], messages: [], rolls: [], warnings: [], writes: [] };
  const actor = { uuid: "Actor.test", type: "character", isOwner: true, items: [],
    system: { details: { level }, legacy2: { actions: { value: 1 } }, energy: { total: 5 } },
    getFlag: (_, key) => flags[key],
    async setFlag(_, key, value) { await this.update({ [`flags.${ns}.${key}`]: value }); },
    async update(data) {
      env.writes.push(data);
      for (const [key, value] of Object.entries(data)) flags[key.split(".").at(-1)] = structuredClone(value);
    },
    async deleteEmbeddedDocuments(_, ids) { this.items = this.items.filter(item => !ids.includes(item.id)); }
  };
  globalThis.game = {
    settings: { get: (_, key) => ({ rulesetVersion: env.version, messageMode: "gm", disableSpiritAndTrauma: env.disabled })[key] },
    time: { components: { day: 215, year: 2018 } }, user: { isGM: false },
    combat: { started: true, getCombatantsByActor: () => [{ actor }] },
    packs: new Map([["jujutsu-compendium.geral-2-0", { getDocuments: async () => docs }]])
  };
  globalThis.foundry = {
    applications: { api: { DialogV2: { wait: async dialog => {
      env.prompts.push(dialog);
      return env.onPrompt ? env.onPrompt() : dialog.buttons[env.accept ? 0 : 1].callback();
    } } } },
    utils: { mergeObject: (o, patch) => Object.assign(o, patch) }
  };
  globalThis.CONFIG = { JUJUTSU: {} };
  globalThis.fromUuid = async uuid => docs.find(d => d.uuid === uuid);
  globalThis.Item = { implementation: { create(item, { parent }) {
    parent.items.push({ ...item, id: item.name, getFlag: (scope, key) => item.flags[scope][key] });
  } } };
  globalThis.ui = { notifications: { warn: message => env.warnings.push(message), error: assert.fail } };
  globalThis.ChatMessage = { getSpeaker: () => ({ actor: actor.uuid }) };
  globalThis.Roll = class {
    constructor(formula) { env.rolls.push(formula); }
    async evaluate() {
      this.dice = [{ results: env.faces.map(result => ({ result })) }];
      this.total = 40; // Only natural faces, never the roll total, determine success.
      return this;
    }
    async toMessage(data, options) { env.messages.push({ data, options }); }
  };
  await tree.obterGrafo();
  return { actor, flags, env };
}

async function sidebar(level = 6, learned = [incomplete, empty]) {
  const f = await fixture(level, learned);
  const { actor, env, flags } = f;
  CONFIG.DND5E = { abilities: {} };
  actor.flags = { [ns]: flags };
  actor.system.energy.total = 150;
  actor.system.legacy2.actions.value = 6;
  actor.update = async patch => {
    env.writes.push(patch);
    for (const [path, value] of Object.entries(patch)) {
      const keys = path.split("."), key = keys.pop();
      const parent = keys.reduce((obj, k) => obj[k] ??= {}, actor);
      if (key.startsWith("-=")) delete parent[key.slice(2)];
      else parent[key] = structuredClone(value);
    }
    return actor;
  };
  foundry.utils.escapeHTML = String;
  ChatMessage.create = async data => env.messages.push({ data });
  env.onPrompt = () => {
    const dialog = env.prompts.at(-1);
    if (dialog.window.title === "Evolução de domínio") return env.accept;
    return env.cancel ? null : dialog.buttons[0].callback(null, null, { element: {
      querySelector: selector => ({ value: String(selector.includes("seals") ? env.seals ?? 0 : env.choice ?? 0) })
    } });
  };
  return f;
}

test("the 2.0 shortcut is shared by both character layouts and NPCs, and requires a usable domain", async () => {
  const sheet = read("module/applications/actor/api/base-actor-sheet.mjs");
  assert.match(sheet, /jj2ExpandDomain:.*useDomainShortcut/);
  assert.match(read("templates/actors/parts/jj2-sidebar-actions.hbs"), /data-action="jj2ExpandDomain"/);
  for (const name of ["character-sidebar-hunter-2", "npc-sidebar-2"]) {
    assert.match(read("templates/actors/" + name + ".hbs"), /jj2-sidebar-actions/);
  }
  const { actor, flags, env } = await sidebar(5);
  const stages = () => availableDomainStages(actor).map(x => x.stage);
  assert.deepEqual(stages(), []);
  actor.system.details.level = 6;
  assert.deepEqual(stages(), ["incomplete"]);
  flags.especializacoes = [empty, "Domínio Simples"];
  assert.deepEqual(stages(), []);
  actor.type = "npc";
  actor.system.legacy2.nd = 10;
  actor.items.push({ type: "feat", name: "Renomeada", system: { identifier: "expansao-de-dominio" } });
  assert.deepEqual(stages(), ["complete"]);
  env.version = "1.0";
  assert.deepEqual(stages(), []);
});

test("the sidebar opens an incomplete domain once and grants early complete on a natural 20", async () => {
  const { actor, env, flags } = await sidebar();
  await Promise.all([useDomainShortcut(actor), useDomainShortcut(actor)]);
  assert.equal(actor.system.energy.total, 100);
  assert.equal(actor.system.legacy2.actions.value, 1);
  assert.equal(flags.dominio2.ativo, true);
  assert.ok(flags.upkeep[flags.dominio2.atividade]);
  assert.deepEqual(env.rolls, ["1d20"]);
  assert.equal(availableDomainStages(actor)[0].stage, "complete");
  assert.equal(await encerrarDominio(actor), true);
  assert.deepEqual(flags.upkeep, {});
  await useDomainShortcut(actor);
  assert.equal(actor.system.energy.total, 100, "exhaustion blocks reopening");
});

test("complete rolls both dice, open needs no roll and incomplete needs Barreira Vazia for the shortcut", async () => {
  const complete = await sidebar(10, [COMPLETE, empty]);
  complete.env.faces = [20, 20];
  await useDomainShortcut(complete.actor);
  assert.deepEqual(complete.env.rolls, ["2d20"]);
  assert.equal(availableDomainStages(complete.actor)[0].stage, "open");
  for (const [level, learned] of [[16, [OPEN, COMPLETE, empty]], [6, [incomplete]]]) {
    const { actor, env, flags } = await sidebar(level, learned);
    await useDomainShortcut(actor);
    assert.deepEqual(env.rolls, []);
    assert.equal(!!flags.dominio2?.ativo, level === 16);
    if (level === 6) assert.equal(env.prompts.length, 0);
    if (level === 16) assert.match(env.messages[0].data.content, /200 m/);
  }
});

test("the opening shortcut requires a current combat participant, the stage prerequisites and an unused attempt", async () => {
  const { actor, env, flags } = await sidebar();
  assert.ok(domainShortcut(actor));
  const combat = game.combat;
  for (const invalid of [null, { ...combat, started: false }, { ...combat, getCombatantsByActor: () => [] },
    { ...combat, getCombatantsByActor: () => [{ actor: { uuid: "Actor.other" } }] }]) {
    game.combat = invalid;
    assert.equal(domainShortcut(actor), null);
  }
  game.combat = combat;
  flags.dominioTentouFechar = true;
  assert.equal(domainShortcut(actor), null);
  await actor.update(domainRestUpdates(actor, { type: "long" }));
  assert.ok(domainShortcut(actor));
  actor.system.details.level = 10;
  flags.especializacoes = [incomplete, empty, COMPLETE];
  flags.dominioDiaSemBarreiras = "2018:215";
  assert.equal(domainShortcut(actor), null, "learning complete cannot bypass a daily limit via incomplete");
  game.time.components.day++;
  assert.ok(domainShortcut(actor));
  flags.dominio2 = { ativo: true };
  assert.equal(domainShortcut(actor), null);
  flags.dominio2 = { ativo: false, fim: 0 };
  game.time.worldTime = 599;
  assert.equal(domainShortcut(actor), null);
  game.time.worldTime++;
  assert.ok(domainShortcut(actor));
  assert.deepEqual(env.rolls, []);
  assert.equal(env.prompts.length, 0);
});

test("the shortcut only offers affordable choices and rechecks eligibility before paying", async () => {
  const { actor, flags, env } = await sidebar();
  const { actions } = actor.system.legacy2;
  actor.system.energy.total = 49;
  assert.equal(domainShortcut(actor), null);
  actor.system.energy.total = 50;
  actions.value = 4;
  assert.equal(domainShortcut(actor), null);
  actor.items.push(feat(actor, "Selos de Mão"));
  flags.selos = 1;
  assert.ok(domainShortcut(actor));
  actor.statuses = new Set(["jj-desorientado"]);
  assert.equal(domainShortcut(actor), null);
  actor.statuses = new Set(["jj-enfurecido"]);
  assert.equal(domainShortcut(actor), null);
  actor.statuses.clear();
  env.seals = 1;
  const confirm = env.onPrompt;
  env.onPrompt = () => { game.combat.started = false; return confirm(); };
  await useDomainShortcut(actor);
  assert.doesNotMatch(env.prompts[0].content, /<option value="0">0 ·/);
  assert.deepEqual(env.writes, []);
  assert.deepEqual(env.rolls, []);
});

test("cancellation, stale ownership and insufficient resources preserve both pools and attempts", async () => {
  for (const change of [f => { f.env.cancel = true; }, f => { f.actor.isOwner = false; },
    f => { f.actor.system.energy.total = 49; }, f => { f.actor.system.legacy2.actions.value = 4; },
    f => { f.actor.limited = true; }, f => { f.actor.system.legacy2.espirito = { value: 0, max: 6 }; }]) {
    const f = await sidebar();
    change(f);
    if (!f.env.cancel) assert.equal(domainShortcut(f.actor), null);
    await useDomainShortcut(f.actor);
    assert.deepEqual(f.env.writes, []);
    assert.deepEqual(f.env.rolls, []);
  }
});

test("the sidebar delegates a configured domain to its actual activity without a second payment or roll", async () => {
  const { actor, env } = await sidebar();
  const item = { type: "spell", actor, id: "custom", name: "Templo", system: { domainExpansion: "incomplete" } };
  let uses = 0;
  const activity = { item, id: "cast", name: "Expandir", canUse: true, use: async () => { uses++; } };
  item.system.activities = new Map([[activity.id, activity]]);
  actor.items.push(item);
  await useDomainShortcut(actor);
  assert.equal(uses, 1);
  item.system.activities.clear();
  item.system.activation = { value: 3 };
  item.canUse = true;
  item.use = async () => { uses++; };
  actor.system.legacy2.actions.value = 2;
  assert.equal(domainShortcut(actor), null);
  actor.system.legacy2.actions.value = 3;
  await useDomainShortcut(actor);
  assert.equal(uses, 2);
  assert.deepEqual(env.writes, []);
  assert.deepEqual(env.rolls, []);
});

test("a configured expansion checks both energy pools, custom resources, visibility and valid action reductions without writes", async () => {
  const { actor, env, flags } = await sidebar();
  const item = { type: "spell", actor, name: "Templo", system: { domainExpansion: "incomplete" } };
  const activity = { item, type: "utility", canUse: true, activation: { value: 4 }, consumption: { targets: [
    { target: "energy.total", value: "20" }, { target: "energy.generated", value: "3" }
  ] }, flags: { [ns]: { resourceCost: { id: "focus", amount: 2 } } } };
  item.system.activities = new Map([["cast", activity]]);
  actor.items.push(item);
  flags.customResources = [{ id: "focus", current: 1 }];
  actor.system.energy = { total: 20, generated: 3 };
  assert.equal(domainShortcut(actor), null);
  flags.customResources[0].current = 2;
  assert.ok(domainShortcut(actor), "use the configured price, not a second reservation of 50 PA");
  activity.isHidden = true;
  assert.equal(domainShortcut(actor), null);
  activity.isHidden = false;
  actor.system.energy.total--;
  assert.equal(domainShortcut(actor), null);
  actor.system.energy.total++;
  actor.system.energy.generated--;
  assert.equal(domainShortcut(actor), null);
  actor.system.energy.generated++;
  actor.system.legacy2.actions.value = 3;
  assert.equal(domainShortcut(actor), null);
  actor.items.push(feat(actor, "Selos de Mão"));
  flags.selos = 1;
  assert.ok(domainShortcut(actor));
  assert.deepEqual(env.writes, []);
  assert.deepEqual(env.rolls, []);
  assert.equal(flags.selos, 1);
  let config;
  activity.use = async c => { config = c; };
  await useDomainShortcut(actor);
  assert.equal(config.legacy2.selos, 1);
});

test("an open sheet redraws its sidebar only when combat participation changes eligibility", async () => {
  const { actor } = await sidebar();
  const renders = [];
  let visible = false;
  const sheet = { rendered: true, document: actor, constructor: { PARTS: { sidebar: {} } },
    element: { querySelector: () => ({ querySelector: () => visible }) },
    render({ parts }) { renders.push(parts); visible = !!domainShortcut(actor); } };
  foundry.applications.instances = new Map([["sheet", sheet]]);
  refreshDomainShortcuts();
  refreshDomainShortcuts();
  assert.equal(visible, true);
  game.combat.getCombatantsByActor = () => [];
  refreshDomainShortcuts();
  assert.equal(visible, false);
  assert.deepEqual(renders, [["sidebar"], ["sidebar"]]);
});

test("a failed evolution leaves the paid domain active and it can end even after losing its specialization", async () => {
  const { actor, env, flags } = await sidebar();
  env.faces = [18];
  flags.selos = 4;
  actor.items.push(feat(actor, "Selos de Mão"), feat(actor, "Forma Dominada"));
  env.seals = 3;
  actor.system.legacy2.actions.value = 2;
  await useDomainShortcut(actor);
  assert.deepEqual(env.rolls, ["1d20"]);
  assert.equal(flags.selos, 1);
  assert.equal(actor.system.legacy2.actions.value, 0);
  assert.equal(flags.dominioTentouFechar, true);
  flags.especializacoes = [];
  assert.equal(domainShortcut(actor), null);
  assert.equal(canEndDomain(actor), true);
  foundry.applications.api.DialogV2.confirm = async () => true;
  await endDomainShortcut(actor);
  assert.equal(flags.dominio2.ativo, false);
  assert.equal(domainShortcut(actor), null);
  assert.deepEqual(flags.upkeep, {});
});

test("Sem Barreiras stays available for a participant without a further roll, including its closed form", async () => {
  const { actor, env, flags } = await sidebar(16, [COMPLETE, OPEN, empty]);
  game.combat.started = false;
  assert.equal(domainShortcut(actor), null);
  game.combat.started = true;
  assert.ok(domainShortcut(actor));
  env.choice = 1;
  await useDomainShortcut(actor);
  assert.equal(flags.dominio2.ativo, true);
  assert.match(env.messages[0].data.content, /20 m/);
  assert.deepEqual(env.rolls, []);
  assert.equal(flags.dominioDiaSemBarreiras, undefined);
});

test("a specialization in the sidebar uses the normal upkeep hook once and disappears when ended", async () => {
  const callbacks = new Map();
  globalThis.Hooks = { on: (name, callback) => callbacks.set(name, callback) };
  const { getActorUpkeeps } = await import("../module/applications/actor/jj/constant-cost.mjs");
  const { actor, flags } = await sidebar();
  foundry.utils.isEmpty = obj => !Object.keys(obj).length;
  await useDomainShortcut(actor);
  assert.equal(getActorUpkeeps(actor)[0].value, 6);
  const nextTurn = () => callbacks.get("combatTurnChange")({ combatants: new Map([["c", { actor }]]) }, {}, { combatantId: "c" });
  await nextTurn();
  assert.equal(actor.system.energy.total, 94);
  await encerrarDominio(actor);
  await nextTurn();
  assert.equal(actor.system.energy.total, 94);
  assert.deepEqual(getActorUpkeeps(actor), []);
  assert.deepEqual(flags.upkeep, {});
  delete globalThis.Hooks;
});

test("a natural 20 and then two natural 20s grant both stages before level 10 without spending choices", async () => {
  const { actor, flags, env } = await fixture(6, [incomplete, empty, "Sentir Maldição", "Punho Devastador", "Passo Esguio", "Domínio Simples"]);
  const regular = tree.escolhasDisponiveis(actor), costs = structuredClone(flags.custosEspecializacoes);
  assert.equal(available(actor), 1);
  await offerDomainEvolution(feat(actor, incomplete));
  assert.match(env.prompts[0].content, /risco de morte/);
  assert.match(env.prompts[0].content, /descanso longo/);
  assert.equal(env.messages[0].options.messageMode, "gm");
  assert.deepEqual(flags.especializacoesConcedidas, [COMPLETE]);
  assert.equal(feiticoProgression2(actor).proficiencia.id, "expansao");
  assert.equal(env.writes.length, 2);
  assert.equal(env.writes[0][`flags.${ns}.dominio2`].ativo, true);
  assert.equal(env.writes[1][`flags.${ns}.dominioTentouFechar`], true);
  const node = (await tree.obterGrafo()).porNome.get(COMPLETE);
  assert.equal(tree.avaliarRequisitoDaArvore(actor, node, "10º nível de personagem").despertado, true);
  await offerDomainEvolution(feat(actor, incomplete));
  assert.equal(env.prompts.length, 1);
  env.faces = [20, 20];
  await offerDomainEvolution(feat(actor, COMPLETE));
  await offerDomainEvolution(feat(actor, COMPLETE));
  assert.deepEqual(env.rolls, ["1d20", "2d20"]);
  assert.deepEqual(flags.especializacoesConcedidas, [COMPLETE, OPEN]);
  assert.deepEqual(actor.items.map(item => item.name), [COMPLETE, OPEN]);
  assert.equal(feiticoProgression2(actor).proficiencia.id, "semBarreiras");
  assert.equal(tree.escolhasDisponiveis(actor), regular);
  assert.equal(available(actor), 1);
  assert.deepEqual(flags.custosEspecializacoes, costs);
  assert.equal(actor.system.legacy2.actions.value, 1);
  assert.equal(actor.system.energy.total, 5);
  assert.equal(await tree.revogarConcessao(actor, OPEN), false);
  game.user.isGM = true;
  assert(await tree.revogarConcessao(actor, OPEN));
  await tree.conceder(actor, OPEN);
  assert.equal(feiticoProgression2(actor).proficiencia.id, "expansao");
});

test("declining, dismissing, leaving combat or missing the compendium preserves the attempt", async () => {
  const { actor, env } = await fixture();
  const item = feat(actor, incomplete);
  env.accept = false;
  await offerDomainEvolution(item);
  env.onPrompt = () => null;
  await offerDomainEvolution(item);
  env.onPrompt = () => { game.combat.started = false; return true; };
  await offerDomainEvolution(item);
  game.combat.started = true;
  env.onPrompt = () => true;
  game.packs.clear();
  await offerDomainEvolution(item);
  assert.equal(env.prompts.length, 4);
  assert.equal(env.warnings.length, 1);
  assert.deepEqual(env.rolls, []);
  // A expansão ocorreu, mas a tentativa de evolução não foi gasta.
  assert.equal(env.writes.length, 1);
  assert.deepEqual(Object.keys(env.writes[0]), [`flags.${ns}.dominio2`]);
  assert.equal(env.writes[0][`flags.${ns}.dominio2`].ativo, true);
});

test("incomplete requires an active participant, level 6, Barreira Vazia and a usable source", async () => {
  const { actor, env, flags } = await fixture(5);
  const eligible = () => domainAttempt(actor, "incomplete");
  assert.equal(eligible(), null);
  actor.system.details.level = 6;
  flags.especializacoes = [incomplete];
  assert.equal(eligible(), null);
  actor.items.push({ type: "feat", name: "Renomeada", system: { identifier: "barreira-vazia" } });
  assert.equal(eligible().target, COMPLETE);
  actor.system.legacy2.espirito = { max: 10, value: 0 };
  assert.equal(eligible(), null);
  env.disabled = true;
  assert(eligible());
  env.version = "1.0";
  assert.equal(eligible(), null);
  env.version = "2.0";
  actor.itemTypes = { class: [{ system: { identifier: "restringido" } }] };
  assert.equal(eligible(), null);
  actor.itemTypes.class = [];
  actor.isOwner = false;
  assert.equal(eligible(), null);
  actor.isOwner = true;
  game.combat.started = false;
  assert.equal(eligible(), null);
  game.combat.started = true;
  game.combat.getCombatantsByActor = () => [];
  assert.equal(eligible(), null);
});

test("NPCs use ND and never duplicate a stage already dragged onto the sheet", async () => {
  const { actor, env } = await fixture(1);
  actor.type = "npc";
  actor.system.legacy2.nd = 6;
  actor.items.push(feat(actor, COMPLETE));
  await offerDomainEvolution(feat(actor, incomplete));
  assert.equal(env.prompts.length, 0);
  actor.items.pop();
  await offerDomainEvolution(feat(actor, incomplete));
  assert.deepEqual(env.rolls, ["1d20"]);
  assert.equal(feiticoProgression2(actor).proficiencia.id, "expansao");
});

test("a failed 1d20 persists across combats and short rests until a long rest", async () => {
  const { actor, flags, env } = await fixture();
  env.faces = [19];
  const item = feat(actor, incomplete);
  await Promise.all([offerDomainEvolution(item), offerDomainEvolution(item)]);
  game.combat = { ...game.combat };
  await actor.update(domainRestUpdates(actor, { type: "short", newDay: true }));
  await offerDomainEvolution(item);
  assert.deepEqual(env.rolls, ["1d20"]);
  assert.equal(flags.especializacoesConcedidas, undefined);
  await actor.update(domainRestUpdates(actor, { type: "long" }));
  await offerDomainEvolution(item);
  assert.deepEqual(env.rolls, ["1d20", "1d20"]);
});

test("if an embedded grant is refused, its rolled stage and attempt are both restored", async () => {
  const { actor, flags, env } = await fixture();
  actor.performBulkUpdate = ({ actor: patch }) => actor.update(patch);
  await offerDomainEvolution(feat(actor, incomplete));
  assert.equal(tree.tem(actor, COMPLETE), false);
  assert.equal(tree.dominioDespertado(actor, COMPLETE), false);
  assert.deepEqual(flags.dominiosDespertados, []);
  assert.equal(domainAttempt(actor, "incomplete").target, COMPLETE);
  assert.match(env.messages[0].data.flavor, /não registrada/);
});

test("one natural 20 out of two fails, and only the next game day or a new-day rest refreshes the attempt", async () => {
  const { actor, env } = await fixture(10, [COMPLETE]);
  env.faces = [20, 19];
  const cast = () => offerDomainEvolution({ type: "spell", actor, name: "Meu domínio", system: { domainExpansion: "complete" } });
  await cast();
  assert.equal(tree.tem(actor, OPEN), false);
  await actor.update(domainRestUpdates(actor, { type: "long", newDay: false }));
  await cast();
  assert.equal(env.rolls.length, 1);
  game.time.components.day++;
  await cast();
  await actor.update(domainRestUpdates(actor, { newDay: true }));
  await cast();
  assert.deepEqual(env.rolls, ["2d20", "2d20", "2d20"]);
  assert.match(env.prompts[0].content, /uma vez por dia/);
});

test("only intended domain activations count, including named techniques and per-activity variants", () => {
  const item = { type: "spell", name: "Expansão de Domínio: Santuário", system: {} };
  assert.equal(expansionStage(item), "complete");
  assert.equal(expansionStage(item, { name: "Domínio Incompleto" }), "incomplete");
  assert.equal(expansionStage(item, { name: "Expansão sem Barreiras" }), null);
  for (const name of ["Domínio Simples", "Expansão Especial", "Choque de Domínios", "Reverter Esgotamento"]) {
    assert.equal(expansionStage({ ...item, name }), null);
  }
  item.system.domainExpansion = "none";
  assert.equal(expansionStage(item), null);
  item.system.domainExpansion = "incomplete";
  assert.equal(expansionStage(item), "incomplete");
});

test("native item and activity use prompt exactly once after payment, never on display, cancellation or blocked use", async () => {
  const { actor, env } = await fixture();
  env.accept = false;
  const item = feat(actor, incomplete);
  const source = read("module/documents/item.mjs");
  const method = source.match(/  async use\(config=\{\}, dialog=\{\}, message=\{\}\) \{[\s\S]*?\n  \}/)[0];
  let paid = false;
  item.use = new Function("consumirPAItem", "offerDomainEvolution", `return class { ${method} }.prototype.use`)
    (async () => paid, offerDomainEvolution);
  item.displayCard = async message => message?.create === false ? {} : { id: "card" };
  await item.displayCard();
  await item.use();
  paid = true;
  await item.use({}, {}, { create: false });
  assert.equal(env.prompts.length, 0);
  assert.equal((await item.use()).id, "card");
  assert.equal(env.prompts.length, 1);

  const body = read("module/documents/activity/mixin.mjs").match(/async use\(usage=\{\}, dialog=\{\}, message=\{\}\) \{[\s\S]*?\n    \}/)[0];
  const deps = { TargetsField: { getDescriptors: () => [] }, Hooks: { call: () => true }, offerDomainEvolution,
    hasLegacy2Activation: () => false, isHubCombatChatEnabled: () => false, isCombatChatCard: () => false };
  const use = new Function(...Object.keys(deps), `return class { ${body} }.prototype.use`)(...Object.values(deps));
  let cancel = true, followups = 0;
  const activity = {
    item, use, id: "act", canUse: false, metadata: { usage: { dialog: { async create() { if (cancel) throw Error(); } } } },
    _prepareUsageConfig: value => value, _requiresConfigurationDialog: () => true, _prepareUsageScaling() {},
    consume: async () => paid ? {} : false, _finalizeMessageConfig() {}, _finalizeUsage() {},
    _createUsageMessage: item.displayCard, createConsumedFlag() {}, _triggerSubsequentActions() { followups++; }
  };
  item.type = "spell";
  item.name = "Horizonte";
  item.isEmbedded = item.isOwner = true;
  item.clone = () => item;
  item.system.domainExpansion = "incomplete";
  item.system.activities = { size: 1, filter: fn => [activity].filter(fn), get: () => activity };
  await item.use();
  activity.canUse = true;
  await item.use();
  cancel = false;
  paid = false;
  await item.use();
  assert.equal(env.prompts.length, 1);
  paid = true;
  assert.equal((await item.use()).message.id, "card");
  assert.equal(env.prompts.length, 2);
  assert.equal(followups, 1);
  assert.equal(env.rolls.length, 0);
});
