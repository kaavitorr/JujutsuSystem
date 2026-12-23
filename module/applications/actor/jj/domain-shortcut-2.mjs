import { withMangaDialog } from "../../shared/manga-dialog-theme.mjs";
import { availableDomainStages, domainAbilities, domainAttempt, domainParticipant,
  COMPLETE, OPEN, DOMAIN_UPKEEP, expansionStage } from "../../../systems/legacy2-domain.mjs";
import { dominioDespertado } from "../../../systems/especializacoes-2.mjs";
import { activationChoices, energyConsumptionPlan } from "../../activity/legacy2-activation.mjs";
import { custoEfetivoEmAcoes, planCustomResource } from "../../../systems/legacy2-activation-costs.mjs";
import { handSealsAvailable } from "../../../systems/legacy2-hand-seals.mjs";
import Ruleset from "../../../systems/ruleset.mjs";
import { withActorWriteLock } from "../../../systems/legacy2-actor-write-lock.mjs";
import { domainOnCooldown, encerrarDominio, specializationDomainUpdates } from "./domain-exhaustion.mjs";
import { handleDomainOpening } from "./domain-evolution-2.mjs";

const ENERGY = 50;
const pending = new Set();
const actions = actor => actor.statuses?.has("jj-desorientado") ? 6 : 5;

export function domainShortcut(actor) {
  const [highest] = openingOptions(actor);
  if (!highest) return null;
  return { hint: highest.attempt ? `Abrir o domínio e tentar a evolução com ${highest.attempt.count}d20.`
    : "Escolher como abrir o domínio sem barreiras." };
}

export function canEndDomain(actor) {
  return Ruleset.isV2() && actor.isOwner && !actor.limited && ["character", "npc"].includes(actor.type)
    && actor.getFlag("jujutsu-system", "dominio2")?.ativo === true;
}

/** Joining or leaving combat doesn't necessarily update any actor data. */
export function refreshDomainShortcuts() {
  if (!Ruleset.isV2()) return;
  for (const sheet of globalThis.foundry?.applications?.instances?.values?.() ?? []) {
    const actor = sheet.document;
    if (!sheet.rendered || !sheet.constructor.PARTS?.sidebar || !actor?.isOwner || actor.limited
      || !["character", "npc"].includes(actor.type)) continue;
    const actions = sheet.element?.querySelector(".jj2-shortcuts");
    if (!actions) continue;
    const visible = !!actions.querySelector('[data-action="jj2ExpandDomain"]');
    if (visible !== !!domainShortcut(actor)) sheet.render({ parts: ["sidebar"] });
  }
}

for (const event of ["combatStart", "createCombatant", "updateCombatant", "deleteCombatant", "deleteCombat"]) {
  globalThis.Hooks?.on?.(event, refreshDomainShortcuts);
}
globalThis.Hooks?.on?.("updateCombat", (_combat, changes) => {
  if (changes.active != null || changes.round === 0 || changes.round === 1) refreshDomainShortcuts();
});

function sealLimit(actor) {
  const available = handSealsAvailable(actor);
  if (!available) return 0;
  const known = domainAbilities(actor);
  return Math.min(available, known.has("Forma Dominada") ? 3 : known.has("Selos Complexos") ? 2 : 1);
}

/** Use a configured activation verbatim. A descriptive specialization has no activity or cost of its own. */
function optionsFor(actor, stages) {
  const configured = [];
  for (const item of actor.items) {
    if (!["feat", "spell"].includes(item.type)) continue;
    const activities = Array.from(item.system?.activities?.values?.() ?? []);
    if (!activities.length && item.type === "spell" && item.system.activation?.value > 0) {
      const stage = expansionStage(item, null, { includeOpen: true });
      if (stage) configured.push({ stage, source: item, name: item.name });
    }
    for (const activity of activities) {
      const stage = expansionStage(item, activity, { includeOpen: true });
      if (stage) configured.push({ stage, source: activity, name: activity.name ? `${item.name} · ${activity.name}` : item.name });
    }
  }
  return stages.flatMap(stage => {
    const matches = configured.filter(entry => entry.stage === stage.stage);
    if (matches.length) return matches.filter(({ source }) => source.canUse && !source.isHidden)
      .map(({ source, name }) => ({ ...stage, source, label: `${stage.label} — ${name}` }));
    return stage.stage === "open" ? [stage, { ...stage, radius: 20, label: "Domínio sem Barreiras (modo fechado)" }] : [stage];
  });
}

