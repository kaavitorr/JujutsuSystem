import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import Ruleset from "../module/systems/ruleset.mjs";
import { EnergySystem } from "../module/systems/energy.mjs";
import { npcProfile, npcNd } from "../module/systems/legacy2-npc-profiles.mjs";
import { NUMERIC_DAMAGE_TYPES } from "../module/systems/legacy2-resistances.mjs";
import { prepareNpcClassificationActions } from "../module/systems/legacy2-npc-classification.mjs";
import { prepareLegacy2ArmorClass } from "../module/systems/legacy2-armor.mjs";
import { legacy2LongRestWounds } from "../module/systems/legacy2-resources.mjs";
globalThis.game={settings:{get:()=>"2.0"}};
globalThis.CONFIG={JUJUTSU:{},DND5E:{skillPassive:{base:10}}};
Math.clamp=(value,min,max)=>Math.min(max,Math.max(min,value));
const source=readFileSync(new URL("../module/data/actor/npc.mjs",import.meta.url),"utf8");
const native=source.match(/const actor2 = this\.parent;([\s\S]*?)\r?\n    \}\r?\n\r?\n    \/\/ Legendary Actions/)[1];
const prepare=new Function("prepareLegacy2ArmorClass","EnergySystem",`return function(Ruleset,npcProfile,prepareNpcClassificationActions,npcNd,NUMERIC_DAMAGE_TYPES){const actor2=this.parent;${native}}`)(prepareLegacy2ArmorClass,EnergySystem);
test("NPC wounds reduce effective maximum life while preserving temporary adjustments and saved HP",()=>{
  const system={legacy2:{nd:"5",wounds:{value:30}},abilities:{str:{value:3},dex:{value:4},con:{value:6},int:{value:2}},energy:{max:100},attributes:{hp:{max:10,tempmax:3,value:10},hd:{},ac:{},init:{}},_source:{attributes:{hp:{value:40}},legacy2:{actions:{max:6}}}};
  system.parent={type:"npc",items:[],itemTypes:{class:[]},system};
  prepare.call(system,Ruleset,npcProfile,prepareNpcClassificationActions,npcNd,NUMERIC_DAMAGE_TYPES);
  assert.equal(system.attributes.hp.max,146);assert.equal(system.attributes.hp.effectiveMax,134);assert.equal(system.attributes.hp.value,40); // +6 de Força (2×FOR 3)
  assert.equal(system.legacy2.wounds.value,30);
  system.legacy2.categoria="elite";
  // A troca de categoria persiste o novo teto na fonte e a preparação reconstrói o máximo.
  system.legacy2.actions.max=8;system._source.legacy2.actions.max=8;
  prepare.call(system,Ruleset,npcProfile,prepareNpcClassificationActions,npcNd,NUMERIC_DAMAGE_TYPES);
  assert.equal(system.attributes.hp.max,216);assert.equal(system.attributes.hp.effectiveMax,204); // +6 de Força
  assert.equal(system.legacy2.actions.max,8);
});
test("long rests heal NPC wounds and restore the same effective life as players",()=>{
  const source=readFileSync(new URL("../module/documents/actor/actor.mjs",import.meta.url),"utf8");
  const body=source.slice(source.indexOf('const hp = this.system.attributes.hp;',source.indexOf('// ── Jujutsu Legacy 2.0: descansos próprios')),source.indexOf('// Selos de Mão (2.0): recupera todos os usos'));
  const rest=new Function("legacy2LongRestWounds",`return function(config,result){${body}}`)(legacy2LongRestWounds);
  globalThis.foundry={utils:{getProperty:actor=>actor.system.attributes.hp.value}};
  const actor={type:"npc",system:{legacy2:{wounds:{value:30}},energy:{max:100,total:10},attributes:{hp:{max:140,effectiveMax:143,tempmax:3,value:10}}}};
  const npc={updateData:{},deltas:{}};rest.call(actor,{type:"long"},npc);
  assert.equal(npc.updateData["system.attributes.hp.value"],131);assert.equal(npc.updateData["system.legacy2.wounds.value"],24);
  const player={updateData:{},deltas:{}};rest.call({...actor,type:"character"},{type:"long"},player);
  assert.equal(player.updateData["system.legacy2.wounds.value"],24);assert.equal(player.updateData["system.attributes.hp.value"],131);
  const curse={updateData:{},deltas:{}};
  rest.call({...actor,type:"character",itemTypes:{race:[{type:"race",name:"Maldição"}]}},{type:"long"},curse);
  assert.equal(curse.updateData["system.legacy2.wounds.value"],0);assert.equal(curse.updateData["system.attributes.hp.value"],143);
});

