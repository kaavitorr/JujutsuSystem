import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { enterAtlasScene, saveLocation, worldLocations } from "../module/applications/atlas/atlas-world.mjs";

const campus = JSON.parse(readFileSync(new URL("../assets/atlas-japao/catalog.json", import.meta.url))).maps["escola-tokyo"];
const rooms = campus.markers.flatMap(marker => marker.scenes);
const enabled = () => true;
function fixture() {
  const scenes = [];
  scenes.get = id => scenes.find(s => s.id === id);
  const calls = [];
  let data = { locations: [] };
  const character = id => ({
    id, testUserPermission(user, permission) { return user.character.id === id && permission === "OWNER"; },
    async getTokenDocument(changes, { parent }) {
      assert.ok(scenes.includes(parent));
      return { ...changes, toObject: () => ({ actorId: id, ...changes }) };
    }
  });
  globalThis.game = { user: { isGM: true, can: key => key === "SETTINGS_MODIFY" }, scenes,
    settings: { get: () => data, set: async (_ns, _key, value) => { data = value; } },
    users: ["a", "b", "a", null, "offline", "gm"].map(id => ({
      active: id !== "offline", character: id && character(id), isGM: id === "gm"
    }))
  };
  globalThis.CONST = { GRID_TYPES: { GRIDLESS: 0 }, FOG_EXPLORATION_MODES: { DISABLED: 0 } };
  globalThis.Image = class {
    async decode() {
      const bytes = readFileSync(new URL("../../" + this.src.slice("systems/".length), import.meta.url));
      assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
      this.naturalWidth = 1672;
      this.naturalHeight = 940;
    }
  };
  globalThis.CONFIG = { Scene: { documentClass: {
    metadata: { defaultLevelId: "defaultLevel0000" },
    async create(source) {
      const scene = { ...source, id: String(scenes.length), tokens: [], initialLevel: { id: source.initialLevel },
        getFlag: (scope, key) => source.flags[scope][key],
        async createEmbeddedDocuments(type, docs) { assert.equal(type, "Token"); this.tokens.push(...docs); },
        async activate(options) { calls.push({ scene: this.id, ...options }); }
      };
      scenes.push(scene);
      return scene;
    }
  } } };
  return { calls, scenes };
}

test("Every school room creates one reusable visible scene, with each connected player's token only once", async () => {
  const { scenes, calls } = fixture();
  assert.equal(rooms.length, 12);
  for (const room of rooms) {
    const target = { mapId: campus.id, room };
    assert.equal(await enterAtlasScene(target, enabled), true);
    const scene = scenes.at(-1);
    assert.equal(scene.tokenVision, false);
    assert.equal(scene.fog.mode, 0);
    assert.equal(scene.environment.darknessLevel, 0);
    assert.equal(scene.environment.globalLight.enabled, false);
    assert.equal(scene.environment.cycle, false);
    assert.equal(scene.grid.type, 0);
    assert.equal(scene.levels[0]._id, scene.initialLevel.id);
    assert.equal(scene.tokens.length, 2);
    assert.notEqual(scene.tokens[0].x, scene.tokens[1].x);
    for (const token of scene.tokens) {
      assert.equal(token.actorLink, true);
      assert.equal(token.sight.enabled, false);
      assert.equal(token.light.bright + token.light.dim, 0);
      assert.equal(token.level, scene.initialLevel.id);
    }
    scene.tokens[0].x = 10;
    scene.name = "Alterado";
    await enterAtlasScene(target, enabled);
    assert.equal(scene.tokens.length, 2);
    assert.equal(scene.tokens[0].x, 10);
    assert.equal(scene.name, "Alterado");
  }
  assert.equal(scenes.length, rooms.length);
  assert.equal(calls.length, rooms.length * 2);
  assert.ok(calls.every(c => c.pullUsers));
});

test("Linked world scenes keep authored lighting and tokens. Missing links do not create substitutes", async () => {
  const { scenes, calls } = fixture();
  scenes.push(Object.freeze({ id: "battle", tokenVision: true, activate: options => calls.push(options) }));
  await enterAtlasScene({ sceneId: "battle" }, enabled);
  assert.deepEqual(calls, [{ pullUsers: true }]);
  await assert.rejects(enterAtlasScene({ sceneId: "missing" }, enabled), /indisponível/);
  assert.equal(scenes.length, 1);
});

test("GM only, no duplicate activations or stale permissions, world marker edit and removal", async () => {
  const { scenes, calls } = fixture();
  const target = { mapId: campus.id, room: rooms[0] };
  const pin = { mapId: campus.id, id: "novo", title: "Biblioteca", link: "map:kyoto" };
  game.user.isGM = false;
  assert.equal(await enterAtlasScene(target, enabled), false);
  await assert.rejects(saveLocation(pin));
  game.user.isGM = true;
  const allowed = game.user.can;
  game.user.can = () => false;
  await assert.rejects(saveLocation(pin), /Somente leitura/);
  assert.deepEqual(worldLocations(), []);
  game.user.can = allowed;
  const pending = enterAtlasScene(target, enabled);
  game.user.isGM = false;
  assert.equal(await pending, false);
  game.user.isGM = true;
  assert.equal(await enterAtlasScene(target, () => false), false);
  assert.equal(scenes.length, 0);
  await Promise.all([enterAtlasScene(target, enabled), enterAtlasScene(target, enabled)]);
  assert.equal(calls.length, 1);
  await saveLocation(pin);
  await saveLocation({ ...pin, link: "scene:battle" });
  assert.equal(worldLocations().length, 1);
  assert.equal(worldLocations()[0].link, "scene:battle");
  await saveLocation(pin, true);
  assert.deepEqual(worldLocations(), []);
});
