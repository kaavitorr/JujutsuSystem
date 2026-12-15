import assert from "node:assert/strict";
import { test } from "node:test";
import { carregarGrafo, escolhasTotais, escolhasDisponiveis, escolhasRestritas, possuidas, tem,
  avaliarNo, slotRestritoPara, progressoDeEscolhas } from "../module/systems/especializacoes-2.mjs";

const nodes=[
  ["Físico","Proezas Físicas","Corpo de Guerreiro"],["Canal","Proezas Físicas","Canalização de Energia"],
  ["Reversa","Energia Reversa","Energia Reversa"],["Energia Reversa","Energia Reversa","Energia Reversa"],
  ["Barreira","Técnicas de Barreira","Barreiras"],
  ["Domínio Incompleto","Domínio e Anti-Domínio","Técnicas de Expansão de Domínio"],
  ["Expansão de Domínio","Domínio e Anti-Domínio","Técnicas de Expansão de Domínio"],
  ["Modificação de Domínio","Domínio e Anti-Domínio","Técnicas de Expansão de Domínio"],
  ["Reversão Externa","Energia Reversa","Técnica de Energia Reversa"],
  ["Domínio Simples","Domínio e Anti-Domínio","Técnicas Anti-Domínio"],
  ["Amplificação de Domínio","Domínio e Anti-Domínio","Técnicas Anti-Domínio"]
].map(([name,categoria,caminho])=>({name,uuid:name,flags:{"jujutsu-system":{especializacao:{categoria,caminho,requisitos:[]}}},system:{}}));
globalThis.CONFIG={JUJUTSU:{}};
globalThis.game={settings:{get:(_,key)=>key==="rulesetVersion"?"2.0":{}},user:{isGM:false},packs:new Map([["jujutsu-compendium.geral-2-0",{getDocuments:async()=>nodes}]])};
const peculiar=(name,amount,disabled=false)=>({name,type:"feat",flags:{"jujutsu-system":{featureSection:"jj-peculiarities"}},
  effects:[{name:`Peculiaridade: ${name}`,disabled,transfer:true,system:{changes:[{key:"system.legacy2.especiaisExtra",type:"add",value:amount}]}}]});
const actor=(name,amount,learned=[],disabled=false)=>({type:"character",items:[peculiar(name,amount,disabled)],
  itemTypes:{class:[{getFlag:(_,key)=>key==="legacy2"?{espIniciais:0}:undefined}]},
  system:{details:{level:1},legacy2:{especiaisExtra:disabled?0:amount}},
  getFlag:(_,key)=>key==="especializacoes"?learned:[]});

test("Apetite, Caçador and Voto reserve their choices for the described category",async()=>{
  await carregarGrafo();
  for(const [name,amount,matching] of [["Apetite Canibal",1,"Físico"],["Caçador Sombrio",2,"Canal"],["Voto Vinculativo",3,"Reversa"]]){
    const a=actor(name,amount),groups=escolhasRestritas(a);
    assert.equal(escolhasTotais(a),amount);assert.equal(escolhasDisponiveis(a),0,name);
    assert.equal(groups.reduce((n,g)=>n+g.disponiveis,0),amount,name);
    const node=nodes.find(n=>n.name===matching),flat={nome:node.name,...node.flags["jujutsu-system"].especializacao};
    assert.ok(groups.some(g=>g.casa(flat)));assert.ok(groups.every(g=>!g.casa({nome:"Barreira",categoria:"Técnicas de Barreira"})));
    const spent=actor(name,amount,[matching]);assert.equal(escolhasDisponiveis(spent),0);
    assert.equal(escolhasRestritas(spent).reduce((n,g)=>n+g.disponiveis,0),amount-1);
  }
});

test("Voto unlocks the Energia Reversa node without consuming one of its three choices",async()=>{
  await carregarGrafo();const a=actor("Voto Vinculativo",3);
  assert.ok(tem(a,"Energia Reversa"));assert.ok(possuidas(a).includes("Energia Reversa"));
  assert.equal(escolhasRestritas(a)[0].disponiveis,3);
  assert.equal(tem(actor("Voto Vinculativo",3,[],true),"Energia Reversa"),false);
});

test("overlapping restricted groups never spend the same learned node twice",async()=>{
  await carregarGrafo();const a=actor("Caçador Sombrio",2,["Canal"]);
  a.items.push(peculiar("Apetite Canibal",1));a.system.legacy2.especiaisExtra=3;
  assert.equal(escolhasRestritas(a).reduce((n,g)=>n+g.usados,0),1);
  assert.equal(escolhasDisponiveis(a),0);
});

