import assert from "node:assert/strict";
import { test } from "node:test";
import { updateCombatSpecializations, updateCreationSpecializations } from "../module/systems/legacy2-combat-specializations.mjs";
import { CREATION_CATEGORY, CREATION_PATHS, CREATION_SPECIALIZATIONS } from "../module/systems/legacy2-creation-specialization-data.mjs";
import { COMBAT_CATEGORY, COMBAT_PATHS, COMBAT_SPECIALIZATIONS } from "../module/systems/legacy2-combat-specialization-data.mjs";
import { carregarGrafo } from "../module/systems/especializacoes-2.mjs";

const NS = "jujutsu-system", PACK = "jujutsu-compendium.geral-2-0";
const ROOT = "1roC0BlA1sepbPGH";
const specialization = item => item.flags?.[NS]?.especializacao;
const categoryId = COMBAT_CATEGORY._id;
const guerrilheiro = COMBAT_PATHS.find(path => path.name === "Guerrilheiro");
const armas = COMBAT_PATHS.find(path => path.name === "Mestre das Armas");

function apply(target, patch) {
  for (const [path, value] of Object.entries(patch)) {
    const fields = path.split("."), key = fields.pop();
    let data = target;
    for (const field of fields) data = data[field] ??= {};
    data[key] = structuredClone(value);
  }
}

function fixture({ version = "2.0", gm = true, active = true, empty = false, locked = true } = {}) {
  const calls = [], docs = [], folders = new Map();
  const folder = data => {
    const f = { ...data, id: data._id, type: "Item", async update(patch) {
      calls.push(["updateFolder", this.id, patch]);
      assert.equal(pack.locked, false);
      apply(this, patch);
      return this;
    } };
    folders.set(f.id, f);
    return f;
  };
  const feat = data => {
    const item = { ...structuredClone(data), id: data._id, uuid: `Compendium.${PACK}.Item.${data._id}`,
      async update(patch) {
        calls.push(["updateItem", this.id, patch]);
        assert.equal(pack.locked, false);
        apply(this, patch);
        return this;
      }
    };
    docs.push(item);
    return item;
  };
  const pack = { collection: PACK, folders, locked, getDocuments: async () => docs,
    async configure(options) { calls.push(["lock", options.locked]); this.locked = options.locked; },
    documentClass: { async create(data, options) {
      calls.push(["createItem", data._id, options]);
      assert.equal(pack.locked, false);
      assert.equal(options.pack, PACK);
      assert.equal(options.keepId, true);
      assert(folders.has(data.folder));
      return feat(data);
    } }
  };
  globalThis.Folder = { implementation: { async create(data, options) {
    assert.equal(pack.locked, false);
    assert.equal(options.pack, PACK);
    calls.push(["createFolder", data.name]);
    const id = data._id ?? `generated-${folders.size}`;
    assert(!folders.has(id));
    return folder({ ...data, _id: id });
  } } };
  if (!empty) {
    folder({ _id: ROOT, name: "Habilidades de Especialização", folder: null });
    folder({ _id: categoryId, name: COMBAT_CATEGORY.name, folder: ROOT });
    folder({ _id: guerrilheiro._id, name: guerrilheiro.name, folder: categoryId });
    folder({ _id: armas._id, name: "Perito em Ferramentas", folder: categoryId });
    folder({ _id: "jj2livfold000002", name: "Mestre de Fulgor", folder: categoryId });
    feat({ _id: "jj2livfeat000005", name: "Acerto Preciso", type: "feat", folder: "jj2livfold000002",
      flags: { [NS]: { especializacao: { categoria: COMBAT_CATEGORY.name, caminho: "Mestre de Fulgor",
        caminhosAdicionais: ["Guerrilheiro"], ordem: 1, requisitos: [] } } }, img: "acerto.webp",
      system: { identifier: "acerto-preciso" } });
  }
  const world = { packs: new Map([[PACK, pack]]), user: { id: "gm", isGM: gm },
    users: { activeGM: { id: active ? "gm" : "another" } },
    settings: { get: (scope, key) => key === "rulesetVersion" ? version : {} } };
  globalThis.game = world;
  return { calls, docs, folders, pack, world, feat, folder };
}

