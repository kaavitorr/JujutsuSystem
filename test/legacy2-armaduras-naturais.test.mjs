import assert from "node:assert/strict";
import { NPC_ARMOR_REDIRECTS, npcEquipmentUuid } from "../module/systems/npc-equipment-catalog.mjs";
import { test } from "node:test";
import { readFileSync } from "node:fs";

globalThis.Hooks = { on() {}, once() {}, call() {}, callAll() {} };
globalThis.game = { settings: { get: () => "2.0" } };
globalThis.CONFIG = { JUJUTSU: {}, statusEffects: {} };
Math.clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const fonte = JSON.parse(readFileSync(new URL("../packs/_source/ataques-naturais.json", import.meta.url), "utf8"));
const itens = fonte.ataquesNaturais;
const armaduras = itens.filter(i => i.flags["jujutsu-system"].armaduraNatural);
const porNome = Object.fromEntries(armaduras.map(i => [i.name, i]));

test("as 23 armaduras naturais da tabela existem, no tipo equipment", () => {
  const esperados = ["Armadura Elemental", "Carapaça Leve", "Carapaça Pesada", "Couro Leve", "Couro Pesado",
    "Escamas Leves", "Escamas Pesadas", "Exoesqueleto", "Exoesqueleto Fundido", "Pele de Pedra", "Pele Fina",
    "Pele Grossa", "Placas Leves", "Placas Pesadas", "Armadura Psíquica", "Membrana Fina",
    "Placas Cristalizadas", "Casca", "Quitina", "Ossada", "Musculatura Densa", "Pele Calcinada", "Manto de Fios"];
  assert.equal(armaduras.length, 23);
  for (const nome of esperados) assert.ok(porNome[nome], nome);
  for (const armadura of armaduras) {
    assert.equal(armadura.type, "equipment", armadura.name);
    assert.equal(armadura.system.type.value, "natural", armadura.name);
    assert.equal(armadura._pasta, "Armaduras Naturais", armadura.name);
    for (const efeito of armadura.effects) assert.match(efeito._id, /^[a-zA-Z0-9]{16}$/, efeito._id);
  }
});

test("cada armadura usa CR = base + excesso do atributo acima do limite e mantém desativado o efeito antigo", () => {
  const casos = [
    ["Armadura Elemental", 14, "int", 6], ["Carapaça Pesada", 16, "str", 6], ["Couro Leve", 10, "dex", 4],
    ["Escamas Pesadas", 19, "con", 8], ["Exoesqueleto", 16, "con", 6], ["Armadura Psíquica", 14, "wis", 4],
    ["Pele Fina", 10, "dex", 4], ["Placas Cristalizadas", 16, "str", 6], ["Manto de Fios", 14, "dex", 4]
  ];
  for (const [nome, base, atributo, limite] of casos) {
    const armadura = porNome[nome];
    assert.deepEqual(armadura.flags["jujutsu-system"].cr, { base, atributo, limite }, nome);
    assert.equal(armadura.system.armor.value, base, nome);
    assert.equal(armadura.system.armor.ability, atributo, nome);
    assert.equal(armadura.system.armor.dex, limite, nome);
    const efeitoCR = armadura.effects.find(e => e.changes.some(c => c.key === "system.attributes.ac.bonus"));
    assert.ok(efeitoCR, nome);
    assert.equal(efeitoCR.disabled, true, nome);
    const change = efeitoCR.changes.find(c => c.key === "system.attributes.ac.bonus");
    // ADD na ac.bonus — o caminho que o cálculo de CR de NPC já respeita (bonusCR).
    assert.equal(change.mode, 2, nome);
    assert.equal(change.value, `${base} + max(0, @abilities.${atributo}.value - ${limite})`, nome);
  }
  // As 23 têm o efeito de CR.
  assert.equal(armaduras.filter(a => a.effects.some(e => e.changes.some(c => c.key === "system.attributes.ac.bonus"))).length, 23);
});

test("Casca e Ossada automatizam resistência, imunidade e vulnerabilidade", () => {
  const casca = porNome["Casca"].effects.find(e => e.changes.some(c => c.key.startsWith("system.legacy2.resistances")));
  assert.deepEqual(casca.changes,
    [{ key: "system.legacy2.resistances.bludgeoning.value", mode: 2, value: 3 }]);
  assert.equal(casca.transfer, true);

  const ossada = porNome["Ossada"];
  const imune = ossada.effects.find(e => e.name.includes("Imunidade"));
  assert.deepEqual(imune.changes,
    [{ key: "system.legacy2.resistances.piercing.immune", mode: 5, value: "true" }]);
  assert.equal(imune.transfer, true);
  const vulneravel = ossada.effects.find(e => e.name.includes("Vulnerabilidade"));
  assert.deepEqual(vulneravel.changes,
    [{ key: "system.legacy2.resistances.bludgeoning.value", mode: 2, value: -10 }]);
});

test("as armaduras de espinhos registram o retorno de dano para automação futura", () => {
  const elemental = porNome["Armadura Elemental"].flags["jujutsu-system"].thorns;
  assert.deepEqual(elemental, { tipo: "thorns-atributo", atributo: "int",
    texto: "Causa dano igual ao atributo de Int à criatura atacante." });
  const placas = porNome["Placas Cristalizadas"].flags["jujutsu-system"].thorns;
  assert.equal(placas.tipo, "thorns-atributo");
  assert.equal(placas.atributo, "str");
  const membrana = porNome["Membrana Fina"].flags["jujutsu-system"].thorns;
  assert.equal(membrana.tipo, "thorns-resistencia");
  assert.equal(membrana.tipoDano, "acid");
  // As demais não têm espinhos.
  assert.equal(porNome["Casca"].flags["jujutsu-system"].thorns ?? null, null);
});

test("ids determinísticos e únicos em todo o compendium (183 itens)", () => {
  const ids = new Set(itens.map(i => i._id));
  assert.equal(ids.size, 183);
  for (const armadura of armaduras) assert.match(armadura._id, /^jjnar[0-9a-z]{11}$/, armadura._id);
  const destinos = new Set(armaduras.map(a => npcEquipmentUuid(a._id)));
  assert.ok(armaduras.every(a => a._pasta === "Armaduras Naturais"));
  assert.deepEqual(new Set(Object.values(NPC_ARMOR_REDIRECTS)), destinos);
});
