import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { alternativeSavesEnabled, alternativeSaveDefinition } from "../module/systems/legacy2-alternative-saves.mjs";
import { activityConditionsSnapshot, conditionButtonAvailable, conditionChatButtons } from "../module/systems/activity-conditions.mjs";

let enabled=true,version="2.0";
globalThis.game={settings:{get:(scope,key)=>key==="rulesetVersion"?version:key==="regraSalvaguarda"?enabled:undefined},user:{isGM:false}};
globalThis.CONFIG={DND5E:{abilities:{str:{label:"Força"},wis:{label:"Sabedoria"},con:{label:"Constituição"},cha:{label:"Presença"},dex:{label:"Agilidade"},int:{label:"Intelecto"}}}};
globalThis.foundry={utils:{isEmpty:obj=>!Object.keys(obj).length}};
const loc=(key,{ability,dc})=>key==="DND5E.SavingThrowDC"?`CD ${dc} Salvaguarda de ${ability}`:`Salvaguarda de ${ability}`;
const read=path=>readFileSync(new URL(`../${path}`,import.meta.url),"utf8");
const body=(path,name)=>read(path).match(new RegExp(`  ${name.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")} \\{([\\s\\S]*?)\\r?\\n  }`))[1];
const Activity=new Function("alternativeSavesEnabled","alternativeSaveDefinition","_loc","activityConditionsSnapshot",`return class extends class {_usageChatButtons(){return [{action:"other",label:{value:"Outra ação"},dataset:{},visibility:"all"}]}} {_usageChatButtons(message){${body("module/documents/activity/save.mjs","_usageChatButtons(message)")}}}`)(alternativeSavesEnabled,alternativeSaveDefinition,loc,activityConditionsSnapshot);
const prepare=new Function("alternativeSavesEnabled","alternativeSaveDefinition","_loc","conditionButtonAvailable","conditionChatButtons",`return function(){${body("module/data/chat-message/usage-message-data.mjs","_prepareButtons()")}}`)(alternativeSavesEnabled,alternativeSaveDefinition,loc,conditionButtonAvailable,conditionChatButtons);
const groupButtons=new Function("context",body("module/data/chat-message/usage-message-data.mjs","_prepareButtonGroups(context)"));
function activity(abilities){return Object.assign(new Activity(),{save:{ability:new Set(abilities),dc:{value:18},visible:true},damage:{parts:[]}});}
function message(buttons,challenge=true){return {buttons,actor:{isOwner:false},parent:{isAuthor:false,shouldDisplayChallenge:challenge,getAssociatedActivity:()=>null}};}

