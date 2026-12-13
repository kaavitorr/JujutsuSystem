import assert from "node:assert/strict";
import { test } from "node:test";
import Ruleset from "../module/systems/ruleset.mjs";
import * as resources from "../module/systems/legacy2-resources.mjs";
import { creationOriginResourceUpdates, creationOriginResourceOffsets }
  from "../module/applications/actor/creation/creation-origin-resources-2.mjs";

globalThis.game = { settings: { get: (_scope, key) => key === "rulesetVersion" ? "2.0" : {} } };
const origin = (name, energy = 0, hp = 0) => ({ _id: "origin", type: "race", name,
  flags: { "jujutsu-system": { legacy2: { energiaEspecie: energy, pvEspecie: hp } } } });
const feat = (name, flags = {}, effects = []) => ({ type: "feat", name, flags: { "jujutsu-system": flags }, effects });
const add = (key, value) => ({ transfer: true, system: { changes: [{ key, type: "add", value, conditions: "{}" }] } });
function actorFor(items, { hp = 5, energy = 15, saved = null } = {}) {
  const style = { type: "class", name: "Estilo", flags: { "jujutsu-system": { legacy2: { vidaBase: hp, energiaBase: energy } } } };
  const updates = creationOriginResourceUpdates([...items, style]);
  const legacy2 = saved ?? { pvEspecie: updates["system.legacy2.pvEspecie"], energiaEspecie: updates["system.legacy2.energiaEspecie"] };
  const system = { attributes: { hp: { base: null, bonus: 0 } }, energy: { base: null, bonus: 0 },
    legacy2, details: { level: 2 }, abilities: { con: { value: 1 } } };
  const owned = [...items, style].map(item => ({ ...item, getFlag: (scope, key) => item.flags?.[scope]?.[key] }));
  return { type: "character", items: owned, flags: {}, _source: { system: structuredClone(system), flags: {} }, system,
    itemTypes: Object.fromEntries(["race", "class", "feat"].map(type => [type, owned.filter(item => item.type === type)])) };
}
function prepare(actor) {
  resources.prepareLegacy2ResourceBases(actor.system, actor, Ruleset);
  for (const item of actor.items) for (const effect of item.effects ?? []) {
    if (!effect.transfer || effect.disabled) continue;
    for (const authored of effect.system?.changes ?? []) {
      const change = resources.legacy2ResourceChange(actor, authored, true);
      const path = change.key.split("."); let target = actor;
      for (const key of path.slice(0, -1)) target = target[key];
      target[path.at(-1)] += Number(change.value);
    }
  }
  return [actor.system.attributes.hp.base, actor.system.energy.base];
}

test("Receptáculo pays three Energy Base once for old and corrected origin metadata", () => {
  for (const authored of [0, -3]) {
    const items = [origin("Anomalia - Receptáculo", authored)];
    assert.equal(creationOriginResourceUpdates(items)["system.legacy2.energiaEspecie"], -3);
    assert.deepEqual(prepare(actorFor(items)), [5, 12]);
    assert.deepEqual(prepare(actorFor(items, { saved: { pvEspecie: 0, energiaEspecie: 0 } })), [5, 12]);
  }
});

test("Receptáculo Destinado waives the origin penalty and removing the marker restores it", () => {
  const race = origin("Anomalia - Receptáculo", -3), destined = feat("Receptáculo Destinado", { receptaculoDestinado: true });
  assert.equal(creationOriginResourceUpdates([race, destined])["system.legacy2.energiaEspecie"], 0);
  assert.deepEqual(prepare(actorFor([race, destined], { saved: { pvEspecie: 0, energiaEspecie: -3 } })), [5, 15]);
  assert.deepEqual(prepare(actorFor([race], { saved: { pvEspecie: 0, energiaEspecie: 0 } })), [5, 12]);
});

test("Inumaki defaults to the mouth and charges only an explicitly selected hand marker", () => {
  const race = origin("Linhagem - Inumaki", -1), hand = feat("Marca na Mão", { inumakiMarca: "mao" });
  assert.deepEqual(prepare(actorFor([race])), [5, 15]);
  assert.deepEqual(prepare(actorFor([race, hand])), [5, 14]);
  assert.equal(creationOriginResourceUpdates([race])["system.legacy2.energiaEspecie"], 0);
});

test("Maldição receives five Energy Base from old or corrected data exactly once", () => {
  for (const authored of [0, 5]) assert.deepEqual(prepare(actorFor([origin("Maldição", authored)])), [5, 20]);
});

test("Gojo trades the non-ocular energy bonus for one less Vida Base with Seis Olhos", () => {
  const race = origin("Linhagem - Gojo", 2), eyes = feat("Seis Olhos");
  assert.deepEqual(prepare(actorFor([race])), [5, 17]);
  assert.deepEqual(prepare(actorFor([race, eyes])), [4, 15]);
  const power = feat("Poder da Linhagem", {}, [add("system.legacy2.energiaEspecie", 2)]);
  race.system = { advancement: { power: { type: "ItemGrant", configuration: { items: [{ uuid: "Item.power" }] } } } };
  power.uuid = "Item.power";
  assert.deepEqual(prepare(actorFor([race, eyes, power])), [4, 15], "legacy optional power cannot restore the incompatible origin bonus");
});

test("Imaculado caps only its origin bonus while later independent resource effects survive", () => {
  const race = origin("Imaculado", 2, 1), grant = feat("Imaculado", {}, [
    add("system.legacy2.pvEspecie", 1), add("system.legacy2.energiaEspecie", 2)
  ]);
  race.system = { advancement: { grant: { type: "ItemGrant", configuration: { items: [{ uuid: "Item.imaculado" }] } } } };
  grant.uuid = "Item.imaculado";
  const independent = feat("Bônus independente", {}, [add("system.attributes.hp.base", 3), add("system.energy.base", 3)]);
  const actor = actorFor([race, grant, independent], { hp: 7, energy: 20 });
  assert.deepEqual(prepare(actor), [10, 23]);
  assert.deepEqual(prepare(actor), [10, 23], "each preparation starts from source rather than accumulating compensation");
  assert.deepEqual(prepare(actorFor([race, grant], { hp: 8, energy: 22 })), [8, 22], "an origin cap never reduces a stronger independent style root");
  assert.deepEqual(creationOriginResourceOffsets(race, { flags: { "jujutsu-system": { legacy2: { vidaBase: 7, energiaBase: 19 } } } }),
    { pvEspecie: 0, energiaEspecie: 1 }, "the initial creation preview applies the same origin-stage caps");
});

test("Maldição recovers every wound on long rest while other origins keep the ordinary reduction", () => {
  const curse = actorFor([origin("Maldição")]); curse.system.legacy2.wounds = { value: 11 };
  const ordinary = actorFor([origin("Feitiço Inato")]); ordinary.system.legacy2.wounds = { value: 11 };
  assert.equal(resources.legacy2LongRestWounds(curse), 0);
  assert.equal(resources.legacy2LongRestWounds(ordinary), 8);
});
