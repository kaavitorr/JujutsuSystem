import Ruleset from "./ruleset.mjs";
import { contextoEnergiaReversa, energiaReversaDisponivel, usoReversaNoCombate } from "../applications/actor/jj/energia-reversa.mjs";
import { withActorWriteLock } from "./legacy2-actor-write-lock.mjs";
import { CUSTOM_RESOURCE_PATH as CUSTOM } from "./legacy2-activation-costs.mjs";
export { planCustomResource } from "./legacy2-activation-costs.mjs";

const PER = "system.legacy2.reverseEnergy.value";
const TURN = "flags.jujutsu-system.energiaReversaRodada";
const ENERGY = ["generated", "total"];

/** Include a summoner's debit in the same operation as the user's activation. */
export function addPayerUpdates(batch, actor, {payer, updates}) {
  if (payer === actor) return Object.assign(batch.actor, updates);
  if (!Object.keys(updates).length) return;
  batch.operations ??= [];
  batch.operations.push(payer.parent ? {
    action: "update", documentName: "ActorDelta", parent: payer.parent,
    updates: [{ ...updates, _id: payer.parent.delta.id }], isEnergySystem: true
  } : {
    action: "update", documentName: "Actor", updates: [{ ...updates, _id: payer.id }], isEnergySystem: true
  });
}

// A linked activation starts its own calculation at the original balance.
// Combine the two debits before Foundry expands the field names and overwrites one.
const remainingPER = patch => patch[PER] ?? patch.system?.legacy2?.reverseEnergy?.value;
export function mergeLinkedCosts(actor, patch, linked) {
  const first = remainingPER(patch), second = remainingPER(linked);
  foundry.utils.mergeObject(patch, linked);
  if (first == null || second == null || !Ruleset.isV2()) return;
  const remaining = first + second - contextoEnergiaReversa(actor).value;
  if (patch.system?.legacy2?.reverseEnergy) {
    delete patch[PER];
    patch.system.legacy2.reverseEnergy.value = remaining;
  } else patch[PER] = remaining;
}

/** The native attribute target already resolved its formula. Count only the final debit. */
export function trackReverseConsumption(actor, patch) {
  const remaining = remainingPER(patch);
  if (remaining == null || !Ruleset.isV2()) return;
  const context = contextoEnergiaReversa(actor);
  const cost = context.value - remaining;
  if (!Number.isInteger(cost) || remaining < 0) throw new Error("Confira o custo e o saldo de Energia Reversa.");
  if (cost <= 0) return;
  if (!energiaReversaDisponivel(actor)) throw new Error("É necessário despertar a Energia Reversa.");
  if (!context.emCombate) return;
  if (cost > context.restanteRodada)
    throw new Error(`Restam ${context.restanteRodada} de ${context.maximoRodada} PER até o início do seu turno.`);
  const { pontos, turnKey } = usoReversaNoCombate(actor);
  patch[TURN] = { combatId: game.combat.id, rodada: game.combat.round, pontos: pontos + cost, turnKey: turnKey ?? null };
  return { combatId: game.combat.id, rodada: game.combat.round, turnKey: turnKey ?? null, cost };
}

/** A refund from an old chat card must never reopen another turn's allowance. */
export function refundReverseAllowance(actor, patch, receipt) {
  if (!(PER in patch) || !Ruleset.isV2()) return;
  const { max } = contextoEnergiaReversa(actor);
  patch[PER] = Math.max(0, Math.min(max, patch[PER]));
  if (!receipt || !game.combat?.started || receipt.combatId !== game.combat.id) return;
  const { pontos, turnKey } = usoReversaNoCombate(actor);
  // A reaction before the first turn has no turn key, even across global rounds.
  // Refilling the pool independently does not cancel the allowance refund.
  if ((receipt.turnKey ?? null) !== (turnKey ?? null)) return;
  if (Number.isSafeInteger(receipt.cost) && receipt.cost > 0 && pontos > 0)
    patch[TURN + ".pontos"] = Math.max(0, pontos - receipt.cost);
}

/** Always serialize 2.0 actions, even if the technique has no other costs. */
export function withResourceLock(activity, payer, run) {
  const actor = activity.actor ?? activity.item?.actor;
  const custom = !!activity.flags?.["jujutsu-system"]?.resourceCost?.id;
  if (!Ruleset.isV2() && !custom) return run();
  const owners = [actor];
  if (payer && actor !== payer && (!actor?.uuid || actor.uuid !== payer.uuid)) owners.push(payer);
  // Match the ordering used by external healing on every client, regardless of locale.
  owners.sort((a, b) => a.uuid < b.uuid ? -1 : a.uuid > b.uuid ? 1 : 0);
  const next = i => i === owners.length ? run() : withActorWriteLock(owners[i], "cura", () => next(i + 1));
  return next(0);
}

