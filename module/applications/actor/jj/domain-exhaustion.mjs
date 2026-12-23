import Ruleset from "../../../systems/ruleset.mjs";
import { reversaDespertada, tem } from "../../../systems/especializacoes-2.mjs";
import { COMPLETE, OPEN, DOMAIN_UPKEEP, domainAbilities, domainWorldDay, expansionStage } from "../../../systems/legacy2-domain.mjs";
import { withActorWriteLock } from "../../../systems/legacy2-actor-write-lock.mjs";
import { INHERENT_FEITICO_SLOT } from "../../../systems/feitico-inerente.mjs";

// Livro 2.0, pp. 80–81. O esgotamento não é a condição Exausto.
const NS = "jujutsu-system", FLAG = "dominio2", PATH = `flags.${NS}.${FLAG}`;
const COST = 15, ROUNDS = 5, SECONDS = 600, REVERSE = "Reverter Esgotamento";
const slots = new Set(["m1", "m2", "m3", "inata", INHERENT_FEITICO_SLOT.id]);
const displayed = new WeakMap();
const state = actor => actor?.getFlag?.(NS, FLAG) ?? actor?.flags?.[NS]?.[FLAG];
const available = actor => ["character", "npc"].includes(actor?.type) && Ruleset.isV2();
const clock = () => Number(game.time?.worldTime) || 0;
const roundTime = () => Number(globalThis.CONFIG?.time?.roundTime) || 6;
const expansion = (item, activity) => expansionStage(item, activity, { includeOpen: true });
const canWrite = actor => actor?.isOwner && !actor.limited;
const availablePER = ({ value = 0, max = 30 } = {}) => Math.min(value, max);

/** Use the longer elapsed time, never add the round count twice when Foundry advances both clocks. */
function remaining(data) {
  if (data?.ativo || !Number.isFinite(data?.fim)) return { rodadas: 0, minutos: 0 };
  const combat = game.combat;
  const rounds = combat?.started && data.combate && data.combate === combat.id
    ? (combat.round ?? 0) - data.rodada : 0;
  const elapsed = Math.max(0, clock() - data.fim, rounds * roundTime());
  return {
    rodadas: Math.max(0, ROUNDS - Math.floor(elapsed / roundTime())),
    minutos: Math.max(0, Math.ceil((SECONDS - elapsed) / 60))
  };
}

export function domainOnCooldown(actor) {
  const countdown = remaining(state(actor));
  if (!countdown.rodadas && !countdown.minutos) return false;
  displayed.set(actor, countdown);
  return true;
}

function hasDomain(actor) {
  const known = domainAbilities(actor);
  return [COMPLETE, OPEN, "Domínio Incompleto"].some(name => known.has(name))
    || Array.from(actor.items ?? []).some(item => item.type === "spell" && expansion(item));
}

export function contextoEsgotamento(actor) {
  if (!available(actor)) return null;
  const data = state(actor);
  const ativo = data?.ativo === true, { rodadas, minutos } = remaining(data);
  const esgotado = minutos > 0 || rodadas > 0;
  if (esgotado) displayed.set(actor, { rodadas, minutos });
  else displayed.delete(actor);
  const podeReverter = esgotado && canWrite(actor) && reversaDespertada(actor)
    && (tem(actor, REVERSE) || (actor.type === "npc" && domainAbilities(actor).has(REVERSE)));
  const saldo = availablePER(actor.system?.legacy2?.reverseEnergy);
  return {
    ativo, esgotado, rodadas, minutos, podeReverter, temSaldo: Number.isFinite(saldo) && saldo >= COST,
    podeRegistrar: !ativo && !esgotado && canWrite(actor) && hasDomain(actor)
  };
}

/** Do not block unrelated techniques, mundane attacks or anti-domain specializations. */
export function impedimentoEsgotamento(item, activity) {
  const actor = item?.actor;
  if (!available(actor)) return null;
  const { rodadas, minutos } = remaining(state(actor));
  if (!rodadas && !minutos) return null;
  const current = actor.items?.get?.(item.id) ?? item;
  if (minutos && expansion(current, activity)) {
    return `Expansão de Domínio esgotada. Aguarde até ${minutos} min ou use Reverter Esgotamento.`;
  }
  if (!rodadas || current.type !== "spell") return null;
  const link = current.flags?.[NS]?.feitico ?? current.getFlag?.(NS, "feitico");
  return slots.has(link?.parent) || slots.has(link?.slot)
    ? `Feitiço Inato esgotado. Faltam ${rodadas} rodada(s) para usá-lo novamente.` : null;
}

