import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as tree from "../module/systems/especializacoes-2.mjs";
import { contagemRequisito } from "../module/applications/actor/jj/skill-tree-map-2.mjs";
import { buildCreationTree } from "../module/applications/actor/creation/creation-tree-2.mjs";

const ns = "jujutsu-system";
const snapshot = JSON.parse(readFileSync(new URL("./fixtures/creation-combat-styles.json", import.meta.url)));
const docs = snapshot.graph.map(node => ({ name: node.nome, flags: { [ns]: { especializacao: node } } }));
globalThis.game = { settings: { get: (_, k) => k === "rulesetVersion" ? "2.0" : false }, user: { isGM: false },
  packs: new Map([["jujutsu-compendium.geral-2-0", { getDocuments: async () => docs }]]) };
globalThis.CONFIG = { JUJUTSU: {} };
const graph = await tree.carregarGrafo();
const node = name => graph.porNome.get(name);
const base = ["Canalização Amplificadora", "Canalização de Combate", "Sentir Maldição", "Passo Esguio", "Manipulação Precisa"];
const available = (actor, id) => tree.escolhasRestritas(actor).find(g => g.id === id)?.disponiveis ?? 0;
function fixture(learned = [], level = 6, style = "lutador") {
  const flags = { especializacoes: [...learned], custosEspecializacoes: [], especializacoesConcedidas: [] };
  const actor = { type: "character", isOwner: true, items: [], system: { details: { level }, legacy2: {} },
    itemTypes: { class: [{ system: { identifier: style }, getFlag: () => ({ espIniciais: style === "estrategista" ? 1 : 2 }) }] },
    getFlag: (_, key) => flags[key], setFlag: async (_, key, value) => { flags[key] = structuredClone(value); },
    async update(patch) { for (const [key, value] of Object.entries(patch)) flags[key.split(".").at(-1)] = structuredClone(value); }
  };
  return { actor, flags };
}

test("manual grants, including a forged domain evolution, require a GM who owns the actor", async t => {
  t.after(() => { game.user.isGM = false; });
  const { actor, flags } = fixture(base);
  const original = structuredClone(flags);
  const fake = { evolucaoDominio: { flag: "dominioTentouFechar", value: true } };
  assert.equal(await tree.conceder(actor, "Reversão de Feitiço"), false);
  assert.equal(await tree.conceder(actor, "Expansão de Domínio", fake), false);
  assert.deepEqual(flags, original);
  game.user.isGM = true;
  assert(await tree.conceder(actor, "Expansão de Domínio", fake));
  assert.equal(tree.dominioDespertado(actor, "Expansão de Domínio"), false);
  actor.isOwner = false;
  assert.equal(await tree.conceder(actor, "Reversão de Feitiço"), false);
  assert.equal(await tree.revogarConcessao(actor, "Expansão de Domínio"), false);
});

test("the GM can jointly revoke a grant and a linked extra purchase only after confirming both", async t => {
  t.after(() => { game.user.isGM = false; });
  const { actor, flags } = fixture(base.slice(0, 4));
  const offense = "Reversão Ofensiva", spell = "Reversão de Feitiço";
  flags.especializacoesConcedidas = ["Energia Reversa", spell];
  const before = tree.escolhasDisponiveis(actor);
  assert(await tree.aprender(actor, offense, "progressao-reversa"));
  const saved = structuredClone(flags);
  const names = [offense, spell];
  assert.match(tree.planejarDevolucao(actor, offense).motivo, /Narrador/);
  assert.equal(await tree.esquecer(actor, offense, names), false);
  assert.equal(await tree.revogarConcessao(actor, spell, names), false);
  game.user.isGM = true;
  const plan = tree.planejarDevolucao(actor, spell, true);
  assert.deepEqual(plan, { nomes: names, concessoes: [spell] });
  assert.deepEqual(tree.planejarDevolucao(actor, offense), plan);
  assert.equal(await tree.revogarConcessao(actor, spell), false);
  assert.equal(await tree.revogarConcessao(actor, spell, [offense, "Energia Reversa"]), false);
  assert.deepEqual(flags, saved);
  assert(await tree.revogarConcessao(actor, spell, names));
  assert.deepEqual(flags.especializacoesConcedidas, ["Energia Reversa"]);
  assert.deepEqual(flags.especializacoes, base.slice(0, 4));
  assert.equal(tree.escolhasDisponiveis(actor), before);
  assert.equal(available(actor, "progressao-reversa"), 0);
});