test("import removes only the obsolete Guerrilheiro link from Acerto Preciso and creates the 16 new feats", async () => {
  const f = fixture();
  const existing = f.docs[0];
  const previousFlags = structuredClone(existing.flags);
  previousFlags[NS].especializacao.caminhosAdicionais = [];
  await Promise.all([updateCombatSpecializations(f.world), updateCombatSpecializations(f.world)]);
  assert.equal(f.calls.filter(call => call[0] === "createItem").length, 16);
  assert.deepEqual(f.calls.filter(call => call[0] === "lock"), [["lock", false], ["lock", true]]);
  assert.equal(f.calls.filter(call => call[0] === "createFolder").length, 0);
  assert.equal(f.folders.get(armas._id).name, "Mestre das Armas");
  assert.equal(f.docs[0], existing);
  assert.deepEqual(existing.flags, previousFlags);
  const added = f.docs.slice(1);
  for (const item of added) {
    const path = COMBAT_PATHS.find(path => path.name === specialization(item).caminho);
    assert.equal(item.folder, path._id);
  }
  const graph = await carregarGrafo();
  const category = graph.categorias.find(category => category.nome === COMBAT_CATEGORY.name);
  const lane = category.caminhos.find(path => path.nome === "Guerrilheiro");
  assert.equal(lane.nos.length, 8);
  assert.equal(lane.nos[0].nome, "Enxurrada de Golpes");
  assert.equal(category.caminhos.find(path => path.nome === "Mestre de Fulgor").nos[0].nome, "Acerto Preciso");
  assert.equal(category.caminhos.find(path => path.nome === "Mestre das Armas").nos.length, 8);
  const prior = f.calls.length;
  added[0].system.description.value = "Edição manual posterior";
  added[0].name = "Nome editado";
  added[0].system.identifier = "novo-identificador";
  f.folders.get(guerrilheiro._id).description = "";
  await updateCombatSpecializations(f.world);
  assert.equal(f.calls.length, prior, "restarting must not modify existing folders, feats, or the lock");
  assert.equal(added[0].system.description.value, "Edição manual posterior");
  assert.equal(added[0].name, "Nome editado");
});

test("existing feats are attached to the graph without replacing manual artwork, text, activities, or flags", async () => {
  const f = fixture();
  const source = COMBAT_SPECIALIZATIONS[0];
  const item = f.feat({ _id: "authored-feat-id", name: source.name, type: "feat", folder: guerrilheiro._id,
    img: "custom.webp", system: { identifier: source.system.identifier, description: { value: "Custom" }, activities: { own: true } },
    effects: [{ _id: "custom-effect" }], flags: { other: { keep: true } } });
  await updateCombatSpecializations(f.world);
  assert.equal(f.calls.filter(call => call[0] === "createItem").length, 15);
  assert.deepEqual(specialization(item), specialization(source));
  assert.equal(item.img, "custom.webp");
  assert.equal(item.system.description.value, "Custom");
  assert.deepEqual(item.system.activities, { own: true });
  assert.deepEqual(item.effects, [{ _id: "custom-effect" }]);
  assert.deepEqual(item.flags.other, { keep: true });
});

test("an occupied old folder is not renamed, and similarly named folders outside the category are untouched", async () => {
  const f = fixture();
  f.feat({ _id: "old-feat", name: "Habilidade antiga", type: "feat", folder: armas._id, system: {} });
  f.folder({ _id: "outside", name: "Mestre das Armas", folder: null });
  await updateCombatSpecializations(f.world);
  assert.equal(f.folders.get(armas._id).name, "Perito em Ferramentas");
  const created = [...f.folders.values()].find(folder => folder.folder === categoryId && folder.name === "Mestre das Armas");
  assert(created);
  assert.notEqual(created.id, armas._id);
  assert(f.docs.filter(doc => specialization(doc)?.caminho === "Mestre das Armas").every(doc => doc.folder === created.id));
});

