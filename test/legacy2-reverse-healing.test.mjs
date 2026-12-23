import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const scope = "jujutsu-system", hooks = new Map(), messages = [], docs = new Map();
const gm = { id: "gm", isGM: true }, player = { id: "player", isGM: false };
globalThis.Hooks = { on(name, handler) { hooks.set(name, handler); } };
globalThis.ui = { notifications: { warn() {} } };
globalThis.ChatMessage = { getSpeaker: () => ({}), create: async data => messages.push({ ...data, author: game.user }) };
globalThis.fromUuid = async uuid => docs.get(uuid);
const { usarEnergiaReversa, contextoEnergiaReversa, recuperarReservas } = await import("../module/applications/actor/jj/energia-reversa.mjs");
const { escolherCuraReversa } = await import("../module/applications/actor/jj/energia-reversa-dialog.mjs");
const { configureExtraResource } = await import("../module/applications/actor/jj/legacy2-resource-dialog.mjs");

function ficha(nome, ...habilidades) {
  const actor = {
    name: nome, type: "character", documentName: "Actor", uuid: `Actor.${nome}`, isOwner: true, items: [],
    statuses: new Set(), itemTypes: { class: [] }, writes: [],
    flags: { [scope]: { especializacoes: ["Energia Reversa", ...habilidades] } },
    system: { details: { level: 5 }, abilities: { con: { value: 5 } }, attributes: { hp: { value: 10, max: 50 } },
      legacy2: { actions: { value: 4 }, wounds: { value: 10 }, espirito: { value: 5, max: 13, maxSemTrauma: 16 },
        trauma: { value: 6 }, reverseEnergy: { value: 20, max: 30, maxPerRound: 3 } } },
    getFlag(ns, key) { return this.flags[ns]?.[key]; },
    testUserPermission(user, permission) { return user === player && permission === "OWNER"; },
    async update(patch) {
      this.writes.push(patch);
      for (const [path, value] of Object.entries(patch)) {
        const keys = path.split("."), last = keys.pop();
        const parent = keys.reduce((object, key) => object[key], this);
        if (last.startsWith("-=")) delete parent[last.slice(2)];
        else parent[last] = path === "system.legacy2.reverseEnergy" ? { ...parent[last], ...value } : value;
      }
      return this;
    }
  };
  docs.set(actor.uuid, actor);
  return actor;
}
beforeEach(() => {
  docs.clear();
  messages.length = 0;
  player.targets = new Set();
  globalThis.game = { user: player, users: new Map([[player.id, player], [gm.id, gm]]),
    settings: { get: (_, key) => key === "rulesetVersion" ? "2.0" : false },
    combat: { started: true, id: "battle", round: 2, combatant: { id: "other", actor: {} } } };
  game.users.activeGM = gm;
  globalThis.foundry = { utils: { escapeHTML: String }, applications: { api: { DialogV2: {
    confirm: async () => false, wait: async () => null
  } } } };
});

test("Corpo e Alma heals own Spirit up to the current Trauma ceiling, HP and wounds, spending only one action in reaction", async () => {
  const actor = ficha("Curador", "Corpo e Alma"), data = actor.system.legacy2;
  assert.equal(contextoEnergiaReversa(actor).curaEspirito, true);
  assert.equal(await usarEnergiaReversa(actor, 2, { membro: false }), true);
  assert.equal(data.espirito.value, 13);
  assert.equal(data.trauma.value, 6);
  assert.equal(data.wounds.value, 0);
  assert.equal(actor.system.attributes.hp.value, 20);
  assert.equal(data.actions.value, 3);
  assert.equal(data.reverseEnergy.value, 18);
  assert.equal(actor.writes.length, 1);
  assert.match(messages[0].content, /8 de Espírito/);
  assert.doesNotMatch(messages[0].content, /membro/);
  assert.equal(await usarEnergiaReversa(actor, 2, { membro: false }), false);
  assert.equal(data.actions.value, 3);
});

