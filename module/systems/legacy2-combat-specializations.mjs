import { COMBAT_CATEGORY, COMBAT_PATHS, COMBAT_SPECIALIZATIONS, combatSpecializationTreeMetadata } from "./legacy2-combat-specialization-data.mjs";
import { CREATION_CATEGORY, CREATION_PATHS, CREATION_SPECIALIZATIONS } from "./legacy2-creation-specialization-data.mjs";
import { invalidarGrafo } from "./especializacoes-2.mjs";

const NS = "jujutsu-system", PACK = "jujutsu-compendium.geral-2-0";
const ROOT = { _id: "1roC0BlA1sepbPGH", name: "Habilidades de Especialização", color: "#af3c3c", sorting: "a", sort: 100000 };
const pending = new WeakMap();
const normalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const idOf = doc => typeof doc === "string" ? doc : doc?.id ?? doc?._id ?? null;
const parentOf = doc => idOf(doc.folder) ?? doc._source?.folder ?? null;
const matchesName = (doc, name) => normalize(doc.name) === normalize(name);
const specialization = doc => doc.flags?.[NS]?.especializacao;

/**
 * Add the author's new combat feats through Foundry's document API rather than
 * replacing the live LevelDB. Only the active GM of a 2.0 world may import.
 * In-flight calls for the same pack share one promise.
 */
export function updateCombatSpecializations(world = game) {
  return updateSpecializationGroup(world, { category: COMBAT_CATEGORY, paths: COMBAT_PATHS,
    feats: COMBAT_SPECIALIZATIONS, adjustMetadata: combatSpecializationTreeMetadata });
}

/** Install Criação after or independently of Combate, using the same pack lock queue. */
export function updateCreationSpecializations(world = game) {
  return updateSpecializationGroup(world, { category: CREATION_CATEGORY, paths: CREATION_PATHS, feats: CREATION_SPECIALIZATIONS,
    effectRepair: creationEffectRepair });
}

// Repair only an exact, previously installed effect that still has the old schema.
// Existing custom effects (or a deliberate removal of the effect) are preserved.
function creationEffectRepair(target, source) {
  if (idOf(target) !== source._id || !source.effects?.length) return null;
  const expected = source.effects[0], change = expected.system.changes[0];
  const effect = Array.from(target.effects ?? []).find(e => idOf(e) === expected._id);
  if (!effect?.update || (effect.system?.changes?.length ?? 0) > 0) return null;
  const old = Array.from(effect.changes ?? []);
  if (old.length && !(old.length === 1 && old[0].key === change.key && old[0].mode === 2 && Number(old[0].value) === 5)) return null;
  return { effect, patch: { "system.changes": structuredClone(expected.system.changes) } };
}

function updateSpecializationGroup(world, group) {
  if (world.settings?.get(NS, "rulesetVersion") !== "2.0" || !world.user?.isGM
    || (world.users?.activeGM && world.users.activeGM.id !== world.user.id)) return Promise.resolve(null);
  const pack = world.packs?.get(PACK);
  if (!pack) return Promise.resolve(null);
  let jobs = pending.get(pack);
  if (!jobs) pending.set(pack, jobs = new Map());
  const key = group.category.name;
  if (jobs.has(key)) return jobs.get(key);
  const previous = Array.from(jobs.values()).at(-1) ?? Promise.resolve();
  const task = previous.catch(() => {}).then(() => updatePack(pack, group)).finally(() => {
    jobs.delete(key);
    if (!jobs.size && pending.get(pack) === jobs) pending.delete(pack);
  });
  jobs.set(key, task);
  return task;
}

