import assert from "node:assert/strict";
import { test } from "node:test";
globalThis.document={querySelector:()=>true,createElement:()=>({}),head:{append(){}}};
class ApplicationBoundary {
  static _maxZ=100;
  constructor(options={}) { this.options=options;this.id=options.id??"creation";this.element={querySelectorAll:()=>[]}; }
  async _prepareContext(){return {};}
  _onRender(){}
  async render(){this.renders=(this.renders??0)+1;return this;}
  async close(){this.closed=true;return this;}
}
globalThis.foundry={applications:{api:{ApplicationV2:ApplicationBoundary,HandlebarsApplicationMixin:C=>C},ux:{TextEditor:{implementation:{enrichHTML:async html=>html}}}}};
globalThis.game={settings:{get:()=>"2.0"},packs:new Map(),items:[],user:{id:"me"}};
globalThis.CONFIG={};
const {default:Creation}=await import("../module/applications/actor/creation/character-creation-2.mjs");
const {registerCharacterSheetAppearance}=await import("../module/applications/actor/jj/character-sheet-appearance.mjs");
const actor=id=>({id,name:"Inicial",type:"character",isOwner:true,items:[],getFlag(){},sheet:{render(){}}});
test("every creator action is registered and the Life/Energy penalty buttons update the draft",()=>{
  for(const [name,action] of Object.entries(Creation.DEFAULT_OPTIONS.actions))assert.equal(typeof action,"function",name);
  const app=new Creation(actor("vital-penalty"));
  Creation.DEFAULT_OPTIONS.actions.penalidadeVital.call(app,{}, {dataset:{valor:"vida"}});
  assert.equal(app.draft.penalidadeVital,"vida");
  Creation.DEFAULT_OPTIONS.actions.penalidadeVital.call(app,{}, {dataset:{valor:"energia"}});
  assert.equal(app.draft.penalidadeVital,"energia");
  app.busy=true;Creation.DEFAULT_OPTIONS.actions.penalidadeVital.call(app,{}, {dataset:{valor:"vida"}});
  assert.equal(app.draft.penalidadeVital,"energia");
});
test("forward navigation validates the previous stage instead of skipping required choices",()=>{
  const app=new Creation(actor("navigation"));app.catalog={species:[],styles:[],graph:{porNome:new Map()},customization:{}};
  app.changeStep(1);assert.equal(app.draft.step,0);assert(app.errors.length>0);
});

function setupAttributes(app, strength) {
  const origin = { uuid: "Item.origin", name: "Origem", type: "race", system: { identifier: "origin" } };
  app.catalog = { styles: [], species: [origin], graph: { porNome: new Map(), categorias: [] },
    customization: Object.fromEntries(Object.keys(app.draft.customization).map(key => [key, []])) };
  app.draft.species = origin.uuid;
  Object.assign(app.draft.abilities, { str: strength, dex: 4, con: 4, int: 2, wis: 2, cha: 2 });
  const field = { dataset: { creationField: "abilities.str" }, value: String(strength), defaultValue: String(strength) };
  app.element = {
    dataset: {}, classList: { toggle() {} }, style: {},
    querySelectorAll: selector => selector === "[data-creation-field]" ? [field] : [],
    querySelector: selector => selector === '[data-creation-field="abilities.str"]' ? field : null
  };
  return field;
}

test("rapid attribute clicks survive an older DOM snapshot and draft recovery", async () => {
  const character = actor("rapid-ability");
  const app = new Creation(character);
  const field = setupAttributes(app, 6);
  const decrease = { dataset: { key: "str", delta: "-1" } };
  Creation.onAbility.call(app, {}, decrease);
  Creation.onAbility.call(app, {}, decrease);
  assert.equal(app.draft.abilities.str, 4);
  assert.equal(field.value, "4");

  // Foundry can insert markup prepared before the last change while a new render is queued.
  field.value = field.defaultValue = "5";
  await app.close();
  assert.equal(new Creation(character).draft.abilities.str, 4);
});