test("NPC prepared refinement includes player bonuses exactly once and refreshes from ND rather than native level",()=>{
  const system={legacy2:{nd:"5"},details:{level:99},abilities:{str:{value:3},dex:{value:4},con:{value:6},int:{value:2}},energy:{max:100,intensiveTraining:{generatedEnergy:2}},attributes:{hp:{max:10,value:10},hd:{},ac:{},init:{}},_source:{attributes:{hp:{value:40}},legacy2:{actions:{max:6}}}};
  system.parent={type:"npc",flags:{"jujutsu-system":{refinamentoBonus:5}},items:[],itemTypes:{class:[]},system};
  for(let n=0;n<3;n++)prepare.call(system,Ruleset,npcProfile,prepareNpcClassificationActions,npcNd,NUMERIC_DAMAGE_TYPES);
  assert.equal(system.energy.genMax,17); assert.equal(system.energy.genPerTurn,17);
  system.legacy2.nd="6";
  prepare.call(system,Ruleset,npcProfile,prepareNpcClassificationActions,npcNd,NUMERIC_DAMAGE_TYPES);
  assert.equal(system.energy.genMax,19); assert.equal(system.energy.genPerTurn,19);
});

test("native NPC preparation applies Spirit classification once and retains the saved current pool",()=>{
  for(const [categoria,limit,expected] of [["lacaio",4,69],["normal",6,131],["elite",8,194],["chefe",10,256]]){
    const system={legacy2:{nd:"5",categoria,espirito:{value:40,max:9999}},abilities:{con:{value:5},cha:{value:5},wis:{value:3}},
      energy:{},attributes:{hp:{max:10,value:10},hd:{},ac:{},init:{}},
      _source:{attributes:{hp:{value:40}},legacy2:{actions:{max:limit},espirito:{value:40}}}};
    system.parent={type:"npc",items:[],itemTypes:{class:[]},system};
    for(let pass=0;pass<3;pass++){
      prepare.call(system,Ruleset,npcProfile,prepareNpcClassificationActions,npcNd,NUMERIC_DAMAGE_TYPES);
      assert.equal(system.legacy2.espirito.max,expected,categoria);
      assert.equal(system.legacy2.espirito.value,40,categoria);
    }
    system._source.legacy2.espirito.value=9999;
    prepare.call(system,Ruleset,npcProfile,prepareNpcClassificationActions,npcNd,NUMERIC_DAMAGE_TYPES);
    assert.equal(system.legacy2.espirito.value,expected,categoria+" clamps to its derived maximum");
  }
});

test("native NPC preparation subtracts one maximum Spirit per complete pair of Trauma", () => {
  const system = {
    legacy2: { nd: "5", categoria: "elite", trauma: { value: 9 }, espirito: { value: 194 } },
    abilities: { con: { value: 5 }, cha: { value: 5 }, wis: { value: 3 } }, energy: {},
    attributes: { hp: { max: 10, value: 10 }, hd: {}, ac: {}, init: {} },
    _source: { attributes: { hp: { value: 40 } }, legacy2: { actions: { max: 8 }, espirito: { value: 194 } } }
  };
  system.parent = { type: "npc", items: [], itemTypes: { class: [] }, system };
  for (const [trauma, expected] of [[9, 190], [9, 190], [388, 0], [1, 194]]) {
    system.legacy2.trauma.value = trauma;
    prepare.call(system, Ruleset, npcProfile, prepareNpcClassificationActions, npcNd, NUMERIC_DAMAGE_TYPES);
    assert.equal(system.legacy2.espirito.max, expected);
    assert.equal(system.legacy2.espirito.value, expected);
    assert.equal(system._source.legacy2.espirito.value, 194);
  }
});
