import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const ns = "jujutsu-system", reverse = "Energia Reversa", offense = "Reversão Ofensiva";
const graph = JSON.parse(readFileSync(new URL("./fixtures/creation-combat-styles.json", import.meta.url))).graph;
const docs = graph.filter(node => node.categoria === reverse).map(node => ({
  name: node.nome, uuid: "Item." + node.nome, flags: { [ns]: { especializacao: node } },
  toObject() { return { type: "feat", name: this.name, flags: structuredClone(this.flags) }; }
}));
const watchers = new Set(), effectWatchers = new Set();
globalThis.Hooks = {
  on(event, fn) {
    if (event === "updateActor") watchers.add(fn);
    if (event === "updateActiveEffect") effectWatchers.add(fn);
    return fn;
  },
  off(event, fn) {
    if (event === "updateActor") watchers.delete(fn);
    if (event === "updateActiveEffect") effectWatchers.delete(fn);
  }
};
class Application {
  element = { classList: { toggle() {} }, dataset: {}, querySelectorAll: () => [], querySelector: () => null,
    addEventListener() {}, removeEventListener() {} };
  async _prepareContext() { return {}; }
  _onRender() {}
  _onClose() {}
  async render(options = {}) {
    this.context = await this._prepareContext(options);
    this._onRender(this.context, options);
  }
  async close() { this._onClose({}); }
}
globalThis.CONFIG = { JUJUTSU: {}, DND5E: {} };
globalThis.dnd5e = { applications: { fields: {} } };
globalThis.foundry = {
  helpers: { interaction: { KeyboardManager: { MODIFIER_CODES: { Control: [] } } } },
  applications: { api: { ApplicationV2: Application, HandlebarsApplicationMixin: C => C, DialogV2: {} },
    ux: { ContextMenu: class {} } },
  data: { fields: { ArrayField: class {} } },
  utils: { escapeHTML: String, mergeObject: Object.assign }
};
globalThis.fromUuid = async uuid => docs.find(doc => doc.uuid === uuid);
globalThis.Item = { implementation: { create(item, { parent }) {
  parent.items.push({ ...item, getFlag: (scope, key) => item.flags[scope][key] });
} } };
globalThis.ui = { notifications: { info() {}, warn: assert.fail } };
const { default: Tree } = await import("../module/applications/actor/jj/skill-tree-2.mjs");
const skills = await import("../module/systems/especializacoes-2.mjs");
const act = (app, action, dataset = {}) => Tree.DEFAULT_OPTIONS.actions[action].call(app, {}, { closest: () => ({ dataset }) });

async function openTree(isGM) {
  globalThis.game = { user: { id: isGM ? "gm" : "player", isGM },
    settings: { get: (_, key) => key === "rulesetVersion" ? "2.0" : undefined },
    packs: new Map([["jujutsu-compendium.geral-2-0", { getDocuments: async () => docs }]]) };
  const flags = { especializacoes: ["A", "B", "C", "D", "E", "F"], custosEspecializacoes: [] };
  const actor = { name: "Ator", type: "character", isOwner: true, items: [],
    system: { details: { level: 6 }, legacy2: {} }, itemTypes: { class: [] },
    getFlag: (_, key) => flags[key],
    async update(patch) {
      for (const [key, value] of Object.entries(patch)) flags[key.split(".").at(-1)] = value;
    }
  };
  const app = new Tree(actor);
  await app.render();
  return { app, actor, flags };
}

test("a GM sees both a linked purchase and its grant before accepting or cancelling a joint refund", async t => {
  const { app, flags } = await openTree(true);
  t.after(() => app.close());
  const spell = "Reversão de Feitiço";
  flags.especializacoes = ["A", "B", "C", "D", offense];
  flags.especializacoesConcedidas = [reverse, spell];
  flags.custosEspecializacoes = [{ nome: offense, custo: "progressao-reversa" }];
  const saved = structuredClone(flags);
  const dialogs = [];
  foundry.applications.api.DialogV2.wait = async dialog => {
    dialogs.push(dialog);
    return dialogs.length === 1 ? "nao" : "sim";
  };
  await act(app, "revogar", { nome: spell });
  assert.deepEqual(flags, saved);
  assert.match(dialogs[0].content, /Revogar a concessão de .*Reversão de Feitiço/);
  assert.match(dialogs[0].content, /devolver a compra de .*Reversão Ofensiva/);
  await act(app, "revogar", { nome: spell });
  assert.deepEqual(flags.especializacoesConcedidas, [reverse]);
  assert.deepEqual(flags.especializacoes, ["A", "B", "C", "D"]);
});

