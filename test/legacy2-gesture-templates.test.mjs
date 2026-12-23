import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as activation from "../module/applications/activity/legacy2-activation.mjs";

// Only the Foundry boundary is simulated. Use the real conversion, placement and region construction.
globalThis.game = { settings: { get: () => "2.0" }, user: { name: "Mestre" } };
globalThis.CONFIG = {
  DND5E: { abilities: {}, movementUnits: { m: { conversion: 10 / 3 }, ft: { conversion: 1 } } },
  MeasuredTemplate: { defaults: { angle: 60 } }
};
globalThis.dnd5e = { config: { areaTargetTypes: {
  line: { template: "ray" }, sphere: { template: "circle" }, radius: { template: "emanation" }, cone: { template: "cone" }
} } };
globalThis.CONST = { REGION_VISIBILITY: { ALWAYS: 1 }, TOKEN_SHAPES: { RECTANGLE_1: 1 } };
globalThis.foundry = {
  data: { fields: { ArrayField: class {} } },
  helpers: { interaction: { KeyboardManager: { MODIFIER_CODES: { Control: [] } } } },
  applications: { instances: new Map() }, utils: { deepClone: structuredClone, mergeObject: Object.assign }
};
globalThis.Hooks = { call: () => true, callAll() {}, onError(_key, err) { throw err; } };
globalThis.RegionDocument = { implementation: { defaultName: () => "Área" } };
Array.fromRange = length => Array.from({ length }, (_, i) => i);
const regions = [];
globalThis.canvas = {
  level: { id: "level" }, grid: {},
  scene: { grid: { size: 100, distance: 1, units: "m" }, tokens: { get: () => ({ x: 10, y: 20, width: 1, height: 1 }) },
    async createEmbeddedDocuments(type, data) { assert.equal(type, "Region"); regions.push(...data); return data; } },
  regions: { async placeRegions(data, options) {
    for (const region of data) options.preConfirm({ document: { toObject: () => ({
      shapes: region.shapes, attachment: { token: options.attachToToken ? "userToken" : undefined }
    }) } });
  } }
};
const { default: TemplatePlacement } = await import("../module/canvas/template-placement.mjs");
const read = path => readFileSync(new URL("../module/" + path, import.meta.url), "utf8");
const mixin = read("documents/activity/mixin.mjs");
function method(name) {
  const start = mixin.indexOf("    " + name + "(");
  assert.notEqual(start, -1, name);
  return mixin.slice(start, mixin.indexOf("\n    }", start) + 6);
}
function activityFor(order, native = { type: "cone", size: 8, units: "m", count: 2 }) {
  const deps = { ...activation, TemplatePlacement, conditionChatButtons: () => [], activityConditionsSnapshot: () => null,
    isCombatChatCard: () => false };
  const Activity = new Function(...Object.keys(deps), `return class extends class {
    getUsageData() { return { range: this.range, target: this.target }; }
  } {
    ${method("_prepareUsageConfig")}
    ${method("getUsageData")}
    ${method("_usageChatButtons")}
    ${method("async _finalizeUsage")}
    ${method("async #placeTemplate")}
    ${method("async onChatAction")}
    #consumeResource() {}
    #refundResource() {}
  }`)(...Object.values(deps));
  const actor = { items: [...new Set(Object.values(activation.GESTO_DEFS).map(g => g.feat))].map(name => ({ type: "feat", name })),
    system: { details: { level: 8 }, energy: { generated: 20 } } };
  const activity = Object.assign(new Activity(), {
    type: "attack", metadata: {}, getLinkedActivity() {}, getRollData: () => ({ item: { level: 1 } }),
    getUsageToken: () => ({ uuid: "Token.userToken" }), createConsumedFlag: () => null,
    target: { template: native, prompt: true, affects: { type: "object", count: 3 } }, range: { units: "self" },
    item: { type: "spell", actor, system: { activities: { get: () => activity } },
      getFlag: (_, key) => key === "feitico" ? { parent: "m" + order } : undefined }
  });
  return activity;
}
const hasButton = activity => activity._usageChatButtons({}).some(button => button.action === "placeTemplate");
const activate = (activity, gesture) => activity._jj2Activation = activation.activationChoices(activity, { gesture });

