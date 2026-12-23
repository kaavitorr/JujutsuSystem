import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import * as YAML from "js-yaml";
import { CREATION_CATEGORY, CREATION_PATHS, CREATION_SPECIALIZATIONS } from "../module/systems/legacy2-creation-specialization-data.mjs";
import { creationSpecializationDocuments, specializationDocuments } from "../utils/especializacoes-2-0.mjs";
import { carregarGrafo, avaliarNo, ORDEM_CATEGORIAS } from "../module/systems/especializacoes-2.mjs";
import { construirMapaCategoria, ICONES_CATEGORIA } from "../module/applications/actor/jj/skill-tree-map-2.mjs";
import { restoreMasterpieceUse, preserveMasterpieceUse } from "../module/systems/legacy2-creation-specialization-uses.mjs";
import { applyNumericResistances } from "../module/systems/legacy2-resistances.mjs";

const NS = "jujutsu-system", PACK = "jujutsu-compendium.geral-2-0";
const esp = item => item.flags[NS].especializacao;
const local = url => new URL("../" + url.replace(`systems/${NS}/`, ""), import.meta.url);
const req = (name, value) => `${value} Pontos de ${name}`;
const either = value => `${req("Sabedoria", value)} ou ${req("Presença", value)}`;

test("creation specialization sources contain all ten feats and three folders with unique stable IDs and painted WebP assets", () => {
  assert.equal(CREATION_SPECIALIZATIONS.length,10);
  assert.equal(creationSpecializationDocuments.length,13);
  assert.equal(new Set(specializationDocuments.map(d => d._id)).size,specializationDocuments.length);
  assert.equal(new Set(CREATION_SPECIALIZATIONS.map(d => d.img)).size,10);
  for (const doc of creationSpecializationDocuments) {
    assert.match(doc._id, /^[a-z0-9]{16}$/);
    assert.deepEqual(YAML.load(readFileSync(new URL(`../packs/_source/geral-2-0/${doc._id}.yml`, import.meta.url),"utf8")),doc);
    if (doc.type === "feat") {
      assert(doc.system.description.value.length > 200,doc.name);
      assert.equal(doc.system.requirements,esp(doc).requisitos.join(", "));
      const bytes = readFileSync(local(doc.img));
      assert.equal(bytes.subarray(0,4).toString(),"RIFF");
      assert.equal(bytes.subarray(8,12).toString(),"WEBP");
      for (const effect of doc.effects) assert.equal(effect._key, `!items.effects!${doc._id}.${effect._id}`);
    }
  }
  for (const path of CREATION_PATHS) {
    const feats = CREATION_SPECIALIZATIONS.filter(d => esp(d).caminho === path.name);
    assert.equal(feats.length,5);
    assert(feats.every(d => d.folder === path._id && esp(d).categoria === CREATION_CATEGORY.name));
    assert.deepEqual(feats.map(d => esp(d).ordem),[1,2,3,4,5]);
  }
  assert(ORDEM_CATEGORIAS.includes(CREATION_CATEGORY.name));
  assert(ICONES_CATEGORIA[CREATION_CATEGORY.name]);
});