test("typing a corrected attribute clears the stale validation alert", async () => {
  const app = new Creation(actor("attribute-validation"));
  const field = setupAttributes(app, 5);
  let change;
  field.addEventListener = (event, callback) => { if (event === "change") change = callback; };
  app._onRender(await app._prepareContext({}), {});
  app.changeStep(1);
  assert.equal(app.draft.step, 0);
  assert.equal((await app._prepareContext({})).errors.length, 1);

  field.value = "6";
  await change();
  const context = await app._prepareContext({});
  assert.equal(context.attributesRemaining, 0);
  assert.equal(context.canAdvance, true);
  assert.deepEqual(context.errors, []);
  await app.close();
});

test("the Restringido proficiency panel disables every positive Feitiçaria rank",async()=>{
  const app=new Creation(actor("restricted-skills"));
  const style={uuid:"Item.restricted",name:"Restringido",system:{identifier:"restringido"},flags:{"jujutsu-system":{legacy2:{espIniciais:1}}}};
  app.catalog={styles:[style],species:[],graph:{porNome:new Map(),categorias:[]},customization:Object.fromEntries(Object.keys(app.draft.customization).map(key=>[key,[]]))};
  app.draft.style=style.uuid;
  const context=await app._prepareContext({});
  const row=context.proficiencyPanels.find(panel=>panel.category==="skills").rows.find(row=>row.key==="arc");
  assert(row.dots.filter(dot=>dot.value>0).every(dot=>dot.disabled));assert.equal(row.dots[0].disabled,false);
});
test("the creator displays Feitiço together with weapon proficiencies using the shared budget",async()=>{
  const app=new Creation(actor("spell-rank"));
  const style={uuid:"Item.specialist",name:"Especialista",system:{identifier:"especialista"},flags:{"jujutsu-system":{legacy2:{proficiencias:{armas:3}}}}};
  app.catalog={styles:[style],species:[],graph:{porNome:new Map(),categorias:[]},customization:Object.fromEntries(Object.keys(app.draft.customization).map(key=>[key,[]]))};
  app.draft.style=style.uuid;
  app.draft.proficiencies.armas.spell=2;
  const panel=(await app._prepareContext({})).proficiencyPanels.find(panel=>panel.category==="armas");
  const spell=panel.rows.find(row=>row.key==="spell");
  assert.equal(panel.label,"Armas e Feitiço");
  assert.equal(panel.spent,1);
  assert.equal(panel.remaining,2);
  assert.equal(spell.label,"Feitiço");
  assert.equal(spell.icon,"energy");
  assert.equal(spell.rank,2);
  assert.equal(spell.dots.find(dot=>dot.value===3).disabled,false);
  assert.equal(spell.dots.find(dot=>dot.value===4).disabled,false);
  assert(!spell.dots.some(dot=>dot.value===0));
});
test("Imaculado disables the Restringido card and its action refuses the incompatible choice",async()=>{
  const app=new Creation(actor("blocked-combination"));
  const restricted={uuid:"Item.restricted",name:"Restringido",system:{identifier:"restringido"},flags:{"jujutsu-system":{legacy2:{espIniciais:1}}}};
  const origin={uuid:"Item.imaculado",name:"Imaculado",type:"race",system:{identifier:"imaculado"}};
  app.catalog={styles:[restricted],species:[origin],graph:{porNome:new Map(),categorias:[]},customization:Object.fromEntries(Object.keys(app.draft.customization).map(key=>[key,[]]))};
  app.draft.species=origin.uuid;
  await Creation.DEFAULT_OPTIONS.actions.style.call(app,{}, {dataset:{uuid:restricted.uuid}});
  assert.equal(app.draft.style,null);assert(app.errors[0].message.includes("Imaculado não pode"));
  const context=await app._prepareContext({});
  assert.equal(context.styleCards[0].unavailable,true);assert(context.styleCards[0].unavailableReason.includes("Canalização"));
});
test("closing directly captures unblurred inputs and resumes the same local draft without actor writes",async()=>{
  const a=actor("resume"),app=new Creation(a);
  app.element={querySelectorAll:()=>[{dataset:{creationField:"name"},value:"Nome editado"}]};
  await app.close();
  assert.equal(a.name,"Inicial");
  const resumed=new Creation(a);assert.equal(resumed.draft.name,"Nome editado");
});
test("a pending finish cannot be closed halfway through its native transaction",async()=>{
  const app=new Creation(actor("busy"));app.busy=true;
  await app.close();assert.equal(app.closed,undefined);
  app.busy=false;await app.close();assert.equal(app.closed,true);
});
test("creator instances have unique IDs when multiple actors are created",()=>{
  assert.notEqual(new Creation(actor("first")).id,new Creation(actor("second")).id);
});
test("native image picker and portrait copying edit the draft while actor images remain untouched",()=>{
  let picker;
  foundry.applications.apps={FilePicker:{implementation:class{constructor(options){picker=options;}browse(){}}}};
  const a={...actor("images"),img:"old.webp",prototypeToken:{texture:{src:"old-token.webp"}}},app=new Creation(a);
  app.pickImage("img");assert.equal(picker.type,"image");assert.equal(picker.current,"old.webp");picker.callback("new.webp");
  Creation.onCopyPortrait.call(app);assert.equal(app.draft.tokenImg,"new.webp");assert.equal(a.img,"old.webp");assert.equal(a.prototypeToken.texture.src,"old-token.webp");
});
test("customization drop moves a source between groups without assigning it twice",async()=>{
  const app=new Creation(actor("customization"));app.catalog={customization:Object.fromEntries(Object.keys(app.draft.customization).map(k=>[k,[]]))};
  const doc={uuid:"Item.custom",name:"Característica",type:"feat"};
  await app.addCustomization(doc,"jj-flaws");await app.addCustomization(doc,"jj-peculiarities");
  assert.deepEqual(app.draft.customization["jj-flaws"],[]);assert.deepEqual(app.draft.customization["jj-peculiarities"],[doc.uuid]);
});

