import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { transferDroppedItems } from "../module/applications/actor/api/item-move.mjs";

const text = readFileSync(new URL("../module/applications/actor/api/base-actor-sheet.mjs", import.meta.url), "utf8");
const methods = ["_onDropCreateItems", "_onDropItemContainer", "_onDropSingleItem"].map(name =>
  text.match(new RegExp("  async " + name + "\\([\\s\\S]*?\\n  }"))[0]).join("\n");
const foundry = { abstract: { Document: class {} }, utils: { getProperty() {}, deleteProperty() {} } };
const game = { settings: { get: () => true } };
const CONFIG = { Item: { dataModels: {} } };
const container = { id: "bag", system: { canDropContents: async () => true, allContainers: async () => [] } };
async function run({ behavior = "move", keep = 0, inBag = false, stack = false, nested = false, reject = false } = {}) {
  const removed = [];
  const item = { type: stack ? "consumable" : "feat", system: { contents: nested ? [{system:{}}] : [] }, delete() { removed.push(this.type); } };
  const Item5e = {
    async createWithContents(items, { transformFirst }) {
      const data = await transformFirst(items[0]);
      if (!data) return [];
      data._id = "copy";
      return nested ? [data, { _id: "inside", system: { container: "copy" } }] : [data];
    },
    async createDocuments(list) { return list.slice(0, keep).map(({_id}) => ({ id: _id })); }
  };
  globalThis.foundry = foundry;
  const Sheet = new Function("foundry","game","Item5e","CONFIG","transferDroppedItems",`return class {
    static unsupportedItemTypes = new Set();
    ${methods}
  }`)(foundry, game, Item5e, CONFIG, transferDroppedItems);
  const sheet = new Sheet();
  sheet.inventorySource = { uuid: "Actor.new", system: {} };
  sheet.tabGroups = {};
  sheet._onDropResetData = () => {};
  sheet._onDropStackConsumables = () => stack ? Promise.resolve(reject ? undefined : { id:"stack" }) : null;
  const event = { _behavior: behavior };
  if (inBag) await sheet._onDropItemContainer(event, item, container);
  else await sheet._onDropCreateItems(event, [item]);
  return removed;
}
for (const inBag of [false,true]) {
  test(`move preserves rejected sources and partial contents, container = ${inBag}`,async () => {
    assert.deepEqual(await run({inBag}), []);
    assert.deepEqual(await run({inBag, nested:true, keep:1}), []);
    assert.deepEqual(await run({inBag, nested:true, keep:2}), ["feat"]);
    assert.deepEqual(await run({inBag, keep:1}), ["feat"]);
    assert.deepEqual(await run({inBag, behavior:"copy", keep:1}), []);
  });
  test(`moving stackable consumables waits for the stack, container = ${inBag}`, async () => {
    assert.deepEqual(await run({inBag, stack:true, reject:true}), []);
    assert.deepEqual(await run({inBag, stack:true}), ["consumable"]);
  });
}

