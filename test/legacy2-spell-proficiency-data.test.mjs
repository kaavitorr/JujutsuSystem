import assert from "node:assert/strict";
import { test } from "node:test";
import Ruleset from "../module/systems/ruleset.mjs";
import { WEAPON_GROUPS, weaponGroupRank } from "../module/systems/legacy2-proficiencies.mjs";
import { allocateCreationRank, creationDraft, creationBudgets, rankSpent } from "../module/applications/actor/creation/creation-model-2.mjs";
import { buildLegacy2Context, prepareRankUpdate } from "../module/applications/actor/jj/legacy2-sheet.mjs";

globalThis.game = { settings: { get: (_scope, key) => key === "rulesetVersion" ? "2.0" : undefined } };
globalThis.CONFIG = { JUJUTSU: { trainingPoints: { criacao: 4 } } };
const config = { abilities: Object.fromEntries(["str", "dex", "con", "int", "wis", "cha"]
  .map(key => [key, { label: key, abbreviation: key.toUpperCase() }])) };
const style = { uuid: "Compendium.test.Item.style", type: "class", name: "Especialista",
  flags: { "jujutsu-system": { legacy2: { atributoPrincipal: "int", proficiencias: { armas: 3, salvaguardas: 2, pericias: 3 } } } } };

function actor(type = "character") {
  return { type, name: "Teste", getFlag() {}, items: [], itemTypes: {},
    system: { attributes: { hp: { value: 10, max: 10 }, movement: {} },
      details: { level: 1 }, abilities: Object.fromEntries(Object.keys(config.abilities).map(key => [key, { value: 4 }])),
      energy: {}, legacy2: { nd: 11, armas: { simpleM: 2 }, skills: {}, saves: {}, pontos: { extra: 0, gastos: 2 } } } };
}

test("Feitiço é um grupo independente e fichas antigas começam Treinadas sem migração ou custo", () => {
  assert.deepEqual(WEAPON_GROUPS.find(group => group.key === "spell"), { key: "spell", label: "Feitiço", aliases: [] });
  const old = actor();
  const ranks = structuredClone(old.system.legacy2.armas);
  assert.equal(weaponGroupRank(ranks, "spell"), 1);
  assert.equal(weaponGroupRank({ spell: 0 }, "spell"), 1);
  assert.equal(weaponGroupRank({}, "natural"), 0);
  assert.equal(Ruleset.weaponRank(old, "spell"), 1);
  const row = buildLegacy2Context(old, config, Ruleset).armas.find(group => group.key === "spell");
  assert.equal(row.rank, 1);
  assert.equal(row.rankLabel, "Treinado");
  assert.equal(row.grantedRank, 1);
  assert.equal(row.bonus, 0);
  assert.equal(Ruleset.trainingPointsSpent(old), 2);
  assert.equal(prepareRankUpdate(old, "armas", "spell", 0, Ruleset, config.abilities), null);
  assert.deepEqual(old.system.legacy2.armas, ranks);
});

test("a criação distribui Feitiço dentro do orçamento compartilhado das armas", () => {
  const draft = creationDraft(actor());
  assert.equal(draft.proficiencies.armas.spell, 1);
  assert.equal(rankSpent(draft.proficiencies.armas), 0);
  assert(!allocateCreationRank(draft, style, "armas", "spell", 0));
  assert.equal(creationBudgets(style).armas, 3);
  assert(allocateCreationRank(draft, style, "armas", "spell", 3));
  assert(allocateCreationRank(draft, style, "armas", "simpleM", 1));
  assert.equal(rankSpent(draft.proficiencies.armas), 3);
  assert(!allocateCreationRank(draft, style, "armas", "spell", 4));
  assert.equal(draft.proficiencies.armas.spell, 3);
});

test("Feitiço usa os mesmos pontos de proficiência de personagem, sem alterar outros grupos", () => {
  const old = actor();
  const update = prepareRankUpdate(old, "armas", "spell", 3, Ruleset, config.abilities);
  assert.deepEqual(update.update["system.legacy2.armas"], { simpleM: 2, spell: 3 });
  assert.equal(update.update["system.legacy2.pontos.gastos"], 4);
  assert.equal(prepareRankUpdate(old, "armas", "spell", 4, Ruleset, config.abilities).update["system.legacy2.pontos.gastos"], 5);
  assert.equal(prepareRankUpdate(old, "armas", "spell", 5, Ruleset, config.abilities), null);
  // Apply the paid step; both the underlying and denormalized spent totals agree.
  old.system.legacy2.armas = update.update["system.legacy2.armas"];
  old.system.legacy2.pontos.gastos = update.update["system.legacy2.pontos.gastos"];
  assert.equal(Ruleset.trainingPointsSpent(old), 4);
  assert.equal(Ruleset.trainingPointsAvailable(old), 1);
  const reset = prepareRankUpdate(old, "armas", "spell", 0, Ruleset, config.abilities);
  assert.deepEqual(reset.update["system.legacy2.armas"], { simpleM: 2, spell: 1 });
  assert.equal(reset.update["system.legacy2.pontos.gastos"], 2);
});

test("uma ficha com grau de Feitiço já comprado recupera o custo do Treinado sem perder o grau", () => {
  const old = actor();
  old.system.legacy2.armas.spell = 3;
  old.system.legacy2.pontos.gastos = 5;
  assert.equal(Ruleset.weaponRank(old, "spell"), 3);
  assert.equal(Ruleset.trainingPointsSpent(old), 4);
  assert.equal(Ruleset.trainingPointsAvailable(old), 1);
  old.system.legacy2.armas.spell = 4;
  old.system.legacy2.pontos.gastos = 5;
  assert.equal(Ruleset.trainingPointsAvailable(old), 0);
});

test("NPC acompanha a progressão por ND em Feitiço e aceita ranks manuais de forma independente", () => {
  const npc = actor("npc");
  assert.equal(Ruleset.weaponRank(npc, "spell"), 3);
  const row = buildLegacy2Context(npc, config, Ruleset).armas.find(group => group.key === "spell");
  assert.equal(row.rank, 3);
  assert.equal(row.grantedRank, 3);
  assert.equal(row.bonus, 2);
  assert(!Object.hasOwn(npc.system.legacy2.armas, "spell"));
  npc.system.legacy2.pontos.gastos = 999;
  const change = prepareRankUpdate(npc, "armas", "spell", 4, Ruleset, config.abilities);
  assert.deepEqual(change.update["system.legacy2.armas"], { simpleM: 2, spell: 4 });
});
