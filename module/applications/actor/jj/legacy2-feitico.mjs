import { extraSpellAction } from "../../../systems/legacy2-reverse-limits.mjs";
import Ruleset from "../../../systems/ruleset.mjs";
import { dominioDespertado } from "../../../systems/especializacoes-2.mjs";
import { COMPLETE, OPEN, domainAbilities } from "../../../systems/legacy2-domain.mjs";

/** Show the configured activation cost, before optional scaling and combat modifiers. */
function energyCost(activity, stamina) {
  const costs = [];
  const targets = activity?.consumption?.targets ?? [];
  const pools = ["energy.generated", "energy.total"];
  for (const pool of stamina ? ["energy.generated"] : pools) {
    const values = targets.filter(t => stamina ? pools.includes(t.target) : t.target === pool)
      .map(t => String(t.value ?? "").trim()).filter(Boolean);
    if (!values.length) continue;
    const cost = values.every(v => Number.isFinite(Number(v)))
      ? values.reduce((sum, v) => sum + Math.max(0, Math.ceil(Number(v))), 0)
      : values.join(" + ");
    if (cost) costs.push(`${cost} PA${pool === "energy.total" ? " (reserva)" : ""}`);
  }
  return costs.join(" + ") || "0 PA";
}

/** Group equivalent activities, including different level bands and alternate reactions. */
export function techniqueTags(item) {
  const { activation = {}, activities = {} } = item.system;
  const all = typeof activities?.values === "function" ? Array.from(activities.values()) : Object.values(activities ?? {});
  const visible = all.filter(a => !a.isHidden);
  const stamina = Ruleset.isRestringido(item.actor);
  const groups = new Map();
  const reactionSuffix = /(?:^|\s*[·,]\s*)reação$/iu;
  for (const activity of visible.length ? visible : [null]) {
    const act = activity?.activation ?? activation;
    const actions = Math.max(0, Math.floor(Number(act.value ?? activation.value) || 0)) + extraSpellAction(item.actor, activity, item);
    const energy = !activity && all.length ? "PA indisponível" : energyCost(activity, stamina);
    const requirement = act.condition?.trim() || activation.condition?.trim() || "";
    const condition = requirement.replace(reactionSuffix, "").trim();
    const reaction = (act.type ?? activation.type) === "reaction" || reactionSuffix.test(requirement);
    const key = JSON.stringify([condition, actions, energy]);
    const row = groups.get(key) ?? { condition, actions, energy, names: [] };
    if (activity?.name && !row.names.includes(activity.name)) row.names.push(activity.name);
    if (reaction) row.reaction = true;
    else row.normal = true;
    groups.set(key, row);
  }
  return Array.from(groups.values(), row => ({
    name: groups.size > 1 ? row.names.join(" / ") : "",
    condition: row.condition,
    reaction: row.reaction ? (row.normal ? "Reação opcional" : "Reação") : "",
    actions: `${row.actions} ${row.actions === 1 ? "ação" : "ações"}`,
    energy: row.energy
  }));
}

const EVOLUTIONS = [
  { id: "basico", label: "Básico", mainReq: 1 },
  { id: "estendido", label: "Estendido", mainReq: 4 },
  { id: "maximo", label: "Máximo", mainReq: 8 },
  { id: "expansao", label: COMPLETE, mainReq: 10, ability: COMPLETE },
  { id: "semBarreiras", label: OPEN, mainReq: 16, ability: OPEN }
];

/** Read-only evolution state for 2.0. Levels never grant a domain specialization on their own. */
export function feiticoProgression2(actor) {
  const nivel = Ruleset.nivel(actor);
  const abilities = domainAbilities(actor);
  const tiers = EVOLUTIONS.map(evolution => {
    const abilityMet = !evolution.ability || abilities.has(evolution.ability) || (evolution.id === "expansao" && abilities.has(OPEN));
    const early = !!evolution.ability && nivel < evolution.mainReq && dominioDespertado(actor, evolution.ability);
    return { ...evolution, early, reqMet: early || (nivel >= evolution.mainReq && abilityMet),
      abilityMet, requirementText: early ? "Evolução antecipada em combate"
        : `Nível ${evolution.mainReq}${evolution.ability ? ` e habilidade ${evolution.ability}` : ""}` };
  });
  const current = [...tiers].reverse().find(tier => tier.reqMet);
  for (const tier of tiers) tier.isCurrent = tier.id === current?.id;
  return { nivel, tiers, proficiencia: { id: current?.id ?? "none", label: current?.label ?? "—" } };
}
