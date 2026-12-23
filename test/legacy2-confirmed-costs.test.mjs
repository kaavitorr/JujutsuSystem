import { test } from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const hooks = new Map(), warnings = [], writes = [];
globalThis.Hooks = {
  on(event, handler) { hooks.set(event, [...hooks.get(event) ?? [], handler]); },
  call(event, ...args) { return !(hooks.get(event) ?? []).some(fn => fn(...args) === false); }
};
globalThis.CONFIG = { DND5E:{abilities:{}} };
globalThis.game = { settings:{get:()=> "2.0"},user:{},combat:{id:"A", started:true, round:2} };
globalThis.ui = { notifications: { warn: text => warnings.push(text) } };
globalThis.foundry = { utils: { isEmpty: o=> !Object.keys(o).length, setProperty(){} },
  dice: {terms:Object.fromEntries(["DiceTerm","NumericTerm","OperatorTerm","PoolTerm","RollTerm"].map(k=>[k,class {}]))} };
globalThis.ChatMessage = {create(){},getSpeaker:()=>({})};
const Ruleset = (await import("../module/systems/ruleset.mjs")).default;
const activation = await import("../module/applications/activity/legacy2-activation.mjs");
await import("../module/applications/actor/jj/native-cards.mjs");
await import("../module/applications/actor/jj/constant-cost.mjs");
const key = "system.legacy2.reverseEnergy.value", flag = "flags.jujutsu-system.energiaReversaRodada";
const flags = { customResources:[{id:"power",name:"Poder",current:5}], especializacoes:["Energia Reversa"],
  energiaReversaRodada:{combatId:"A",rodada:1,pontos:2} };
const actor = {name:"A",type:"character",items:[],isOwner:true, getFlag: (_, k)=>flags[k],update: async data=>writes.push(data),
  system:{details:{level:2},energy:{generated:20},legacy2:{reverseEnergy:{max:30,maxPerRound:3,value:10}}} };
const activity = {id:"T",type:"utility",actor,item:{type:"spell",actor,system:{}},consumption:{targets:[]},
  flags:{"jujutsu-system":{resourceCost:{id:"power",amount:2}}},getConstantUpkeep:()=>({active:true,value:2})};

test("leaving the activation dialog before confirmation spends nothing and starts no upkeep", async ()=>{
  assert.ok(Hooks.call("dnd5e.preUseActivity",activity,{}));
  await Promise.resolve();
  assert.deepEqual(writes,[]);
  Hooks.call("dnd5e.postUseActivity",activity,{}, {});
  assert.ok(writes.some(data => data["flags.jujutsu-system.upkeep.T"]));
});
test("a confirmed custom resource and PER join the batch, with the same allowance as healing",async()=>{
  const costs = await import("../module/systems/activity-resource-cost.mjs");
  const source = readFileSync(new URL("../module/documents/activity/mixin.mjs",import.meta.url),"utf8");
  const body = source.match(/async consume\(usageConfig, messageConfig\) \{([\s\S]*?)\n    \}/)[1];
  const deps = { Ruleset,...activation,...costs };
  const Doc = new Function(...Object.keys(deps),`return class {
    async consume(usageConfig,messageConfig){${body}}
    async _prepareUsageUpdates(){return {actor:{[this.path]:10-this.cost},item:[]};}
    async #applyUsageUpdates(updates){this.saved = updates.actor;return {};}
  }`)(...Object.values(deps));
  const doc = Object.assign(new Doc(),activity,{path:key,cost:2});
  assert.equal(await doc.consume({consume:true},{}),false);
  assert.equal(doc.saved,undefined);
  doc.cost=1;
  await doc.consume({consume:true},{});
  assert.ok(doc.saved, warnings.join(" / "));
  assert.equal(doc.saved[flag].pontos,3);
  assert.equal(doc.saved[key],9);
  assert.equal(doc.saved["flags.jujutsu-system.customResources"][0].current,3);
  assert.equal(flags.customResources[0].current,5);
  flags.customResources[0].current = 1;
  assert.equal(await doc.consume({consume:true},{}),false);
  flags.customResources[0].current = 5;
  game.combat = null;
  flags.especializacoes = [];
  assert.equal(await doc.consume({consume:true},{}),false);
  assert.match(warnings.at(-1),/despert/i);
  flags.especializacoes = ["Energia Reversa"];
});

test("linked activity costs add together even if Foundry expands dotted paths", async () => {
  const { mergeLinkedCosts, trackReverseConsumption, refundReverseAllowance } = await import("../module/systems/activity-resource-cost.mjs");
  const turn = { id:"hero", actor };
  game.combat = {id:"A", started:true, round:4, combatant:turn};
  const pending = {[key]:9};
  const linked = { system: { legacy2:{ reverseEnergy:{value:8} } } };
  const previous = foundry.utils.mergeObject;
  foundry.utils.mergeObject = Object.assign;
  try {
    mergeLinkedCosts(actor, pending, linked);
    const receipt = trackReverseConsumption(actor,pending);
    assert.equal(receipt.cost,3);
    assert.equal(pending[flag].pontos,3);
    flags.energiaReversaRodada = pending[flag];
    actor.system.legacy2.reverseEnergy.value = 7;
    const refund = {[key]:10};
    refundReverseAllowance(actor, refund, receipt);
    assert.equal(refund[flag+".pontos"],0);
    game.combat.round++;
    const later = {[key]:10};
    refundReverseAllowance(actor, later, receipt);
    assert.equal(later[flag+".pontos"],undefined);
  } finally {
    foundry.utils.mergeObject = previous;
    actor.system.legacy2.reverseEnergy.value = 10;
    game.combat = null;
  }
});

test("a rejected quick resource edit restores the previous value without confirming success", async () => {
  const source = readFileSync(new URL("../module/applications/actor/jj/energy-consumption.mjs",import.meta.url),"utf8");
  const method = source.match(/async function _saveResource\(\) \{[\s\S]*?\n      \}/)[0];
  const item = {actor,system:{activities:new Map([["T",activity]])}};
  const amount = {value:"4"};
  const messages = [];
  ui.notifications.info = text => messages.push(text);
  const save = new Function("item","activity","activityId","resAmount","resSelect","showResourceName",
    method + "\nreturn _saveResource;")(item,{...activity, update:async()=>undefined}, "T",amount,{value:"power"},()=>{});
  await save();
  assert.equal(amount.value,2);
  assert.equal(messages.length,0);
});

test("two simultaneous uses re-read the shared balance, the second cannot overspend", async () => {
  const {withResourceLock, planCustomResource} = await import("../module/systems/activity-resource-cost.mjs");
  flags.customResources[0].current = 3;
  const charge = () => withResourceLock(activity, actor, async () => {
    const plan = planCustomResource(actor,activity);
    await Promise.resolve();
    flags.customResources = plan["flags.jujutsu-system.customResources"];
  });
  const results = await Promise.allSettled([charge(),charge()]);
  assert.deepEqual(results.map(result=>result.status),["fulfilled","rejected"]);
  assert.equal(flags.customResources[0].current,1);
  flags.customResources[0].current = 5;
});
