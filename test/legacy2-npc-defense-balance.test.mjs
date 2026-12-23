import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import * as catalog from "../module/systems/npc-equipment-catalog.mjs";
import * as feature from "../module/systems/legacy2-npc-features.mjs";

const NS = "jujutsu-system";
const data = JSON.parse(readFileSync(new URL("../packs/_source/ataques-naturais.json", import.meta.url), "utf8"));
const expected = [[14,"int",6],[12,"str",4],[16,"str",6],[10,"dex",4],[14,"dex",6],[14,"con",4],
  [19,"con",8],[16,"con",6],[20,"con",8],[18,"con",6],[10,"dex",4],[13,"dex",6],[14,"str",6],
  [18,"str",8],[14,"wis",4],[10,"con",4],[16,"str",6],[12,"con",6],[11,"con",4],[13,"con",4],
  [16,"con",6],[16,"con",4],[14,"dex",4]];

test("all 23 stock armors have the agreed base, attribute and threshold, with maximum CR 24 at score 12", () => {
  const armors = data.ataquesNaturais.filter(i => i.flags[NS].armaduraNatural);
  assert.equal(armors.length, expected.length);
  let max = 0;
  for (const [index, [base, ability, limit]] of expected.entries()) {
    const item = armors.find(i => i._id === "jjnar" + String(index+1).padStart(11, "0"));
    assert.deepEqual(item.system.armor, {value:base, ability, dex:limit}, item.name);
    assert.deepEqual(item.flags[NS].cr, {base, atributo:ability, limite:limit});
    assert.ok(base >= limit + 6 && base <= limit + 12, item.name);
    max = Math.max(max, base + 12 - limit);
    assert.equal(catalog.naturalArmorBalancePatch(item), null);
  }
  assert.equal(max, 24);
});

test("natural armor migration upgrades old stock copies once, preserving unrelated effects and equipment state", () => {
  const item = {_id:"owned",name:"Carapaça Leve",type:"equipment",img:"custom.webp",
    system:{type:{value:"natural"},armor:{value:8,ability:"str",dex:null},equipped:false,
      description:{value:"<p>Armadura natural. <strong>Classe de Resistência:</strong> 8 + Força, usando o valor inteiro do atributo.</p><p>Texto customizado.</p>"}},
    flags:{[NS]:{armaduraNatural:true,cr:{base:8,atributo:"str"}}},
    effects:[{_id:"custom",changes:[{key:"system.attributes.ac.bonus",value:"2"}]}]};
  const patch = catalog.naturalArmorBalancePatch(item);
  assert.deepEqual(patch["system.armor"], {value:12,ability:"str",dex:4});
  assert.match(patch["system.description.value"], /Texto customizado/);
  assert.equal(patch.effects, undefined);
  assert.equal(patch.img, undefined);
  assert.equal(patch["system.equipped"], undefined);
  assert.equal(catalog.naturalArmorBalancePatch({...item, flags:{}}), null);
});

function actor(nd, current, max, body=true) {
  const items = body ? [{type:"feat",name:"Corpo Resistente",system:{identifier:"corpo-resistente"}}] : [];
  return { type:"npc", items, flags:{}, system:{legacy2:{nd},armorPoints:{value:current,max}} };
}
test("Corpo Resistente adds 2 × ND only once, adjusts on ND changes and leaves other shields intact", () => {
  const a = actor(5,3,3);
  const apply = () => {
    const p = feature.resistantBodyShieldPatch(a);
    if (!p) return;
    a.flags[NS] = {corpoResistenteShield:p["flags.jujutsu-system.corpoResistenteShield"]};
    a.system.armorPoints = {value:p["system.armorPoints.value"],max:p["system.armorPoints.max"]};
  };
  apply();
  assert.deepEqual(a.system.armorPoints,{value:13,max:13});
  a.system.armorPoints.value=2;
  assert.equal(feature.resistantBodyShieldPatch(a), null);
  a.system.legacy2.nd=8; apply();
  assert.deepEqual(a.system.armorPoints,{value:8,max:19});
  a.items=[]; apply();
  assert.deepEqual(a.system.armorPoints,{value:0,max:3});
});

test("old manually assigned 40 shield is replaced without restoring damage; unrelated actors do not change", () => {
  assert.deepEqual(feature.resistantBodyShieldPatch(actor(12,35,40)),{
    "system.armorPoints.value":19,"system.armorPoints.max":24,"flags.jujutsu-system.corpoResistenteShield":24
  });
  assert.equal(feature.resistantBodyShieldPatch(actor(12,40,40,false)),null);
  const item={type:"feat",name:"Corpo Resistente",system:{description:{value:"<p>Essa criatura recebe 40 Pontos de Escudo. Texto adicional.</p>"}}};
  const patch=feature.resistantBodyDescriptionPatch(item);
  assert.match(patch["system.description.value"], /2 × ND/);
  assert.match(patch["system.description.value"], /Texto adicional/);
  assert.equal(feature.resistantBodyDescriptionPatch({...item,name:"Corpo Resistente (NPC)"}),null);
});
