import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import * as YAML from "js-yaml";
import { combatSpecializationDocuments } from "../utils/especializacoes-2-0.mjs";
import { COMBAT_CATEGORY, COMBAT_PATHS, COMBAT_SPECIALIZATIONS } from "../module/systems/legacy2-combat-specialization-data.mjs";
import { carregarGrafo, avaliarNo } from "../module/systems/especializacoes-2.mjs";
import { construirMapaCategoria } from "../module/applications/actor/jj/skill-tree-map-2.mjs";

const NS = "jujutsu-system", PACK = "jujutsu-compendium.geral-2-0";
const spell = item => item.flags?.[NS]?.especializacao;

test("all sixteen authored feats and both path folders are shipped with stable IDs and existing icons", () => {
  assert.equal(COMBAT_SPECIALIZATIONS.length, 16);
  assert.equal(new Set(COMBAT_SPECIALIZATIONS.map(d => d.system.identifier)).size, 16);
  assert.equal(combatSpecializationDocuments.length, 19);
  const root = new URL("../packs/_source/geral-2-0/", import.meta.url);
  for (const doc of combatSpecializationDocuments) {
    assert.deepEqual(YAML.load(readFileSync(new URL(`${doc._id}.yml`, root), "utf8")), doc);
    if (doc.type === "feat") {
      assert(existsSync(new URL(`../${doc.img.replace(`systems/${NS}/`, "")}`, import.meta.url)));
      assert(doc.system.description.value.length > 100);
    }
  }
  for (const path of COMBAT_PATHS) {
    const feats = COMBAT_SPECIALIZATIONS.filter(doc => spell(doc).caminho === path.name);
    assert.equal(feats.length, 8);
    assert(feats.every(doc => spell(doc).categoria === COMBAT_CATEGORY.name && doc.folder === path._id));
  }
});

test("Guerrilheiro starts with Enxurrada de Golpes even before the live pack migration", async () => {
  const shared = { name: "Acerto Preciso", flags: { [NS]: { especializacao: {
    categoria: COMBAT_CATEGORY.name, caminho: "Mestre de Fulgor", caminhosAdicionais: ["Guerrilheiro"],
    ordem: 1, requisitos: []
  } } } };
  globalThis.game = { packs: new Map([[PACK, { getDocuments: async () => [shared, ...COMBAT_SPECIALIZATIONS] }]]), settings: { get: () => undefined } };
  const graph = await carregarGrafo();
  const category = graph.categorias.find(cat => cat.nome === COMBAT_CATEGORY.name);
  assert.deepEqual(category.caminhos.map(path => [path.nome, path.nos.length]), [
    ["Mestre de Fulgor", 1], ["Guerrilheiro", 8], ["Mestre das Armas", 8]
  ]);
  const path = category.caminhos.find(path => path.nome === "Guerrilheiro");
  assert.equal(path.nos[0].nome, "Enxurrada de Golpes");
  assert(!path.nos.some(node => node.nome === "Acerto Preciso"));
  assert.deepEqual(graph.porNome.get("Acerto Preciso").caminhosAdicionais, []);
  assert.equal(graph.porNome.get("Acerto Preciso").caminho, "Mestre de Fulgor");
  const map = construirMapaCategoria(category, graph.porNome);
  assert.equal(map.nos.find(node => node.nome === "Enxurrada de Golpes").x, map.nos.find(node => node.nome === "Acerto Preciso").x);
  assert.deepEqual(map.linhas.map(edge => [edge.de, edge.para]).sort(), [
    ["Desviar Ataque", "Defletir"], ["Defletir", "Sempre Preparado"],
    ["Defletir", "Controle Sobrenatural"], ["Defletir", "Fúria de Metal"],
    ["Fúria de Metal", "Maestria do Aço"], ["Maestria do Aço", "Aceleração Bélica"]
  ].sort());
  const actor = { type: "character", system: { abilities: { con: { value: 6 }, dex: { value: 5 } } }, items: [], getFlag() {} };
  const status = (name, learned = []) => avaliarNo(actor, graph.porNome.get(name), learned).estado;
  assert.equal(status("Ímpeto do Bastião"), "bloqueado");
  assert.equal(status("Furacão de Energia"), "bloqueado");
  assert.equal(status("Esquiva Milimétrica"), "bloqueado");
  actor.system.abilities.con.value = 7;
  actor.system.abilities.dex.value = 6;
  assert.equal(status("Ímpeto do Bastião"), "disponivel");
  assert.equal(status("Furacão de Energia"), "disponivel");
  assert.equal(status("Esquiva Milimétrica"), "disponivel");
  const learned = Array.from({ length: 19 }, (_, index) => `Habilidade ${index}`);
  assert.equal(status("Ataque Predatório", learned), "bloqueado");
  assert.equal(status("Ataque Predatório", [...learned, "Maestria do Aço"]), "disponivel");
  assert.equal(status("Aceleração Bélica", [...learned, "Defletir"]), "bloqueado");
  assert.equal(status("Aceleração Bélica", [...learned, "Maestria do Aço"]), "disponivel");
});