/** Older flags describe a single activity. Keep the flat fields for saved sheets. */
function activeDomains(data) {
  if (!data?.ativo) return [];
  if (data.fontes?.length) return data.fontes;
  return [{ item: data.item, atividade: data.atividade, areas: data.areas ?? [] }];
}

function activeState(sources, combat) {
  const { item, atividade } = sources[0];
  return { ativo: true, combate: combat, item, atividade,
    areas: [...new Set(sources.flatMap(source => source.areas))], fontes: sources.length > 1 ? sources : [] };
}

/** A specialization without a configured activity shares the normal upkeep and exhaustion lifecycle. */
export function specializationDomainUpdates(label) {
  const source = { item: null, atividade: DOMAIN_UPKEEP.id, areas: [] };
  return {
    [PATH]: activeState([source], game.combat?.started ? game.combat.id ?? null : null),
    [`flags.${NS}.upkeep.${DOMAIN_UPKEEP.id}`]: { itemId: null, label }
  };
}

/** Called only after successful activation, including domains without an evolution roll. */
export async function registrarExpansao(item, activity, templates = []) {
  const actor = item?.actor;
  if (!available(actor) || !canWrite(actor) || !expansion(item, activity)) return false;
  return withActorWriteLock(actor, "cura", async () => {
    if (!available(actor) || !canWrite(actor) || impedimentoEsgotamento(item, activity)) return false;
    const current = state(actor);
    const sources = [...activeDomains(current)];
    const areas = [...new Set((templates ?? []).map(t => t?.uuid).filter(Boolean))];
    const source = { item: item.id ?? null, atividade: activity?.id ?? null, areas };
    const index = sources.findIndex(s => s.item === source.item && s.atividade === source.atividade);
    if (index === -1) sources.push(source);
    else {
      const previous = sources[index].areas;
      if (areas.every(id => previous.includes(id))) return true;
      sources[index] = { ...source, areas: [...new Set([...previous, ...areas])] };
    }
    const combat = game.combat?.started ? game.combat.id ?? null : null;
    await actor.update({ [PATH]: activeState(sources, current?.ativo ? current.combate ?? combat : combat) });
    const saved = state(actor);
    return saved?.ativo === true && areas.every(id => saved.areas?.includes(id));
  });
}

function endDomain(actor, automatic, remainingSources) {
  return withActorWriteLock(actor, "cura", async () => {
    if (!available(actor) || !canWrite(actor)) return false;
    const data = state(actor);
    // End events for the same expansion may race (area deleted, upkeep removed, combat ended).
    if (automatic && (!data?.ativo || !automatic(data))) return false;
    if (!data?.ativo && !contextoEsgotamento(actor).podeRegistrar) return false;
    const sources = activeDomains(data);
    const kept = remainingSources?.(sources) ?? [];
    const combat = game.combat?.started ? game.combat : null;
    const update = { [PATH]: kept.length ? activeState(kept, data.combate)
      : { ativo: false, fim: clock(), combate: combat?.id ?? null, rodada: combat?.round ?? 0,
        item: null, atividade: null, areas: [], fontes: [] } };
    const upkeep = actor.getFlag(NS, "upkeep");
    for (const { item, atividade } of sources) {
      if (!atividade || upkeep?.[atividade]?.itemId !== item || kept.some(s => s.atividade === atividade)) continue;
      update[`flags.${NS}.upkeep.-=${atividade}`] = null;
    }
    await actor.update(update);
    return contextoEsgotamento(actor).esgotado;
  });
}

/** Manual end also covers a domain broken during a clash or played without an activity. */
export function encerrarDominio(actor) {
  return endDomain(actor);
}

export function reverterEsgotamento(actor) {
  return withActorWriteLock(actor, "cura", async () => {
    const context = contextoEsgotamento(actor);
    if (!context?.podeReverter) return false;
    if (!context.temSaldo) {
      ui.notifications.warn("Reverter Esgotamento exige 15 PER.");
      return false;
    }
    // This exceptional cost does not consume the regular per-turn healing allowance.
    const value = availablePER(actor.system.legacy2.reverseEnergy) - COST;
    await actor.update({ [PATH]: null, "system.legacy2.reverseEnergy.value": value }, { isEnergySystem: true });
    return !state(actor) && actor.system.legacy2.reverseEnergy.value === value;
  });
}

