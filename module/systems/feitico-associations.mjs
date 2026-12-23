import Ruleset from "./ruleset.mjs";

const SCOPE = "jujutsu-system";
const link = item => item.flags?.[SCOPE]?.feitico ?? item.getFlag?.(SCOPE, "feitico") ?? {};
const isHeading = item => item.type === "spell" && link(item).slot === "inata";
const isChild = item => item.type === "spell" && link(item).parent === "inata";

function requiredLevel(heading) {
  const reqs = link(heading).requirements ?? [];
  return Math.max(0, ...reqs.map(r => r.level ?? 1)) || undefined;
}

/** Carry the current level through either order of detachment, including a heading becoming a technique. */
function preserveLevels(actor, assignments) {
  const removed = assignments.find(a => isHeading(a.item) && a.slot !== "inata")?.item;
  const heading = removed ?? actor.items.find(isHeading);
  if (!heading) return assignments;
  const reversalLevel = requiredLevel(heading);
  const next = assignments.map(assignment =>
    (isChild(assignment.item) && assignment.parent !== "inata")
      || (assignment.item === removed && assignment.parent === "inata")
      ? { ...assignment, reversalLevel } : assignment);
  if (removed && !next.some(a => a.slot === "inata") && !actor.items.some(i => i !== removed && isHeading(i))) {
    const handled = new Set(next.map(a => a.item.id));
    for (const item of actor.items) {
      if (isChild(item) && !handled.has(item.id)) next.push({ item, parent: "inata", reversalLevel });
    }
  }
  return next;
}

export function survivingReversals(actor, removed) {
  if (!removed.size) return [];
  const heading = actor.items.find(item => removed.has(item.id) && isHeading(item));
  if (!heading || actor.items.some(item => !removed.has(item.id) && isHeading(item))) return [];
  const reversalLevel = requiredLevel(heading);
  return actor.items.filter(item => !removed.has(item.id) && isChild(item)
    && link(item).reversalLevel !== reversalLevel)
    .map(item => ({ item, parent: "inata", reversalLevel }));
}

/** Save requirements on survivors before Foundry removes their parent outside the spell tab. */
export async function preserveReversalRequirements(documents, { parent: actor, dryRun }) {
  if (!["character", "npc"].includes(actor?.type) || !Ruleset.isV2() || !documents.some(isHeading)) return;
  const survivors = survivingReversals(actor, new Set(documents.map(item => item.id)));
  if (!survivors.length) return;
  // Foundry also uses dryRun for batched operations. Never persist child edits in a preview.
  if (dryRun) throw new Error("Desvincule a manifestação de Reversão antes de excluí-la em lote.");
  await updateFeiticoAssociations(actor, survivors);
}

/** Change an unpersisted spell's association without discarding its requirements or other metadata. */
export function setFeiticoAssociation(data, { slot, parent } = {}) {
  const flags = (data.flags ??= {})[SCOPE] ??= {};
  const association = flags.feitico ??= {};
  if (Ruleset.isV2() && (association.slot === "inata" || association.parent === "inata")
    && slot !== "inata" && parent !== "inata") association.reversal = true;
  delete association.slot;
  delete association.parent;
  if (slot !== undefined) association.slot = slot;
  if (parent !== undefined) association.parent = parent;
  return data;
}

function associationUpdate({ item, slot, parent, method, reversal, reversalLevel }) {
  const update = { _id: item.id };
  for (const [key, value] of Object.entries({ slot, parent, reversal, reversalLevel })) {
    const path = `flags.${SCOPE}.feitico`;
    if (value !== undefined) update[`${path}.${key}`] = value;
    else if (item.getFlag(SCOPE, `feitico.${key}`) !== undefined) update[`${path}.-=${key}`] = null;
  }
  if (method !== undefined) update["system.method"] = method;
  return update;
}

function matchesAssignment({ item, slot, parent, method, reversal, reversalLevel }) {
  return item.getFlag(SCOPE, "feitico.slot") === slot
    && item.getFlag(SCOPE, "feitico.parent") === parent
    && item.getFlag(SCOPE, "feitico.reversal") === reversal
    && item.getFlag(SCOPE, "feitico.reversalLevel") === reversalLevel
    && (method === undefined || item.system.method === method);
}

/** Update actor spell associations together, restoring them if the operation is rejected or partially applied. */
export async function updateFeiticoAssociations(actor, assignments) {
  if (!assignments.length) return;
  const v2 = Ruleset.isV2();
  if (v2) assignments = preserveLevels(actor, assignments);
  const previous = assignments.map(({ item, method }) => ({
    item,
    slot: item.getFlag(SCOPE, "feitico.slot"),
    parent: item.getFlag(SCOPE, "feitico.parent"),
    reversal: item.getFlag(SCOPE, "feitico.reversal"),
    reversalLevel: item.getFlag(SCOPE, "feitico.reversalLevel"),
    ...(method !== undefined ? { method: item.system.method } : {})
  }));
  // Keep the identity of removed reversals, including items displaced by installing a new template.
  const next = assignments.map((assignment, index) => {
    const old = previous[index];
    const unbinding = v2 && (old.slot === "inata" || old.parent === "inata")
      && assignment.slot !== "inata" && assignment.parent !== "inata";
    return { reversal: unbinding ? true : old.reversal, reversalLevel: old.reversalLevel, ...assignment };
  });
  try {
    await actor.updateEmbeddedDocuments("Item", next.map(associationUpdate));
    // Foundry omits unchanged documents from the response; inspect persisted associations instead.
    if (!next.every(matchesAssignment)) throw new Error("A atribuição do Feitiço foi cancelada.");
  } catch (error) {
    try {
      await actor.updateEmbeddedDocuments("Item", previous.map(associationUpdate));
      if (!previous.every(matchesAssignment)) throw new Error("A restauração dos vínculos foi cancelada.");
    } catch (restoreError) {
      throw new AggregateError([error, restoreError], "Não foi possível restaurar todos os vínculos do Feitiço.");
    }
    throw error;
  }
}