// Exercise the actual Finish handler, with the completion service as its boundary.
const finishWith = commit => new Function("validateCreation","commitCreation","resolveCreationDocument",
  `return ({${Creation.onFinish.toString()}}).onFinish;`)(()=>[],commit,async()=>null);
test("Finish restores the fullscreen creator when advancement choices are cancelled",async()=>{
  const app=new Creation(actor("cancel-advancement"));app.catalog={};app.element.style={};
  const original=structuredClone(app.draft);
  await finishWith(async(a,draft)=>{
    assert.equal(a,app.actor);assert.notEqual(draft,app.draft);
    assert.equal(app.element.style.visibility,"hidden");assert.equal(app.busy,true);return null;
  }).call(app);
  assert.equal(app.busy,false);assert.equal(app.closed,undefined);assert.equal(app.element.style.visibility,"");
  assert.deepEqual(app.draft,original);
});
test("Finish closes and notifies only after completion succeeds",async()=>{
  const app=new Creation(actor("finish-advancement"));app.catalog={};app.element.style={};let notices=0;
  globalThis.ui={notifications:{info(){notices++;}}};
  await finishWith(async()=>({actor:{},create:[]})).call(app);
  assert.equal(app.busy,false);assert.equal(app.closed,true);assert.equal(notices,1);
});
test("Finish restores visibility and allows retry after a completion error",async()=>{
  const app=new Creation(actor("fail-advancement"));app.catalog={};app.element.style={};
  await finishWith(async()=>{throw new Error("Benefício indisponível");}).call(app);
  assert.equal(app.busy,false);assert.equal(app.closed,undefined);assert.equal(app.element.style.visibility,"");
  assert.equal(app.errors[0].message,"Benefício indisponível");
});

