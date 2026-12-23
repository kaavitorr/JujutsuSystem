import { test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

const session = new AsyncLocalStorage();
const gm = { id: "gm", isGM: true, active: true };
const player = { id: "player", active: true };
const reader = { id: "observer", active: true };
const scope = "arvore";
const actor = { uuid: "Actor.test", isOwner: true, _stats: { modifiedTime: 2 },
  testUserPermission: user => user === player };
const warnings = [];
let id = 0;
globalThis.fromUuidSync = uuid => uuid === actor.uuid ? actor : null;
globalThis.foundry = { utils: { randomID: () => String(++id) } };
let connection;
globalThis.Hooks = {
  once(name, fn) { if (name === "init") fn(); },
  on(name, fn) { if (name === "userConnected") connection = fn; }
};
globalThis.CONFIG = { queries: {} };
globalThis.ui = { notifications: { warn: msg => warnings.push(msg) } };
globalThis.game = {
  get user() { return session.getStore() ?? gm; },
  users: { activeGM: gm, getDesignatedUser: predicate => [player, reader].find(predicate) }
};
const { withActorWriteLock: write } = await import("../module/systems/legacy2-actor-write-lock.mjs");
const query = async (key, data) => {
  const user = game.user;
  return session.run(gm, () => CONFIG.queries[key](data, { user }));
};
gm.query = query;
const asPlayer = fn => session.run(player, fn);

test("a player and a GM wait for each other on the same actor, but not for an unrelated write", async () => {
  const order = [];
  let start, finish;
  const started = new Promise(resolve => { start = resolve; });
  const gate = new Promise(resolve => { finish = resolve; });
  const first = asPlayer(() => write({ ...actor }, scope, async () => {
    start();
    await gate;
    order.push("player");
    return 4;
  }));
  await started;
  const gmWrite = write(actor, scope, () => order.push("gm"));
  const other = asPlayer(() => write({ ...actor }, scope, () => order.push("again")));
  await write(actor, "cura", () => order.push("unrelated"));
  assert.deepEqual(order, ["unrelated"]);
  finish();
  assert.equal(await first, 4);
  await Promise.all([gmWrite, other]);
  assert.deepEqual(order, ["unrelated", "player", "gm", "again"]);
});

test("the reserve handler authorizes the real caller, accepts only actor keys and rejects foreign releases", async () => {
  const ask = as => session.run(as, () => query("jujutsu-system.actorWriteLock", {
    uuid: actor.uuid, scope, user: player
  }));
  assert.equal(await ask(reader), false);
  assert.equal(await asPlayer(() => query("jujutsu-system.actorWriteLock", {
    uuid: "Compendium.arbitrary.Item.one", scope
  })), false);
  const { token } = await ask(player);
  const release = as => session.run(as, () => query("jujutsu-system.actorWriteLock", { release: token }));
  assert.equal(await release(reader), false);
  assert.equal(await release(player), true);
});

test("a stale player, refused query or rejected change does not consume the next writer's turn", async t => {
  t.after(() => { gm.query = query; });
  await assert.rejects(asPlayer(() => write(actor, scope, () => { throw new Error("write refused"); })), /write refused/);
  const stale = { ...actor, _stats: { modifiedTime: 1 } };
  assert.equal(await asPlayer(() => write(stale, scope, assert.fail)), false);
  gm.query = async () => { throw new Error("timeout"); };
  assert.equal(await asPlayer(() => write(actor, scope, assert.fail)), false);
  assert.equal(warnings.length, 2);
  assert.equal(await write(actor, scope, () => 9), 9);
});

test("without a GM a designated owner serializes writes and observers have no authority", async t => {
  t.after(() => { game.users.activeGM = gm; });
  game.users.activeGM = null;
  assert.equal(await asPlayer(() => write(actor, scope, () => "saved")), "saved");
  assert.equal(await session.run(reader, () => write({ ...actor, isOwner: false }, scope, assert.fail)), false);
});

test("a disconnected client releases its lease even if it never runs its cleanup", async () => {
  const lease = await asPlayer(() => query("jujutsu-system.actorWriteLock", { uuid: actor.uuid, scope }));
  assert(lease.token);
  connection(player, false);
  assert.equal(await write(actor, scope, () => "released"), "released");
});

test("a player with outdated reversal costs or links must synchronize even if the actor timestamp still matches", async t => {
  t.after(() => { delete actor.items; });
  const spell = (id, value) => ({ id, type: "spell", flags: { "jujutsu-system": { feitico: { parent: "inata" } } },
    system: { activities: { attack: { consumption: { targets: [{ target: "energy.total", value }] } } } } });
  actor.items = [spell("one", 10), spell("two", 10)];
  const local = { ...actor, items: structuredClone(actor.items) };
  const tryWrite = () => asPlayer(() => write(local, "reversoes", () => "written"));
  assert.equal(await tryWrite(), "written");
  actor.items[0] = spell("one", 15);
  assert.equal(await tryWrite(), false);
  local.items = structuredClone(actor.items);
  actor.items.push(spell("three", 0));
  assert.equal(await tryWrite(), false);
  local.items = structuredClone(actor.items).reverse();
  assert.equal(await tryWrite(), "written");
});

test("a GM queued during a player's save sees the incoming third reversal before accepting a fourth", async t => {
  const initial = globalThis.fromUuidSync;
  t.after(() => { globalThis.fromUuidSync = initial; delete game.settings; });
  game.settings = { get: (_, key) => key === "rulesetVersion" ? "2.0" : false };
  const { createReversals, reversalStatus } = await import("../module/systems/legacy2-spell-reversal.mjs");
  const spell = (id, value) => ({ id, type: "spell", flags: { "jujutsu-system": { feitico: { parent: "inata" } } },
    system: { activities: { attack: { consumption: { targets: [{ target: "energy.total", value }] } } } } });
  const remote = { ...actor, type: "character", system: {}, itemTypes: { class: [] },
    items: [spell("one", 10), spell("two", 10)],
    getFlag: (_, key) => key === "especializacoesConcedidas" ? ["Energia Reversa", "Reversão de Feitiço"] : undefined };
  const local = { ...remote, items: structuredClone(remote.items) };
  globalThis.fromUuidSync = uuid => uuid === remote.uuid ? remote : null;
  let queued;
  const third = spell("three", 5);
  const result = await asPlayer(() => createReversals(local, [third], {}, () => {
    local.items.push(third);
    queued = session.run(gm, () => createReversals(remote, [spell("four", 5)], {}, assert.fail));
    setTimeout(() => { remote.items = structuredClone(local.items); }, 10);
    return [third];
  }));
  assert.deepEqual(result, [third]);
  assert.deepEqual(await queued, []);
  assert.equal(reversalStatus(remote).count, 3);
  assert.equal(reversalStatus(remote).total, 25);
});

test("a stale stack, moved child or deleted item is rejected even when the actor timestamp is unchanged", async t => {
  t.after(() => { delete actor.items; });
  actor.items = [{ id: "stack", system: { quantity: 10, container: null } }];
  const local = { ...actor, items: structuredClone(actor.items) };
  const transfer = () => asPlayer(() => write(local, "inventario", () => "moved"));
  assert.equal(await transfer(), "moved");
  actor.items[0].system.quantity = 12;
  assert.equal(await transfer(), false);
  local.items = structuredClone(actor.items);
  actor.items[0].system.container = "bag";
  assert.equal(await transfer(), false);
  local.items = structuredClone(actor.items);
  actor.items = [];
  assert.equal(await transfer(), false);
});

test("a delayed item update reaches the arbiter before the next transfer reads the stack", async t => {
  t.after(() => { delete actor.items; });
  actor.items = [{ id: "stack", system: { quantity: 10 } }];
  const local = { ...actor, items: structuredClone(actor.items) };
  let queued;
  await asPlayer(() => write(local, "inventario", async () => {
    local.items[0].system.quantity += 2;
    queued = session.run(gm, () => write(actor, "inventario", () => actor.items[0].system.quantity));
    setTimeout(() => { actor.items = structuredClone(local.items); }, 15);
  }));
  assert.equal(await queued, 12);
});

test("a second client cannot spend actions or choices while the GM still sees the previous balance", async t => {
  const initial = actor._stats;
  t.after(() => { actor._stats = initial; });
  for (const scope of ["cura", "arvore"]) {
    const local = { ...actor, _stats: { ...actor._stats } };
    const stale = { ...actor, _stats: { ...actor._stats } };
    let queued;
    await asPlayer(() => write(local, scope, () => {
      local._stats.modifiedTime++;
      queued = session.run(gm, () => write(actor, scope, () => actor._stats.modifiedTime));
      setTimeout(() => { actor._stats = { ...local._stats }; }, 10);
    }));
    assert.equal(await queued, local._stats.modifiedTime);
    assert.equal(await asPlayer(() => write(stale, scope, assert.fail)), false);
  }
});

test("a synchronization timeout refuses stale writes until the arbiter receives the pending change", async t => {
  const initial = actor._stats;
  t.after(() => { actor._stats = initial; });
  const local = { ...actor, _stats: { ...initial } };
  const stale = { ...actor };
  let queued;
  let now = Date.now();
  t.mock.method(Date, "now", () => now += 1100);
  await asPlayer(() => write(local, "cura", () => {
    local._stats.modifiedTime++;
    queued = session.run(gm, () => write(actor, "cura", () => "stale"));
  }));
  assert.equal(await queued, false);
  assert.equal(await asPlayer(() => write(stale, "cura", () => "stale")), false);
  assert.equal(await write(actor, "arvore", () => "unrelated"), "unrelated");
  actor._stats = { ...local._stats };
  assert.equal(await write(actor, "cura", () => "saved"), "saved");
  assert.equal(await asPlayer(() => write(local, "cura", () => "saved")), "saved");
});