/** Preview native costs without activating the item, rolling dice or modifying the actor. */
function affordableOption(actor, option, remaining) {
  const source = option.source;
  if (!source) {
    const reserve = actor.system.energy?.total;
    return Number.isFinite(reserve) && reserve >= ENERGY && remaining + sealLimit(actor) >= actions(actor) ? option : null;
  }
  if (source.type === "spell") return !source.reversalIssue && remaining >= source.system.activation.value ? option : null;
  try {
    const resources = (source.consumption?.targets ?? []).flatMap((target, i) => !target.combatOnly || actor.inCombat ? [i] : []);
    const config = { consume: { resources } };
    const shortage = custoEfetivoEmAcoes(source, config, actor) - remaining;
    if (shortage > 0) {
      const legacy2 = activationChoices(source, { selos: shortage, potencial: shortage,
        manipulacao: handSealsAvailable(actor) < shortage });
      if (!legacy2.manipulacao) legacy2.selos = Math.min(legacy2.selos, handSealsAvailable(actor));
      config.legacy2 = { selos: legacy2.selos, manipulacao: legacy2.manipulacao,
        potencial: Math.min(legacy2.potencial ?? 0, shortage - legacy2.selos) };
      if (custoEfetivoEmAcoes(source, config, actor) > remaining) return null;
    }
    const plan = energyConsumptionPlan(source, config);
    planCustomResource(plan.payer, source);
    return { ...option, legacy2: config.legacy2 };
  } catch {
    // The native read-only plans reject missing resources and unusable costs.
    return null;
  }
}

/** Render, click and confirmation must all pass the same checks. */
function openingOptions(actor) {
  if (!domainParticipant(actor) || canEndDomain(actor) || domainOnCooldown(actor)
    || actor.statuses?.has("jj-enfurecido")) return [];
  const remaining = actor.system.legacy2?.actions?.value;
  if (!Number.isFinite(remaining) || remaining < 0) return [];
  const known = domainAbilities(actor);
  const eligible = [];
  for (const stage of availableDomainStages(actor, known)) {
    if (stage.stage === "open") {
      if (known.has(COMPLETE) || dominioDespertado(actor, OPEN)) eligible.push(stage);
      continue;
    }
    if (stage.stage === "complete" && !known.has("Barreira Vazia") && !dominioDespertado(actor, COMPLETE)) continue;
    const attempt = domainAttempt(actor, stage.stage, known);
    if (attempt) eligible.push({ ...stage, attempt });
  }
  if (!eligible.length) return [];
  return optionsFor(actor, eligible).map(option => affordableOption(actor, option, remaining)).filter(Boolean);
}

function evolutionHint({ attempt }) {
  if (!attempt) return "Sem Barreiras é a última especialização. A abertura dispensa rolagem.";
  return `Em luta com risco de morte, você pode rolar ${attempt.count}d20 ${attempt.limit}. Para aprender ${attempt.target}, cada dado deve mostrar 20 natural.`;
}

function chooseOpening(actor, options) {
  const standard = options.some(o => !o.source);
  const seals = standard ? sealLimit(actor) : 0;
  const labels = options.map((o, i) => `<option value="${i}">${foundry.utils.escapeHTML(o.label)}${o.source ? "" : " · " + o.radius + " m"}</option>`);
  const costs = `<p>Gaste <strong>${actions(actor)} ações</strong> e <strong>${ENERGY} PA da reserva</strong>. A manutenção consome ${DOMAIN_UPKEEP.value} PA da reserva no início de cada turno.</p>`;
  const minimum = Math.max(0, actions(actor) - actor.system.legacy2.actions.value);
  const sealOptions = Array.from({ length: seals + 1 }, (_, n) => n < minimum ? ""
    : `<option value="${n}">${n} · ${actions(actor) - n} ações</option>`).join("");
  const hints = options.map(evolutionHint);
  const costLabel = o => {
    const value = o.source?.system?.activation?.value;
    return value ? `Ao confirmar, a técnica consome ${value} ${value === 1 ? "ação" : "ações"}.`
      : "Confirme os custos na ativação da técnica selecionada.";
  };
  return foundry.applications.api.DialogV2.wait(withMangaDialog(actor, {
    classes: ["jj2-domain-opening"], position: { width: 420, height: "auto" },
    window: { title: "Expansão de Domínio" },
    content: `<label>Forma de expansão<select name="domain">${labels.join("")}</select></label>
      <p>Pronuncie o nome do domínio ao abrir a expansão.</p>
      <div data-standard ${options[0].source ? "hidden" : ""}>${costs}
        ${seals ? `<label>Selos de Mão<select name="seals">${sealOptions}</select></label>` : ""}
      </div>
      <p data-configured ${options[0].source ? "" : "hidden"}>${foundry.utils.escapeHTML(costLabel(options[0]))}</p>
      <p class="hint" data-evolution>${hints[0]}</p>`,
    render(_event, dialog) {
      const root = dialog.element, select = root.querySelector('[name="domain"]');
      select.addEventListener("change", () => {
        const index = select.selectedIndex, configured = !!options[index].source;
        root.querySelector("[data-standard]").hidden = configured;
        root.querySelector("[data-configured]").hidden = !configured;
        root.querySelector("[data-configured]").textContent = costLabel(options[index]);
        root.querySelector("[data-evolution]").textContent = hints[index];
      });
    },
    buttons: [
      { action: "open", label: "Abrir domínio", callback: (_event, _button, dialog) => ({
        option: options[dialog.element.querySelector('[name="domain"]').value],
        seals: Number(dialog.element.querySelector('[name="seals"]')?.value ?? 0)
      }) },
      { action: "cancel", label: "Cancelar", default: true, callback: () => null }
    ],
    rejectClose: false, close: () => null
  }));
}

