import Ruleset from "./ruleset.mjs";
import { documentoEstilo, dominioDespertado, possuidas, restricaoDoEstilo } from "./especializacoes-2.mjs";

const NS = "jujutsu-system";
const EMPTY = "Barreira Vazia", INCOMPLETE = "Domínio Incompleto";
export const COMPLETE = "Expansão de Domínio", OPEN = "Expansão sem Barreiras";
const identifiers = new Map([
  ["barreira-vazia", EMPTY], ["dominio-incompleto", INCOMPLETE],
  ["expansao-de-dominio", COMPLETE], ["expansao-sem-barreiras", OPEN]
]);
const featName = item => identifiers.get(item.system?.identifier) ?? item.flags?.[NS]?.especializacao?.chave ?? item.name;
const stages = [
  { stage: "open", ability: OPEN, label: "Domínio sem Barreiras", level: 16, radius: 200 },
  { stage: "complete", ability: COMPLETE, label: "Domínio Completo", level: 10, radius: 20 },
  { stage: "incomplete", ability: INCOMPLETE, label: INCOMPLETE, level: 6, radius: 20 }
];
export const DOMAIN_UPKEEP = { id: "jj2DomainOpening", value: 6, pool: "total", type: "constant", active: true };

/** Count the same feats as the tree, plus copies dragged directly onto the sheet. */
export function domainAbilities(actor) {
  const names = new Set(possuidas(actor));
  for (const item of actor.items ?? []) {
    if (item.type !== "feat" || item.flags?.[NS]?.especializacaoAdquirida) continue;
    names.add(featName(item));
  }
  return names;
}

/** The sidebar follows learned specializations, including early unlocks and NPCs using ND. */
export function availableDomainStages(actor, abilities) {
  if (!Ruleset.isV2() || actor?.limited || !["character", "npc"].includes(actor?.type)
    || Ruleset.isRestringido(actor) || restricaoDoEstilo(documentoEstilo(actor))) return [];
  const known = abilities ?? domainAbilities(actor), level = Ruleset.nivel(actor);
  return stages.filter(({ ability, level: minimum }) => known.has(ability)
    && (level >= minimum || dominioDespertado(actor, ability)));
}

export function domainSpiritDepleted(actor) {
  const spirit = actor.system?.legacy2?.espirito;
  return !Ruleset.spiritDisabled() && spirit?.value === 0 && (spirit.maxSemTrauma ?? spirit.max) > 0;
}

/** Open domains trigger exhaustion, but have no further evolution to roll for. */
export function expansionStage(item, activity, { includeOpen = false } = {}) {
  if (item?.type === "feat") {
    const name = featName(item);
    if (includeOpen && name === OPEN) return "open";
    return name === INCOMPLETE ? "incomplete" : name === COMPLETE ? "complete" : null;
  }
  if (item?.type !== "spell") return null;
  const stage = item.system?.domainExpansion;
  if (includeOpen && stage === "open") return "open";
  if (stage && stage !== "auto") return ["incomplete", "complete"].includes(stage) ? stage : null;
  // An explicit activity name can distinguish two versions on the same technique.
  for (const label of [activity?.name, item.name, item.system?.identifier]) {
    if (!label) continue;
    const key = label.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
      .trim().split(/\s*(?::|[–—]|\s-\s)\s*/, 1)[0].replaceAll("-", " ");
    if (/^(?:dominio incompleto|expansao(?: de dominio)? incompleta)$/.test(key)) return "incomplete";
    if (/^(?:dominio completo|expansao de dominio(?: completa)?)$/.test(key)) return "complete";
    if (/^(?:dominio|expansao(?: de dominio)?) sem barreiras?$/.test(key)) return includeOpen ? "open" : null;
  }
  return null;
}

export function domainWorldDay() {
  const { year, day } = game.time?.components ?? {};
  return year != null && day != null ? `${year}:${day}` : String(Math.floor((game.time?.worldTime ?? 0) / 86400));
}

export function domainParticipant(actor) {
  const combat = game.combat;
  if (!combat?.started || !Ruleset.isV2() || !actor?.isOwner || actor.limited
    || !["character", "npc"].includes(actor.type) || Ruleset.isRestringido(actor)
    || restricaoDoEstilo(documentoEstilo(actor)) || domainSpiritDepleted(actor)) return false;
  return combat.getCombatantsByActor(actor).some(c => c.actor === actor || (actor.uuid && c.actor?.uuid === actor.uuid));
}

/** Book 2.0, pp. 81–82. Only the source stage needs to be usable at the current level. */
export function domainAttempt(actor, stage, known) {
  if (!domainParticipant(actor)) return null;
  const abilities = known ?? domainAbilities(actor);
  if (abilities.has(OPEN)) return null;
  const level = Ruleset.nivel(actor);
  if (stage === "incomplete" && level >= 6 && abilities.has(INCOMPLETE) && abilities.has(EMPTY)
    && !abilities.has(COMPLETE) && !actor.getFlag(NS, "dominioTentouFechar")) {
    return { target: COMPLETE, count: 1, limit: "uma vez por descanso longo", flag: "dominioTentouFechar", value: true };
  }
  if (stage === "complete" && abilities.has(COMPLETE) && (level >= 10 || dominioDespertado(actor, COMPLETE))) {
    const day = domainWorldDay();
    if (actor.getFlag(NS, "dominioDiaSemBarreiras") !== day) {
      return { target: OPEN, count: 2, limit: "uma vez por dia", flag: "dominioDiaSemBarreiras", value: day };
    }
  }
  return null;
}

export function domainRestUpdates(actor, result) {
  const updates = {};
  if (result.type === "long" && actor.getFlag?.(NS, "dominioTentouFechar")) updates[`flags.${NS}.dominioTentouFechar`] = false;
  if (result.newDay && actor.getFlag?.(NS, "dominioDiaSemBarreiras") != null) updates[`flags.${NS}.dominioDiaSemBarreiras`] = null;
  return updates;
}