test("the embedded tree uses the creator's local choices and inspects future and cross-category requirements",async()=>{
  const {carregarGrafo}=await import("../module/systems/especializacoes-2.mjs");
  const docs=[["Base","Proezas Físicas",[]],["Futura","Proezas Físicas",["Base","10º nível de personagem"]],["Cura","Energia Reversa",["Base"]]]
    .map(([name,categoria,requisitos],i)=>({name,uuid:`Item.graph${i}`,system:{},flags:{"jujutsu-system":{especializacao:{categoria,requisitos,caminho:"Caminho"}}}}));
  game.packs=new Map([["jujutsu-compendium.geral-2-0",{getDocuments:async()=>docs}]]);
  const graph=await carregarGrafo(),app=new Creation(actor("tree"));
  const style={uuid:"Item.style",name:"Estilo",flags:{"jujutsu-system":{legacy2:{espIniciais:2,atributoPrincipal:"str"}}}};
  app.catalog={graph,species:[],styles:[style],customization:Object.fromEntries(Object.keys(app.draft.customization).map(key=>[key,[]]))};
  app.draft.style=style.uuid;app.draft.primary="str";app.draft.step=1;app.category="Proezas Físicas";
  await Creation.DEFAULT_OPTIONS.actions.selecionar.call(app,{}, {dataset:{nome:"Futura"}});
  let context=await app._prepareContext({});assert.equal(context.tree.selecionado.nome,"Futura");assert.equal(context.tree.selecionado.canChoose,false);
  await Creation.DEFAULT_OPTIONS.actions.aprender.call(app,{}, {dataset:{nome:"Futura"}});assert.deepEqual(app.draft.specializations,[]);
  await Creation.DEFAULT_OPTIONS.actions.aprender.call(app,{}, {dataset:{nome:"Base"}});assert.deepEqual(app.draft.specializations,["Base"]);
  await Creation.DEFAULT_OPTIONS.actions.categoria.call(app,{}, {dataset:{categoria:"Energia Reversa"}});
  await Creation.DEFAULT_OPTIONS.actions.selecionar.call(app,{}, {dataset:{nome:"Cura"}});
  context=await app._prepareContext({});assert.equal(context.tree.requisitos[0].links[0].categoria,"Proezas Físicas");
  await Creation.DEFAULT_OPTIONS.actions.requisito.call(app,{}, {dataset:{nome:"Base"}});
  assert.equal(app.category,"Proezas Físicas");assert.equal(app.focus,"Base");assert.equal(app._focusMap,"Base");
  await Creation.DEFAULT_OPTIONS.actions.esquecer.call(app,{}, {dataset:{nome:"Base"}});assert.deepEqual(app.draft.specializations,[]);
  assert.equal(app.actor.items.length,0);
});

test("opening a tree detail moves focus and scroll only on narrow screens", async () => {
  const app = new Creation(actor("tree-details"));
  app.draft.step = 1;
  app.mapView = { mount() {}, destroy() {} };
  let narrow = false;
  const moves = [];
  const detail = {
    scrollTop: 100,
    focus: options => moves.push(["focus", options]),
    scrollIntoView: options => moves.push(["scroll", options])
  };
  app.element = {
    dataset: {}, classList: { toggle() {} }, style: {}, querySelectorAll: () => [],
    ownerDocument: { defaultView: { matchMedia: () => ({ matches: narrow }) } },
    querySelector: selector => selector === ".jj2m-detail" ? detail : null
  };
  const context = { tree: { mapa: {} } };
  Creation.onFocus.call(app, {}, { dataset: {} });
  app._onRender(context, {});
  assert.deepEqual(moves, []);
  assert.equal(detail.scrollTop, 100);

  narrow = true;
  Creation.onFocus.call(app, {}, { dataset: { nome: "Futura" } });
  app._onRender(context, {});
  assert.equal(app.focus, "Futura");
  assert.equal(detail.scrollTop, 0);
  assert.deepEqual(moves, [["focus", { preventScroll: true }], ["scroll", { block: "start" }]]);
  app._onRender(context, {});
  assert.equal(moves.length, 2, "an unrelated render must not scroll again");
  await app.close();
});