test("ordinary reverse healing restores HP and wounds, not Spirit, and cannot spend PER on Spirit alone", async () => {
  const actor = ficha("Curador"), data = actor.system.legacy2;
  assert.equal(contextoEnergiaReversa(actor).curaEspirito, false);
  assert.equal(await usarEnergiaReversa(actor, 1, { membro: false }), true);
  assert.equal(actor.system.attributes.hp.value, 15);
  assert.equal(data.wounds.value, 5);
  assert.equal(data.espirito.value, 5);
  assert.equal(data.trauma.value, 6);
  assert.doesNotMatch(messages[0].content, /Espírito/);
  actor.system.attributes.hp.value = 50;
  data.wounds.value = 0;
  const before = actor.writes.length;
  assert.equal(await usarEnergiaReversa(actor, 1, { membro: false }), false);
  assert.equal(actor.writes.length, before);
  actor.flags[scope].especializacoes.push("Corpo e Alma");
  assert.equal(await usarEnergiaReversa(actor, 1, { membro: false }), true);
  assert.equal(data.espirito.value, 10);
  actor.flags[scope].especializacoes.pop();
  assert.equal(await usarEnergiaReversa(actor, 1, { membro: false }), false);
  assert.equal(data.espirito.value, 10);
});

test("2.0 checks reaction costs before healing, ignores disabled Spirit and allows three PER on the own turn", async () => {
  const actor = ficha("Curador", "Corpo e Alma"), data = actor.system.legacy2;
  game.settings.get = (_, key) => key === "rulesetVersion" ? "2.0" : true;
  assert.equal(contextoEnergiaReversa(actor).curaEspirito, false);
  data.actions.value = 0;
  assert.equal(await usarEnergiaReversa(actor, 1), false);
  assert.equal(actor.writes.length, 0);
  game.combat.combatant.actor = { uuid: actor.uuid };
  assert.equal(await usarEnergiaReversa(actor, 4), false);
  assert.equal(await usarEnergiaReversa(actor, 3), true);
  assert.equal(data.espirito.value, 5);
  assert.equal(data.actions.value, 0);
  assert.equal(data.reverseEnergy.value, 17);
  assert.equal(actor.system.attributes.hp.value, 25);
  assert.doesNotMatch(messages[0].content, /Espírito|reação/);
});

test("restoration requires both the specialization and a conscious user", async () => {
  const actor = ficha("Curador");
  assert.equal(contextoEnergiaReversa(actor).regeneracao, false);
  assert.equal(await usarEnergiaReversa(actor, 2), false);
  actor.flags[scope].especializacoes.push("Regeneração de Feridas");
  assert.equal(contextoEnergiaReversa(actor).regeneracao, true);
  for (const status of ["jj-inconsciente", "unconscious", "inconsciente"]) {
    actor.statuses.add(status);
    assert.equal(await usarEnergiaReversa(actor, 2), false);
    actor.statuses.clear();
  }
  actor.system.attributes.hp.value = 0;
  assert.equal(await usarEnergiaReversa(actor, 2), false);
  assert.equal(actor.writes.length, 0);
  actor.system.attributes.hp.value = 1;
  assert.equal(await usarEnergiaReversa(actor, 2), true);
  assert.match(messages[0].content, /membro perdido/);
});

