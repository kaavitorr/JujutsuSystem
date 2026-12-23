import { test } from "node:test";
import assert from "node:assert/strict";

globalThis.Hooks = { on() {}, once() {} };
globalThis.game = { settings: { get: (_, key) => key === "rulesetVersion" ? "2.0" : false } };
const { prepareReverseLimits } = await import("../module/systems/legacy2-reverse-limits.mjs");
const { custoEfetivoEmAcoes } = await import("../module/systems/acoes-combate.mjs");
const { techniqueTags } = await import("../module/applications/actor/jj/legacy2-feitico.mjs");
test("Médico de Campo grants 60 PER and adds one action only to damaging spell activities", () => {
  const actor = { type:"character", items:[], itemTypes:{class:[{ system: {identifier:"estrategista"}, getFlag: () => ({}) }]}, system:{ details:{level:2}, legacy2:{reverseEnergy:{value:8, max:30, maxPerRound:3}} },
    getFlag: (_, key) => key === "caminhoEstilo" ? {id:"medico-campo"} : undefined };
  actor._source = {system:structuredClone(actor.system)};
  prepareReverseLimits(actor);
  prepareReverseLimits(actor);
  assert.deepEqual(actor.system.legacy2.reverseEnergy,{value:8,max:60,maxPerRound:3});
  assert.equal(actor._source.system.legacy2.reverseEnergy.max,30);
  const item = {type:"spell",actor,system:{}};
  const attack = {type:"attack", item, activation:{value:2}, damage:{parts:[{denomination:6}]}};
  item.system.activities = [attack];
  assert.equal(custoEfetivoEmAcoes(attack,{},actor),3);
  assert.match(JSON.stringify(techniqueTags(item)),/3 ações/);
  assert.equal(custoEfetivoEmAcoes({...attack,damage:{parts:[]}}, {},actor),2);
  assert.equal(custoEfetivoEmAcoes({...attack,type:"heal"}, {},actor),2);
  assert.equal(custoEfetivoEmAcoes({...attack,item:{type:"weapon"}}, {},actor),2);
  actor.getFlag = () => undefined;
  prepareReverseLimits(actor);
  assert.equal(actor.system.legacy2.reverseEnergy.max,30);
});