test("new cards request each matching alternative save once, keeping DC and original roll attributes",()=>{
  enabled=true;version="2.0";
  const a=activity(["str","wis","con","cha","dex","int"]),before=[...a.save.ability];
  const stored=a._usageChatButtons({});
  const buttons=prepare.call(message(stored)).filter(b=>b.action==="rollSave"&&!b.hidden);
  assert.deepEqual(buttons.map(b=>b.label),["CD 18 Salvaguarda de Fortitude","CD 18 Salvaguarda de Vontade","CD 18 Salvaguarda de Reflexo"]);
  assert.deepEqual(buttons.map(b=>b.dataset.ability),["str","con","dex"]);
  assert(buttons.every(b=>b.dataset.dc===18));
  const context={buttons:prepare.call(message(stored)),rows:{}};groupButtons(context);
  assert.deepEqual(context.rows.rollSave.entries.map(e=>e.label),["CD 18 Salvaguarda de Fortitude","CD 18 Salvaguarda de Vontade","CD 18 Salvaguarda de Reflexo"]);
  assert.deepEqual([...a.save.ability],before);
});
test("old published cards adopt current names without changing stored labels, target DC or indexes",()=>{
  enabled=false;version="2.0";
  const stored=activity(["str","wis","con","dex"])._usageChatButtons({});
  const backup=structuredClone(stored);enabled=true;
  const result=prepare.call(message(stored));
  assert.equal(result[0].label,"CD 18 Salvaguarda de Fortitude");
  assert.equal(result[1].hidden,true);
  assert.equal(result[2].label,"CD 18 Salvaguarda de Vontade");assert.equal(result[2].index,2);
  assert.equal(result[3].label,"CD 18 Salvaguarda de Reflexo");assert.equal(result[3].index,3);
  assert.equal(result[4].action,"other");assert.deepEqual(stored,backup);
  enabled=false;
  const restored=prepare.call(message(stored));
  assert.equal(restored[0].label,"CD 18 Salvaguarda de Força");assert.equal(restored[1].hidden,false);
});
test("hidden challenges do not reveal the DC and different DCs remain distinct choices",()=>{
  enabled=false;version="2.0";
  const stored=activity(["str","wis"])._usageChatButtons({});stored[1].dataset.dc=22;
  enabled=true;
  const result=prepare.call(message(stored,false));
  assert.equal(result[0].label,"Salvaguarda de Fortitude");assert.equal(result[1].label,"Salvaguarda de Fortitude");
  assert.equal(result[1].hidden,false);assert.equal(result[1].dataset.dc,22);
  assert(!result.some(b=>/18|22/.test(b.label)));
});
test("turning the option off restores individual labels even on cards created with the rule on; 1.0 stays unchanged",()=>{
  enabled=true;version="2.0";
  const stored=activity(["wis"])._usageChatButtons({});
  assert.equal(stored[0].label.value,"CD 18 Salvaguarda de Fortitude");
  enabled=false;
  assert.equal(prepare.call(message(stored))[0].label,"CD 18 Salvaguarda de Sabedoria");
  enabled=true;version="1.0";
  assert.equal(activity(["con"])._usageChatButtons({})[0].label.value,"CD 18 Salvaguarda de Constituição");
  version="2.0";
});

test("the native choice menu forwards the correct stored button after duplicate requests are hidden",()=>{
  enabled=false;version="2.0";
  const stored=activity(["str","wis","con","dex"])._usageChatButtons({}),m=message(stored);enabled=true;
  let forwarded;
  m._prepareButtons=()=>prepare.call(m);
  m.parent.getAssociatedActivity=()=>({onChatAction:(event,target)=>{forwarded=stored[target.dataset.index];}});
  const menu=new Function("ui",`return function(){${body("module/data/chat-message/usage-message-data.mjs","_getButtonGroupContextOptions()")}}`)({context:{target:{dataset:{forwardAction:"rollSave"}}}});
  const options=menu.call(m);assert.equal(options.length,3);
  assert.equal(options[1].label,"CD 18 Salvaguarda de Vontade");
  options[1].onClick({}, {dataset:{}});
  assert.equal(forwarded.dataset.ability,"con");assert.equal(forwarded.dataset.dc,18);
});
test("condition buttons follow the prerequisite result and current save rule without revealing hidden DCs", () => {
  enabled = true;version = "2.0";
  CONFIG.statusEffects = { "jj-atordoado": { name: "Atordoado" } };
  const snapshot = { type: "attack", dc: 18, conditions: [{ _id: "condition", condition: "jj-atordoado", save: "con" }] };
  const stored = conditionChatButtons(snapshot), m = message(stored, false);
  m.parent.flags = { "jujutsu-system": { activityConditions: snapshot } };
  m.parent.getAssociatedRolls = () => [];
  assert.equal(prepare.call(m)[0].hidden, true);
  m.parent.getAssociatedRolls = type => type === "attack" ? [{ system: { evaluatedTargets: [{ actor: "Actor.alvo", token: "Scene.scene.Token.alvo", isMiss: false }] } }] : [];
  const button = prepare.call(m)[0];assert.equal(button.hidden, false);assert.match(button.label, /Vontade/);assert.doesNotMatch(button.label, /18/);
  enabled = false;assert.match(prepare.call(m)[0].label, /Constituição/);
});

