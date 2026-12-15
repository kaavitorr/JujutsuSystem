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

test("the sixth purchase stays paid after a later GM grant and a new extra remains restricted", async () => {
  const { actor, flags } = fixture(base);
  assert(await tree.aprender(actor, "Domínio Incompleto"));
  const before = tree.escolhasDisponiveis(actor);
  assert.equal(available(actor, "progressao-dominio"), 1);
  await tree.conceder(actor, "Explosão de Velocidade");
  assert.equal(tree.escolhasDisponiveis(actor), before);
  assert.equal(available(actor, "progressao-dominio"), 1);
  assert(await tree.aprender(actor, "Configurando Expansão"));
  assert.equal(tree.escolhasDisponiveis(actor), before);
  assert.equal(flags.custosEspecializacoes.at(-1).custo, "progressao-dominio");
  assert(await tree.revogarConcessao(actor, "Explosão de Velocidade"));
  assert.equal(await tree.esquecer(actor, "Domínio Incompleto"), false);
  assert.equal(await tree.esquecer(actor, "Passo Esguio"), false);
  assert(await tree.esquecer(actor, "Configurando Expansão"));
  assert(await tree.esquecer(actor, "Domínio Incompleto"));
});

test("awakening is granted, cannot be bought early or revoked under a dependent skill", async () => {
  const { actor } = fixture(base);
  assert.equal(await tree.aprender(actor, "Energia Reversa"), false);
  await tree.conceder(actor, "Energia Reversa");
  assert(await tree.aprender(actor, "Regeneração de Feridas"));
  assert.equal(await tree.revogarConcessao(actor, "Energia Reversa"), false);
  actor.system.details.level = 12;
  assert(await tree.revogarConcessao(actor, "Energia Reversa"));
  assert(tree.tem(actor, "Energia Reversa"));
  assert.equal(available(actor, "progressao-reversa"), 0);
  assert(await tree.esquecer(actor, "Regeneração de Feridas"));
  assert.equal(available(actor, "progressao-reversa"), 1);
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