// Native numeric deltas cover the actor's own fields, but not a custom-resource
// array or another actor in the same batch. Keep only the charged amounts.
export function usageReceipt(actor, { payer, updates }, config, consumed) {
  if (consumed.actor) {
    consumed.actor = consumed.actor.filter(d => d.keyPath !== CUSTOM && !d.keyPath.startsWith(TURN + "."));
    const per = consumed.actor.find(d => d.keyPath === PER);
    if (per && Ruleset.isV2()) per.delta += actor.system.legacy2.reverseEnergy.value - contextoEnergiaReversa(actor).value;
    if (!consumed.actor.length) delete consumed.actor;
  }
  const receipt = {};
  if (updates[CUSTOM]) {
    const current = payer.getFlag("jujutsu-system", "customResources");
    const resource = updates[CUSTOM].find((entry, i) => entry.current !== current[i].current);
    if (resource) receipt.custom = { id: resource.id, amount: current.find(r => r.id === resource.id).current - resource.current };
  }
  if (payer !== actor && Object.keys(updates).length) {
    if (!payer.uuid) throw new Error("Não foi possível identificar o pagador da invocação.");
    receipt.payer = payer.uuid;
    for (const pool of ENERGY) {
      const value = updates["system.energy." + pool];
      if (value != null) receipt[pool] = payer.system.energy[pool] - value;
    }
  }
  // An empty, non-null delta object marks a custom-only or summon-only payment.
  if (receipt.custom || receipt.payer) consumed.actor ??= [];
  if (foundry.utils.isEmpty(consumed) || (!Ruleset.isV2() && !receipt.custom)) return;
  // Keep the immutable quote separate from the current turn's PER allowance.
  // A later click must not silently use a different payer, target or cost.
  const native = (consumed.actor ?? []).map(({ keyPath, delta }) => ["actor", keyPath, delta]);
  for (const [id, deltas] of Object.entries(consumed.item ?? {})) {
    for (const { keyPath, delta } of deltas) native.push([id, keyPath, delta]);
  }
  for (const item of consumed.deleted ?? []) native.push([item._id, "deleted"]);
  const { legacy2, consume, jj2SheetAttack, jjOwnedActivity } = config;
  return { ...receipt, native: native.sort(), legacy2, consume, jj2SheetAttack, jjOwnedActivity };
}

export function sameUsageCost(original, receipt) {
  return !!receipt && receipt.payer === original.payer && receipt.custom?.id === original.custom?.id
    && receipt.custom?.amount === original.custom?.amount && ENERGY.every(pool => receipt[pool] === original[pool])
    && equal(original.native, receipt.native);
}

export function refundPayer(actor, receipt) {
  if (!receipt?.payer || receipt.payer === actor.uuid) return actor;
  let payer;
  try { payer = fromUuidSync(receipt.payer); } catch { /* Removed actor. */ }
  if (payer?.uuid !== receipt.payer || !payer?.system?.energy || payer.isOwner === false) {
    ui.notifications.warn("O pagador original não está disponível para o estorno.");
    return null;
  }
  return payer;
}

export function refundPayerPlan(payer, receipt) {
  const updates = {};
  const custom = receipt?.custom;
  if (custom) {
    const resources = payer.getFlag("jujutsu-system", "customResources") ?? [];
    const resource = resources.find(r => r.id === custom.id);
    if (!resource || !(custom.amount > 0) || !Number.isFinite(custom.amount))
      throw new Error("O recurso original não está disponível para o estorno.");
    const current = Math.min(resource.max ?? Infinity, Number(resource.current) + custom.amount);
    if (!Number.isFinite(current)) throw new Error("Confira o saldo do recurso personalizado.");
    updates[CUSTOM] = resources.map(r => r === resource ? { ...r, current } : r);
  }
  if (receipt?.payer) for (const pool of ENERGY) {
    const amount = receipt[pool];
    if (amount == null) continue;
    const current = payer.system.energy[pool];
    if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(current))
      throw new Error("Confira o saldo de energia do pagador.");
    updates["system.energy." + pool] = current + amount;
  }
  return { payer, updates };
}

function readField(document, path) {
  if (path.startsWith("system.activities.")) {
    const [, , id, ...parts] = path.split(".");
    return foundry.utils.getProperty(document.system.activities.get(id) ?? {}, parts.join("."));
  }
  return foundry.utils.getProperty(document, path);
}