async function updatePack(pack, { category: categoryDefinition, paths: pathDefinitions, feats, adjustMetadata = specialization, effectRepair }) {
  const docs = Array.from(await pack.getDocuments());
  const folders = Array.from(pack.folders?.values?.() ?? pack.folders ?? []);
  const locked = pack.locked;
  let unlockAttempted = false, changed = false;
  const unlock = async () => {
    if (!locked || unlockAttempted) return;
    unlockAttempted = true;
    await pack.configure({ locked: false });
  };
  const context = { pack: pack.collection, keepId: true, renderSheet: false };

  // Resolve by name AND parent; unrelated same-named folders are not moved.
  function findFolder(name, parent) {
    const matches = folders.filter(folder => parentOf(folder) === parent && matchesName(folder, name));
    if (matches.length > 1) throw Error(`Pastas duplicadas de especialização: ${name}.`);
    return matches[0];
  }

  async function ensureFolder(definition, parent = null) {
    const { name, _id, description = "", sorting = "m", sort = 0, color = null, aliases = [] } = definition;
    const existing = findFolder(name, parent);
    if (existing) {
      // Populate the discipline intro on initial creation, not after a later
      // manual edit (including clearing the description).
      if (description && !existing.description && !docs.some(doc => parentOf(doc) === idOf(existing))) {
        await unlock();
        changed = true;
        await existing.update({ description });
      }
      return existing;
    }

    // The empty third combat path was previously called "Perito em Ferramentas".
    // Reuse it only if empty; otherwise preserve the author's old content.
    for (const alias of aliases) {
      const old = findFolder(alias, parent);
      if (!old) continue;
      const id = idOf(old), occupied = folders.some(folder => parentOf(folder) === id)
        || docs.some(doc => parentOf(doc) === id || (specialization(doc)?.categoria === categoryDefinition.name
          && [specialization(doc)?.caminho, ...(specialization(doc)?.caminhosAdicionais ?? [])].some(path => normalize(path) === normalize(alias))));
      if (occupied) continue;
      await unlock();
      changed = true;
      await old.update({ name, ...(description && !old.description ? { description } : {}) });
      return old;
    }

    const data = { name, type: "Item", folder: parent, description, sorting, sort, color };
    // If the preferred ID is already used by an unrelated/occupied folder, let
    // Foundry assign a fresh ID rather than replacing it.
    if (_id && !folders.some(folder => idOf(folder) === _id)) data._id = _id;
    await unlock();
    changed = true;
    const folder = await Folder.implementation.create(data, context);
    if (!folder) throw Error(`Não foi possível criar a pasta ${name}.`);
    folders.push(folder);
    return folder;
  }

  function findFeat(source) {
    const identifier = normalize(source.system?.identifier);
    const esp = specialization(source);
    const found = docs.filter(doc => doc.type === "feat" && (matchesName(doc, source.name)
      || (identifier && normalize(doc.system?.identifier) === identifier)
      || (idOf(doc) === source._id && specialization(doc)?.categoria === esp.categoria
        && specialization(doc)?.caminho === esp.caminho)));
    if (found.length > 1) throw Error(`Habilidades duplicadas no compêndio: ${source.name}.`);
    // Never overwrite a different document which happens to have the same ID.
    if (!found.length && docs.some(doc => idOf(doc) === source._id)) throw Error(`ID de habilidade já utilizado: ${source._id}.`);
    return found[0];
  }

  try {
    // Reject ambiguous item identities before any write.
    const existing = feats.map(source => findFeat(source));
    const unique = existing.filter(Boolean);
    if (new Set(unique).size !== unique.length) throw Error("Uma habilidade existente corresponde a mais de um cadastro.");
    for (const [i, target] of existing.entries()) {
      if (!target) continue;
      const own = specialization(target) ?? {}, esp = specialization(feats[i]);
      if ((own.categoria && own.categoria !== esp.categoria) || (own.caminho && own.caminho !== esp.caminho)) {
        throw Error(`A habilidade ${target.name} já pertence a outro caminho da árvore.`);
      }
    }
    const root = await ensureFolder(ROOT);
    const category = await ensureFolder(categoryDefinition, idOf(root));
    const paths = new Map();
    for (const path of pathDefinitions) paths.set(path.name, await ensureFolder(path, idOf(category)));

    // Persist the obsolete shared-path removal without deleting Acerto Preciso,
    // changing its text, or altering a character's existing specialization.
    for (const doc of docs) {
      const own = specialization(doc), esp = adjustMetadata(doc);
      if (own === esp) continue;
      const patch = { [`flags.${NS}.especializacao.caminhosAdicionais`]: esp.caminhosAdicionais };
      if (own.caminho !== esp.caminho) patch[`flags.${NS}.especializacao.caminho`] = esp.caminho;
      await unlock();
      changed = true;
      await doc.update(patch);
    }

    for (let i = 0; i < feats.length; i++) {
      const source = feats[i], target = existing[i], esp = specialization(source);
      if (target) {
        // For an item entered manually by the author, attach only missing tree
        // metadata; all artwork, description, mechanics and other flags remain.
        const own = specialization(target) ?? {};
        const patch = {};
        for (const [key, value] of Object.entries(esp)) if (own[key] === undefined || own[key] === null) {
          patch[`flags.${NS}.especializacao.${key}`] = structuredClone(value);
        }
        if (Object.keys(patch).length) {
          await unlock();
          changed = true;
          await target.update(patch);
        }
        const repair = effectRepair?.(target, source);
        if (repair) {
          await unlock();
          changed = true;
          await repair.effect.update(repair.patch);
        }
        continue;
      }
      const data = structuredClone(source);
      delete data._key;
      data.folder = idOf(paths.get(esp.caminho));
      await unlock();
      changed = true;
      const added = await pack.documentClass.create(data, context);
      if (!added) throw Error(`Não foi possível criar a habilidade ${source.name}.`);
      docs.push(added);
    }
    return docs;
  } finally {
    try {
      if (unlockAttempted) await pack.configure({ locked: true });
    } finally {
      if (changed) invalidarGrafo();
    }
  }
}