test("the dialog offers placement only for the active shape and preserves an explicit opt-out", async () => {
  const source = read("applications/activity/activity-usage-dialog.mjs");
  const prepare = source.match(/async _prepareCreationContext\(context, options\) \{[\s\S]*?\n  \}/)[0];
  const dialog = new Function("activationTemplate", "BooleanField", "_loc", `return { ${prepare} }`)(
    activation.activationTemplate, class {}, key => key);
  dialog.activity = activityFor(1, { type: "" });
  dialog.config = dialog.activity._prepareUsageConfig({ consume: false });
  dialog._shouldDisplay = () => true;
  const select = gesture => dialog._prepareCreationContext({ jj2: activate(dialog.activity, gesture) });
  assert.equal((await select("")).hasCreation, false);
  assert.equal((await select("linha")).template.value, true);
  dialog.config.create.measuredTemplate = false;
  assert.equal((await select("raio")).template.value, false);
  dialog.activity.target.template.type = "cone";
  assert.equal((await select("flecha")).hasCreation, false);
  assert.equal((await select("")).hasCreation, true);
  dialog.config.create = false;
  assert.equal((await select("emanacao")).hasCreation, false);
});

test("gestures replace the native shape, count and dimensions for all three orders without editing the activity", async () => {
  for (const order of [1, 2, 3]) {
    const a = activityFor(order);
    const original = structuredClone(a.target);
    for (const [gesture, shape, size, angle] of [
      ["linha", "line", 5 + 10 * order], ["cone", "cone", 10 * order, 55], ["leque", "cone", 6 * order, 180],
      ["raio", "circle", 5 * order], ["emanacao", "emanation", 5 * order]
    ]) {
      const legacy2 = activate(a, gesture);
      assert.ok(hasButton(a));
      const usage = a.getUsageData();
      assert.equal(usage.target.template.size, size);
      if (gesture === "raio") assert.equal(usage.range.value, 5 + 10 * order);
      const results = {};
      await a._finalizeUsage({ create: { measuredTemplate: true }, legacy2 }, results);
      assert.equal(results.templates.length, 1);
      const region = results.templates[0], [drawn] = region.shapes;
      assert.equal(region.shapes.length, 1);
      assert.equal(drawn.type, shape);
      assert.equal(drawn.length ?? drawn.radius, size * 100);
      assert.equal(drawn.angle, angle);
      if (gesture === "linha") assert.equal(drawn.width, 150);
      if (gesture === "emanacao") assert.equal(region.attachment.token, "userToken");
      assert.deepEqual(a.target, original);
    }
    const arrow = activate(a, "flecha");
    assert.equal(hasButton(a), false);
    assert.equal(a.getUsageData().target.affects.count, 1);
    assert.equal(a.getUsageData().range.value, 5 + 10 * order);
    const results = {};
    await a._finalizeUsage({ create: { measuredTemplate: true }, legacy2: arrow }, results);
    assert.deepEqual(results.templates, []);
    const native = activate(a, "");
    assert.equal(hasButton(a), true);
    await a._finalizeUsage({ create: { measuredTemplate: true }, legacy2: native }, results);
    assert.equal(results.templates[0].shapes.length, 2);
    assert.equal(results.templates[0].shapes[0].angle, 60);
    assert.deepEqual(a.target, original);
  }
});

test("a single target can gain an area, respect opting out, and replay the paid order from chat", async () => {
  const a = activityFor(2, { type: "" });
  const config = a._prepareUsageConfig({ consume: false });
  config.legacy2 = activate(a, "leque");
  const results = {};
  await a._finalizeUsage(config, results);
  assert.equal(results.templates[0].shapes[0].radius, 1200);
  assert.ok(hasButton(a));
  for (const create of [false, { measuredTemplate: false }]) {
    await a._finalizeUsage({ ...config, create }, results);
    assert.deepEqual(results.templates, []);
  }
  delete a._jj2Activation;
  a.item.getFlag = () => ({ parent: "m3" });
  const count = regions.length;
  await a.onChatAction({}, { dataset: { action: "placeTemplate" } }, {
    system: {}, getAssociatedActor: () => a.item.actor, getFlag: (_, key) => key === "activation" ? config.legacy2 : undefined
  });
  assert.equal(regions.length, count + 1);
  assert.equal(regions.at(-1).shapes[0].radius, 1200);
  assert.equal(regions.at(-1).shapes[0].angle, 180);
  assert.equal(hasButton(a), false);
});

test("gesture dimensions follow scene units, while 1.0 keeps the original template", async () => {
  const a = activityFor(1);
  const legacy2 = activate(a, "linha");
  const results = {};
  const grid = canvas.scene.grid, settings = game.settings;
  try {
    canvas.scene.grid = { size: 100, distance: 5, units: "ft" };
    await a._finalizeUsage({ create: { measuredTemplate: true }, legacy2 }, results);
    assert.equal(results.templates[0].shapes[0].length, 1000);
    assert.equal(results.templates[0].shapes[0].width, 100);
    game.settings = { get: () => "1.0" };
    assert.equal(activation.activationTemplate(a, legacy2), a.target.template);
  } finally {
    canvas.scene.grid = grid;
    game.settings = settings;
  }
});
