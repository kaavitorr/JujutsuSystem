import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const hooks = new Map(), warnings = [], scope = "jujutsu-system";
globalThis.Hooks = { on: (name, fn) => hooks.set(name, fn) };
const { contextoEsgotamento: status, encerrarDominio, reverterEsgotamento, impedimentoEsgotamento: blocked } =
  await import("../module/applications/actor/jj/domain-exhaustion.mjs");
const { offerDomainEvolution: activate } = await import("../module/applications/actor/jj/domain-evolution-2.mjs");

beforeEach(() => {
  const user = { id: "gm", isGM: true };
  globalThis.game = { user, users: { activeGM: user }, settings: { get: () => "2.0" },
    time: { worldTime: 200 }, combat: { started: true, id: "c", round: 3, getCombatantsByActor: () => [] } };
  globalThis.ui = { notifications: { warn: text => warnings.push(text), error: assert.fail } };
  globalThis.CONFIG = { time: { roundTime: 6 } };
  warnings.length = 0;
});

function fixture() {
  const flags = { especializacoes: ["Energia Reversa", "Reverter Esgotamento", "Domínio Incompleto"],
    energiaReversaRodada: { combatId: "c", rodada: 3, pontos: 3 } };
  const actor = {
    uuid: "Actor.Feiticeiro", type: "character", isOwner: true, items: [], flags: { [scope]: flags },
    statuses: new Set(["exhaustion"]), system: { legacy2: { reverseEnergy: { value: 30, maxPerRound: 3 } },
      attributes: { exhaustion: 3 }, details: { level: 9 } },
    getFlag: (ns, key) => flags[key], writes: [],
    async update(data) {
      this.writes.push(data);
      for (const [path, value] of Object.entries(data)) {
        const keys = path.split("."), field = keys.pop();
        const parent = keys.reduce((obj, key) => obj[key], this);
        if (field.startsWith("-=")) delete parent[field.slice(2)];
        else parent[field] = value;
      }
      return this;
    }
  };
  const spell = { actor, type: "spell", name: "Lâmina", flags: { [scope]: { feitico: { parent: "m1" } } } };
  const domain = { actor, type: "spell", name: "Vazio", id: "domain", system: { domainExpansion: "open" } };
  const activity = { id: "expand", item: domain };
  actor.items.push(domain, spell);
  return { flags, actor, spell, domain, activity };
}

test("the three expansion stages are registered after activation and enter separate cooldowns after ending", async () => {
  for (const stage of ["incomplete", "complete", "open"]) {
    const { actor, domain, activity, spell } = fixture();
    game.combat.round = 3;
    domain.system.domainExpansion = stage;
    await activate(domain, activity);
    assert.equal(status(actor).ativo, true);
    assert.equal(blocked(spell), null);
    assert.equal(await encerrarDominio(actor), true);
    assert.equal(await encerrarDominio(actor), false);
    assert.equal(status(actor).rodadas, 5);
    assert.equal(status(actor).minutos, 10);
    assert.equal(hooks.get("dnd5e.preUseActivity")(activity), false);
    assert.equal(hooks.get("dnd5e.preActivityConsumption")({ item: spell }), false);
    game.combat.round += 4;
    assert.match(blocked(spell), /1 rodada/);
    game.combat.round++;
    assert.equal(blocked(spell), null);
    assert.match(blocked(domain), /Domínio/);
    game.combat.round += 95;
    assert.equal(status(actor).esgotado, false);
    assert.equal(blocked(domain), null);
    assert.equal(await reverterEsgotamento(actor), false);
    assert.equal(actor.system.legacy2.reverseEnergy.value, 30);
  }
});

test("world time does not double-count rounds and personal rests work without advancing the shared clock", async () => {
  const { actor, spell, domain } = fixture();
  assert.equal(status(actor).podeRegistrar, true);
  await encerrarDominio(actor);
  game.time.worldTime += 24;
  game.combat.round += 4;
  assert.equal(status(actor).rodadas, 1);
  game.combat = null;
  game.time.worldTime += 6;
  assert.equal(blocked(spell), null);
  assert.match(blocked(domain), /Domínio/);
  await hooks.get("dnd5e.restCompleted")(actor, { type: "short" }, { duration: 1 });
  assert.equal(status(actor).minutos, 9);
  await hooks.get("dnd5e.restCompleted")(actor, { type: "short" }, { duration: 30 });
  assert.equal(blocked(domain), null);
  await encerrarDominio(actor);
  game.time.worldTime += 599;
  assert.match(blocked(domain), /1 min/);
  game.time.worldTime++;
  assert.equal(status(actor).esgotado, false);
});