test("Médico requires its actual path or a linked style advancement, not a homonymous feat", async () => {
  const { actor, flags } = fixture([], 1);
  const style = actor.itemTypes.class[0];
  const feat = { name: "Médico de Campo", type: "feat", system: { identifier: "medico-de-campo" } };
  actor.items.push(feat);
  assert.equal(tree.medicoDeCampo(actor), false);
  assert.equal(tree.reversaDespertada(actor), false);
  assert.equal(available(actor, "medico-campo"), 0);
  flags.caminhoEstilo = { id: "medico-campo", slotsExtras: 1 };
  assert.equal(tree.medicoDeCampo(actor), false);
  assert.equal(tree.escolhasDisponiveis(actor), 2);
  delete flags.caminhoEstilo;
  style.system.identifier = "estrategista";
  style.id = "class";
  assert.equal(tree.medicoDeCampo(actor), false);
  feat.flags = { JujutsuLegacy: { advancementOrigin: "class.path" } };
  assert.equal(tree.medicoDeCampo(actor), true);
  feat.id = "medico";
  style.system.advancement = new Map([["path", { value: { added: { 1: { outro: "uuid" } } } }]]);
  assert.equal(tree.medicoDeCampo(actor), false);
  style.system.advancement.get("path").value.added[1] = { medico: "uuid" };
  assert.equal(tree.medicoDeCampo(actor), true);
  assert(await tree.aprender(actor, "Reversão Ofensiva", "medico-campo"));
  const before = tree.escolhasDisponiveis(actor);
  actor.items.pop();
  assert.equal(tree.escolhasDisponiveis(actor), before);
  assert.equal(tree.tem(actor, "Reversão Ofensiva"), false);
  assert.equal(tree.reversaDespertada(actor), false);
  actor.items.push(feat);
  assert.equal(tree.tem(actor, "Reversão Ofensiva"), true);
  assert.equal(available(actor, "medico-campo"), 0);
});

test("disabling Voto suspends its three purchases without changing balances or erasing history", async () => {
  const { actor, flags } = fixture(base.slice(0, 4));
  const effect = { disabled: false, transfer: true,
    system: { changes: [{ key: "system.legacy2.especiaisExtra", type: "add", value: 3 }] } };
  actor.items.push({ type: "feat", name: "Voto Vinculativo", flags: { [ns]: { featureSection: "jj-peculiarities" } },
    effects: [effect] });
  actor.system.legacy2.especiaisExtra = 3;
  const before = tree.escolhasDisponiveis(actor);
  const selected = ["Reversão Ofensiva", "Regeneração de Feridas", "Reversão de Feitiço"];
  for (const nome of selected) assert(await tree.aprender(actor, nome, "voto-vinculativo"), nome);
  const saved = structuredClone(flags);
  assert.equal(available(actor, "progressao-dominio"), 1);
  effect.disabled = true;
  actor.system.legacy2.especiaisExtra = 0;
  assert.equal(tree.escolhasDisponiveis(actor), before);
  assert.equal(available(actor, "progressao-dominio"), 0);
  assert.equal(tree.reversaDespertada(actor), false);
  assert.deepEqual(tree.possuidas(actor), base.slice(0, 4));
  assert(tree.avaliarNo(actor, node(selected[0])).suspensa);
  assert(await tree.aprender(actor, "Selos de Mão"));
  await tree.sincronizarEspecializacoes(actor, graph);
  assert(await tree.esquecer(actor, "Selos de Mão"));
  assert.deepEqual(flags, saved);
  effect.disabled = false;
  actor.system.legacy2.especiaisExtra = 3;
  assert.equal(available(actor, "voto-vinculativo"), 0);
  assert.equal(available(actor, "progressao-dominio"), 1);
  assert.equal(tree.escolhasDisponiveis(actor), before);
  assert(selected.every(nome => tree.tem(actor, nome)));
});