test("the GM can cancel or confirm a single free awakening from any node in the reverse path", async t => {
  const { app, actor, flags } = await openTree(true);
  t.after(() => app.close());
  const dialogs = [];
  foundry.applications.api.DialogV2.wait = async dialog => {
    dialogs.push(dialog);
    return dialogs.length === 1 ? "nao" : "sim";
  };
  await act(app, "selecionar", { nome: "Reversão de Feitiço" });
  assert.equal(app.context.podeDespertar, true);
  await act(app, "despertarReversa");
  assert.equal(flags.especializacoesConcedidas, undefined);
  assert.equal(actor.items.length, 0);
  const regular = app.context.escolhas.disponiveis;
  await Promise.all([act(app, "despertarReversa"), act(app, "despertarReversa")]);
  assert.equal(dialogs.length, 2);
  assert.deepEqual(flags.especializacoesConcedidas, [reverse]);
  assert.equal(app.context.escolhas.disponiveis, regular);
  assert.equal(app.context.progresso.requerDespertar, false);
  assert.equal(app.context.selecionado.estado, "bloqueado");
  assert.deepEqual(actor.items.map(item => item.name), [reverse]);
  assert.equal(app.context.mapa.nos.find(n => n.nome === offense).estado, "disponivel");
});

test("the open tree shows Voto purchases as suspended and restores them when its effect returns", async () => {
  const { app, actor, flags } = await openTree(false);
  const effect = { disabled: false, transfer: true,
    system: { changes: [{ key: "system.legacy2.especiaisExtra", type: "add", value: 3 }] } };
  const item = { type: "feat", parent: actor, name: "Voto Vinculativo",
    flags: { [ns]: { featureSection: "jj-peculiarities" } }, effects: [effect] };
  actor.items.push(item);
  actor.system.legacy2.especiaisExtra = 3;
  flags.especializacoes.push(offense);
  flags.custosEspecializacoes = [{ nome: offense, custo: "voto-vinculativo" }];
  await act(app, "selecionar", { nome: offense });
  assert.equal(effectWatchers.size, 1);
  assert.equal(app.context.selecionado.estado, "adquirido");
  effect.disabled = true;
  actor.system.legacy2.especiaisExtra = 0;
  await [...effectWatchers][0]({ parent: item });
  assert.equal(app.context.selecionado.estadoLabel, "Suspensa");
  assert.match(app.context.selecionado.dica, /Reative Voto Vinculativo/);
  effect.disabled = false;
  actor.system.legacy2.especiaisExtra = 3;
  await [...effectWatchers][0]({ parent: item });
  assert.equal(app.context.selecionado.estado, "adquirido");
  await app.close();
  assert.equal(effectWatchers.size, 0);
});

test("a dialog cannot change the confirmed Anti-Domínio payment when another session spends the extra", async t => {
  const target = "Cesta Oca de Vime", other = "Emoção da Flor Caída";
  const oldLength = docs.length;
  for (const name of [target, other]) {
    const node = graph.find(n => n.nome === name);
    docs.push({ name, flags: { [ns]: { especializacao: node } } });
  }
  const { app, actor, flags } = await openTree(false);
  const warnings = [];
  const warn = ui.notifications.warn;
  ui.notifications.warn = msg => warnings.push(msg);
  t.after(() => { docs.length = oldLength; ui.notifications.warn = warn; return app.close(); });
  await act(app, "categoria", { categoria: "Domínio e Anti-Domínio" });
  await act(app, "selecionar", { nome: target });
  const before = app.context.escolhas.disponiveis;
  assert.equal(app.context.custoCompra, "progressao-anti-dominio");
  foundry.applications.api.DialogV2.wait = async dialog => {
    assert.match(dialog.content, /Usa 1 escolha extra/);
    assert(await skills.aprender(actor, other, "progressao-anti-dominio"));
    return "sim";
  };
  await act(app, "aprender", { nome: target, custo: app.context.custoCompra });
  assert.equal(warnings.length, 1);
  assert.equal(flags.especializacoes.includes(target), false);
  assert.equal(app.context.custoCompra, "normal");
  assert.equal(app.context.escolhas.disponiveis, before);
});