test("Reverter Esgotamento costs exactly 15 PER once, without changing exhaustion or spending the turn allowance", async () => {
  const { actor, flags, spell, domain } = fixture();
  assert.equal(await reverterEsgotamento(actor), false);
  await encerrarDominio(actor);
  const allowance = structuredClone(flags.energiaReversaRodada);
  const results = await Promise.all([reverterEsgotamento(actor), reverterEsgotamento(actor)]);
  assert.deepEqual(results, [true, false]);
  assert.equal(actor.writes.length, 2);
  assert.equal(actor.system.legacy2.reverseEnergy.value, 15);
  assert.deepEqual(flags.energiaReversaRodada, allowance);
  assert.equal(actor.system.attributes.exhaustion, 3);
  assert(actor.statuses.has("exhaustion"));
  assert.equal(blocked(spell), null);
  assert.equal(blocked(domain), null);
});

test("legacy rules, unawakened casters, missing specialization, non-owners and insufficient PER cannot reverse", async () => {
  const { actor, flags, domain } = fixture();
  await encerrarDominio(actor);
  const original = flags.especializacoes;
  for (const names of [["Energia Reversa"], ["Reverter Esgotamento"]]) {
    flags.especializacoes = names;
    assert.equal(status(actor).podeReverter, false);
    assert.equal(await reverterEsgotamento(actor), false);
  }
  flags.especializacoes = original;
  actor.isOwner = false;
  assert.equal(await reverterEsgotamento(actor), false);
  actor.isOwner = true;
  actor.system.legacy2.reverseEnergy.value = 14;
  assert.equal(status(actor).podeReverter, true);
  assert.equal(status(actor).temSaldo, false);
  assert.equal(await reverterEsgotamento(actor), false);
  game.settings.get = () => "1.0";
  assert.equal(status(actor), null);
  assert.equal(blocked(domain), null);
  await activate(domain);
  assert.equal(await encerrarDominio(actor), false);
  assert.equal(await reverterEsgotamento(actor), false);
  assert.equal(actor.writes.length, 1);
});

test("Reverter Esgotamento cannot spend a balance above a reduced maximum", async () => {
  const { actor } = fixture();
  const energy = actor.system.legacy2.reverseEnergy;
  await encerrarDominio(actor);
  energy.max = 10;
  assert.equal(status(actor).temSaldo, false);
  assert.equal(await reverterEsgotamento(actor), false);
  assert.equal(energy.value, 30);
  energy.max = 20;
  assert.equal(await reverterEsgotamento(actor), true);
  assert.equal(energy.value, 5);
});

test("only the innate spell's linked techniques and the actual expansions are blocked", async () => {
  const { actor, domain } = fixture();
  await encerrarDominio(actor);
  const spell = { actor, type: "spell", name: "Passo" };
  assert.equal(blocked(spell), null);
  assert.equal(blocked({ ...spell, type: "feat", name: "Domínio Simples" }), null);
  assert.equal(blocked({ ...spell, type: "weapon" }), null);
  for (const slot of ["m1", "m2", "m3", "inerente", "inata"]) {
    assert.match(blocked({ ...spell, flags: { [scope]: { feitico: { slot } } } }), /Feitiço Inato/);
  }
  assert.match(blocked(spell, { name: "Expansão sem Barreiras" }), /Domínio/);
  assert.match(blocked({ ...spell, type: "feat", name: "Expansão sem Barreiras" }), /Domínio/);
  domain.name = "Expansão sem Barreiras";
  domain.system.domainExpansion = "none";
  assert.equal(blocked(domain), null);
});

test("ending upkeep, deleting the matching area or ending combat stops the active domain once", async () => {
  const { actor, domain, activity, flags } = fixture();
  const area = { uuid: "Scene.a.Region.b", flags: { dnd5e: { item: "Actor.a.Item.b" } } };
  globalThis.fromUuidSync = id => id === "Actor.a.Item.b" ? domain : null;
  flags.upkeep = { expand: { itemId: domain.id }, other: { itemId: "other" } };
  await activate(domain, activity, [area]);
  await hooks.get("deleteRegion")({ ...area, uuid: "Scene.a.Region.unrelated" });
  assert.equal(status(actor).ativo, true);
  await hooks.get("deleteRegion")(area);
  assert.equal(status(actor).esgotado, true);
  assert.deepEqual(flags.upkeep, { other: { itemId: "other" } });
  await reverterEsgotamento(actor);
  await activate(domain, activity);
  await hooks.get("updateActor")(actor, { flags: { [scope]: { upkeep: { "-=expand": null } } } });
  assert.equal(status(actor).esgotado, true);
  await reverterEsgotamento(actor);
  await activate(domain, activity);
  await hooks.get("deleteCombat")({ id: "c", combatants: [{ actor }, { actor }] });
  assert.equal(status(actor).esgotado, true);
  assert.equal(actor.writes.length, 8);
});

test("closing a fight preserves elapsed rounds even when the GM has not advanced world time", async () => {
  const { actor, spell, domain } = fixture();
  await encerrarDominio(actor);
  game.combat.round += 5;
  const combat = game.combat;
  game.combat = null;
  await hooks.get("deleteCombat")({ ...combat, combatants: [{ actor }] });
  assert.equal(blocked(spell), null);
  assert.match(blocked(domain), /Domínio/);
  game.time.worldTime += 570;
  assert.equal(blocked(domain), null);
});