test("automatic awakening at level 12 replaces an old paid root but preserves its receipt", async () => {
  const { actor, flags } = fixture(["Energia Reversa"], 12);
  flags.custosEspecializacoes.push({ nome: "Energia Reversa", custo: "normal" });
  assert.equal(tree.escolhasDisponiveis(actor), tree.escolhasDisponiveis(fixture([], 12).actor));
  assert.deepEqual(tree.concedidas(actor), ["Energia Reversa"]);
  assert(await tree.aprender(actor, "Selos de Mão"));
  assert.equal(flags.custosEspecializacoes[0].custo, "normal");
  actor.system.details.level = 11;
  assert.deepEqual(tree.adquiridas(actor), ["Energia Reversa", "Selos de Mão"]);
});

function voto(actor) {
  const effect = { transfer: true, system: { changes: [{ key: "system.legacy2.especiaisExtra", type: "add", value: 3 }] } };
  actor.items.push({ type: "feat", name: "Voto Vinculativo", flags: { [ns]: { featureSection: "jj-peculiarities" } },
    effects: [effect] });
  const toggle = enabled => {
    effect.disabled = !enabled;
    actor.system.legacy2.especiaisExtra = enabled ? 3 : 0;
  };
  toggle(true);
  return toggle;
}

test("losing the Voto suspends extras below their threshold and restores them only with enough independent skills", async () => {
  const { actor, flags } = fixture(base.slice(0, 4));
  const toggle = voto(actor);
  const before = tree.escolhasDisponiveis(actor);
  for (const name of ["Reversão Ofensiva", "Regeneração de Feridas", "Reversão de Feitiço"]) {
    assert(await tree.aprender(actor, name, "voto-vinculativo"));
  }
  assert(await tree.aprender(actor, "Domínio Incompleto"));
  const saved = structuredClone(flags);
  toggle(false);
  await tree.sincronizarEspecializacoes(actor, graph);
  assert.deepEqual(tree.possuidas(actor), base.slice(0, 4));
  assert.equal(tree.escolhasDisponiveis(actor), before);
  assert.deepEqual(flags, saved);
  toggle(true);
  assert(tree.tem(actor, "Domínio Incompleto"));
  assert.equal(available(actor, "progressao-dominio"), 0);
  toggle(false);
  for (const name of base.slice(0, 4).reverse()) assert(await tree.esquecer(actor, name));
  assert.deepEqual(tree.possuidas(actor), []);
  toggle(true);
  assert.equal(tree.tem(actor, "Domínio Incompleto"), false);
  assert(await tree.aprender(actor, "Passo Esguio"));
  assert(await tree.aprender(actor, "Sentir Maldição"));
  assert(tree.tem(actor, "Domínio Incompleto"));
  assert.equal(available(actor, "progressao-dominio"), 0);
});

test("paid dependent suspends without refund while a different awakening remains active, even before opening the tree", async () => {
  const { actor, flags } = fixture(base.slice(0, 4), 12);
  const toggle = voto(actor);
  const offense = "Reversão Ofensiva", spell = "Reversão de Feitiço";
  assert(await tree.aprender(actor, offense, "voto-vinculativo"));
  assert(await tree.aprender(actor, spell, "normal"));
  for (const name of [offense, spell]) actor.items.push({ type: "feat", name, flags: { [ns]: { especializacao: node(name) } } });
  const saved = structuredClone(flags);
  const paid = tree.escolhasDisponiveis(actor);
  toggle(false);
  assert(tree.reversaDespertada(actor));
  assert.equal(tree.tem(actor, spell), false);
  assert.equal(tree.escolhasDisponiveis(actor), paid);
  tree.invalidarGrafo();
  try { assert.equal(tree.tem(actor, spell), false); }
  finally { await tree.obterGrafo(); }
  assert(await tree.aprender(actor, "Selos de Mão"));
  assert(await tree.esquecer(actor, "Selos de Mão"));
  assert.deepEqual(flags, saved);
  toggle(true);
  assert(tree.tem(actor, spell));
  assert.equal(tree.escolhasDisponiveis(actor), paid);
});

