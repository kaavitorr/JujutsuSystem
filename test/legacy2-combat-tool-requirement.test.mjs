import assert from "node:assert/strict";
import { test } from "node:test";
import { avaliarNo, avaliarRequisitoDaArvore, carregarGrafo } from "../module/systems/especializacoes-2.mjs";

const tool = "Ferramenta Amaldiçoada";
const category = "Habilidades de Combate";
const path = "Mestre das Armas";
const base = { nome: "Aparo Preciso", categoria: category, caminho: path, requisitos: [tool] };
const dependent = { nome: "Defletir", categoria: category, caminho: path, requisitos: [tool, "Aparo Preciso"] };
const locked = { ...dependent, nome: "Outra", requisitos: [tool, "Requisito desconhecido"] };
const docs = [base, dependent].map(node => ({
  name: node.nome,
  flags: { "jujutsu-system": { especializacao: { categoria: node.categoria, caminho: node.caminho, requisitos: node.requisitos } } }
}));

globalThis.game = {
  settings: { get: () => undefined },
  packs: new Map([["jujutsu-compendium.geral-2-0", { getDocuments: async () => docs }]])
};
await carregarGrafo();

const actor = items => ({ type: "character", system: {}, items, getFlag() {} });

test("Ferramenta Amaldiçoada is a contextual use requirement, not an automatically verified possession", () => {
  for (const items of [
    [],
    [{ type: "weapon", name: "Katana", system: { equipped: true, quantity: 1 } }]
  ]) {
    const a = actor(items);
    assert.equal(avaliarNo(a, base, []).estado, "disponivel");
    const requirement = avaliarRequisitoDaArvore(a, base, tool, []);
    assert.equal(requirement.ok, false, "A regular weapon does not prove possession of a cursed tool");
    assert.equal(requirement.informativo, true, "Show the requirement for manual verification");
  }
});

test("Contextual tool requirements do not waive structural prerequisites or other unknown requirements", () => {
  const a = actor([]);
  assert.equal(avaliarNo(a, dependent, []).estado, "bloqueado");
  assert.equal(avaliarNo(a, dependent, ["Aparo Preciso"]).estado, "disponivel");
  assert.equal(avaliarNo(a, locked, []).estado, "bloqueado");
  assert.deepEqual(avaliarNo(a, locked, []).informativos, ["Requisito desconhecido"]);
});