test("external healing halves HP, never restores Spirit even with Corpo e Alma, keeps the user's wounds and requires Extrema for limbs", async () => {
  const actor = ficha("Curador", "Regeneração de Feridas", "Corpo e Alma"), alvo = ficha("Aliado", "Corpo e Alma");
  assert.equal(await usarEnergiaReversa(actor, 1, { alvo }), false);
  actor.flags[scope].especializacoes.push("Reversão Externa");
  assert.equal(await usarEnergiaReversa(actor, 2, { alvo }), false);
  assert.equal(actor.writes.length, 0);
  assert.equal(await usarEnergiaReversa(actor, 1, { alvo }), true);
  assert.equal(alvo.system.attributes.hp.value, 12);
  assert.equal(alvo.system.legacy2.wounds.value, 5);
  assert.equal(alvo.system.legacy2.espirito.value, 5);
  assert.equal(alvo.system.legacy2.reverseEnergy.value, 20);
  assert.equal(actor.system.attributes.hp.value, 10);
  assert.equal(actor.system.legacy2.wounds.value, 10);
  assert.equal(actor.system.legacy2.espirito.value, 5);
  assert.equal(actor.system.legacy2.reverseEnergy.value, 19);
  actor.flags[scope].especializacoes.push("Reversão Extrema");
  assert.equal(await usarEnergiaReversa(actor, 2, { alvo }), true);
  assert.equal(alvo.system.attributes.hp.value, 17);
  assert.equal(alvo.system.legacy2.wounds.value, 0);
  assert.equal(alvo.system.legacy2.espirito.value, 5);
});

test("Extrema and a +1 Active Effect use the prepared cap, without persisting or double counting", async () => {
  const actor = ficha("Curador", "Reversão Extrema");
  const resource = actor.system.legacy2.reverseEnergy;
  actor._source = { system: structuredClone(actor.system) };
  const { prepareReverseLimits } = await import("../module/systems/legacy2-reverse-limits.mjs");
  prepareReverseLimits(actor);
  assert.equal(contextoEnergiaReversa(actor).maximoRodada, 5);
  resource.maxPerRound++;
  assert.equal(contextoEnergiaReversa(actor).maximoRodada, 6);
  assert.equal(actor._source.system.legacy2.reverseEnergy.maxPerRound, 3);
  assert.equal(await usarEnergiaReversa(actor, 3), true);
  assert.equal(await usarEnergiaReversa(actor, 3), true);
  assert.equal(await usarEnergiaReversa(actor, 1), false);
  for (const custom of [0, 2, 5, 7]) {
    resource.maxPerRound = custom;
    assert.equal(contextoEnergiaReversa(actor).maximoRodada, custom);
  }
  resource.maxPerRound = 3;
  actor.flags[scope].especializacoes.pop();
  assert.equal(contextoEnergiaReversa(actor).maximoRodada, 3);
});

test("the configuration displays the Extrema cap without persisting it", async () => {
  const actor = ficha("Curador", "Reversão Extrema");
  actor.system.legacy2.reverseEnergy.maxPerRound = 5;
  foundry.applications.api.DialogV2.wait = async config => {
    assert.match(config.content, /name="resource-round-max" value="5"/);
    const fields = { "resource-value": "20", "resource-max": "30", "resource-round-max": "5",
      "resource-activity": "", "resource-cost": "" };
    return config.buttons[0].callback({}, {}, { element: { querySelector(selector) {
      const name = selector.match(/name="(.+?)"/)[1];
      return name in fields ? { value: fields[name] } : null;
    } } });
  };
  await configureExtraResource({ actor, isEditable: true }, "reverseEnergy");
  assert.equal(actor.writes.length, 0, "unchanged values must not update the actor");
});

test("a failed target update refunds the user's PER, reaction and turn allowance", async () => {
  const actor = ficha("Curador", "Reversão Externa"), alvo = ficha("Aliado");
  const initial = structuredClone(actor.system);
  alvo.update = async () => undefined;
  await assert.rejects(usarEnergiaReversa(actor, 1, { alvo }), /recusou/);
  assert.deepEqual(actor.system, initial);
  assert.equal(contextoEnergiaReversa(actor).pontosNaRodada, 0);
  assert.equal(messages.length, 0);
});