test("an open player tree reflects a remote awakening without creating another feat or losing focus", async () => {
  const { app, actor, flags } = await openTree(false);
  foundry.applications.api.DialogV2.wait = assert.fail;
  await act(app, "selecionar", { nome: offense });
  assert.equal(app.context.podeDespertar, false);
  await act(app, "despertarReversa");
  assert.equal(app.context.selecionado.estado, "bloqueado");
  assert.equal(watchers.size, 1);
  flags.especializacoesConcedidas = [reverse];
  await [...watchers][0](actor, { flags: { [ns]: { especializacoesConcedidas: [reverse] } } }, {}, "gm");
  assert.equal(actor.items.length, 0);
  assert.equal(app.context.selecionado.nome, offense);
  assert.equal(app.context.selecionado.estado, "disponivel");
  assert.deepEqual(app.context.comprasReversa.map(o => o.id), ["progressao-reversa", "normal"]);
  await act(app, "selecionar", { nome: "Reversão de Feitiço" });
  await act(app, "selecionar", { nome: offense });
  assert.equal(actor.items.length, 0, "a player navigating during the GM's grant must not create the pending item");
  await Item.implementation.create(docs.find(doc => doc.name === reverse).toObject(), { parent: actor });
  foundry.applications.api.DialogV2.wait = async dialog => {
    assert.match(dialog.content, /Usa 1 escolha normal/);
    return "sim";
  };
  await act(app, "aprender", { nome: offense, custo: "normal" });
  assert.equal(flags.custosEspecializacoes.at(-1).custo, "normal");
  assert.deepEqual(actor.items.map(item => item.name), [reverse, offense]);
  await app.close();
  assert.equal(watchers.size, 0);
});

test("a loose compendium copy never grants awakening and cannot be dropped on a 2.0 character", async t => {
  const { app, actor, flags } = await openTree(false);
  t.after(() => app.close());
  const source = readFileSync(new URL("../module/documents/item.mjs", import.meta.url), "utf8");
  const body = source.match(/static async createDocuments\(data, context=\{\}\) \{([\s\S]*?)\n  \}/)[1];
  let v2 = true;
  const Native = new Function("Base", "Ruleset", "customizationCategory", "ui",
    `return class extends Base { static async createDocuments(data, context={}) {${body}} }`)(
    class { static createDocuments(data) { return data; } }, { isV2: () => v2 }, () => null, { notifications: { warn() {} } });
  const raw = docs.find(doc => doc.name === reverse).toObject();
  assert.deepEqual(await Native.createDocuments([raw], { parent: actor }), []);
  await assert.rejects(Native.createDocuments([raw], { parent: actor, dryRun: true }), /Narrador/);
  assert.deepEqual(await Native.createDocuments([raw], { parent: { type: "npc" } }), [raw]);
  v2 = false;
  assert.deepEqual(await Native.createDocuments([raw], { parent: actor }), [raw]);
  v2 = true;
  actor.items.push(raw);
  assert.equal(skills.reversaDespertada(actor), false);
  assert.equal(await skills.aprender(actor, offense, "normal"), false);
  assert.equal(skills.escolhasRestritas(actor).some(g => g.id === "progressao-reversa"), false);
  game.user.isGM = true;
  assert(await skills.conceder(actor, reverse));
  assert.deepEqual(flags.especializacoesConcedidas, [reverse]);
  assert.equal(actor.items.length, 1, "reuse the existing copy only after permission");
  assert(await skills.revogarConcessao(actor, reverse));
  assert.equal(skills.reversaDespertada(actor), false);
  assert.deepEqual(actor.items, [raw]);
  const grant = structuredClone(raw);
  grant.flags[ns].especializacaoAdquirida = true;
  assert.deepEqual(await Native.createDocuments([grant], { parent: actor, isAdvancement: true }), [grant]);
});

test("the GM batches both documents, and two purchases cannot use the same last extra", async t => {
  const { app, actor, flags } = await openTree(true);
  t.after(() => app.close());
  const batches = [];
  actor.performBulkUpdate = async ({ actor: patch, create }, { createOptions }) => {
    batches.push({ patch, create, createOptions });
    assert.equal(create.length, 1);
    await actor.update(patch);
    await Item.implementation.create(create[0], { parent: actor, ...createOptions });
  };
  assert.deepEqual(await Promise.all([skills.conceder(actor, reverse), skills.conceder(actor, reverse)]), [true, false]);
  assert.equal(batches[0].createOptions.jjDespertarReversa, true);
  assert.deepEqual(batches[0].patch["flags.jujutsu-system.especializacoesConcedidas"], [reverse]);
  game.user.isGM = false;
  const results = await Promise.all([offense, "Regeneração de Feridas"].map(name =>
    skills.aprender(actor, name, "progressao-reversa")));
  assert.deepEqual(results, [true, false]);
  assert.equal(batches.length, 2);
  assert.deepEqual(actor.items.map(item => item.name), [reverse, offense]);
  assert.equal(flags.custosEspecializacoes.filter(entry => entry.custo === "progressao-reversa").length, 1);
  game.user.isGM = true;
  skills.invalidarGrafo({ catalogo: false });
  assert.equal(await skills.revogarConcessao(actor, reverse), false);
  assert.equal(skills.reversaDespertada(actor), true);
});

