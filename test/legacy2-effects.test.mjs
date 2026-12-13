import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
globalThis.Hooks ??= { on() {} };
const { getFulgorPrimaria, getFulgorSecundaria, setupFulgorNegro, checkFulgorNegro } = await import("../module/applications/actor/jj/fulgor-negro.mjs");

const source = readFileSync(new URL("../module/applications/components/effects.mjs", import.meta.url), "utf8");
const body = source.match(/async _onToggleExpand\(target, \{ effect \}=\{\}\) \{([\s\S]*?)\n  \}/)[1];
const classes = initial => {
  const values = new Set(initial);
  return { contains: name => values.has(name), toggle(name, on) { on ??= !values.has(name); on ? values.add(name) : values.delete(name); } };
};

test("native effect expansion accepts SVG controls and still expands and collapses the real effect once", async () => {
  for (const tag of ["svg", "i", null]) {
    let previews = 0, renders = 0, inserts = 0;
    const icon = tag ? { classList: classes([]) } : null;
    const summary = { parentElement: { addEventListener() {} }, querySelectorAll: () => [],
      insertAdjacentHTML() { inserts++; } };
    const row = { dataset: { uuid: "Actor.pc.ActiveEffect.effect" }, classList: classes(["collapsed"]),
      querySelector(selector) { return selector.includes(".wrapper") ? summary : tag === "i" || selector.includes("svg") ? icon : null; } };
    const target = { closest: () => row };
    const effect = { id: "effect", isOwner: true, async getPreviewContext({ secrets }) { assert.equal(secrets, true); previews++; return {}; } };
    const app = { expandedSections: new Map() };
    const handler = new Function("foundry", "requestAnimationFrame", `return async function(target, { effect }={}) {${body}}`)(
      { applications: { handlebars: { async renderTemplate() { renders++; return '<div class="item-summary">Descrição real</div>'; } } } }, callback => callback());
    await handler.call({ app }, target, { effect });
    assert.equal(app.expandedSections.get("effects.effect"), true);
    assert.equal(row.classList.contains("collapsed"), false);
    await handler.call({ app }, target, { effect });
    assert.equal(app.expandedSections.get("effects.effect"), false);
    assert.equal(row.classList.contains("collapsed"), true);
    assert.equal(previews, 1);
    assert.equal(renders, 1);
    assert.equal(inserts, 1);
  }
});

test("the 2.0 effect context changes presentation while retaining native columns, IDs and 1.0 behavior", async () => {
  const sheet = readFileSync(new URL("../module/applications/actor/character-sheet.mjs", import.meta.url), "utf8");
  const contextBody = sheet.match(/async _prepareEffectsContext\(context, options\) \{([\s\S]*?)\n  \}/)[1];
  const columns = [{ id: "detail", width: 150, template: "detail.hbs" }, { id: "controls", width: 70, template: "controls.hbs" }, { id: "extension", template: "module.hbs" }];
  const categories = () => ({ passive: { type: "passive", label: "Passive", columns, effects: [{ id: "real-owned" }] }, inactive: { type: "inactive", label: "Inactive", columns, effects: [] } });
  for (const v2 of [true, false]) {
    const Sheet = new Function("Ruleset", "JJ_CONDITIONS", "getFulgorSecundaria", "getFulgorPrimaria", `return class extends class { async _prepareEffectsContext(context) { return context; } } { async _prepareEffectsContext(context, options) {${contextBody}} }`)(
      { isV2: () => v2 }, [{ id: "jj-caido", label: "Caído" }], getFulgorSecundaria, getFulgorPrimaria);
    const instance = new Sheet(); instance.actor = { statuses: new Set(["jj-caido"]),
      system: { manipulation: { abilities: { fulgorNegro: { unlocked: true } } } },
      getFlag: (scope, key) => ({ fulgorPrimaria: 18, fulgorSecundaria: 10, fulgorZona: true })[key] };
    const context = await instance._prepareEffectsContext({ effects: categories() }, {});
    assert.equal(context.jjConditions[0].active, true);
    assert.equal(context.effects.passive.effects[0].id, "real-owned");
    assert.equal(context.effects.passive.columns[2].template, "module.hbs");
    assert.equal(context.effects.passive.label, v2 ? "Efeitos Passivos" : "Passive");
    assert.equal(context.jj2EffectsCount, v2 ? 1 : undefined);
    assert.equal(context.fulgorPrimaria, v2 ? 18 : undefined);
    assert.equal(context.fulgorSecundaria, v2 ? 10 : undefined);
    assert.equal(context.effects.passive.columns[1].template, v2 ? "systems/jujutsu-system/templates/effects/columns/controls-2.hbs" : "controls.hbs");
  }
  assert.equal(columns[1].width, 70, "the native shared column definitions are not mutated");
});