test("a Hub sheet posts an actor-bound save prompt, while the original sheet rolls directly", async () => {
  let created, direct, hubEnabled = true;
  const chat = { implementation: {
    getSpeaker: data => data,
    create: (data, options) => { created = { data, options }; }
  } };
  const dice = { Dice: { BasicRoll: { getMessageMode: () => "gm" } } };
  const sheetRoll = new Function("isHubCombatChatEnabled", "ChatMessage", "CONFIG", "game",
    `return function(event,target){${body("module/applications/actor/api/base-actor-sheet.mjs", "static #roll(event, target)")}}`
  )(() => hubEnabled, chat, dice, { user: { isGM: false } });
  const target = { dataset: { type: "ability" }, classList: { contains: () => true },
    closest: () => ({ dataset: { ability: "con" } }) };
  const token = { id: "token" };
  const actor = { type: "npc", isOwner: true, token, rollSavingThrow: config => { direct = config; } };
  const sheet = { actor, token, _roll() {} };
  await sheetRoll.call(sheet, {}, target);
  assert.deepEqual(created.data.system, { broadcast: false, buttons: [{ ability: "con", type: "save" }] });
  assert.equal(created.data.flags["jujutsu-system"].combatCard, "save");
  assert.equal(created.data.speaker.token, token);
  assert.equal(created.options.messageMode, "gm");
  assert.equal(direct, undefined);
  actor.isOwner = false;
  created = undefined;
  await sheetRoll.call(sheet, {}, target);
  assert.equal(created, undefined);
  actor.isOwner = true;
  hubEnabled = false;
  await sheetRoll.call(sheet, {}, target);
  assert.equal(direct.ability, "con");
});

test("a standalone combat save reuses the actor's roll and preserves the origin and message mode", async () => {
  const source = read("module/data/chat-message/prompt-message-data.mjs")
    .replace(/^import .+;\r?\n/gm, "").replace("export default class", "return class");
  const gameState = { user: { isGM: false } };
  let hubEnabled = true;
  const Prompt = new Function("ChatMessageDataModel", "foundry", "game", "_loc", "Ruleset", "CONFIG",
    "isHubCombatChatEnabled", "runCombatCardRoll", "roll", "createRollLabel",
    "combatRollMessage", source
  )(class { static metadata = {}; }, { utils: { mergeObject: (a, b) => ({ ...a, ...b }) }, data: { fields: {} } },
    gameState, loc, { alternativeSave: () => ({ label: "Fortitude" }) }, CONFIG,
    () => hubEnabled,
    (message, type, callback) => !message.getAssociatedRolls(type).length && callback(),
    () => assert.fail("the flagged save should use its bound actor directly"), () => "Salvaguarda",
    message => ({ rollMode: "gm", data: { blind: false, whisper: message.whisper, system: { origin: message.id } } }));
  let called, results = [];
  const actor = { isOwner: false, name: "Alvo", img: "portrait.webp",
    rollSavingThrow: async (...args) => { called = args; results = [{ rolls: [{ total: 11 }] }]; } };
  const message = {
    id: "prompt", isContentVisible: true, speaker: { actor: "actor", token: "token" }, whisper: ["GM"],
    flags: { "jujutsu-system": { combatCard: "save", combatSaveRollMode: "gm" } },
    getAssociatedActor: () => actor,
    getAssociatedRolls: () => results
  };
  const prompt = Object.assign(new Prompt(), {
    parent: message, broadcast: false, buttons: [{ ability: "con", type: "save" }]
  });
  const event = {}, target = { dataset: { index: 0 } }, click = Prompt.metadata.actions.roll;
  await click.call(prompt, event, target);
  assert.equal(called, undefined);
  actor.isOwner = true;
  message.isContentVisible = false;
  assert.equal((await prompt._prepareContext()).combatCard, undefined);
  await click.call(prompt, event, target);
  assert.equal(called, undefined);
  message.isContentVisible = true;
  assert.equal((await prompt._prepareContext()).combatCard.canRoll, true);
  await click.call(prompt, event, target);
  assert.deepEqual(called, [
    { ability: "con", event },
    {},
    { rollMode: "gm", data: { speaker: message.speaker, system: { origin: "prompt" }, blind: false, whisper: ["GM"] } }
  ]);
  assert.equal((await prompt._prepareContext()).combatCard.canRoll, false);
  called = undefined;
  await click.call(prompt, event, target);
  assert.equal(called, undefined);
  results = [];
  hubEnabled = false;
  assert.equal((await prompt._prepareContext()).buttons[0].hidden, false);
  await click.call(prompt, event, target);
  assert.deepEqual(called[0], { ability: "con", event });
  assert.deepEqual(called[1], {});
  results = [];
  hubEnabled = true;
  message.flags["jujutsu-system"].combatSaveRollMode = "blind";
  await click.call(prompt, event, target);
  assert.equal(called[2].rollMode, "blind");
  assert.equal(called[2].data.blind, true);
});