test("a refund checks the newly prepared system when Foundry replaces the actor data", async () => {
  const actor = ficha("Curador", "Reversão Externa"), alvo = ficha("Aliado");
  const write = actor.update.bind(actor);
  actor.update = async changes => {
    actor.system = structuredClone(actor.system);
    return write(changes);
  };
  alvo.update = async () => false;
  await assert.rejects(usarEnergiaReversa(actor, 1, { alvo }), /recusou/);
  assert.equal(actor.system.legacy2.reverseEnergy.value, 20);
  assert.equal(contextoEnergiaReversa(actor).pontosNaRodada, 0);
});

test("two different casters heal the same ally without losing either contribution", async () => {
  const alvo = ficha("Aliado"), a = ficha("A", "Reversão Externa"), b = ficha("B", "Reversão Externa");
  const update = alvo.update.bind(alvo);
  alvo.update = async patch => { await new Promise(resolve => setImmediate(resolve)); return update(patch); };
  assert.deepEqual(await Promise.all([a, b].map(actor => usarEnergiaReversa(actor, 1, { alvo }))), [true, true]);
  assert.equal(alvo.system.attributes.hp.value, 14);
  assert.equal(alvo.system.legacy2.espirito.value, 5);
  assert.equal(alvo.system.legacy2.wounds.value, 0);
  assert.deepEqual([a, b].map(actor => actor.system.legacy2.reverseEnergy.value), [19, 19]);
});

test("external healing accounts for damage that landed while the cost was being paid", async () => {
  const actor = ficha("Curador", "Reversão Externa"), alvo = ficha("Aliado"), save = actor.update.bind(actor);
  actor.update = async patch => {
    alvo.system.attributes.hp.value = 3;
    return save(patch);
  };
  assert.equal(await usarEnergiaReversa(actor, 1, { alvo }), true);
  assert.equal(alvo.system.attributes.hp.value, 5);
});

test("refunding a refused external heal does not undo unrelated resource spending", async () => {
  const actor = ficha("Curador", "Reversão Externa"), alvo = ficha("Aliado");
  alvo.update = async () => {
    actor.system.legacy2.reverseEnergy.value -= 4;
    actor.system.legacy2.actions.value -= 2;
    actor.flags[scope].energiaReversaRodada.pontos += 1;
    return false;
  };
  await assert.rejects(usarEnergiaReversa(actor, 1, { alvo }), /recusou/);
  assert.equal(actor.system.legacy2.reverseEnergy.value, 16);
  assert.equal(actor.system.legacy2.actions.value, 2);
  assert.equal(contextoEnergiaReversa(actor).pontosNaRodada, 1);
  assert.equal(messages.length, 0);
});

test("unconscious casters cannot help allies, and distracted casters cannot react", async () => {
  const actor = ficha("Curador", "Reversão Externa"), alvo = ficha("Aliado");
  actor.statuses.add("jj-desatento");
  assert.equal(await usarEnergiaReversa(actor, 1), false);
  foundry.applications.api.DialogV2.wait = assert.fail;
  assert.equal(await escolherCuraReversa(actor), false);
  actor.statuses.clear();
  actor.statuses.add("jj-inconsciente");
  assert.equal(await usarEnergiaReversa(actor, 1), false);
  game.combat.combatant.actor = actor;
  assert.equal(await usarEnergiaReversa(actor, 1, { alvo }), false);
  actor.statuses.clear();
  actor.system.attributes.hp.value = 0;
  assert.equal(await usarEnergiaReversa(actor, 1, { alvo }), false);
  assert.equal(actor.writes.length + alvo.writes.length, 0);
});

test("no charges for an empty healing result, but restoring a member is still possible at full HP", async () => {
  const actor = ficha("Curador", "Regeneração de Feridas"), data = actor.system.legacy2;
  actor.system.abilities.con.value = 0;
  assert.equal(await usarEnergiaReversa(actor, 1), false);
  actor.system.abilities.con.value = 5;
  actor.system.attributes.hp.value = 50;
  data.wounds.value = 0;
  data.espirito.value = data.espirito.max;
  assert.equal(await usarEnergiaReversa(actor, 1), false);
  assert.equal(actor.writes.length, 0);
  assert.equal(await usarEnergiaReversa(actor, 2), true);
});