test("fresh character and NPC effects provide both configurable margins before any ability is unlocked", async () => {
  for (const [type, file] of [["character", "character-sheet"], ["npc", "npc-sheet"]]) {
    const source = readFileSync(new URL(`../module/applications/actor/${file}.mjs`, import.meta.url), "utf8");
    const body = source.match(/async _prepareEffectsContext\(context, options\) \{([\s\S]*?)\n  \}/)[1];
    const Sheet = new Function("Ruleset", "JJ_CONDITIONS", "getFulgorSecundaria", "getFulgorPrimaria", `return class extends class { async _prepareEffectsContext(context) { return context; } } { async _prepareEffectsContext(context, options) {${body}} }`)(
      { isV2: () => true }, [], getFulgorSecundaria, getFulgorPrimaria);
    for (const flags of [{}, { fulgorPrimaria: 17, fulgorSecundaria: 9 }]) {
      const sheet = new Sheet();
      sheet.actor = { type, system: {}, statuses: new Set(), getFlag: (_scope, key) => flags[key] };
      const context = await sheet._prepareEffectsContext({ effects: {} }, {});
      assert.equal(context.fulgorPrimaria, flags.fulgorPrimaria ?? 20, type);
      assert.equal(context.fulgorSecundaria, flags.fulgorSecundaria ?? 15, type);
      assert.equal(context.fulgorNegro, false, "showing settings does not grant the ability");
      assert.equal(await checkFulgorNegro(sheet.actor, 20), false);
    }
  }
});

test("new character and NPC margin editors persist both flags once and respect read-only ownership", async () => {
  for (const type of ["character", "npc"]) for (const isOwner of [true, false]) {
    const flags = {}, bindings = { primary: [], secondary: [] };
    const primary = { value: "17", addEventListener: (_event, callback) => bindings.primary.push(callback) };
    const secondary = { value: "9", addEventListener: (_event, callback) => bindings.secondary.push(callback) };
    const box = { querySelector: selector => selector === "[data-fulgor-primaria]" ? primary
      : selector === "[name='flags.jujutsu-system.fulgorSecundaria']" ? secondary : null };
    const actor = { type, isOwner, system: {}, getFlag: (_scope, key) => flags[key],
      async setFlag(_scope, key, value) { flags[key] = value; } };
    setupFulgorNegro({ querySelector: () => box }, actor);
    setupFulgorNegro({ querySelector: () => box }, actor);
    assert.equal(bindings.primary.length, isOwner ? 1 : 0);
    assert.equal(bindings.secondary.length, isOwner ? 1 : 0);
    if (!isOwner) continue;
    await bindings.primary[0]({ stopPropagation() {} }); await bindings.secondary[0]();
    assert.equal(getFulgorPrimaria(actor), 17); assert.equal(getFulgorSecundaria(actor), 9);
    primary.value = "50"; secondary.value = "-4";
    await bindings.primary[0]({ stopPropagation() {} }); await bindings.secondary[0]();
    assert.deepEqual(flags, { fulgorPrimaria: 20, fulgorSecundaria: 1 });
  }
});
