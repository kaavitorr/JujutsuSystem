import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { registerCharacterSheetAppearance } from "../module/applications/actor/jj/character-sheet-appearance.mjs";
globalThis.Hooks = { on() {} };
const { registerMangaChat } = await import("../module/applications/actor/jj/manga-chat.mjs");
const { bindRollDetails, combatBreakdown } = await import("../module/dice/combat-breakdown.mjs");
const combat = await import("../module/applications/actor/jj/combat-chat-card.mjs");

test("combat card classification follows the kind of activity and weapon", () => {
  assert.equal(combat.combatActivityKind({ type: "attack", item: { type: "weapon" } }), "attack");
  assert.equal(combat.combatActivityKind({ type: "attack", item: { type: "spell" } }), "technique");
  assert.equal(combat.combatActivityKind({ type: "save", item: { type: "feat" } }), "save");
  assert.equal(combat.combatActivityKind({ type: "save", item: { type: "spell" } }), "technique");
  assert.equal(combat.combatActivityKind({ type: "damage", item: { type: "feat" } }), "technique");
  assert.equal(combat.combatActivityKind({ type: "heal", item: { type: "spell" } }), undefined);
});

test("a pending combat card retains its audience and keeps blind results blind", () => {
  const message = { id: "card", blind: false, whisper: ["author", "gm"],
    flags: { "jujutsu-system": { combatRollBlind: true } } };
  assert.deepEqual(combat.combatRollMessage(message), {
    rollMode: "blind", data: { blind: true, whisper: ["author", "gm"], system: { origin: "card" } }
  });
});

test("combat card does not run another action while a roll is building", async () => {
  const completed = new Set();
  const message = { id: "card", getAssociatedRolls: type => completed.has(type) ? [{}] : [] };
  const { promise, resolve } = Promise.withResolvers();
  let rolls = 0;
  const attack = combat.runCombatCardRoll(message, "attack", async () => {
    await promise;
    completed.add("attack");
    rolls++;
  });
  await combat.runCombatCardRoll(message, "damage", () => rolls++);
  assert.equal(rolls, 0);
  resolve();
  await attack;
  await combat.runCombatCardRoll(message, "attack", () => rolls++);
  await combat.runCombatCardRoll(message, "damage", () => rolls++);
  assert.equal(rolls, 2);
});