test("Recuperando Reservas requires empty PER, own turn, two refined energy, one action and caps d4 by CON", async t => {
  const actor = ficha("Curador"), data = actor.system.legacy2;
  actor.system.energy = { total: 20, generated: 3 };
  actor.system.abilities.con.value = 2;
  globalThis.Roll = class {
    constructor(formula) { assert.equal(formula, "1d4"); this.total = 4; }
    async evaluate() { return this; }
    async toMessage(data) { messages.push(data); }
  };
  t.after(() => { delete globalThis.Roll; });
  data.reverseEnergy.value = 0;
  game.combat.combatant.actor = actor;
  assert.equal(await recuperarReservas(actor), false);
  actor.flags[scope].especializacoes.push("Recuperando Reservas");
  data.reverseEnergy.value = 1;
  assert.equal(await recuperarReservas(actor), false);
  data.reverseEnergy.value = 0;
  game.combat.combatant.actor = {};
  assert.equal(await recuperarReservas(actor), false);
  game.combat.combatant.actor = actor;
  assert.equal(actor.writes.length, 0);
  assert.equal(await recuperarReservas(actor), true);
  assert.equal(actor.system.attributes.hp.value, 12);
  assert.deepEqual(actor.system.energy, { total: 20, generated: 1 });
  assert.equal(data.actions.value, 3);
  assert.equal(data.wounds.value, 10);
  assert.equal(data.espirito.value, 5);
  assert.equal(messages.length, 1);
  assert.equal(await recuperarReservas(actor), false);
});

test("canceling a resource dialog on v14 does not warn, configure or charge the actor", async t => {
  const actor = ficha("Curador"), warn = ui.notifications.warn;
  t.after(() => { ui.notifications.warn = warn; });
  ui.notifications.warn = assert.fail;
  foundry.applications.api.DialogV2.wait = async () => "cancel";
  await configureExtraResource({ actor, isEditable: true }, "reverseEnergy");
  assert.equal(actor.writes.length, 0);
});

test("2.0 dialog cancellation and requesting a target without an active GM cost nothing", async () => {
  const actor = ficha("Curador", "Reversão Externa"), alvo = ficha("Aliado");
  game.users.activeGM = null;
  assert.equal(await escolherCuraReversa(actor), false);
  alvo.isOwner = false;
  game.user.targets.add({ actor: alvo });
  foundry.applications.api.DialogV2.wait = async () => ({ alvo, pontos: 2 });
  assert.equal(await escolherCuraReversa(actor), false);
  assert.equal(messages.length + actor.writes.length + alvo.writes.length, 0);
});

for (const mode of ["accept", "decline", "invalid", "late", "unconscious", "unaware"]) {
  test(`only the active GM can resolve a verified request, no charge before approval (${mode})`, async () => {
    const actor = ficha("Curador", "Reversão Externa"), alvo = ficha("Aliado");
    alvo.isOwner = false;
    game.user.targets.add({ actor: alvo });
    foundry.applications.api.DialogV2.wait = async config => {
      assert.match(config.content, /Aliado/);
      return config.buttons[0].callback({}, {}, { element: { querySelector(selector) {
        return { value: selector.includes("alvo") ? "1" : "2" };
      } } });
    };
    assert.equal(await escolherCuraReversa(actor), true);
    assert.deepEqual(messages[0].whisper, ["gm"]);
    assert.equal(actor.writes.length + alvo.writes.length, 0);
    const resolve = () => hooks.get("createChatMessage")(messages[0], {}, player.id);
    await resolve();
    assert.equal(actor.writes.length + alvo.writes.length, 0);
    game.user = gm;
    alvo.isOwner = true;
    if (mode === "invalid") actor.testUserPermission = () => false;
    foundry.applications.api.DialogV2.confirm = async () => {
      if (mode === "late") game.combat.round++;
      if (mode === "unconscious") actor.system.attributes.hp.value = 0;
      if (mode === "unaware") actor.statuses.add("jj-desatento");
      return mode !== "decline";
    };
    await resolve();
    if (mode !== "accept") return assert.equal(actor.writes.length + alvo.writes.length, 0);
    assert.equal(actor.system.legacy2.actions.value, 3);
    assert.equal(actor.system.legacy2.reverseEnergy.value, 18);
    assert.equal(alvo.system.attributes.hp.value, 15);
    assert.equal(actor.writes.length, 1);
    assert.equal(alvo.writes.length, 1);
  });
}