test("concurrent uses keep every distinct area until the last region or template is removed", async t => {
  const { actor, domain, activity, flags } = fixture();
  const area = { uuid: "Scene.a.Region.a", flags: { dnd5e: { item: "Actor.a.Item.b" } } };
  const other = { ...area, uuid: "Scene.a.MeasuredTemplate.b" };
  const previous = globalThis.fromUuidSync;
  t.after(() => { globalThis.fromUuidSync = previous; });
  globalThis.fromUuidSync = id => id === "Actor.a.Item.b" ? domain : null;
  await Promise.all([activate(domain, activity, [area]), activate(domain, activity, [other])]);
  await activate(domain, activity, [area, area]);
  assert.deepEqual(flags.dominio2.areas, [area.uuid, other.uuid]);
  await hooks.get("deleteRegion")(area);
  assert.deepEqual(flags.dominio2.areas, [other.uuid]);
  assert.equal(status(actor).esgotado, false);
  await hooks.get("deleteRegion")(area);
  assert.equal(status(actor).ativo, true);
  game.time.worldTime += 60;
  await hooks.get("deleteMeasuredTemplate")(other);
  assert.equal(status(actor).minutos, 10);
  assert.equal(status(actor).rodadas, 5);
  assert.deepEqual(flags.dominio2.areas, []);
});

test("a legacy domain and a second activity can end separately without losing the remaining upkeep", async t => {
  const { actor, domain, activity, flags } = fixture();
  const second = { ...domain, id: "second" };
  const area = { uuid: "Scene.a.Region.b", flags: { dnd5e: { item: "Actor.a.Item.c" } } };
  const previous = globalThis.fromUuidSync;
  t.after(() => { globalThis.fromUuidSync = previous; });
  globalThis.fromUuidSync = id => id === "Actor.a.Item.c" ? second : null;
  flags.dominio2 = { ativo: true, combate: "c", item: domain.id, atividade: activity.id, areas: ["Scene.a.Region.a"] };
  flags.upkeep = { expand: { itemId: domain.id }, open: { itemId: second.id }, other: { itemId: "other" } };
  await activate(second, { id: "open", item: second }, [area]);
  delete flags.upkeep.expand;
  await hooks.get("updateActor")(actor, { flags: { [scope]: { upkeep: { "-=expand": null } } } });
  assert.equal(status(actor).ativo, true);
  assert.deepEqual(flags.dominio2.areas, [area.uuid]);
  assert.equal(flags.dominio2.atividade, "open");
  await hooks.get("deleteRegion")(area);
  assert.equal(status(actor).esgotado, true);
  assert.deepEqual(flags.upkeep, { other: { itemId: "other" } });
});

test("open spell panels refresh on countdown changes, not at each change of initiative", async t => {
  const { actor } = fixture();
  await encerrarDominio(actor);
  const renders = [];
  const previous = globalThis.foundry;
  t.after(() => { globalThis.foundry = previous; });
  const sheet = { rendered: true, document: actor, constructor: { PARTS: { feitico: {} } },
    render({ parts }) { assert.deepEqual(parts, ["feitico"]); renders.push(status(actor)); } };
  globalThis.foundry = { applications: { instances: new Map([["sheet", sheet]]) } };
  hooks.get("updateCombat")(game.combat, { turn: 2 });
  assert.equal(renders.length, 0);
  game.combat.round++;
  hooks.get("updateCombat")(game.combat, { round: game.combat.round });
  game.time.worldTime += 6;
  hooks.get("updateWorldTime")();
  assert.equal(renders.length, 1);
  assert.equal(renders[0].rodadas, 4);
  game.time.worldTime += 600;
  hooks.get("updateWorldTime")();
  assert.equal(renders.length, 2);
  assert.equal(renders[1].esgotado, false);
});

test("the cooldown ending and the next game day refresh a sidebar even without a spell panel", async t => {
  const { actor, flags } = fixture();
  await encerrarDominio(actor);
  const renders = [], previous = globalThis.foundry;
  t.after(() => { globalThis.foundry = previous; });
  const sheet = { rendered: true, document: actor, constructor: { PARTS: { sidebar: {} } },
    render({ parts }) { renders.push(parts); } };
  globalThis.foundry = { applications: { instances: new Map([["sheet", sheet]]) } };
  game.time.worldTime += 599;
  hooks.get("updateWorldTime")();
  assert.equal(renders.length, 0);
  game.time.worldTime++;
  hooks.get("updateWorldTime")();
  hooks.get("updateWorldTime")();
  assert.deepEqual(renders, [["sidebar"]]);
  flags.dominioDiaSemBarreiras = "0";
  game.time.worldTime = 86400;
  hooks.get("updateWorldTime")();
  assert.deepEqual(renders, [["sidebar"], ["sidebar"]]);
});