// Use the actual stack and container traversal, with a database that can reject
// one document out of a batch or return an unchanged stack after an update.
function inventories() {
  let nextId = 0;
  const writes = [], removed = [], rejected = new Set();
  const actor = id => ({ uuid: "Actor." + id, system: {}, items: new Map() });
  const target = actor("destination");
  class Item {
    constructor(name, quantity, parent, children = [], id = String(++nextId)) {
      this.id = this._id = id;
      this.uuid = parent.uuid + ".Item." + id;
      this.name = name;
      this.type = children.length ? "container" : "consumable";
      this.system = { container: null, quantity, contents: children };
      this._stats = { compendiumSource: "Compendium.test.inventory.Item.consumable" };
      this.actor = this.parent = parent;
      parent.items.set(id, this);
    }
    toObject() {
      return { name: this.name, type: this.type, _stats: this._stats, system: { quantity: this.system.quantity } };
    }
    async delete() {
      if (this.denyDelete) return;
      this.actor.items.delete(this.id);
      removed.push(this.name);
      return this;
    }
    async update(data) {
      writes.push(data["system.quantity"]);
      await new Promise(resolve => setImmediate(resolve));
      if (!this.ignoreUpdate) this.system.quantity = data["system.quantity"];
      return this;
    }
  }
  globalThis.foundry = {
    abstract: { Document: Item },
    utils: {
      ...foundry.utils, randomID: () => "new" + ++nextId,
      mergeObject(data, change) { data.system.container = change["system.container"]; }
    }
  };
  const itemSource = readFileSync(new URL("../module/documents/item.mjs", import.meta.url), "utf8");
  const create = itemSource.match(/  static async createWithContents\([\s\S]*?\n  }/)[0];
  const Item5e = new Function("Item", "game", "PhysicalItemTemplate", `return class { ${create} }`)(
    Item, { items: { fromCompendium: item => item.toObject() } }, { MAX_DEPTH: 3 }
  );
  Item5e.createDocuments = async (batch, { parent }) => batch.filter(data => !rejected.has(data.name)).map(data => {
    const item = new Item(data.name, data.system.quantity, parent, [], data._id);
    item.system.container = data.system.container;
    return item;
  });
  Item5e.deleteDocuments = async (ids, { parent }) => Promise.all(ids.map(id => parent.items.get(id).delete()));
  target.sourcedItems = { get: () => ({ filter: fn => ({ first: () => [...target.items.values()].find(fn) }) }) };
  const stack = text.match(/  (?:async )?_onDropStackConsumables\([\s\S]*?\n  }/)[0];
  const Sheet = new Function("game", "Item5e", "CONFIG", "transferDroppedItems", `return class {
    static unsupportedItemTypes = new Set();
    _onDropResetData() {}
    ${methods}
    ${stack}
  }`)(game, Item5e, CONFIG, transferDroppedItems);
  const sheet = Object.assign(new Sheet(), { actor: target, inventorySource: target, tabGroups: {} });
  const move = (items, bag) => bag ? sheet._onDropItemContainer({ _behavior: "move" }, items[0], bag)
    : sheet._onDropCreateItems({ _behavior: "move" }, items);
  return { actor, Item, target, move, writes, removed, rejected, sheet, Item5e };
}

for (const inBag of [false, true]) {
  test(`two actors moving into the same stack retain every unit, container = ${inBag}`, async () => {
    const { actor, Item, target, move, writes, removed } = inventories();
    const stack = new Item("bala", 10, target);
    if (inBag) stack.system.container = container.id;
    const bag = inBag ? container : null;
    const a = new Item("bala", 2, actor("a")), b = new Item("bala", 3, actor("b"));
    await Promise.all([move([a], bag), move([b], bag)]);
    assert.equal(stack.system.quantity, 15);
    assert.equal(writes.length, 2);
    assert.equal(removed.length, 2);
  });
}

test("an unchanged stack and a refused source removal preserve the initial totals", async () => {
  const { actor, Item, target, move } = inventories();
  const stack = new Item("bala", 10, target);
  const source = new Item("bala", 2, actor("a"));
  stack.ignoreUpdate = true;
  await move([source]);
  assert(source.actor.items.has(source.id));
  stack.ignoreUpdate = false;
  source.denyDelete = true;
  await move([source]);
  assert.equal(stack.system.quantity, 10);
  assert(source.actor.items.has(source.id));
});

test("concurrent moves of one source cannot credit the same stack twice", async () => {
  const { actor, Item, target, move, removed } = inventories();
  const stack = new Item("bala", 10, target);
  const source = new Item("bala", 2, actor("a"));
  await Promise.all([move([source]), move([source])]);
  assert.equal(stack.system.quantity, 12);
  assert.equal(removed.length, 1);
});