test("activity saves use the native dialog and keep target, bonus and origin", async () => {
  let called, targetWarning = false;
  class Actor {
    async rollSavingThrow(...args) { called = args; }
  }
  const dice = { Dice: { BasicRoll: {
    replaceFormulaData: bonus => bonus,
    constructParts: bonus => ({ parts: Object.keys(bonus), data: bonus })
  } } };
  const scene = { id: "scene" }, token = { id: "alvo", parent: scene, actor: new Actor() };
  const click = new Function("Actor", "ChatMessage", "CONFIG", "canvas", "game", "ui",
    "isCombatChatCard", "combatRollMessage",
    `return async function(event,target,message){${body("module/documents/activity/save.mjs", "static async #rollSave(event, target, message)")}}`
  )(Actor, { getSpeaker: data => data }, dice, { scene }, { user: {} },
    { notifications: { warn: () => { targetWarning = true; } } },
    () => true, () => ({ data: { whisper: ["GM"] } }));
  const activity = { save: { bonus: "+2", dc: { value: 12 } }, messageSources: { item: { id: "item" } }, getRollData() {} };
  const event = {}, control = {}, message = { id: "usage", flags: { "jujutsu-system": { combatCard: "save" } },
    system: { evaluatedTargets: [token], getButton: () => ({ dataset: { ability: "str", dc: 16 } }) } };
  await click.call(activity, event, control, message);
  const [config, dialog, chat] = called;
  assert.equal(config.ability, "str");
  assert.equal(config.target, 16);
  assert.equal(config.jjIndependentRollModes, undefined);
  assert.deepEqual(config.rolls[0].data, { activityBonus: "+2" });
  assert.deepEqual(dialog, {});
  assert.equal(chat.data.speaker.token, token);
  assert.equal(chat.data.system.origin, "usage");
  assert.deepEqual(chat.data.whisper, ["GM"]);
  assert.equal(targetWarning, false);
  delete message.flags;
  await click.call(activity, event, control, message);
  assert.equal(called[0].jjIndependentRollModes, undefined);
  assert.deepEqual(called[1], {});
});

test("damage on a Hub save card uses its own locked action and retains its target and audience", async () => {
  const click = new Function("isCombatChatCard", "isHubCombatChatEnabled", "combatRollMessage",
    "runCombatCardRoll",
    `return function(event,target,message){${body("module/documents/activity/save.mjs", "static #rollDamage(event, target, message)")}}`
  )(() => true, () => true, message => ({ rollMode: "gm", data: { system: { origin: message.id } } }),
    (message, type, callback) => {
      assert.equal(type, "damage");
      return callback();
    });
  const event = {}, targets = [{ token: "alvo" }];
  const message = { id: "usage", flags: { "jujutsu-system": { combatCard: "technique" } }, system: { targets } };
  const activity = { rollDamage: (...args) => args };
  const result = await click.call(activity, event, {}, message);
  assert.deepEqual(result, [{ event }, { configure: false }, { rollMode: "gm", data: {
    system: { origin: "usage", targets }
  } }]);
});