test("even just the free awakening can be the sixth skill behind a domain purchase", async () => {
  const { actor } = fixture(base);
  const toggle = voto(actor);
  assert(await tree.aprender(actor, "Domínio Incompleto", "progressao-dominio"));
  toggle(false);
  assert.equal(tree.tem(actor, "Domínio Incompleto"), false);
  assert.equal(available(actor, "progressao-dominio"), 0);
  toggle(true);
  assert(tree.tem(actor, "Domínio Incompleto"));
  assert.equal(available(actor, "progressao-dominio"), 0);
});

test("a valid replacement advancement overrides an obsolete creation path, even after removing the class", async () => {
  const { actor, flags } = fixture([], 1, "estrategista");
  flags.caminhoEstilo = { id: "medico-campo", slotsExtras: 1 };
  const style = actor.itemTypes.class[0];
  style.id = "class";
  style.system.advancement = new Map([["path", { value: { added: { 1: { mestre: "uuid" } } } }]]);
  actor.items.push({ id: "mestre", type: "feat", name: "Mestre de Barreiras", system: { identifier: "mestre-de-barreiras" },
    flags: { JujutsuLegacy: { advancementOrigin: "class.path" } } });
  assert.equal(tree.reversaDespertada(actor), false);
  assert.equal(available(actor, "medico-campo"), 0);
  assert.equal(available(actor, "mestre-barreiras"), 3);
  assert.equal(tree.escolhasDisponiveis(actor), 1);
  await tree.sincronizarEspecializacoes(actor, graph);
  assert.equal(flags.caminhoEstilo.id, "mestre-barreiras");
  assert.equal(flags.caminhoEstilo.slotsExtras, 3);
  actor.itemTypes.class.length = 0;
  assert.equal(tree.medicoDeCampo(actor), false);
  assert.equal(available(actor, "mestre-barreiras"), 0);
  assert.equal(tree.escolhasDisponiveis(actor), 0);
});

test("simultaneous Anti-Domínio confirmations cannot silently replace the last extra with an ordinary choice", async () => {
  const { actor, flags } = fixture();
  const before = tree.escolhasDisponiveis(actor);
  const names = ["Cesta Oca de Vime", "Emoção da Flor Caída"];
  assert.deepEqual(await Promise.all(names.map(name => tree.aprender(actor, name))), [true, false]);
  assert.equal(tree.escolhasDisponiveis(actor), before);
  assert.deepEqual(flags.custosEspecializacoes, [{ nome: names[0], custo: "progressao-anti-dominio" }]);
  assert.equal(await tree.aprender(actor, names[1], "progressao-anti-dominio"), false);
  assert(await tree.aprender(actor, names[1], "normal"));
  assert.equal(tree.escolhasDisponiveis(actor), before - 1);
});

test("two actor views sharing one UUID serialize purchases and recheck the latest receipt", async () => {
  const { actor, flags } = fixture(base);
  flags.especializacoesConcedidas = ["Energia Reversa"];
  actor.uuid = "Actor.shared";
  const update = actor.update;
  actor.update = async patch => { await new Promise(resolve => setTimeout(resolve, 8)); await update(patch); };
  const before = tree.escolhasDisponiveis(actor);
  const results = await Promise.all([
    tree.aprender(actor, "Regeneração de Feridas", "normal"),
    tree.aprender({ ...actor }, "Reversão Ofensiva", "progressao-reversa")
  ]);
  assert.deepEqual(results, [true, true]);
  assert.deepEqual(flags.especializacoes, [...base, "Regeneração de Feridas", "Reversão Ofensiva"]);
  assert.equal(tree.escolhasDisponiveis(actor), before - 1);
  assert.equal(available(actor, "progressao-reversa"), 0);
});