function validate(activity) {
  const issue = impedimentoEsgotamento(activity?.item, activity);
  if (issue) {
    ui.notifications.warn(issue);
    return false;
  }
}
const hooks = globalThis.Hooks;
hooks?.on?.("dnd5e.preUseActivity", validate);
hooks?.on?.("dnd5e.preActivityConsumption", validate);

// Combat rounds and world time can release a domain without updating the actor.
let previousDay;
function refreshCountdowns() {
  if (!Ruleset.isV2()) return;
  const day = domainWorldDay(), dayChanged = day !== previousDay;
  previousDay = day;
  for (const sheet of globalThis.foundry?.applications?.instances?.values?.() ?? []) {
    const actor = sheet.document, prior = displayed.get(actor);
    const availableParts = sheet.constructor.PARTS;
    if (!sheet.rendered || !available(actor) || actor.limited || (!prior && !dayChanged)) continue;
    const parts = [];
    const current = prior && remaining(state(actor));
    if (current && availableParts?.feitico &&
      (current.rodadas !== prior.rodadas || current.minutos !== prior.minutos)) parts.push("feitico");
    const recovered = current && !current.rodadas && !current.minutos;
    const daily = dayChanged && actor.getFlag?.(NS, "dominioDiaSemBarreiras") != null;
    if (availableParts?.sidebar && canWrite(actor) && (recovered || daily)) parts.push("sidebar");
    if (parts.length) sheet.render({ parts });
    if (recovered) displayed.delete(actor);
  }
}
hooks?.on?.("updateWorldTime", refreshCountdowns);
hooks?.on?.("updateCombat", (_combat, changed) => {
  if (changed?.round != null) refreshCountdowns();
});

const authority = actor => canWrite(actor) && (!game.users?.activeGM || game.users.activeGM.id === game.user.id);
hooks?.on?.("updateActor", (actor, changes) => {
  const data = state(actor), flags = changes.flags?.[NS];
  if (!data?.ativo || !flags || !authority(actor)) return;
  const removed = activeDomains(data).filter(s => s.atividade && (Object.hasOwn(flags, "-=upkeep")
    || Object.hasOwn(flags.upkeep ?? {}, `-=${s.atividade}`)));
  if (!removed.length) return;
  const matches = source => removed.some(s => s.item === source.item && s.atividade === source.atividade);
  return endDomain(actor, current => activeDomains(current).some(matches), sources => sources.filter(s => !matches(s)));
});

function areaRemoved(area) {
  const uuid = area.flags?.dnd5e?.item;
  if (!uuid || !Ruleset.isV2()) return;
  const actor = fromUuidSync(uuid)?.actor ?? fromUuidSync(uuid.split(".Item.")[0]);
  if (!authority(actor) || !state(actor)?.areas?.includes(area.uuid)) return;
  return endDomain(actor, current => current.areas?.includes(area.uuid), sources => sources.flatMap(source => {
    if (!source.areas.includes(area.uuid)) return [source];
    const areas = source.areas.filter(id => id !== area.uuid);
    return areas.length ? [{ ...source, areas }] : [];
  }));
}
hooks?.on?.("deleteRegion", areaRemoved);
hooks?.on?.("deleteMeasuredTemplate", areaRemoved);
hooks?.on?.("deleteCombat", async combat => {
  if (!Ruleset.isV2()) return;
  for (const { actor } of combat.combatants ?? []) {
    if (!authority(actor) || state(actor)?.combate !== combat.id) continue;
    if (state(actor).ativo) await endDomain(actor, data => data.combate === combat.id);
    else await withActorWriteLock(actor, "cura", async () => {
      const data = state(actor);
      if (data?.combate !== combat.id || data.ativo) return;
      // A manually advanced round may not have advanced world time.
      const fim = Math.min(data.fim, clock() - ((combat.round ?? 0) - data.rodada) * roundTime());
      if (fim < data.fim) await actor.update({ [PATH]: { ...data, fim, combate: null } });
    });
  }
});

// A rest can be resolved by a player without changing world time for everyone.
hooks?.on?.("dnd5e.restCompleted", (actor, result, config) => {
  if (!available(actor) || !canWrite(actor) || !state(actor) || (config?.advanceTime && game.user?.isGM)) return;
  const duration = Number(config?.duration ?? (result?.longRest || result?.type === "long" ? 60 : 0));
  if (!(duration > 0)) return;
  return withActorWriteLock(actor, "cura", async () => {
    const data = state(actor);
    if (!data || data.ativo) return;
    const fim = data.fim - duration * 60;
    await actor.update({ [PATH]: clock() - fim >= SECONDS ? null : { ...data, fim } });
  });
});