test("old unrestricted purchases are preserved without granting choices beyond the total budget",async()=>{
  await carregarGrafo();const a=actor("Caçador Sombrio",2,["Barreira","Outra barreira"]);
  assert.equal(escolhasRestritas(a).reduce((n,g)=>n+g.disponiveis,0),0);
  assert.equal(escolhasDisponiveis(a),0);assert.deepEqual(a.getFlag("jujutsu-system","especializacoes"),["Barreira","Outra barreira"]);
});

test("the sixth purchase unlocks two independent choices without refunding an earlier purchase", async () => {
  const { porNome } = await carregarGrafo();
  const chosen = ["Físico", "Canal", "Barreira", "Energia Reversa", "Domínio Incompleto"];
  const sheet = actor("Nenhuma", 0, chosen);
  sheet.system.details.level = 6;
  assert.equal(escolhasTotais(sheet), 9);
  assert.equal(escolhasDisponiveis(sheet), 3);
  assert.deepEqual(escolhasRestritas(sheet).map(g => g.id), ["progressao-anti-dominio"]);
  chosen.push("Sexta");
  assert.equal(escolhasTotais(sheet), 11);
  assert.equal(escolhasDisponiveis(sheet), 2);
  const groups = new Map(escolhasRestritas(sheet).map(group => [group.id, group]));
  assert.equal(groups.get("progressao-dominio").disponiveis, 1);
  assert.equal(groups.get("progressao-reversa").disponiveis, 1);
  assert.equal(groups.get("progressao-anti-dominio").disponiveis, 1);
  assert.equal(groups.get("progressao-anti-dominio").casa(porNome.get("Amplificação de Domínio")), false);
  assert.equal(slotRestritoPara(sheet, porNome.get("Barreira")), null);
  chosen.push("Domínio Simples", "Reversa", "Expansão de Domínio");
  assert.equal(escolhasDisponiveis(sheet), 2);
  assert.equal(slotRestritoPara(sheet, porNome.get("Modificação de Domínio")), null);
  chosen.push("Modificação de Domínio");
  assert.equal(escolhasDisponiveis(sheet), 1);
  chosen.pop(); chosen.pop();
  assert.equal(slotRestritoPara(sheet, porNome.get("Expansão de Domínio")).id, "progressao-dominio");
});

test("each complete set of six distinct specializations unlocks both paths, including five choices at 30", async () => {
  const { porNome } = await carregarGrafo();
  for (const count of [4, 5, 6, 11, 12, 18, 24, 29, 30, 36]) {
    const sheet = actor("Nenhuma", 0, ["Energia Reversa", ...Array.from({length: count - 1}, (_, i) => String(i))]);
    const groups = escolhasRestritas(sheet);
    const total = Math.floor(count / 6);
    assert.deepEqual(groups.map(g => g.disponiveis), total ? [total, total] : []);
    assert.equal(escolhasDisponiveis(sheet), 0);
    assert.equal(progressoDeEscolhas(sheet, porNome.get("Reversa")).proxima, 6 * (total + 1));
    assert.equal(slotRestritoPara(sheet, porNome.get("Energia Reversa")), null);
    assert.equal(slotRestritoPara(sheet, porNome.get("Domínio Simples")), null);
    sheet.itemTypes.class[0].name = "Restringido";
    assert.deepEqual(escolhasRestritas(sheet), []);
  }
});

test("a late awakening unlocks the accumulated choices and grants count only once", async () => {
  const { porNome } = await carregarGrafo();
  const chosen = Array.from({length: 12}, (_, i) => String(i));
  const sheet = actor("Nenhuma", 0, chosen);
  const reverse = porNome.get("Reversa");
  assert.equal(avaliarNo(sheet, reverse).estado, "bloqueado");
  assert.equal(slotRestritoPara(sheet, reverse), null);
  assert.equal(slotRestritoPara(sheet, porNome.get("Domínio Incompleto")).disponiveis, 2);
  sheet.getFlag = (_, key) => key === "especializacoes" ? chosen
    : key === "especializacoesConcedidas" ? ["Energia Reversa", ...chosen] : undefined;
  assert.equal(avaliarNo(sheet, reverse).estado, "disponivel");
  assert.equal(slotRestritoPara(sheet, reverse).disponiveis, 2);
  assert.equal(possuidas(sheet).length, 13);
});

test("Voto retains its three reserved choices alongside progression without double charging", async () => {
  await carregarGrafo();
  const chosen = ["Reversa", "Canal", "Físico", "Barreira", "Outra"];
  const sheet = actor("Voto Vinculativo", 3, chosen);
  sheet.system.details.level = 4;
  assert.equal(escolhasDisponiveis(sheet), 0);
  assert.deepEqual(escolhasRestritas(sheet).map(g => g.disponiveis), [1, 1, 2]);
  chosen.push("Reversão Externa");
  assert.deepEqual(escolhasRestritas(sheet).map(g => g.disponiveis), [0, 1, 2]);
  assert.equal(escolhasDisponiveis(sheet), 0);
});