test("a delayed reset cannot erase a heal, and deleting another combat cannot free that allowance", async () => {
  const { resetarUsoReversaNoTurno } = await import("../module/applications/actor/jj/energia-reversa.mjs");
  const actor = ficha("Curador"), write = actor.update.bind(actor);
  game.combat.combatant = { id: "one", actor };
  const { promise, resolve } = Promise.withResolvers();
  actor.update = async patch => {
    if (patch["flags.jujutsu-system.energiaReversaRodada"]?.pontos === 0) await promise;
    return write(patch);
  };
  const reset = resetarUsoReversaNoTurno(actor, game.combat);
  const heal = usarEnergiaReversa(actor, 3);
  await new Promise(tick => setImmediate(tick));
  assert.equal(actor.writes.length, 0);
  resolve();
  assert.deepEqual(await Promise.all([reset, heal]), [true, true]);
  game.user = gm;
  actor.unsetFlag = async (ns, key) => { delete actor.flags[ns][key]; };
  await hooks.get("deleteCombat")({ id: "other", combatants: [{ actor }] });
  assert.equal(await usarEnergiaReversa(actor, 3), false);
  assert.equal(contextoEnergiaReversa(actor).pontosNaRodada, 3);
  assert.equal(actor.system.legacy2.reverseEnergy.value, 17);
  await hooks.get("deleteCombat")({ id: "battle", combatants: [{ actor }] });
  assert.equal(actor.getFlag(scope, "energiaReversaRodada"), undefined);
});

test("a turn change during the write queue makes a delayed reset obsolete", async () => {
  const { resetarUsoReversaNoTurno } = await import("../module/applications/actor/jj/energia-reversa.mjs");
  const { withActorWriteLock } = await import("../module/systems/legacy2-actor-write-lock.mjs");
  const actor = ficha("Curador");
  game.combat.combatant = { id: "one", actor };
  const { promise, resolve } = Promise.withResolvers();
  const pending = withActorWriteLock(actor, "cura", () => promise);
  const reset = resetarUsoReversaNoTurno(actor, game.combat);
  game.combat.combatant = { id: "next", actor: {} };
  resolve();
  await pending;
  assert.equal(await reset, false);
  assert.equal(actor.writes.length, 0);
});

test("changing the round limit never restores a stale balance, and overlapping balance edits are rejected", async t => {
  const actor = ficha("Curador");
  const sheet = { actor, isEditable: true };
  const wait = (value, maxPerRound) => async () => {
    assert.equal(await usarEnergiaReversa(actor, 1), true);
    return { label: "Energia Reversa", value, max: 30, maxPerRound, activity: "", cost: "" };
  };
  foundry.applications.api.DialogV2.wait = wait("20", "5");
  await configureExtraResource(sheet, "reverseEnergy");
  assert.deepEqual(actor.writes.at(-1)["system.legacy2.reverseEnergy"], { maxPerRound: 5, manualMaxPerRound: true });
  assert.equal(contextoEnergiaReversa(actor).value, 19);
  const warn = ui.notifications.warn, notices = [];
  t.after(() => { ui.notifications.warn = warn; });
  ui.notifications.warn = notice => notices.push(notice);
  foundry.applications.api.DialogV2.wait = wait("25", "5");
  await configureExtraResource(sheet, "reverseEnergy");
  assert.equal(actor.writes.length, 3);
  assert.equal(contextoEnergiaReversa(actor).value, 18);
  assert.match(notices[0], /18 PER/);
});

