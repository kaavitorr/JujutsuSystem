import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { refreshCatalogRepairs } from "../module/systems/catalog-repair-cache.mjs";
const helpers = await import("../module/systems/firearm-icons.mjs").catch(error => {
  if (error.code === "ERR_MODULE_NOT_FOUND") return {}; throw error;
});
const PACK = "jujutsu-compendium.equipamentos", ID = "FI7PjRebW4DmN9GX";
const legacy = "Imagens%20Hunter/Heavy-revolver-mk2-icon.webp";
const image = "systems/jujutsu-system/assets/armas-de-fogo-pintadas-v1/fi7pjrebw4dmn9gx-revolver.webp";
const uuid = `Compendium.${PACK}.Item.${ID}`;
const patch = item => { assert.equal(typeof helpers.firearmIconPatch, "function"); return helpers.firearmIconPatch(item); };
const weapon = (id = "copy") => ({ _id: id, id, type: "weapon", name: "Revolver", img: legacy,
  _stats: { compendiumSource: uuid }, flags: {}, effects: [{ _id: "manual-effect", changes: [] }],
  system: { quantity: 2, uses: { spent: 3 }, description: { value: "Regra do mestre." }, activities: {
    shot: { _id: "shot", type: "attack", img: legacy, activation: { value: 2 }, damage: { parts: ["3d8"] } },
    custom: { _id: "custom", type: "attack", img: "worlds/custom-shot.webp" },
    utility: { _id: "utility", type: "utility", img: legacy }
  } } });
function apply(item, changes) {
  for (const [key, value] of Object.entries(changes)) {
    if (key === "_id") continue;
    const keys = key.split("."), last = keys.pop();
    keys.reduce((target, part) => target[part] ??= {}, item)[last] = structuredClone(value);
  }
}
function fixture() {
  const source = weapon(ID), worldItem = weapon("world"), owned = weapon("owned"), token = weapon("token");
  source.pack = PACK;
  const counts = { reads: 0, writes: 0 }, locks = [], all = new Map([source, worldItem, owned, token].map(item => [item.id, item]));
  const actor = { isOwner: true, items: [owned], async updateEmbeddedDocuments(type, updates) {
    assert.equal(type, "Item"); counts.writes++; for (const update of updates) apply(all.get(update._id), update);
  } };
  const tokenActor = { ...actor, items: [token] };
  const pack = { collection: PACK, locked: true, async getDocuments() { counts.reads++; return [source]; },
    async configure({ locked }) { this.locked = locked; locks.push(locked); } };
  const world = { user: { id: "gm", isGM: true }, users: { activeGM: { id: "gm" } }, items: [worldItem], actors: [actor],
    scenes: [{ tokens: [{ actorLink: false, actor: tokenActor }, { actorLink: false, actor: tokenActor }] }], packs: new Map([[PACK, pack]]) };
  globalThis.CONFIG = { Item: { documentClass: { async updateDocuments(updates, options) {
    counts.writes++;
    if (options?.pack) { assert.equal(options.pack, PACK); assert.equal(pack.locked, false); }
    for (const update of updates) apply(all.get(update._id), update);
  } } } };
  globalThis.game = world;
  globalThis.ui = { notifications: { error: assert.fail } };
  return { world, source, worldItem, actor, owned, token, pack, counts, locks, all };
}
function hooks() {
  const callbacks = new Map();
  return { on(event, callback) { if (!callbacks.has(event)) callbacks.set(event, []); callbacks.get(event).push(callback); },
    once(event, callback) { this.on(event, callback); },
    async call(event, ...args) { for (const callback of callbacks.get(event) ?? []) await callback(...args); } };
}