test("the sixth purchase stays paid after a later GM grant and a new extra remains restricted", async t => {
  t.after(() => { game.user.isGM = false; });
  const { actor, flags } = fixture(base);
  assert(await tree.aprender(actor, "Domínio Incompleto"));
  const before = tree.escolhasDisponiveis(actor);
  assert.equal(available(actor, "progressao-dominio"), 1);
  game.user.isGM = true;
  assert(await tree.conceder(actor, "Explosão de Velocidade"));
  game.user.isGM = false;
  assert.equal(tree.escolhasDisponiveis(actor), before);
  assert.equal(available(actor, "progressao-dominio"), 1);
  assert(await tree.aprender(actor, "Configurando Expansão"));
  assert.equal(tree.escolhasDisponiveis(actor), before);
  assert.equal(flags.custosEspecializacoes.at(-1).custo, "progressao-dominio");
  game.user.isGM = true;
  assert(await tree.revogarConcessao(actor, "Explosão de Velocidade"));
  game.user.isGM = false;
  assert.equal(await tree.esquecer(actor, "Domínio Incompleto"), false);
  assert.equal(await tree.esquecer(actor, "Passo Esguio"), false);
  assert(await tree.esquecer(actor, "Configurando Expansão"));
  assert(await tree.esquecer(actor, "Domínio Incompleto"));
});

test("only the GM can grant awakening, without paying or revoking it under a dependent skill", async t => {
  t.after(() => { game.user.isGM = false; });
  const { actor } = fixture(base);
  assert.equal(await tree.aprender(actor, "Energia Reversa"), false);
  assert.equal(await tree.conceder(actor, "Energia Reversa"), false);
  game.user.isGM = true;
  assert.equal(await tree.aprender(actor, "Energia Reversa"), false);
  assert(await tree.conceder(actor, "Energia Reversa"));
  game.user.isGM = false;
  assert(await tree.aprender(actor, "Regeneração de Feridas"));
  game.user.isGM = true;
  assert.equal(await tree.revogarConcessao(actor, "Energia Reversa"), false);
  actor.system.details.level = 12;
  assert(await tree.revogarConcessao(actor, "Energia Reversa"));
  assert(tree.tem(actor, "Energia Reversa"));
  assert.equal(available(actor, "progressao-reversa"), 0);
  assert(await tree.esquecer(actor, "Regeneração de Feridas"));
  assert.equal(available(actor, "progressao-reversa"), 1);
});

test("the GM can awaken an eligible character without choices, but cannot bypass restrictions or duplicate awakening", async t => {
  game.user.isGM = true;
  t.after(() => { game.user.isGM = false; });
  const { actor, flags } = fixture(base.slice(0, 2), 1);
  assert.equal(tree.escolhasDisponiveis(actor), 0);
  actor.isOwner = false;
  assert.equal(await tree.conceder(actor, "Energia Reversa"), false);
  actor.isOwner = true;
  assert.equal(await tree.conceder(fixture([], 5, "restringido").actor, "Energia Reversa"), false);
  assert.equal(await tree.conceder(fixture([], 12).actor, "Energia Reversa"), false);
  assert.equal(await tree.conceder({ ...actor, type: "npc" }, "Energia Reversa"), false);
  assert(await tree.conceder(actor, "Energia Reversa"));
  assert.equal(await tree.conceder(actor, "Energia Reversa"), false);
  assert.deepEqual(flags.especializacoesConcedidas, ["Energia Reversa"]);
  assert.equal(tree.escolhasDisponiveis(actor), 0);
  assert.equal(available(actor, "progressao-reversa"), 0);
});

