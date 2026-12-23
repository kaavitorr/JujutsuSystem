import Ruleset from "./ruleset.mjs";
import { origemMaldicao, reversaDespertada, tem } from "./especializacoes-2.mjs";
import { withActorWriteLock } from "./legacy2-actor-write-lock.mjs";
import { survivingReversals } from "./feitico-associations.mjs";

const NS = "jujutsu-system";
const SPECIALIZATION = "Reversão de Feitiço";
const MAX_COUNT = 3, MAX_PA = 25;
const batchChecks = new WeakMap();

function association(item) {
  return item.flags?.[NS]?.feitico ?? item.getFlag?.(NS, "feitico") ?? {};
}

function linkedReversal(item) {
  if (item?.type !== "spell") return false;
  const { slot, parent } = association(item);
  return slot === "inata" || parent === "inata";
}

/** Unbound copies remain reversals, but do not occupy any of the three active slots. */
export function isReversal(item) {
  return item?.type === "spell" && (linkedReversal(item) || association(item).reversal === true
    || item.system?.method === "reversal");
}

const UNBOUND = "Vincule esta técnica ao espaço de Reversão de Feitiço para usá-la.";

function knows(actor, name) {
  return tem(actor, name) || (actor.type === "npc" && actor.items?.some(i => i.type === "feat"
    && (i.flags?.[NS]?.especializacao?.chave ?? i.name) === name));
}

/** Book 2.0, p. 79. Using reverse energy is a choice, with no additional PER cost specified. */
export function canReverseOffensively(activity) {
  const actor = activity?.item?.actor;
  return !!actor && Ruleset.isV2() && ["character", "npc"].includes(actor.type)
    && activity.type !== "heal" && !!activity.damage?.parts?.length
    && !origemMaldicao(actor) && reversaDespertada(actor) && knows(actor, "Reversão Ofensiva");
}

/** A damage card can be applied to a different group of tokens after the roll. */
export function damageForReversalTarget(actor, damages) {
  if (!damages?.some(d => d.jj2ReversaoOfensiva) || Ruleset.isEspirito(actor)
    || (Ruleset.isV2() && origemMaldicao(actor))) return damages;
  return damages.filter(d => !d.jj2ReversaoOfensiva);
}

function accessIssue(actor) {
  if (origemMaldicao(actor)) return "A origem Maldição não permite usar Reversão de Feitiço.";
  if (!reversaDespertada(actor)) return "Desperte a Energia Reversa e aprenda Reversão de Feitiço.";
  if (knows(actor, SPECIALIZATION)) return null;
  if (actor.type === "npc") return "Adicione a habilidade Reversão de Feitiço à ficha.";
  return "Aprenda Reversão de Feitiço na árvore de Energia Reversa.";
}

/** Match activation rounding on each pool, before discounts and optional combat spending. */
function baseCost(activity, actor) {
  let cost = 0;
  for (const target of activity.consumption?.targets ?? []) {
    if (!["energy.generated", "energy.total"].includes(target.target)) continue;
    let value = Number(target.value ?? 0);
    if (!Number.isFinite(value)) {
      try {
        const roll = target.resolveCost?.({ evaluate: false })
          ?? new CONFIG.Dice.BasicRoll(target.value, actor.getRollData());
        if (!roll.isDeterministic) return NaN;
        value = roll.evaluateSync().total;
      } catch { return NaN; }
    }
    cost += Math.max(0, Math.ceil(value));
  }
  return cost;
}

/** Book 2.0, p. 80. Alternative activities belong to the same technique, not separate purchases. */
export function reversalStatus(actor, spells = actor.items) {
  if (!["character", "npc"].includes(actor?.type) || !Ruleset.isV2()) return null;
  let count = 0, total = 0;
  for (const item of spells) {
    if (!linkedReversal(item)) continue;
    const activities = item.system?.activities ?? {};
    const list = typeof activities.values === "function" ? Array.from(activities.values()) : Object.values(activities);
    // The manifestation is a heading until it has actions of its own.
    if (association(item).parent !== "inata" && !list.length) continue;
    count++;
    total += Math.max(0, ...list.map(activity => baseCost(activity, actor)));
  }
  const issue = accessIssue(actor)
    ?? (count > MAX_COUNT ? `É possível ter até ${MAX_COUNT} técnicas de Reversão de Feitiço.` : null)
    ?? (!Number.isFinite(total) ? "Defina um custo de PA que possa ser calculado sem rolar dados." : null)
    ?? (total > MAX_PA ? `As reversões somam ${total} PA. O limite compartilhado é de ${MAX_PA} PA.` : null);
  return { count, maxCount: MAX_COUNT, total: Number.isFinite(total) ? total : "?", maxPA: MAX_PA,
    issue, full: !!issue || count >= MAX_COUNT };
}