test("the nineteen packaged firearm assets have stable, case-correct portable paths", () => {
  assert.equal(typeof helpers.firearmIconPatch, "function");
  const root = new URL("../assets/armas-de-fogo-pintadas-v1/", import.meta.url);
  const sources = JSON.parse(readFileSync(new URL("SOURCES.json", root), "utf8"));
  const files = readdirSync(root);
  assert.equal(sources.items.length, 19);
  for (const item of sources.items) {
    assert(files.includes(item.file));
    const stock = { _id: item.id, type: "weapon", pack: PACK, img: "icons/svg/item-bag.svg" };
    assert.equal(patch(stock).img, `systems/jujutsu-system/assets/armas-de-fogo-pintadas-v1/${item.file}`);
  }
});
test("legacy Data paths and attack icons change while all weapon mechanics stay intact", () => {
  for (const old of [legacy, "Imagens Hunter/Heavy-revolver-mk2-icon.webp", "Data/Imagens%20Hunter/Heavy-revolver-mk2-icon.webp"]) {
    const item = weapon(), before = structuredClone(item); item.img = old;
    const changes = patch(item);
    assert.deepEqual(changes, { img: image, "system.activities.shot.img": image });
    apply(item, changes); before.img = image; before.system.activities.shot.img = image;
    assert.deepEqual(item, before); assert.equal(patch(item), null);
  }
});
test("native document sources and Map activity collections retain stable activity IDs", () => {
  const data = weapon(), doc = { ...data, _source: data, system: { activities: new Map() } };
  assert.equal(patch(doc)["system.activities.shot.img"], image);
  const collection = weapon(); collection.system.activities = new Map(Object.entries(collection.system.activities));
  assert.equal(patch(collection)["system.activities.shot.img"], image);
});
test("custom artwork and unrelated same-name or same-image weapons remain unchanged", () => {
  const custom = weapon(); custom.img = "worlds/my-revolver.webp"; custom.system.activities.shot.img = "worlds/my-shot.webp";
  assert.equal(patch(custom), null);
  const other = weapon(); other._stats.compendiumSource = "Compendium.other.pack.Item.other";
  assert.equal(patch(other), null);
  assert.equal(patch({ ...weapon(), type: "feat" }), null);
  const legacyId = weapon(ID); delete legacyId._stats;
  assert.equal(patch(legacyId).img, image);
  const flag = weapon(); delete flag._stats; flag.flags.core = { sourceId: uuid };
  assert.equal(patch(flag).img, image);
});
test("opening repairs the locked compendium, world items and player/NPC token copies once", async () => {
  assert.equal(typeof helpers.refreshFirearmIcons, "function");
  const env = fixture(); env.actor.type = "character";
  await Promise.all([helpers.refreshFirearmIcons(env.world), helpers.refreshFirearmIcons(env.world)]);
  for (const item of [env.source, env.worldItem, env.owned, env.token]) {
    assert.equal(item.img, image); assert.equal(item.system.activities.shot.img, image);
    assert.equal(item.system.activities.custom.img, "worlds/custom-shot.webp");
    assert.equal(item.system.quantity, 2); assert.equal(item.system.uses.spent, 3);
  }
  assert.deepEqual(env.locks, [false, true]); assert.equal(env.pack.locked, true);
  assert.deepEqual(env.counts, { reads: 1, writes: 4 });
  await helpers.refreshFirearmIcons(env.world);
  assert.deepEqual(env.counts, { reads: 1, writes: 4 });
});
test("new drags and later reimports correct the old directory without a world scan or catalog read", async () => {
  assert.equal(typeof helpers.registerFirearmIconHooks, "function");
  const env = fixture(), registry = hooks(); helpers.registerFirearmIconHooks(registry);
  const incoming = weapon("incoming");
  incoming.updateSource = changes => apply(incoming, changes);
  await registry.call("preCreateItem", incoming, {}, {}, "gm");
  assert.equal(incoming.img, image); assert.equal(incoming.system.activities.shot.img, image);
  const later = weapon("later"); later.isOwner = true; env.all.set(later.id, later); env.world.items.push(later);
  await registry.call("createItem", later, {}, "gm");
  assert.equal(later.img, image); assert.equal(env.source.img, legacy); assert.equal(env.counts.reads, 0);
  later.img = legacy;
  await registry.call("updateItem", later, { img: legacy }, {}, "gm");
  assert.equal(later.img, image); assert.equal(env.counts.reads, 0);
});
test("owner JSON imports repair only the selected sheet, including with no source pack installed", async () => {
  assert.equal(typeof helpers.refreshFirearmIcons, "function");
  const env = fixture(); env.world.user = { id: "player", isGM: false }; env.world.packs.clear();
  await refreshCatalogRepairs(env.world, { actors: [env.actor], ownerImport: true });
  assert.equal(env.owned.img, image); assert.equal(env.worldItem.img, legacy); assert.equal(env.token.img, legacy);
  assert.equal(env.counts.reads, 0); assert.equal(env.counts.writes, 1);
  env.actor.isOwner = false; env.owned.img = legacy;
  await refreshCatalogRepairs(env.world, { actors: [env.actor], ownerImport: true });
  assert.equal(env.owned.img, legacy);
});
test("a failed pack write restores its lock and is retryable without rereading its catalog", async () => {
  assert.equal(typeof helpers.refreshFirearmIcons, "function");
  const env = fixture(), update = CONFIG.Item.documentClass.updateDocuments;
  CONFIG.Item.documentClass.updateDocuments = async (changes, options) => {
    if (options?.pack) throw new Error("Write failed");
    return update(changes, options);
  };
  await assert.rejects(helpers.refreshFirearmIcons(env.world), /Write failed/);
  assert.equal(env.pack.locked, true);
  CONFIG.Item.documentClass.updateDocuments = update;
  await helpers.refreshFirearmIcons(env.world);
  assert.equal(env.source.img, image); assert.equal(env.counts.reads, 1); assert.equal(env.pack.locked, true);
});
test("only the active GM performs the startup repair", async () => {
  assert.equal(typeof helpers.refreshFirearmIcons, "function");
  const env = fixture(); env.world.user.id = "other-gm";
  await helpers.refreshFirearmIcons(env.world); assert.deepEqual(env.counts, { reads: 0, writes: 0 });
  env.world.user = { id: "player", isGM: false };
  await helpers.refreshFirearmIcons(env.world); assert.deepEqual(env.counts, { reads: 0, writes: 0 });
});
test("the existing icon startup registers the firearm repair", async () => {
  const { registerCompendiumIconHooks } = await import("../module/systems/legacy2-compendium-icons.mjs");
  const env = fixture(), registry = hooks(); registerCompendiumIconHooks(registry);
  await registry.call("dnd5e.ready");
  assert.equal(env.source.img, image);
});