test("the creator and its tree follow the draft style and live Mangá preferences", async t => {
  const appearance = "characterSheetAppearance";
  const purple = "characterSheetUsePurplePalette";
  const settings = new Map();
  const refresh = new Map();
  const hooks = new Map();
  let access = true;
  const previousGame = globalThis.game;
  const previousHooks = globalThis.Hooks;
  globalThis.game = {
    ...previousGame,
    modules: new Map([["legacy-hub", { active: true, api: { hasMangaSheets: () => access } }]]),
    settings: {
      register(_system, key, { default: value, onChange }) {
        settings.set(key, value);
        refresh.set(key, onChange);
      },
      get: (_system, key) => settings.get(key) ?? previousGame.settings.get(_system, key)
    }
  };
  globalThis.Hooks = { on: (key, callback) => hooks.set(key, callback) };

  const app = new Creation(actor("manga-creation"));
  app.mapView = { mounted: false, mount() { this.mounted = true; }, destroy() { this.mounted = false; } };
  t.after(async () => {
    if (!app.closed) await app.close();
    globalThis.game = previousGame;
    globalThis.Hooks = previousHooks;
  });
  const themeElement = () => {
    const classes = new Set();
    return {
      classes, classList: { toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name) },
      dataset: {}, style: {}, querySelectorAll: () => []
    };
  };
  const lutador = { uuid: "Item.lutador", name: "Lutador", system: { identifier: "lutador" } };
  const especialista = { uuid: "Item.especialista", name: "Especialista", system: { identifier: "especialista" } };
  app.catalog = { styles: [lutador, especialista], species: [], graph: { porNome: new Map(), categorias: [] },
    customization: Object.fromEntries(Object.keys(app.draft.customization).map(key => [key, []])) };
  const root = app.element = themeElement();
  const firstTree = themeElement();
  root.querySelector = selector => selector === ".jj2c-tree" && app.draft.step === 1 ? firstTree : null;
  registerCharacterSheetAppearance();

  let context = await app._prepareContext({});
  app._onRender(context, {});
  assert.equal(context.styleBanner, null);
  assert.equal(root.dataset.jj2MangaPalette, "purple");
  assert(root.classes.has("jj2-manga-dark"));

  app.draft.step = 1;
  app.draft.style = lutador.uuid;
  context = await app._prepareContext({});
  app._onRender(context, {});
  assert.match(context.styleBanner, /lutador\.webp$/);
  assert.match(context.styleCards[1].banner, /especialista\.webp$/);
  assert.equal(root.dataset.jj2MangaPalette, "lutador");
  assert.equal(firstTree.dataset.jj2MangaPalette, "lutador");

  const tree = themeElement();
  root.querySelector = selector => selector === ".jj2c-tree" ? tree : null;
  app.draft.style = especialista.uuid;
  app._onRender(await app._prepareContext({}), {});
  assert.equal(root.dataset.jj2MangaPalette, "especialista");
  assert.equal(tree.dataset.jj2MangaPalette, "especialista");

  settings.set(appearance, "manga-light");
  refresh.get(appearance)();
  assert(root.classes.has("jj2-manga-light"));
  assert(tree.classes.has("jj2-manga-light"));
  assert(firstTree.classes.has("jj2-manga-dark"), "replaced trees stop receiving updates");

  settings.set(purple, true);
  refresh.get(purple)();
  assert.equal(root.dataset.jj2MangaPalette, "purple");
  assert.equal(tree.dataset.jj2MangaPalette, "purple");

  access = false;
  hooks.get("legacyHubMangaSheetsChanged")();
  assert.equal(root.classes.size, 0);
  assert.equal(tree.classes.size, 0);

  const unblockClose = Promise.withResolvers();
  t.mock.method(ApplicationBoundary.prototype, "close", async function() {
    await unblockClose.promise;
    this.closed = true;
    return this;
  });
  const closing = app.close();
  try {
    app._onRender(await app._prepareContext({}), {});
  } finally {
    unblockClose.resolve();
    await closing;
  }
  assert.equal(app.mapView.mounted, false);
  access = true;
  hooks.get("legacyHubMangaSheetsChanged")();
  assert.equal(root.classes.size, 0, "closed roots stop receiving updates");
  assert.equal(tree.classes.size, 0, "closed trees stop receiving updates");
});