test("attack from the Hub card uses the paid modal counters without extra modifiers and defers damage", async () => {
  const source = readFileSync(new URL("../module/documents/activity/attack.mjs", import.meta.url), "utf8");
  const body = source.match(/static #rollAttack\(event, target, message\) \{([\s\S]*?)\n  \}/)[1];
  const click = new Function("isCombatChatCard", "isHubCombatChatEnabled", "runCombatCardRoll",
    "combatRollMessage", "activationChoices", `return function(event, target, message) {${body}}`)(
    () => true, () => true, combat.runCombatCardRoll, combat.combatRollMessage, (_, choices) => ({ ...choices })
  );
  const message = { id: "atk-card", getAssociatedRolls: () => [], whisper: ["gm"], flags: {
    "jujutsu-system": { activation: { vantagens: 5, desvantagens: 1, pa: 2, danoAdicional: "1d4[fire]" } }
  } };
  const activity = {};
  activity.rollAttack = (config, dialog, result) => {
    assert.equal(activity._jj2Activation.prepaid, true);
    assert.equal(config.legacy2.vantagens, 5);
    assert.equal(config.legacy2.desvantagens, 1);
    assert.equal(config.legacy2.danoAdicional, "1d4[fire]");
    assert.equal(config.skipAutoDamage, true);
    assert.equal(dialog.configure, false);
    assert.equal(result.data.system.origin, message.id);
    assert.deepEqual(result.data.whisper, ["gm"]);
  };
  const target = { closest: () => ({ dataset: { jj2RollMode: "advantage" } }) };
  await click.call(activity, {}, target, message);
});

test("combat results use registered partials and start collapsed without the native icon row", () => {
  const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");
  const partials = read("module/utils.mjs");
  const chat = "templates/chat/";
  for (const name of ["jj2-combat-damage", "jj2-combat-roll"]) {
    assert.ok(partials.includes(`"systems/jujutsu-system/${chat}parts/${name}.hbs"`));
  }
  assert.match(read(chat + "damage-card.hbs"), /{{> "dnd5e\.jj2-combat-damage" }}/);
  assert.match(read(chat + "parts/jj2-combat-damage.hbs"), /{{> "dnd5e\.jj2-combat-roll" }}/);
  const result = read(chat + "parts/jj2-combat-roll.hbs");
  assert.match(result, /<summary>[\s\S]*jj2-combat-total[\s\S]*<\/summary>/);
  assert.doesNotMatch(result, /<details[^>]*\sopen\b/);
  assert.match(read(chat + "parts/card-rolls.hbs"), /{{#if \.\.\/combatCard}}\s*{{{ this }}}\s*{{else}}/);
});

test("compact results separate evaluated dice from signed modifiers and keep discarded faces", () => {
  const die = { faces: 20, total: 12, results: [{ result: 3, active: false }, { result: 12, active: true }] };
  const roll = { dice: [die], terms: [die, {operator:"+"}, {number:6,total:6}, {operator:"-"}, {number:2,total:2}],
    formula: "2d20kh + 6 - 2", total: 16 };
  const part = combatBreakdown(roll);
  assert.equal(part.dice, 12);
  assert.equal(part.modifier, "+4");
  assert.equal(part.total, 16);
  assert.equal(part.faces[0].discarded, true);
  assert.deepEqual(part.faces.map(face => face.value), [3,12]);
  const scaled = combatBreakdown({ ...roll, terms:[die,{operator:"*"},{number:2,total:2}],
    total:24, result:"12 * 2", formula:"1d20 * 2" });
  assert.equal(scaled.equation, "12 * 2");
  assert.equal(scaled.modifier, undefined);
});

test("combat details and native popovers render only the selected result and discard hidden results", async t => {
  globalThis.game = { modules: new Map([["legacy-hub", { active:true, api:{ hasPremiumRolls:()=>true } }]]) };
  const calls = [];
  globalThis.foundry = { applications: { handlebars: { async renderTemplate(path, context) {
    calls.push(context.components[0].formula);
    return "<span>Details</span>";
  } } } };
  t.after(() => { delete globalThis.foundry; delete globalThis.game; });
  const targets = ["0", "1", "damage"].map((id, i) => ({
    dataset: { jj2RollDetail: id }, isConnected: true, tagName: i === 0 ? "DETAILS" : "DIV",
    closest: () => null,
    ownerDocument: { createElement: () => ({
      content: { childNodes: [] },
      set innerHTML(value) { this.content.html = value; }
    }) },
    addEventListener(type, handler) { this[type] = async event => {
      handler({ ...event, currentTarget: this });
      await Promise.resolve();
    }; },
    append(fragment) { this.html = fragment.html; }
  }));
  let reads = 0;
  const message = {
    isContentVisible: true, visible: true,
    rolls: [1,2].map(number => ({ total: 6, terms: [], dice: [], get formula() { reads++; return number + "d6"; } })),
    system: { damagePresentation() { return { components: [{roll:{formula:"2d8", terms:[], total:8}}] }; } }
  };
  bindRollDetails({ querySelectorAll: () => targets }, message);
  assert.equal(reads, 0);
  const [attack, save, damage] = targets;
  await save.beforetoggle({ newState: "closed" });
  await attack.toggle({ newState: "closed" });
  assert.equal(reads, 0);
  const open = { newState: "open" };
  await save.beforetoggle(open);
  assert.equal(reads, 1);
  assert.deepEqual(calls, ["2d6"]);
  assert.equal(save.html, "<span>Details</span>");
  await attack.toggle(open);
  message.isContentVisible = false;
  await damage.beforetoggle(open);
  assert.deepEqual(calls, ["2d6", "1d6"]);
  message.isContentVisible = true;
  const pending = damage.beforetoggle(open);
  message.isContentVisible = false;
  await pending;
  assert.equal(damage.html, undefined);
  message.isContentVisible = true;
  await damage.beforetoggle(open);
  assert.equal(damage.html, "<span>Details</span>");
});

test("weapon damage follows the paid attack once and carries the original audience and critical", async () => {
  const source = readFileSync(new URL("../module/documents/activity/attack.mjs", import.meta.url), "utf8");
  const body = source.match(/static #rollDamage\(event, target, message\) \{([\s\S]*?)\n  \}/)[1];
  const click = new Function("isCombatChatCard", "isHubCombatChatEnabled", "runCombatCardRoll", "combatRollMessage",
    `return function(event, target, message) {${body}}`)(() => true, () => true, combat.runCombatCardRoll, combat.combatRollMessage);
  const activation = { pa:2, danoAdicional:"1d4[fire]", vantagens:6, desvantagens:6 };
  const attack = { system:{ ability:"str" }, rolls:[{ isCritical:true, options:{ legacy2:activation } }] };
  const damage = [];
  const card = { id:"weapon", whisper:["gm"], flags:{"jujutsu-system":{activation}},
    getAssociatedRolls:type => type === "attack" ? [attack] : damage };
  const activity = { rollDamage(config, dialog, result) {
    assert.equal(config.ability, "str");
    assert.equal(config.isCritical, true);
    assert.deepEqual(config.legacy2, activation);
    assert.equal(dialog.configure, false);
    assert.equal(result.data.system.origin, card.id);
    assert.deepEqual(result.data.whisper, ["gm"]);
    damage.push(result);
  } };
  await click.call(activity, {}, {}, card);
  await click.call(activity, {}, {}, card);
  assert.equal(damage.length, 1);
});

test("visible roll cards follow the current client theme without styling hidden rolls", t => {
  const hooks = new Map();
  const settings = new Map([["rulesetVersion", { value: "2.0" }]]);
  const roots = [];
  let hasAccess = true;
  t.after(() => {
    for ( const global of ["document", "game", "Hooks"] ) delete globalThis[global];
  });
  globalThis.Hooks = {
    on: (event, callback) => hooks.set(event, callback),
    callAll: (event, ...args) => hooks.get(event)?.(...args)
  };
  globalThis.game = {
    settings: {
      register: (_system, name, { default: value, onChange }) => settings.set(name, { value, onChange }),
      get: (_system, name) => settings.get(name)?.value
    },
    modules: new Map([["legacy-hub", { active: true, api: { hasMangaSheets: () => hasAccess, hasPremiumRolls: () => hasAccess } }]])
  };
  globalThis.document = {
    querySelectorAll: () => roots.filter(root => root.classes.has("jj2-manga-chat"))
  };
  registerCharacterSheetAppearance();
  registerMangaChat();

  function render(message, { hasRoll = true } = {}) {
    const classes = new Set();
    const root = {
      classes,
      dataset: {},
      querySelector: () => hasRoll,
      classList: {
        add: name => classes.add(name),
        toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name)
      }
    };
    roots.push(root);
    Hooks.callAll("dnd5e.renderChatMessage", message, root);
    return root;
  }

  function change(name, value) {
    const setting = settings.get(name);
    setting.value = value;
    setting.onChange?.();
  }

  const visible = {
    isContentVisible: true,
    getAssociatedActor: () => ({ itemTypes: { class: [{ identifier: "sentinela", getFlag: () => true }] } })
  };
  const card = render(visible);
  assert(card.classes.has("jj2-manga-dark"));
  assert(combat.isHubCombatChatEnabled());
  assert.equal(card.dataset.jj2MangaPalette, "sentinela");
  assert.equal(render({ ...visible, getAssociatedActor: () => null }).dataset.jj2MangaPalette, "purple");
  assert.equal(render({ ...visible, isContentVisible: false }).classes.size, 0);
  assert.equal(render(visible, { hasRoll: false }).classes.size, 0);

  change("characterSheetAppearance", "manga-light");
  assert(card.classes.has("jj2-manga-light"));
  change("characterSheetUsePurplePalette", true);
  assert.equal(card.dataset.jj2MangaPalette, "purple");

  hasAccess = false;
  Hooks.callAll("legacyHubMangaSheetsChanged");
  assert(!card.classes.has("jj2-manga-sheet"));
  assert(!combat.isHubCombatChatEnabled());
  assert.equal(card.dataset.jj2MangaPalette, undefined);
  hasAccess = true;
  change("characterSheetAppearance", "original");
  assert(!card.classes.has("jj2-manga-sheet"));
  assert(!combat.isHubCombatChatEnabled());

  settings.get("rulesetVersion").value = "1.0";
  change("characterSheetAppearance", "manga-dark");
  assert(!card.classes.has("jj2-manga-sheet"));
});

test("the initial Foundry render and Jujutsu summaries both skip tooltip generation", async () => {
  const source = readFileSync(new URL("../module/dice/basic-roll.mjs", import.meta.url), "utf8");
  const method = source.match(/  async _prepareChatRenderContext\(options\) \{[\s\S]*?\r?\n  \}/)[0];
  let tooltips = 0;
  const Roll = new Function("Base", `return class extends Base { ${method} }`)(class {
    async _prepareChatRenderContext() { tooltips++; return { tooltip: "native" }; }
  });
  const roll = Object.assign(new Roll(), { _evaluated: true, total: 23, options: {} });
  const message = { system: { constructor: { ROLL_TEMPLATE: "templates/chat/parts/roll-compact.hbs" } } };
  assert.equal((await roll._prepareChatRenderContext({ message })).total, 23);
  const summary = await roll._prepareChatRenderContext({ message, rollIndex: 0 });
  assert.equal(summary.rollIndex, 0);
  assert.equal(summary.deferDetails, true);
  assert.equal((await roll._prepareChatRenderContext({ combatCard: true, rollIndex: 2 })).components, undefined);
  assert.equal((await roll._prepareChatRenderContext({ message, isPrivate: true })).total, "?");
  assert.equal(tooltips, 0);
  assert.equal((await roll._prepareChatRenderContext({})).tooltip, "native");
  assert.equal(tooltips, 1);
});