/** Shared by the spell tab and native shortcuts. NPCs use ND in place of character level. */
export function manifestationIssue(actor, item) {
  const { slot, parent, reversalLevel } = association(item);
  const heading = slot ? item : parent && actor.items.find(i => i.type === "spell" && association(i).slot === parent);
  const v2 = Ruleset.isV2();
  const reqs = heading ? association(heading).requirements : v2 && parent === "inata" && reversalLevel
    ? [{ level: reversalLevel }] : null;
  if (!reqs?.length) return null;
  const level = v2 ? Ruleset.nivel(actor) : actor.system.masteryLevel ?? 0;
  const unmet = reqs.filter(r => level < (r.level ?? 1));
  return unmet.length ? "requer " + unmet.map(r => `${v2 ? "Nível " : "Maestria Nv"}${r.level ?? 1}`).join(", ") : null;
}

/** An activation can outlive its original Item or Activity. Unsaved spells have no source to recheck. */
export function reversalSourceIssue(actor, item, activity) {
  if (!item?.id || !actor?.items?.get || !isReversal(item) || !Ruleset.isV2()) return null;
  const current = actor.items.get(item.id);
  if (!current) {
    if (!linkedReversal(item) || item.isEmbedded === false || item.isTemporary || item.temporary) return null;
    return "Esta técnica de Reversão de Feitiço não está mais na ficha.";
  }
  if (!linkedReversal(current)) return UNBOUND;
  if (activity?.id) {
    const actions = current.system?.activities;
    const exists = typeof actions?.has === "function" ? actions.has(activity.id) : Object.hasOwn(actions ?? {}, activity.id);
    if (!exists) return "Esta atividade de Reversão de Feitiço não está mais na técnica.";
  }
  return null;
}

export function reversalUseIssue(actor, item) {
  if (!actor || item?.type !== "spell" || !Ruleset.isV2()) return null;
  // Activities and chat cards may hold an earlier, cloned copy of the spell.
  const sourceIssue = reversalSourceIssue(actor, item);
  if (sourceIssue) return sourceIssue;
  const current = (item.id && actor.items?.get?.(item.id)) || item;
  if (!isReversal(current)) return null;
  if (!linkedReversal(current)) return UNBOUND;
  return reversalStatus(actor)?.issue ?? manifestationIssue(actor, current);
}

/** Validate the final set, including a whole imported template or a spell moved between slots. */
export function reversalCreationIssue(actor, incoming, replaced = []) {
  if (!Ruleset.isV2()) return null;
  if (incoming.some(i => isReversal(i) && !linkedReversal(i) && (association(i).slot || association(i).parent))) return UNBOUND;
  if (!incoming.some(linkedReversal)) return null;
  const current = actor.items.filter(item => linkedReversal(item) && !replaced.includes(item.id));
  const projected = [...current, ...incoming];
  if (projected.filter(item => item.type === "spell" && association(item).slot === "inata").length > 1) {
    return "A ficha já possui uma manifestação de Reversão de Feitiço.";
  }
  return reversalStatus(actor, projected)?.issue ?? null;
}

/** Allow existing over-budget sheets to lower costs incrementally and always allow unbinding. */
export function reversalEditIssue(documents, operation) {
  const { parent: actor, updates } = operation;
  if (batchChecks.has(operation)) return null;
  if (!["character", "npc"].includes(actor?.type) || !documents.some(i => i.type === "spell") || !Ruleset.isV2()) return null;
  const originals = [], projected = [];
  for (const [index, item] of documents.entries()) {
    if (item.type !== "spell") continue;
    const changes = updates[index];
    if (!changesReversal(item, changes)) continue;
    const next = item.clone(changes, { keepId: true });
    if (isReversal(item) && !isReversal(next)) return UNBOUND;
    originals.push(item);
    projected.push(next);
  }
  return projectedEditIssue(actor, originals, projected);
}

function projectedEditIssue(actor, originals, projected) {
  if (!projected.length) return null;
  if (!projected.some(linkedReversal)) return reversalCreationIssue(actor, projected);
  if (originals.every(linkedReversal)) {
    const before = reversalStatus(actor, originals);
    const after = reversalStatus(actor, projected);
    if (after.count <= before.count && (after.total === before.total
      || (after.total !== "?" && (before.total === "?" || after.total < before.total)))) return null;
  }
  return reversalCreationIssue(actor, projected, originals.map(i => i.id));
}

/** Only lock the native write. Sheet actions can perform additional embedded writes. */
async function serialize(actor, persist) {
  const result = await withActorWriteLock(actor, "reversoes", persist);
  return result === false ? [] : result;
}