test("the card, healing and refunds agree after the caster loses a maximum bonus", async () => {
  const { extraResourceCards } = await import("../module/applications/actor/jj/legacy2-extra-resources.mjs");
  const actor = ficha("Curador", "Reversão Externa"), target = ficha("Aliado");
  actor.system.legacy2.reverseEnergy.value = 50;
  assert.equal(extraResourceCards(actor)[0].value, 30);
  assert.equal(contextoEnergiaReversa(actor).value, 30);
  target.update = async () => false;
  await assert.rejects(usarEnergiaReversa(actor, 1, { alvo: target }), /recusou/);
  assert.equal(contextoEnergiaReversa(actor).value, 30);
  assert.equal(actor.system.legacy2.reverseEnergy.value, 50, "failed heal preserves the original source balance");
  assert.equal(await usarEnergiaReversa(actor, 1), true);
  assert.equal(actor.system.legacy2.reverseEnergy.value, 29);
  await assert.rejects(usarEnergiaReversa(actor, 1, { alvo: target }), /recusou/);
  assert.equal(contextoEnergiaReversa(actor).value, 29);
  assert.equal(extraResourceCards(actor)[0].value, 29);
});

test("a refused reaction after an activity before the first turn refunds only its own allowance", async () => {
  const actor = ficha("Curador", "Reversão Externa"), target = ficha("Aliado");
  actor.flags[scope].energiaReversaRodada = { combatId: "battle", rodada: 1, pontos: 1, turnKey: null };
  target.update = async () => {
    actor.flags[scope].energiaReversaRodada = { ...actor.flags[scope].energiaReversaRodada, turnKey: null };
    return false;
  };
  await assert.rejects(usarEnergiaReversa(actor, 1, { alvo: target }), /recusou/);
  assert.equal(contextoEnergiaReversa(actor).pontosNaRodada, 1);
  assert.equal(actor.system.legacy2.actions.value, 4);
});

test("manual 30 PER and 3 per turn survive preparation, and automatic bonuses can be restored", async () => {
  const { prepareReverseLimits } = await import("../module/systems/legacy2-reverse-limits.mjs");
  const actor = ficha("Curador", "Reversão Extrema");
  actor.itemTypes.class.push({ system: { identifier: "estrategista" }, getFlag: () => ({}) });
  actor.flags[scope].caminhoEstilo = { id: "medico-campo" };
  const prepare = () => {
    actor._source = { system: structuredClone(actor.system) };
    prepareReverseLimits(actor);
    const ctx = contextoEnergiaReversa(actor);
    return [ctx.max, ctx.maximoRodada];
  };
  const edit = async auto => {
    foundry.applications.api.DialogV2.wait = async () => ({
      label: "Energia Reversa", value: 20, max: 30, maxPerRound: 3, activity: "", cost: "",
      autoMax: auto, autoMaxPerRound: auto
    });
    await configureExtraResource({ actor, isEditable: true }, "reverseEnergy");
  };
  assert.deepEqual(prepare(), [60, 5]);
  await edit(false);
  assert.deepEqual(prepare(), [30, 3]);
  await edit(true);
  assert.deepEqual(prepare(), [60, 5]);
});

test("2.0 reaction restrictions apply in the dialog and at execution, without taxing free own-turn healing", async () => {
  foundry.applications.api.DialogV2.wait = assert.fail;
  for (const status of ["jj-bebado", "jj-paralisado", "jj-enfurecido", "jj-energia-esgotada"]) {
    const actor = ficha(status);
    actor.statuses.add(status);
    assert.equal(contextoEnergiaReversa(actor).podeCurar, false);
    assert.equal(await escolherCuraReversa(actor), false);
    assert.equal(await usarEnergiaReversa(actor, 1), false);
    assert.equal(actor.writes.length, 0);
    game.combat.combatant.actor = actor;
    actor.system.legacy2.actions.value = 0;
    assert.equal(await usarEnergiaReversa(actor, 1), status !== "jj-energia-esgotada");
  }
});

