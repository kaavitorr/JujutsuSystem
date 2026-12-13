import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { buildLegacy2Context } from "../module/applications/actor/jj/legacy2-sheet.mjs";
import Ruleset from "../module/systems/ruleset.mjs";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("espírito: campos value/max persistidos no schema legacy2", () => {
  const schema = read("module/data/actor/legacy2-schema.mjs");
  assert.match(schema, /espirito: new SchemaField\(\{\s*value: new NumberField\([^\n]+initial: 0 \}\),\s*max: new NumberField\(/);
});

test("espírito: contexto da ficha expõe valor limitado pelo máximo", () => {
  globalThis.game = { settings: { get: () => "2.0" } };
  globalThis.CONFIG = { JUJUTSU: {} };
  const actor = { type: "character", system: { abilities: {}, attributes: { hp: { value: 1, max: 1 } },
    legacy2: { espirito: { value: 75, max: 60, base: 5, maxOverride: 900 } } } };
  const data = buildLegacy2Context(actor, { abilities: {} }, Ruleset);
  assert.deepEqual(data.espirito, { value: 60, max: 60, base: 5, pct: 100 });
});

test("o jogador tem o Espírito limitado pelo Trauma enquanto o teto de Trauma usa o máximo original", () => {
  const source = read("module/data/actor/character.mjs");
  const prepare = new Function("Ruleset", "actor2", source.match(/^\s*Ruleset\.prepareEspirito\(actor2\);$/m)[0]);
  globalThis.game = { settings: { get: () => "2.0" } };
  globalThis.CONFIG = { JUJUTSU: {} };
  const actor = { type: "character", itemTypes: { class: [{ getFlag: () => ({ espiritoBase: 5 }) }] },
    system: { details: { level: 5 }, abilities: { cha: { value: 5 }, wis: { value: 5 } },
      attributes: { hp: { value: 1, max: 1 } },
      legacy2: { espirito: { value: 58 }, trauma: { value: 5 } },
      _source: { legacy2: { espirito: { value: 58 } } } } };
  for (const [trauma, max, value] of [[5, 58, 58], [6, 57, 57], [6, 57, 57], [120, 0, 0], [0, 60, 58]]) {
    actor.system.legacy2.trauma.value = trauma;
    prepare.call(actor.system, Ruleset, actor);
    const context = buildLegacy2Context(actor, { abilities: {} }, Ruleset);
    assert.equal(context.espirito.max, max);
    assert.equal(context.espirito.value, value);
    assert.equal(context.trauma.max, 120);
    assert.equal(actor.system._source.legacy2.espirito.value, 58);
  }
});

test("o bônus fixo da espécie soma uma vez ao Espírito antes do Trauma", () => {
  globalThis.game = { settings: { get: () => "2.0" } };
  const actor = { type: "character", itemTypes: {
    class: [{ getFlag: () => ({ espiritoBase: 5 }) }],
    race: [{ flags: { "jujutsu-system": { pvAdicional: 10 } } }]
  }, system: { details: { level: 3 }, abilities: { cha: { value: 2 }, wis: { value: 1 } },
    attributes: { hp: { bonus: 17 } }, legacy2: { trauma: { value: 5 } },
    _source: { legacy2: { espirito: { value: 20 } } } } };
  for (const bonus of [10, 10, 4, 0]) {
    actor.itemTypes.race[0].flags["jujutsu-system"].pvAdicional = bonus;
    Ruleset.prepareEspirito(actor);
    assert.equal(actor.system.legacy2.espirito.maxSemTrauma, 27 + bonus);
    assert.equal(actor.system.legacy2.espirito.max, 25 + bonus);
    assert.equal(actor.system.legacy2.espirito.value, 20);
  }
});

test("espírito: NPC e jogador usam uma caixa de recursos por ficha", () => {
  const npc = read("templates/actors/npc-header-2.hbs");
  const header = read("templates/actors/character-header-hunter-2.hbs");
  const sidebar = read("templates/actors/character-sidebar-hunter-2.hbs");
  const jogador = read("templates/actors/parts/jj2-character-resources.hbs");
  assert.match(header, /\{\{#unless mangaSheet\}\}\{\{> "[^"]+\/jj2-character-resources\.hbs"\}\}\{\{\/unless\}\}/);
  assert.match(sidebar, /\{\{#if mangaSheet\}\}[\s\S]*?jj2-character-resources\.hbs"\}\}[\s\S]*?\{\{\/if\}\}/);
  for (const [nome, fonte] of [["NPC", npc], ["jogador", jogador]]) {
    // caixa única com as duas caixas hexagonais dentro
    assert.match(fonte, /<div class="jj2-resource-box">/, `${nome}: caixa de recursos ausente`);
    assert.match(fonte, /titulo="Espírito" path="system\.legacy2\.espirito\.value"/, `${nome}: caixa Espírito ausente`);
    // máximo do Espírito NÃO é editável (derivado)
    assert.doesNotMatch(fonte, /maxPath="system\.legacy2\.espirito/, `${nome}: máximo do Espírito continua editável`);
    assert.match(fonte, /rotulo="ESPÍRITO" \}\}/, `${nome}: caixa Espírito sem o fechamento esperado`);
    assert.match(fonte, /subLabel="Feridas"/, `${nome}: caixa de Vida sem Feridas embaixo`);
    // barra de Energia dentro da caixa (pé) e refinamento compacto só com o valor
    assert.match(fonte, /<div class="jj2-box-foot">/, `${nome}: pé da caixa ausente`);
    assert.match(fonte, /jj2-box-energy[^>]*/, `${nome}: barra de Energia fora do pé`);
    assert.match(fonte, /jj2-energia-linha/, `${nome}: bloco compacto de Energia ausente`);
    assert.match(fonte, /name="system\.energy\.total"/, `${nome}: valor da Energia não é editável`);
    assert.match(fonte, /jj2-energia-barra/, `${nome}: barra de Energia ausente`);
    assert.match(fonte, /<div class="jj2-refine-compact">[\s\S]*?id="refinement"[\s\S]*?sigil=true/, `${nome}: refinamento compacto ausente`);
    assert.doesNotMatch(fonte, /reserve=true/, `${nome}: reserva antiga ainda no refinamento`);
    // cada ocorrência do refinamento precisa estar dentro do bloco compacto da caixa
    for (const m of fonte.matchAll(/id="refinement"/g)) {
      const antes = fonte.slice(Math.max(0, m.index - 200), m.index);
      assert.match(antes, /jj2-refine-compact/, `${nome}: refinamento ainda fora da caixa`);
    }
  }
  // rótulo curto "Energia" nos dois headers
  assert.match(npc, /jj2-energia-rotulo">Energia</);
  assert.match(jogador, /jj2-energia-rotulo">Energia</);
  assert.doesNotMatch(jogador, /Energia \(PA\)/);
});

test("espírito: máximo derivado sem sobrescrita manual", () => {
  const ruleset = read("module/systems/ruleset.mjs");
  assert.match(ruleset, /static maxEspirito\(actor\)/);
  assert.match(ruleset, /\(\(nivel \+ pre\) \* base\) \+ bonusSab/);
  const personagem = read("module/data/actor/character.mjs");
  const npc = read("module/data/actor/npc.mjs");
  for (const source of [personagem, npc]) {
    assert.match(source, /Ruleset\.prepareEspirito\(actor2\)/);
    assert.doesNotMatch(source, /espirito\?\.maxOverride/);
  }
});

test("espírito: campo Pontos de Espírito Base na ficha do Estilo", () => {
  const ficha = read("templates/items/details/details-class.hbs");
  assert.match(ficha, /name="flags\.jujutsu-system\.legacy2\.espiritoBase"/);
  assert.match(ficha, /Pontos de Espírito Base/);
});

test("bônus de Força (+2 PV/ponto) e Sabedoria (+2 Espírito/ponto) para personagens 2.0", () => {
  const recursos = read("module/systems/legacy2-resources.mjs");
  assert.match(recursos, /cada Ponto de Atributo de Força adiciona 2 Pontos de Vida/);
  assert.match(recursos, /2 \* \(numeric\(actor\.system\?\.abilities\?\.str\?\.value\) \?\? 0\)/);
  const ruleset = read("module/systems/ruleset.mjs");
  assert.match(ruleset, /cada Ponto de Atributo de Sabedoria adiciona 2 Pontos de Espírito/);
  // NPC e 1.0 não recebem: as fórmulas são condicionais a character + V2
  assert.match(recursos, /actor\?\.type === "character"/);
  assert.match(ruleset, /\["character", "npc"\]\.includes\(actor\?\.type\)/);
});
