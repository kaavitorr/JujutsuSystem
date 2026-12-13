import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const startup = readFileSync(new URL("../dnd5e.mjs", import.meta.url), "utf8");

test("Foundry ready dispatches the Jujutsu startup hook without a D&D world migration", async () => {
  const readyHook = startup.match(/Hooks\.once\("ready", function\(\) \{([\s\S]*?)\n\}\);/)[0];
  const legacyHandler = startup.match(/\nasync function _handleMigration\(\) \{[\s\S]*?\n\}/)?.[0] ?? "";
  const events = [];
  const hooks = { once: (_, run) => run(), on() {}, callAll: event => events.push(event) };
  const game = {
    user: { isGM: true }, actors: [], scenes: [], items: [],
    settings: { set: (...args) => events.push(args) },
    world: { flags: {} },
    system: { version: "1.2.11", flags: { needsMigrationVersion: "6.0.0", compatibleMigrationVersion: "0.8" } }
  };
  game.actors.size = game.items.size = game.scenes.size = 1;
  const dnd5e = { settings: { systemMigrationVersion: "1.2.11", firstRun: false }, registry: { items: { initialize() {} } } };
  game.dnd5e = { bastion: { initializeUI() {} } };
  const config = { DND5E: { calendar: {} } };
  const dataModels = { calendar: { CalendarData5e: {} } };
  const documents = { ChatMessage5e: { activateListeners() {} } };
  const inserts = { registerProseMirrorInserts() {} };
  const migrations = {
    reparentCompendiums() { events.push("D&D compendium reorganization"); },
    async migrateWorld() { events.push("D&D world migration"); }
  };
  const foundry = { utils: { isNewerVersion: (a, b) => parseInt(a, 10) > parseInt(b, 10) } };
  new Function("Hooks", "game", "dnd5e", "CONFIG", "dataModels", "documents", "inserts", "migrations", "foundry",
    readyHook + legacyHandler)(hooks, game, dnd5e, config, dataModels, documents, inserts, migrations, foundry);

  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(events, ["dnd5e.ready"]);
});