test("a player can save the reverse extra, use it for spell reversal and undo both payments independently", async () => {
  const { actor, flags } = fixture(base);
  flags.especializacoesConcedidas = ["Energia Reversa"];
  const normal = tree.escolhasDisponiveis(actor);
  const extra = "progressao-reversa";
  const options = () => tree.opcoesDeCompraReversa(actor, node("Reversão Ofensiva")).map(o => o.id);
  assert.deepEqual(options(), [extra, "normal"]);
  assert.equal(await tree.aprender(actor, "Reversão de Feitiço", extra), false);
  assert.equal(await tree.aprender(actor, "Reversão Ofensiva", "progressao-dominio"), false);
  assert(await tree.aprender(actor, "Reversão Ofensiva", "normal"));
  assert.equal(tree.escolhasDisponiveis(actor), normal - 1);
  assert.equal(available(actor, extra), 1);
  assert(await tree.aprender(actor, "Reversão de Feitiço", extra));
  assert.equal(available(actor, extra), 0);
  assert.equal(await tree.aprender(actor, "Regeneração de Feridas", extra), false);
  assert.equal(tree.escolhasDisponiveis(actor), normal - 1);
  assert.deepEqual(flags.custosEspecializacoes.slice(-2).map(e => e.custo), ["normal", extra]);
  assert(await tree.esquecer(actor, "Reversão de Feitiço"));
  assert.equal(available(actor, extra), 1);
  assert(await tree.esquecer(actor, "Reversão Ofensiva"));
  assert.equal(tree.escolhasDisponiveis(actor), normal);
});

test("alternatives and count requirements are evaluated without counting the dependent skill", async () => {
  const { actor } = fixture(["Barreira Vazia", "Domínio Incompleto", "Expansão de Domínio", "Configurando Expansão"], 10);
  assert(await tree.esquecer(actor, "Domínio Incompleto"));
  assert.match(tree.impedimentoRemocao(actor, "Expansão de Domínio"), /Configurando Expansão/);
  const curse = fixture(["Energia Reversa", "Regeneração de Feridas", "Recuperando Reservas",
    "Reversão Externa", "Regeneração por Fulgor"], 10).actor;
  curse.itemTypes.race = [{ system: { identifier: "maldicao" } }];
  const extreme = node("Reversão Extrema");
  const [text] = tree.requisitosEfetivos(curse, extreme);
  assert.equal(text, "5 Habilidades de Energia Reversa");
  assert.equal(tree.requisitosEfetivos(curse, node("Reverter Esgotamento"))[0], "6 Habilidades de Energia Reversa");
  assert.equal(contagemRequisito(text, tree.possuidas(curse), graph.porNome).pct, 100);
  assert(tree.avaliarRequisitoDaArvore(curse, extreme, extreme.requisitos[0]).ok);
  assert(await tree.aprender(curse, extreme.nome));
  assert.match(tree.impedimentoRemocao(curse, "Reversão Externa"), /Reversão Extrema/);
  assert.equal(extreme.requisitos[0], "7 Habilidades de Energia Reversa");
});

test("a paid dependent cannot keep its own prerequisite's sixth-skill bonus alive", async () => {
  const { actor, flags } = fixture(base, 4);
  flags.especializacoesConcedidas = ["Energia Reversa"];
  assert(await tree.aprender(actor, "Reversão Ofensiva", "progressao-reversa"));
  assert(await tree.aprender(actor, "Reversão de Feitiço", "normal"));
  const saved = structuredClone(flags);
  assert.match(tree.impedimentoRemocao(actor, "Passo Esguio"), /Reversão de Feitiço/);
  assert.equal(await tree.esquecer(actor, "Passo Esguio"), false);
  assert.deepEqual(flags, saved);
  assert(await tree.esquecer(actor, "Reversão de Feitiço"));
  assert(await tree.esquecer(actor, "Reversão Ofensiva"));
  assert.equal(tree.escolhasDisponiveis(actor), 1);
  assert.equal(available(actor, "progressao-reversa"), 1);
});