test("a partial nested bag is removed without disturbing a successful sibling or earlier inventory", async () => {
  const { actor, Item, target, move, rejected } = inventories();
  const source = actor("sender");
  const original = new Item("mochila", 1, target);
  const inner = new Item("estojo", 1, source, [new Item("aceito", 1, source), new Item("recusado", 1, source)]);
  const bag = new Item("mochila", 1, source, [inner]);
  const other = new Item("irmão", 1, source);
  rejected.add("recusado");
  const saved = await move([bag, other]);
  assert.deepEqual(saved.map(i => i.name), ["irmão"]);
  assert.deepEqual([...target.items.values()].map(i => i.name), ["mochila", "irmão"]);
  assert(target.items.has(original.id));
  assert(source.items.has(bag.id));
  assert(!source.items.has(other.id));
  await move([bag]);
  assert.equal(target.items.size, 2);
});

test("a filtered preCreate operation blocks an incomplete bag while retaining other collections", async () => {
  const source = readFileSync(new URL("../module/documents/item.mjs", import.meta.url), "utf8");
  const check = source.match(/  static async _preCreateOperation\([\s\S]*?\n  }/)[0];
  const Item5e = new Function("ui", `return class extends class { static async _preCreateOperation() {} } {
    ${check}
  }`)({ notifications: { warn() {} } });
  const documents = ["bag", "first", "other", "kept", "single"].map(id => ({ id }));
  const context = { dnd5e: { transferGroups: [["bag", "first", "denied"], ["other", "kept"]] } };
  await Item5e._preCreateOperation(documents, context, {});
  assert.deepEqual(documents.map(d => d.id), ["other", "kept", "single"]);
  assert(!("transferGroups" in context.dnd5e));
  const blocked = await Item5e._preCreateOperation([{ id: "child" }], {
    dnd5e: { transferGroups: [["denied", "child"]] }
  }, {});
  assert.equal(blocked, false);
});

test("an open bag and the actor sheet serialize the same stack, including a declined write", async () => {
  const { actor, Item, target, move, sheet, Item5e } = inventories();
  target.sheet = sheet;
  const bag = new Item("mochila", 1, target);
  Object.assign(bag.system, container.system);
  bag.isOwner = true;
  const stack = new Item("bala", 10, target);
  stack.system.container = bag.id;
  const source = readFileSync(new URL("../module/applications/item/container-sheet.mjs", import.meta.url), "utf8");
  const handlers = ["_onDropItem", "_onDropSingleItem"].map(name =>
    source.match(new RegExp("  async " + name + "\\([\\s\\S]*?\\n  }"))[0]).join("\n");
  const BagSheet = new Function("Item", "Item5e", "transferDroppedItems", `return class {
    _dropBehavior() { return "move"; }
    ${handlers}
  }`)({ implementation: { fromDropData: data => data } }, Item5e, transferDroppedItems);
  const open = Object.assign(new BagSheet(), { item: bag });
  const a = new Item("bala", 2, actor("a")), b = new Item("bala", 3, actor("b"));
  await Promise.all([move([a], bag), open._onDropItem({}, b)]);
  assert.equal(stack.system.quantity, 15);
  assert.equal(a.actor.items.size + b.actor.items.size, 0);
  stack.ignoreUpdate = true;
  const denied = new Item("bala", 4, actor("c"));
  await open._onDropItem({}, denied);
  assert(denied.actor.items.has(denied.id));
  assert.equal(target.items.size, 2);
});

test("a depth-limited move never leaves a truncated container at the destination", async () => {
  const { actor, Item, target, move } = inventories();
  const source = actor("sender");
  let bag = new Item("consumível", 1, source);
  for (let i = 0; i < 4; i++) bag = new Item("mochila", 1, source, [bag]);
  assert.deepEqual(await move([bag]), []);
  assert.equal(target.items.size, 0);
  assert.equal(source.items.size, 5);
});
