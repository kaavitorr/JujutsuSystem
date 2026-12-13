import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import Ruleset from "../module/systems/ruleset.mjs";

globalThis.game = { settings: { get: () => "2.0" } };
globalThis.CONFIG = { DND5E: { conditionTypes: {} } };
const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

function ator({ nivel = 0, core = 0, imune = false } = {}) {
  const marcados = new Set(nivel > 0 && !imune ? ["jj-exausto"] : []);
  const imunidades = new Set(imune ? ["jj-exausto"] : []);
  // statuses no estilo Foundry: has + difference (que devolve array)
  const statuses = {
    has: chave => marcados.has(chave),
    difference: outras => [...marcados].filter(chave => !outras.has(chave))
  };
  return {
    statuses,
    effects: nivel > 0 ? [{ statuses: new Set(["jj-exausto"]), getFlag: () => nivel }] : [],
    system: {
      traits: { ci: { value: imunidades } },
      conditions: {},
      attributes: { exhaustion: core }
    },
    _lazy: {}
  };
}

// getter conditionRollReductions extraído do actor.mjs (padrão dos testes de extração)
const actorSource = read("module/documents/actor/actor.mjs");
const getter = actorSource.match(/get conditionRollReductions\(\) \{([\s\S]*?)\n  \}/)[1]
  .replace(/this\._lazy\.conditionRollReductions/g, "self._lazy.conditionRollReductions")
  .replace(/this\.statuses/g, "self.statuses").replace(/this\.system/g, "self.system")
  .replace(/this\.effects/g, "self.effects").replace(/this\._lazy/g, "self._lazy");
// corpo dentro de arrow evita o ASI de um "return" seguido de quebra de linha
const reducoes = new Function("self", "ConditionData", `const g = () => {${getter}\n}; return g();`);
const ConditionDataStub = { hasLevels: () => false };

test("exaustão: −1 por nível nas rolagens d20, máximo −5", () => {
  assert.equal(reducoes(ator({ nivel: 1 }), ConditionDataStub)["jj-exausto"], -1);
  assert.equal(reducoes(ator({ nivel: 3 }), ConditionDataStub)["jj-exausto"], -3);
  assert.equal(reducoes(ator({ nivel: 5 }), ConditionDataStub)["jj-exausto"], -5);
  assert.equal(reducoes(ator({ nivel: 6 }), ConditionDataStub)["jj-exausto"], -5);
});

test("exaustão: sem condição ou imune não reduz", () => {
  assert.equal(reducoes(ator({}), ConditionDataStub)["jj-exausto"], undefined);
  assert.equal(reducoes(ator({ nivel: 4, imune: true }), ConditionDataStub)["jj-exausto"], undefined);
});

test("nivelExaustao: maior entre a condição e a exaustão do core, teto 6", () => {
  assert.equal(Ruleset.nivelExaustao(ator({ nivel: 3 })), 3);
  assert.equal(Ruleset.nivelExaustao(ator({ core: 4 })), 4);
  assert.equal(Ruleset.nivelExaustao(ator({ nivel: 2, core: 5 })), 5);
  assert.equal(Ruleset.nivelExaustao(ator({ nivel: 6 })), 6);
  assert.equal(Ruleset.nivelExaustao(ator({})), 0);
});

test("deslocamento da exaustão: −2 m por nível com teto no nível 5", () => {
  const cond = read("module/applications/actor/jj/conditions.mjs");
  assert.equal((cond.match(/value: -\(2 \* Math\.min\(novoNivel, 5\)\)/g) ?? []).length, 2,
    "os dois toggles (+1 e −1) usam −2×nível com teto 5");
  assert.match(cond, /value: -2 \* Math\.min\(level, 5\) \}\],/);
  assert.ok(!cond.includes("1.5 * novoNivel"), "não sobrou a regra antiga de −1,5 m");
  const dano = read("module/systems/condicoes-dano.mjs");
  assert.match(dano, /"jj-exausto":\s*\[\{ key: "system\.attributes\.movement\.walk", mode: 2, value: -2 \}\]/);
});

test("nível 6 = Energia Esgotada: gerada zerada no preparo dos dois tipos de ator", () => {
  assert.match(read("module/data/actor/character.mjs"),
    /Ruleset\.nivelExaustao\(actor2\) >= 6 \) this\.energy\.generated = 0/);
  assert.match(read("module/data/actor/npc.mjs"),
    /Ruleset\.nivelExaustao\(actor2\) >= 6 \) this\.energy\.generated = 0/);
});