/** Recheck the budget just before persistence, including concurrent clicks and native duplication. */
export function createReversals(actor, data, options, persist) {
  if (batchChecks.has(options)) return checkedBatchStep(options, persist);
  const create = async () => {
    const issue = reversalCreationIssue(actor, data, options.jj2ReplacedReversals);
    if (!issue) return persist();
    if (options.dryRun) throw new Error(issue);
    ui.notifications.warn(issue);
    return [];
  };
  return options.dryRun ? create() : serialize(actor, create);
}

/** Allow Foundry to normalize flattened changes and check the final costs inside _preUpdateOperation. */
export function updateReversals(updates, operation, persist) {
  const { parent: actor, dryRun } = operation;
  if (batchChecks.has(operation)) return checkedBatchStep(operation, persist);
  if (dryRun || !["character", "npc"].includes(actor?.type)) return persist();
  const relevant = updates.some(update => changesReversal(actor.items.get(update._id), update));
  return relevant && Ruleset.isV2() ? serialize(actor, persist) : persist();
}

function changesReversal(item, update) {
  if (item?.type !== "spell") return false;
  const keys = Object.keys(update);
  if (update.flags?.[NS]?.feitico || Object.hasOwn(update.flags?.[NS] ?? {}, "-=feitico")
    || keys.some(key => key.startsWith(`flags.${NS}.feitico`) || key === `flags.${NS}.-=feitico`)) return true;
  return isReversal(item) && (update.system?.activities || keys.some(key => key.startsWith("system.activities")));
}

/** Native batch steps are dry runs. Recheck the final set if hooks remove or change a step. */
export async function checkedBatchStep(operation, persist) {
  const result = await persist();
  batchChecks.get(operation)?.();
  return result;
}

export function isReversalBatch(operation) {
  return batchChecks.has(operation);
}

function deletedIds(actor, steps) {
  return new Set(steps.filter(op => op.action === "delete")
    .flatMap(op => op.deleteAll ? actor.items.map(i => i.id) : op.ids));
}

function validateBatch(actor, steps) {
  const removed = deletedIds(actor, steps);
  const edits = new Map(), added = [];
  for (const step of steps) {
    if (step.action === "create") added.push(...step.data.filter(isReversal));
    if (step.action !== "update") continue;
    for (const update of step.updates) {
      if (removed.has(update._id)) continue;
      const item = edits.get(update._id) ?? actor.items.get(update._id);
      if (!changesReversal(item, update)) continue;
      const next = item.clone(update, { keepId: true });
      if (isReversal(item) && !isReversal(next)) throw new Error(UNBOUND);
      edits.set(item.id, next);
    }
  }
  for (const { item, reversalLevel } of survivingReversals(actor, removed)) {
    if (!edits.has(item.id) || association(edits.get(item.id)).reversalLevel !== reversalLevel) {
      throw new Error("Não foi possível preservar o requisito de nível da Reversão.");
    }
  }
  const replaced = [...removed, ...edits.keys()];
  const issue = added.length
    ? reversalCreationIssue(actor, [...added, ...edits.values()], replaced)
    : projectedEditIssue(actor, replaced.map(id => actor.items.get(id)).filter(item => item?.type === "spell"), [...edits.values()]);
  if (issue) throw new Error(issue);
}

/** Keep the reservation until the real modifyBatch response, counting removals and additions together. */
export function performReversalBatch(actor, operations, persist) {
  if (!["character", "npc"].includes(actor.type) || !Ruleset.isV2()) return persist();
  const steps = operations.filter(op => op.documentName === "Item" && op.parent === actor);
  const touches = steps.some(op => op.data?.some(isReversal)
    || op.updates?.some(update => changesReversal(actor.items.get(update._id), update))
    || op.deleteAll || op.ids?.some(id => isReversal(actor.items.get(id))));
  if (!touches) return persist();
  return serialize(actor, async () => {
    const survivors = survivingReversals(actor, deletedIds(actor, steps));
    if (survivors.length) {
      const updates = survivors.map(({ item, reversalLevel }) => ({
        _id: item.id, [`flags.${NS}.feitico.${reversalLevel ? "" : "-="}reversalLevel`]: reversalLevel ?? null
      }));
      const step = { action: "update", documentName: "Item", parent: actor, updates };
      if (operations.every(o => o.dryRun)) step.dryRun = true;
      steps.push(step);
      operations.push(step);
    }
    const check = () => validateBatch(actor, steps);
    check();
    for (const step of steps) batchChecks.set(step, check);
    try { return await persist(); }
    finally { for (const step of steps) batchChecks.delete(step); }
  });
}