function stillAvailable(actor, option) {
  const current = openingOptions(actor).find(o => o.stage === option.stage
    && o.source === option.source && o.radius === option.radius);
  if (!current) ui.notifications.warn("Os requisitos da expansão mudaram. Confira a ficha e o combate.");
  return current;
}

async function payOpening(actor, option, seals) {
  return withActorWriteLock(actor, "cura", async () => {
    if (!stillAvailable(actor, option)) return false;
    if (!Number.isInteger(seals) || seals < 0 || seals > sealLimit(actor)) {
      ui.notifications.warn("Confira a quantidade de Selos de Mão disponíveis.");
      return false;
    }
    const cost = actions(actor) - seals;
    const remaining = actor.system.legacy2?.actions?.value, reserve = actor.system.energy?.total;
    if (!Number.isFinite(remaining) || remaining < cost || !Number.isFinite(reserve) || reserve < ENERGY) {
      ui.notifications.warn(`A expansão exige ${cost} ações e ${ENERGY} PA da reserva.`);
      return false;
    }
    const saved = await actor.update({
      ...specializationDomainUpdates(option.label),
      "system.legacy2.actions.value": remaining - cost, "system.energy.total": reserve - ENERGY,
      ...(seals ? { "flags.jujutsu-system.selos": handSealsAvailable(actor) - seals } : {})
    }, { isEnergySystem: true });
    if (saved === false || !actor.getFlag("jujutsu-system", "dominio2")?.ativo
      || actor.system.energy.total !== reserve - ENERGY || actor.system.legacy2.actions.value !== remaining - cost) {
      ui.notifications.warn("A ficha não confirmou a abertura. Confira a reserva e as ações antes de tentar novamente.");
      return false;
    }
    return cost;
  });
}

export async function endDomainShortcut(actor) {
  if (!canEndDomain(actor)) return;
  const end = await foundry.applications.api.DialogV2.confirm(withMangaDialog(actor, {
    window: { title: "Encerrar domínio" }, defaultYes: false,
    content: "<p>Encerrar a expansão ativa? O Feitiço Inato ficará esgotado por 5 rodadas e o domínio por 10 minutos.</p>"
  }));
  if (end && canEndDomain(actor)) await encerrarDominio(actor);
}

export async function useDomainShortcut(actor, event) {
  const key = actor.uuid ?? actor;
  if (!actor.isOwner || actor.limited || pending.has(key)) return;
  const options = openingOptions(actor);
  if (!options.length) return;
  pending.add(key);
  try {
    const choice = await chooseOpening(actor, options);
    if (!choice?.option) return;
    const { option, seals } = choice;
    if (option.source) {
      const current = stillAvailable(actor, option);
      if (current) return await current.source.use({ event, ...(current.legacy2 ? { legacy2: current.legacy2 } : {}) });
      return;
    }
    await handleDomainOpening(actor, option.stage, async () => {
      const cost = await payOpening(actor, option, seals);
      if (!cost) return false;
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<strong>${option.label}</strong> · raio de ${option.radius} m · ${cost} ações · ${ENERGY} PA da reserva.`
      });
      return true;
    });
  } finally {
    pending.delete(key);
  }
}