test("reaction surcharges stack, are confirmed, paid once and returned when an external heal fails", async () => {
  const actor = ficha("Curador", "Reversão Externa"), target = ficha("Aliado");
  const actions = actor.system.legacy2.actions;
  for (const status of ["jj-desorientado", "jj-incapacitado"]) {
    actor.statuses = new Set([status]);
    actions.value = 1;
    assert.equal(contextoEnergiaReversa(actor).custoReacao, 2);
    assert.equal(await usarEnergiaReversa(actor, 1), false);
  }
  actor.statuses.add("jj-desorientado");
  actions.value = 3;
  target.update = async () => false;
  await assert.rejects(usarEnergiaReversa(actor, 1, { alvo: target }), /recusou/);
  assert.equal(actions.value, 3);
  assert.equal(actor.writes[0]["system.legacy2.actions.value"], 0);
  foundry.applications.api.DialogV2.wait = async config => {
    assert.match(config.content, /3 Pontos de Ação/);
    actor.statuses.delete("jj-incapacitado");
    return { alvo: actor, pontos: 1 };
  };
  assert.equal(await escolherCuraReversa(actor), false);
  assert.equal(actions.value, 3);
  assert.equal(await usarEnergiaReversa(actor, 1), true);
  assert.equal(actions.value, 1);
  assert.match(messages.at(-1).content, /2 Pontos de Ação/);
});

test("Recuperando Reservas charges Desorientado but does not charge a reaction modifier", async t => {
  const actor = ficha("Curador", "Recuperando Reservas"), data = actor.system.legacy2;
  game.combat.combatant.actor = actor;
  actor.statuses = new Set(["jj-desorientado", "jj-incapacitado"]);
  data.reverseEnergy.value = 0;
  data.actions.value = 1;
  actor.system.energy = { generated: 2 };
  assert.equal(await recuperarReservas(actor), false);
  data.actions.value = 2;
  for (const status of ["jj-energia-esgotada", "jj-paralisado", "jj-enfurecido"]) {
    actor.statuses.add(status);
    assert.equal(await recuperarReservas(actor), false);
    actor.statuses.delete(status);
  }
  globalThis.Roll = class { total = 4; async evaluate() { return this; } async toMessage() {} };
  t.after(() => { delete globalThis.Roll; });
  assert.equal(await recuperarReservas(actor), true);
  assert.equal(data.actions.value, 0);
  assert.equal(actor.system.attributes.hp.value, 14);
});

test("a GM-approved heal rechecks the requesting owner after the write queue", async () => {
  const { withActorWriteLock } = await import("../module/systems/legacy2-actor-write-lock.mjs");
  const actor = ficha("Curador", "Reversão Externa"), target = ficha("Aliado");
  const { promise, resolve } = Promise.withResolvers();
  const pending = withActorWriteLock(actor, "cura", () => promise);
  game.user = gm;
  let allowed = true, checked = 0;
  actor.testUserPermission = () => { checked++; return allowed; };
  foundry.applications.api.DialogV2.confirm = async () => true;
  const request = hooks.get("createChatMessage")({ author: player, whisper: [gm.id], flags: { [scope]: {
    pedidoReversa: { origem: actor.uuid, alvo: target.uuid, pontos: 1, membro: false, turno: "battle:2:other" }
  } } }, {}, player.id);
  await new Promise(tick => setImmediate(tick));
  assert.equal(checked, 2);
  allowed = false;
  resolve();
  await Promise.all([pending, request]);
  assert.equal(checked, 3);
  assert.equal(actor.writes.length + target.writes.length, 0);
});