test("missing folders are created under the specialization root and an unlocked pack remains unlocked", async () => {
  const f = fixture({ empty: true, locked: false });
  await updateCombatSpecializations(f.world);
  assert.equal(f.calls.filter(call => call[0] === "createFolder").length, 4);
  assert.equal(f.calls.filter(call => call[0] === "lock").length, 0);
  assert.equal(f.folders.get(categoryId).folder, ROOT);
  assert.equal(f.folders.get(guerrilheiro._id).folder, categoryId);
  assert.equal(f.folders.get(armas._id).folder, categoryId);
  assert.equal(f.docs.length, 16);
  assert.equal(f.pack.locked, false);
});

test("only the active GM of a 2.0 world imports", async () => {
  for (const options of [{ gm: false }, { active: false }, { version: "1.0" }]) {
    const f = fixture(options);
    await updateCombatSpecializations(f.world);
    assert.deepEqual(f.calls, []);
  }
});

test("creation and combat installments share the pack lock, and creation is idempotent", async () => {
  const f = fixture();
  await Promise.all([updateCombatSpecializations(f.world),updateCreationSpecializations(f.world),updateCreationSpecializations(f.world)]);
  assert.equal(f.calls.filter(call=>call[0]==="createItem").length,26);
  assert.deepEqual(f.calls.filter(call=>call[0]==="lock"),[["lock",false],["lock",true],["lock",false],["lock",true]]);
  assert.equal(f.folders.get(CREATION_CATEGORY._id).folder,ROOT);
  for(const path of CREATION_PATHS){
    assert.equal(f.folders.get(path._id).folder,CREATION_CATEGORY._id);
    assert.equal(f.docs.filter(d=>d.folder===path._id).length,5);
  }
  const feat = f.docs.find(d=>d._id===CREATION_SPECIALIZATIONS[0]._id);
  feat.system.description.value="Edição local";
  const before=f.calls.length;
  await updateCreationSpecializations(f.world);
  assert.equal(f.calls.length,before);
  assert.equal(feat.system.description.value,"Edição local");
  assert(f.pack.locked);
});

test("an exact previously installed old soul effect is repaired to the native schema without replacing local edits", async () => {
  const f = fixture();
  const source = CREATION_SPECIALIZATIONS.find(item=>item.name==="Entendimento Profundo");
  const item = f.feat({...structuredClone(source),img:"custom.webp"});
  const effect = item.effects[0];
  const expected = structuredClone(effect.system.changes);
  effect.system = {};
  effect.changes = [{key:expected[0].key,mode:2,value:"5"}];
  effect.disabled = true;
  effect.update = async patch => { assert(!f.pack.locked); apply(effect,patch); };
  await updateCreationSpecializations(f.world);
  assert.deepEqual(effect.system.changes,expected);
  assert.equal(effect.disabled,true);
  assert.equal(item.img,"custom.webp");
  const before=f.calls.length;
  await updateCreationSpecializations(f.world);
  assert.equal(f.calls.length,before);
});

test("an existing name/identifier conflict in another tree path is detected before any write", async () => {
  const f = fixture();
  const source = COMBAT_SPECIALIZATIONS.at(-1);
  f.feat({ ...structuredClone(source), _id: "other-id", flags: { [NS]: {
    especializacao: { categoria: "Proezas Físicas", caminho: "Corpo de Guerreiro" }
  } } });
  await assert.rejects(updateCombatSpecializations(f.world), /já pertence a outro caminho/);
  assert.deepEqual(f.calls, []);
});

test("failed partial imports restore the original lock and can retry without duplicating items", async () => {
  const f = fixture();
  const create = f.pack.documentClass.create;
  let requests = 0;
  f.pack.documentClass.create = async (...args) => {
    if (++requests === 2) throw Error("test failure");
    return create(...args);
  };
  await assert.rejects(updateCombatSpecializations(f.world), /test failure/);
  assert.equal(f.pack.locked, true);
  f.pack.documentClass.create = create;
  await updateCombatSpecializations(f.world);
  assert.equal(f.docs.length, 17);
  assert.equal(f.pack.locked, true);
});