test("the two paths use exactly the author's thresholds and dependency graph, including Wisdom OR Presence", async () => {
  globalThis.game = { packs: new Map([[PACK,{getDocuments:async()=>[...CREATION_SPECIALIZATIONS].reverse()}]]),settings:{get:()=>undefined} };
  const graph = await carregarGrafo();
  const category = graph.categorias.find(c => c.nome === CREATION_CATEGORY.name);
  assert.deepEqual(category.caminhos.map(p=>p.nome),CREATION_PATHS.map(p=>p.name));
  const forge = category.caminhos[0].nos, science = category.caminhos[1].nos;
  assert.deepEqual(forge.map(n=>n.requisitos),[
    [req("Sabedoria",6)],[req("Sabedoria",7)],["Criar Componentes",req("Sabedoria",7)],
    ["Forja Amaldiçoada",req("Sabedoria",8)],["Evolução do Aço",req("Sabedoria",10)]
  ]);
  assert.deepEqual(science.map(n=>n.requisitos),[
    [either(6)],["Entendimento Profundo",either(6)],["Criação de Objetos Amaldiçoados",either(7)],
    ["Experimentos Mortais",either(7)],["Modificação Tenebrosa",either(9)]
  ]);
  const map = construirMapaCategoria(category,graph.porNome);
  assert.equal(map.nos.length,10);
  assert.deepEqual(map.linhas.map(l=>[l.de,l.para]).sort(),[
    ["Criar Componentes","Forja Amaldiçoada"],["Forja Amaldiçoada","Evolução do Aço"],["Evolução do Aço","Obra-Prima"],
    ["Entendimento Profundo","Criação de Objetos Amaldiçoados"],["Criação de Objetos Amaldiçoados","Experimentos Mortais"],
    ["Experimentos Mortais","Modificação Tenebrosa"],["Modificação Tenebrosa","Criação Profana"]
  ].sort());
  const actor = {type:"character",items:[],getFlag(){},system:{abilities:{wis:{value:5},cha:{value:5}}}};
  const status = (name, learned=[])=>avaliarNo(actor,graph.porNome.get(name),learned).estado;
  assert.equal(status("Manutenção de Ferramentas"),"bloqueado");
  assert.equal(status("Entendimento Profundo"),"bloqueado");
  actor.system.abilities.cha.value=6;
  assert.equal(status("Entendimento Profundo"),"disponivel");
  assert.equal(status("Criação de Objetos Amaldiçoados"),"bloqueado");
  assert.equal(status("Criação de Objetos Amaldiçoados",["Entendimento Profundo"]),"disponivel");
  assert.equal(status("Criar Componentes"),"bloqueado");
  actor.system.abilities.wis.value=7; actor.system.abilities.cha.value=4;
  assert.equal(status("Manutenção de Ferramentas"),"disponivel");
  assert.equal(status("Criar Componentes"),"disponivel","maintenance was not a stated prerequisite");
  assert.equal(status("Forja Amaldiçoada"),"bloqueado");
  assert.equal(status("Forja Amaldiçoada",["Criar Componentes"]),"disponivel");
  assert.equal(status("Criação Profana",["Modificação Tenebrosa"]),"bloqueado");
  actor.system.abilities.cha.value=9;
  assert.equal(status("Criação Profana",["Modificação Tenebrosa"]),"disponivel");
  assert.equal(status("Obra-Prima",["Evolução do Aço"]),"bloqueado");
  actor.system.abilities.wis.value=10;
  assert.equal(status("Obra-Prima",["Evolução do Aço"]),"disponivel");
});

test("Entendimento Profundo adds 5 transferable Soul resistance and Obra-Prima has a single non-recovering use", () => {
  const deep = CREATION_SPECIALIZATIONS.find(d=>d.name==="Entendimento Profundo");
  assert.equal(deep.effects.length,1);
  assert(deep.effects[0].transfer);
  assert(!deep.effects[0].disabled);
  assert.deepEqual(deep.effects[0].system.changes,[{key:"system.legacy2.resistances.soul.value",type:"add",value:5,priority:20,phase:"initial"}]);
  assert(!Object.hasOwn(deep.effects[0],"changes"),"Foundry 14 stores changes in system.changes");
  const actor = {system:{legacy2:{resistances:{soul:{value:3}}}}};
  actor.system.legacy2.resistances.soul.value += deep.effects[0].system.changes[0].value;
  const damage = applyNumericResistances(actor,[{type:"soul",value:20},{type:"fire",value:10}]);
  assert.deepEqual(damage.map(d=>d.value),[12,10]);
  const masterpiece=CREATION_SPECIALIZATIONS.find(d=>d.name==="Obra-Prima");
  assert.deepEqual(masterpiece.system.uses,{max:"1",spent:0,recovery:[]});
});

test("the spent masterpiece survives deletion and re-learning without affecting unrelated items or dry runs", async () => {
  const source = CREATION_SPECIALIZATIONS.find(d=>d.name==="Obra-Prima");
  const flags = {};
  const actor = {type:"character", getFlag:(_ns,key)=>flags[key], async setFlag(_ns,key,value){flags[key]=value;}};
  const copy = spent => ({...structuredClone(source), parent:actor,
    system:{...structuredClone(source.system),uses:{...source.system.uses,spent}},
    updateSource(patch){this.system.uses.spent=patch["system.uses.spent"];}});
  const unspent=copy(0), spent=copy(1);
  await preserveMasterpieceUse([unspent],{parent:actor});
  await preserveMasterpieceUse([spent],{parent:actor,dryRun:true});
  await preserveMasterpieceUse([{...spent,flags:{}}],{parent:actor});
  assert.deepEqual(flags,{});
  await preserveMasterpieceUse([spent],{parent:actor});
  assert.equal(flags.obraPrimaConsumida,true);
  restoreMasterpieceUse(unspent);
  assert.equal(unspent.system.uses.spent,1);
  const unrelated={...copy(0),flags:{}};
  restoreMasterpieceUse(unrelated);
  assert.equal(unrelated.system.uses.spent,0);
  const denied={...actor,getFlag:()=>false,setFlag:async()=>{}};
  await assert.rejects(preserveMasterpieceUse([spent],{parent:denied}),/Obra-Prima/);
});
