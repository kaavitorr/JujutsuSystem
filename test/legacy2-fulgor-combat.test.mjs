import assert from "node:assert/strict";
import { test } from "node:test";

const ns = "jujutsu-system";
const hooks = new Map(), events = [];
globalThis.game = { user: { isGM: false }, settings: { get: () => "2.0" } };
globalThis.Hooks = {
  on: (name, callback) => hooks.set(name, callback),
  callAll(name, actor) { if (name === "jujutsu.fulgorNegro") events.push(actor.uuid); }
};
globalThis.ChatMessage = { getSpeaker: () => ({}), async create() {} };
const secondary = [];
globalThis.Roll = class {
  async evaluate() {
    assert.ok(secondary.length, "unexpected secondary roll");
    this.dice = [{ results: [{ result: secondary.shift() }] }];
    return this;
  }
  async toMessage() {}
};
const { checkFulgorNegro } = await import("../module/applications/actor/jj/fulgor-negro.mjs");
const hit = actor => checkFulgorNegro(actor, 20, { acertou: true, audience: { blind: true } });
function actor(uuid, flags = { especializacoes: ["Energia Reversa", "Regeneração por Fulgor"] }) {
  return {
    uuid, id: "base", type: "character", isOwner: true, system: {}, items: [], flags: { [ns]: flags },
    getFlag: (scope, key) => flags[key],
    async setFlag(scope, key, value) { flags[key] = value; },
    async unsetFlag(scope, key) { delete flags[key]; }
  };
}

test("synthetic tokens roll separately, while the same linked actor keeps its first Fulgor across reloads", async () => {
  const linked = actor("Actor.base");
  game.combat = { id: "first", started: true, combatants: [{ actor: linked }] };
  secondary.push(20, 20, 1);
  assert.equal(await hit(linked), true);
  const reloaded = actor(linked.uuid, structuredClone(linked.flags[ns]));
  assert.equal(await hit(reloaded), true);
  const a = actor("Scene.s.Token.a.Actor.base", structuredClone(linked.flags[ns]));
  const b = actor("Scene.s.Token.b.Actor.base", structuredClone(linked.flags[ns]));
  assert.equal(await hit(a), true);
  assert.equal(await hit(b), false);
  assert.deepEqual(events, [linked.uuid, linked.uuid, a.uuid]);
  assert.equal(secondary.length, 0);
});

test("changing or deleting another encounter cannot transfer or reset the first Fulgor", async () => {
  const a = actor("Actor.shared");
  const first = { id: "first", started: true, combatants: [{ actor: a }] };
  const other = { id: "other", started: true, combatants: [{ actor: a }] };
  secondary.push(20, 1, 20, 1);
  game.combat = first;
  assert.equal(await hit(a), true);
  game.combat = other;
  assert.equal(await hit(a), false);
  assert.equal(await hit(a), true);
  game.combat = first;
  await hooks.get("deleteCombat")(other);
  assert.equal(await hit(a), true);
  await hooks.get("combatStart")(first);
  assert.equal(await hit(a), false);
  assert.equal(secondary.length, 0);
});