test("an existing payment deadlock can be undone only after confirming the exact set of purchases", async () => {
  const offense = "Reversão Ofensiva";
  const spell = "Reversão de Feitiço";
  const { actor, flags } = fixture([...base.slice(0, 4), offense, spell], 4);
  flags.especializacoesConcedidas = ["Energia Reversa"];
  flags.custosEspecializacoes = flags.especializacoes.map(nome => ({
    nome, custo: nome === offense ? "progressao-reversa" : "normal"
  }));
  const saved = structuredClone(flags);
  assert.equal(tree.escolhasDisponiveis(actor), 1);
  assert.equal(await tree.esquecer(actor, spell), false);
  assert.equal(await tree.esquecer(actor, offense, [offense, base[0]]), false);
  assert.deepEqual(flags, saved);
  const plan = tree.planejarDevolucao(actor, spell);
  assert.deepEqual(plan.nomes, [offense, spell]);
  assert.deepEqual(tree.planejarDevolucao(actor, offense), plan);
  assert(tree.planejarDevolucao(actor, base[0]).motivo);
  flags.especializacoesConcedidas.push("Explosão de Velocidade");
  assert.equal(await tree.esquecer(actor, spell, plan.nomes), false);
  flags.especializacoesConcedidas.pop();
  assert(await tree.esquecer(actor, spell, plan.nomes));
  assert.deepEqual(flags.especializacoes, base.slice(0, 4));
  assert.deepEqual(flags.custosEspecializacoes, saved.custosEspecializacoes.slice(0, 4));
  assert.deepEqual(flags.especializacoesConcedidas, ["Energia Reversa"]);
  assert.equal(tree.escolhasDisponiveis(actor), 2);
  assert.equal(available(actor, "progressao-reversa"), 0);
});

test("the same rule handles domain extras, independent purchases and alternative prerequisites", async () => {
  const { actor, flags } = fixture([...base, "Selos de Mão"], 10);
  assert(await tree.aprender(actor, "Domínio Incompleto"));
  assert(await tree.aprender(actor, "Configurando Expansão"));
  assert.equal(await tree.esquecer(actor, "Selos de Mão"), false);
  assert.equal(tree.planejarDevolucao(actor, "Domínio Incompleto").nomes, undefined);
  flags.especializacoesConcedidas = ["Expansão de Domínio"];
  assert(await tree.esquecer(actor, "Selos de Mão"));
  assert(await tree.esquecer(actor, "Passo Esguio"));
  assert.equal(await tree.revogarConcessao(actor, "Expansão de Domínio"), false);
  assert(await tree.esquecer(actor, "Domínio Incompleto"));
  assert(tree.tem(actor, "Configurando Expansão"));
});

test("a second threshold accepts earlier extras but excludes dependents of its new extra", async () => {
  const { actor, flags } = fixture([...base, "Selos de Mão", "Punho Devastador", "Explosão de Velocidade", "Barreira Vazia"], 10);
  flags.especializacoesConcedidas = ["Energia Reversa"];
  assert(await tree.aprender(actor, "Domínio Incompleto"));
  assert(await tree.aprender(actor, "Reversão Ofensiva", "progressao-reversa"));
  assert(await tree.aprender(actor, "Regeneração de Feridas", "progressao-reversa"));
  assert(await tree.aprender(actor, "Recuperando Reservas", "normal"));
  assert(await tree.aprender(actor, "Reversão Externa", "normal"));
  assert.equal(await tree.esquecer(actor, "Passo Esguio"), false);
  assert(await tree.esquecer(actor, "Reversão Externa"));
  assert(await tree.esquecer(actor, "Recuperando Reservas"));
  assert(await tree.esquecer(actor, "Regeneração de Feridas"));
  assert(await tree.esquecer(actor, "Passo Esguio"));
  assert.equal(available(actor, "progressao-reversa"), 0);
});