const equal = (a, b) => a === b || (Array.isArray(a) && JSON.stringify(a) === JSON.stringify(b));

/** Build all reversals from the current balances while holding the payment locks. */
export function prepareUsageRefund(actor, consumed, reverseReceipt, plan) {
  const reverse = (document, changes) => {
    const patch = {};
    for (const { keyPath, delta } of changes) {
      const value = document && readField(document, keyPath) - delta;
      if (!Number.isFinite(value)) throw new Error("Um recurso do recibo não está mais disponível para o estorno.");
      patch[keyPath] = value;
    }
    return patch;
  };
  const updates = {
    activity: {}, actor: reverse(actor, consumed.actor ?? []),
    create: consumed.deleted ?? [], delete: consumed.created ?? [], item: []
  };
  const actions = "system.legacy2.actions.value";
  if (actions in updates.actor) updates.actor[actions] = Math.min(actor.system.legacy2.actions.max ?? Infinity, updates.actor[actions]);
  refundReverseAllowance(actor, updates.actor, reverseReceipt);
  for (const [_id, changes] of Object.entries(consumed.item ?? {})) {
    const item = actor.items.get(_id);
    if (!item && updates.create.some(i => i._id === _id)) continue;
    if (changes.length) updates.item.push({ _id, ...reverse(item, changes) });
  }
  addPayerUpdates(updates, actor, plan);
  return updates;
}

// Foundry can filter an individual document before writing a batch. Compare
// the touched fields, not just the returned array or the number of requests.
function usageSnapshot(actor, batch, plan) {
  const fields = [];
  const capture = (document, patch, itemId) => {
    for (const [path, after] of Object.entries(foundry.utils.flattenObject(patch))) {
      if (path === "_id") continue;
      const before = readField(document, path);
      if (equal(before, after)) continue;
      fields.push({ document, itemId, path, before: foundry.utils.deepClone(before), after });
    }
  };
  capture(actor, batch.actor);
  if (plan.payer !== actor) capture(plan.payer, plan.updates);
  for (const { _id, ...patch } of batch.item) {
    if (!batch.delete?.includes(_id)) capture(actor.items.get(_id), patch, _id);
  }
  const created = batch.create?.map(i => i._id) ?? [];
  const deleted = batch.delete?.map(id => actor.items.get(id).toObject()) ?? [];
  const matches = (field, expected) => {
    const doc = field.itemId ? actor.items.get(field.itemId) : field.document;
    return doc && equal(readField(doc, field.path), expected);
  };

  return {
    complete: () => fields.every(field => matches(field, field.after))
      && created.every(id => actor.items.has(id)) && deleted.every(i => !actor.items.has(i._id)),
    async restore() {
      const undo = { actor: {}, item: [], create: deleted.filter(i => !actor.items.has(i._id)),
        delete: created.filter(id => actor.items.has(id)) };
      const payer = {}, items = new Map();
      for (const field of fields) {
        // Don't overwrite unrelated changes made by another operation.
        if (!matches(field, field.after)) continue;
        const { itemId, document, path, before } = field;
        if (itemId && !items.has(itemId)) items.set(itemId, { _id: itemId });
        const patch = itemId ? items.get(itemId) : document === actor ? undo.actor : payer;
        if (before === undefined) patch[path.replace(/([^.]+)$/, "-=$1")] = null;
        else patch[path] = before;
      }
      undo.item = [...items.values()];
      addPayerUpdates(undo, actor, { payer: plan.payer, updates: payer });
      if (undo.operations?.length || Object.keys(undo.actor).length || undo.item.length || undo.create.length || undo.delete.length)
        await actor.performBulkUpdate(undo, { isEnergySystem: true });
      return fields.every(field => matches(field, field.before))
        && created.every(id => !actor.items.has(id)) && deleted.every(i => actor.items.has(i._id));
    }
  };
}

/** Commit a chat transition while both actors remain locked. */
export async function commitUsageBatch(actor, batch, plan, confirm) {
  const snapshot = usageSnapshot(actor, batch, plan);
  try {
    await actor.performBulkUpdate(batch, Ruleset.isV2() ? { isEnergySystem: true } : {});
    if (!snapshot.complete()) throw new Error("A ficha não confirmou todas as alterações de recursos.");
    await confirm();
    return true;
  } catch (error) {
    const restored = await snapshot.restore().catch(() => false);
    ui.notifications.warn(restored ? error.message
      : "Gravação parcial. Confira o saldo e os itens das fichas com o Narrador antes de tentar novamente.");
    return false;
  }
}