test("ammunition, consumables and utensils repair their stock art without changing quantities, types or rules", () => {
  for (const [folder, count] of [["municoes-pintadas-v1", 9], ["consumiveis-pintados-v1", 18], ["utensilios-pintados-v1", 16]]) {
  const root = new URL(`../assets/${folder}/`, import.meta.url);
  const source = JSON.parse(readFileSync(new URL("SOURCES.json", root), "utf8"));
  const files = readdirSync(root);
  assert.equal(source.items.length, count);
  for (const icon of source.items) {
    assert(files.includes(icon.file));
    const item = { _id: "owned-ammo", type: icon.type, img: icon.previousImg,
      _stats: { compendiumSource: `Compendium.${PACK}.Item.${icon.id}` },
      system: { quantity: 4, uses: { spent: 2 }, description: { value: "Regra existente." }, activities: {
        use: { type: "save", img: icon.previousImg, activation: { value: 2 } },
        custom: { type: "save", img: "worlds/custom-ammo.webp" }
      } }, flags: { custom: { configured: true } } };
    const expected = structuredClone(item), changes = patch(item);
    assert.equal(changes?.img, icon.img, icon.name);
    assert.equal(changes["system.activities.use.img"], icon.img, icon.name);
    apply(item, changes); expected.img = icon.img; expected.system.activities.use.img = icon.img;
    assert.deepEqual(item, expected); assert.equal(patch(item), null);
    item.img = "worlds/custom-item.webp"; item.system.activities.use.img = "worlds/custom-use.webp";
    assert.equal(patch(item), null);
    item.type = icon.type === "weapon" ? "consumable" : "weapon";
    item.img = icon.previousImg;
    assert.equal(patch(item), null, "the identity also checks the authored item type");
  }
  }
});

test("locked compendium consumables and ammunition adopt portable art, including later drags", async () => {
  const env = fixture(), registry = hooks(); helpers.registerFirearmIconHooks(registry);
  const icon = JSON.parse(readFileSync(new URL("../assets/municoes-pintadas-v1/SOURCES.json", import.meta.url), "utf8")).items.find(item => item.name === "Granada");
  const ammo = { _id: icon.id, id: icon.id, type: icon.type, pack: PACK, img: icon.previousImg, system: {} };
  const foodArt = JSON.parse(readFileSync(new URL("../assets/consumiveis-pintados-v1/SOURCES.json", import.meta.url), "utf8")).items.find(item => item.label === "Refeição");
  const food = { _id: foodArt.id, id: foodArt.id, type: foodArt.type, pack: PACK, img: foodArt.previousImg, system: {} };
  env.all.set(food.id, food);
  env.all.set(ammo.id, ammo);
  env.pack.getDocuments = async () => { env.counts.reads++; return [env.source, ammo, food]; };
  await helpers.refreshFirearmIcons(env.world);
  assert.equal(ammo.img, icon.img); assert.equal(env.pack.locked, true);
  assert.equal(food.img, foodArt.img);
  const imported = { _id: "new-ammo", type: icon.type, img: icon.previousImg, system: {}, _stats: { compendiumSource: `Compendium.${PACK}.Item.${icon.id}` } };
  imported.updateSource = changes => apply(imported, changes);
  await registry.call("preCreateItem", imported, {}, {}, "gm");
  assert.equal(imported.img, icon.img);
});

test("loot utensils receive their own art in the locked compendium and on new sheet imports", async () => {
  const env = fixture(), registry = hooks(); helpers.registerFirearmIconHooks(registry);
  const icon = JSON.parse(readFileSync(new URL("../assets/utensilios-pintados-v1/SOURCES.json", import.meta.url), "utf8")).items.find(item => item.label === "Celular");
  assert.equal(icon.type, "loot");
  const utensil = { _id: icon.id, id: icon.id, type: "loot", pack: PACK, img: icon.previousImg, system: { quantity: 1 } };
  env.all.set(utensil.id, utensil);
  env.pack.getDocuments = async () => { env.counts.reads++; return [env.source, utensil]; };
  await helpers.refreshFirearmIcons(env.world);
  assert.equal(utensil.img, icon.img); assert.equal(env.pack.locked, true);
  const imported = { _id: "new-phone", type: "loot", img: icon.previousImg, system: { quantity: 2 },
    _stats: { compendiumSource: `Compendium.${PACK}.Item.${icon.id}` } };
  imported.updateSource = changes => apply(imported, changes);
  await registry.call("preCreateItem", imported, {}, {}, "gm");
  assert.equal(imported.img, icon.img); assert.equal(imported.system.quantity, 2);
});