test("a remote revocation or purchase during compendium loading does not spend or overwrite choices", async t => {
  const { app, actor, flags } = await openTree(false);
  const resolve = globalThis.fromUuid;
  t.after(() => { globalThis.fromUuid = resolve; return app.close(); });
  flags.especializacoesConcedidas = [reverse];
  globalThis.fromUuid = async uuid => {
    flags.especializacoesConcedidas = [];
    return resolve(uuid);
  };
  assert.equal(await skills.aprender(actor, offense, "progressao-reversa"), false);
  assert.deepEqual(flags.custosEspecializacoes, []);
  flags.especializacoesConcedidas = [reverse];
  const other = "Regeneração de Feridas";
  globalThis.fromUuid = async uuid => {
    flags.especializacoes = [...flags.especializacoes, other];
    flags.custosEspecializacoes = [{ nome: other, custo: "progressao-reversa" }];
    return resolve(uuid);
  };
  assert.equal(await skills.aprender(actor, offense, "progressao-reversa"), false);
  assert.deepEqual(flags.custosEspecializacoes, [{ nome: other, custo: "progressao-reversa" }]);
  assert.equal(flags.especializacoes.at(-1), other);
  assert.equal(actor.items.length, 0);
});

test("failed or cancelled awakenings do not report success, create a duplicate or spend choices", async t => {
  const { app, actor, flags } = await openTree(true);
  t.after(() => app.close());
  const resolve = globalThis.fromUuid;
  t.after(() => { globalThis.fromUuid = resolve; });
  globalThis.fromUuid = async () => null;
  assert.equal(await skills.conceder(actor, reverse), false);
  globalThis.fromUuid = resolve;
  const update = actor.update;
  actor.update = async () => undefined;
  assert.equal(await skills.conceder(actor, reverse), false);
  actor.update = update;
  assert.equal(actor.items.length, 0);
  actor.performBulkUpdate = async ({ actor: patch }) => actor.update(patch);
  const before = skills.escolhasDisponiveis(actor);
  assert.equal(await skills.conceder(actor, reverse), false);
  assert.equal(skills.reversaDespertada(actor), false);
  assert.equal(skills.escolhasDisponiveis(actor), before);
  flags.especializacoesConcedidas = [reverse];
  actor.items = ["one", "two"].map(id => ({ id, name: reverse, type: "feat",
    flags: { [ns]: { especializacaoAdquirida: true } } }));
  actor.deleteEmbeddedDocuments = async (_, ids) => { actor.items = actor.items.filter(i => !ids.includes(i.id)); };
  await skills.sincronizarEspecializacoes(actor, await skills.obterGrafo());
  assert.deepEqual(actor.items.map(i => i.id), ["one"]);
});

test("the player must confirm both affected purchases before a linked refund", async t => {
  const { app, actor, flags } = await openTree(false);
  t.after(() => app.close());
  const spell = "Reversão de Feitiço";
  const base = ["A", "B", "C", "D"];
  flags.especializacoesConcedidas = [reverse];
  flags.especializacoes = [...base, offense, spell];
  flags.custosEspecializacoes = flags.especializacoes.map(nome => ({
    nome, custo: nome === offense ? "progressao-reversa" : "normal"
  }));
  const prompts = [];
  foundry.applications.api.DialogV2.wait = async dialog => {
    prompts.push(dialog);
    assert.match(dialog.content, /Reversão Ofensiva, Reversão de Feitiço/);
    return prompts.length === 1 ? "nao" : "sim";
  };
  actor.deleteEmbeddedDocuments = async (_, ids) => { actor.items = actor.items.filter(i => !ids.includes(i.id)); };
  const tree = await import("../module/systems/especializacoes-2.mjs");
  await tree.sincronizarEspecializacoes(actor, await tree.obterGrafo());
  await act(app, "selecionar", { nome: spell });
  for (const item of actor.items) item.id = item.name;
  const saved = structuredClone(flags);
  await act(app, "esquecer", { nome: spell });
  assert.deepEqual(flags, saved);
  await act(app, "esquecer", { nome: spell });
  assert.equal(prompts.length, 2);
  assert.deepEqual(flags.especializacoes, base);
  assert.deepEqual(flags.especializacoesConcedidas, [reverse]);
  assert.deepEqual(actor.items.map(i => i.name), [reverse]);
});