test("a saved extra never spends a regular choice while the awakening is unavailable", async () => {
  const { actor, flags } = fixture([...base, "Reversão Ofensiva"], 4);
  flags.custosEspecializacoes = [{ nome: "Reversão Ofensiva", custo: "progressao-reversa" }];
  assert.equal(tree.escolhasDisponiveis(actor), 1);
  assert.equal(available(actor, "progressao-reversa"), 0);
  await tree.sincronizarEspecializacoes(actor, graph);
  assert.equal(flags.custosEspecializacoes.at(-1).custo, "progressao-reversa");
  flags.especializacoesConcedidas.push("Energia Reversa");
  assert.equal(tree.escolhasDisponiveis(actor), 1);
  assert.equal(available(actor, "progressao-reversa"), 0);
});

test("a Médico gets the base and one technique, and undo never produces a general choice", async () => {
  const { actor, flags } = fixture(["Selos de Mão", "Energia Reversa"], 1, "estrategista");
  flags.caminhoEstilo = { id: "medico-campo", slotsExtras: 1 };
  const draft = { caminho: "medico-campo", specializations: [], abilities: {}, proficiencies: { saves: {} } };
  const preview = buildCreationTree(draft, actor.itemTypes.class[0], { graph, species: [] },
    { category: "Energia Reversa", focus: "Regeneração de Feridas" });
  assert(preview.mapa.nos.find(n => n.nome === "Energia Reversa").granted);
  assert(preview.selecionado.canChoose);
  assert(preview.requisitos[0].ok);
  assert.equal(tree.escolhasDisponiveis(actor), 0);
  assert.equal(await tree.esquecer(actor, "Energia Reversa"), false);
  assert(await tree.aprender(actor, "Regeneração de Feridas"));
  assert.equal(tree.escolhasTotais(actor), 2);
  assert(await tree.esquecer(actor, "Regeneração de Feridas"));
  assert.equal(tree.escolhasDisponiveis(actor), 0);
  assert.equal(available(actor, "medico-campo"), 1);
  assert.equal(await tree.aprender(actor, "Passo Esguio"), false);
});

test("a Sentinela keeps the level six Anti-Domínio choice separate from Forma Dominada", async () => {
  const { actor, flags } = fixture(["Domínio Simples", "Domínio Veloz", "Adepto das Sombras"], 5, "sentinela");
  flags.caminhoEstilo = { slotsExtras: 1 };
  const before = tree.escolhasDisponiveis(actor);
  actor.system.details.level++;
  assert.equal(tree.escolhasDisponiveis(actor), before + 2);
  assert.equal(available(actor, "progressao-anti-dominio"), 1);
  assert(await tree.aprender(actor, "Cesta Oca de Vime"));
  assert.equal(available(actor, "progressao-anti-dominio"), 0);
  assert.equal(tree.escolhasDisponiveis(actor), before + 2);
});

test("previously used four-skill benefits survive reload without consuming the next level", async () => {
  const { actor, flags } = fixture([...base, "Energia Reversa", "Regeneração de Feridas",
    "Explosão de Velocidade", "Recuperando Reservas", "Punho Devastador"], 5);
  delete flags.custosEspecializacoes;
  await tree.sincronizarEspecializacoes(actor, graph);
  const costs = structuredClone(flags.custosEspecializacoes);
  assert.equal(costs.filter(x => x.custo === "legado").length, 1);
  assert.equal(tree.escolhasDisponiveis(actor), 0);
  actor.system.details.level++;
  await tree.sincronizarEspecializacoes(actor, graph);
  assert.deepEqual(flags.custosEspecializacoes, costs);
  assert.equal(tree.escolhasDisponiveis(actor), 2);
  assert(await tree.esquecer(actor, "Recuperando Reservas"));
  assert.equal(tree.escolhasDisponiveis(actor), 2);
  assert.equal(available(actor, "progressao-reversa"), 0);
});
