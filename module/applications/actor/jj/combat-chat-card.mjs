import { hasDetailedRolls } from "../../../dice/combat-breakdown.mjs";
import Ruleset from "../../../systems/ruleset.mjs";
import { usesMangaSheet } from "./character-sheet-appearance.mjs";

const KINDS = { attack: "Ataque", technique: "Técnica", save: "Salvaguarda" };
const RESULTS = { attack: "Acerto", save: "Salvaguarda", damage: "Dano" };
const ROLL_ACTIONS = { rollAttack: "Acerto", rollDamage: "Dano", rollSave: "Salvaguarda", roll: "Rolar salvaguarda" };
const pendingRolls = new Set();

export function combatActivityKind(activity) {
  if (activity.type === "attack") return activity.item.type === "weapon" ? "attack" : "technique";
  if (activity.type === "damage" || (activity.type === "save" && activity.item.type === "spell")) return "technique";
  if (activity.type === "save") return "save";
}

export function isCombatChatCard(message) {
  return Object.hasOwn(KINDS, message?.flags?.["jujutsu-system"]?.combatCard) && Ruleset.isV2();
}

export function isHubCombatChatEnabled() {
  return hasDetailedRolls() && Ruleset.isV2() && usesMangaSheet();
}

export function isEmbeddedCombatResult(message) {
  const origin = message?.system?.origin;
  return Object.hasOwn(RESULTS, message?.type) && origin?.isContentVisible && isCombatChatCard(origin);
}

export function combatRollMessage(message) {
  const blind = Boolean(message.blind || message.flags?.["jujutsu-system"]?.combatRollBlind);
  const rollMode = blind ? "blind" : message.whisper?.length ? "gm" : "public";
  return { rollMode, data: { blind, whisper: Array.from(message.whisper ?? []), system: { origin: message.id } } };
}

/** Lock the two independent rolls on a card during an asynchronous action on this client. */
export async function runCombatCardRoll(message, type, roll) {
  if (pendingRolls.has(message.id) || message.getAssociatedRolls(type).length) return;
  pendingRolls.add(message.id);
  try {
    return await roll();
  } finally {
    pendingRolls.delete(message.id);
  }
}

function addCardControls(card) {
  const actions = Array.from(card.querySelectorAll("button[data-action], button[data-forward-action]"))
    .filter(button => !button.hidden && Object.hasOwn(ROLL_ACTIONS, button.dataset.action ?? button.dataset.forwardAction));
  if (!actions.length) return;
  const doc = card.ownerDocument;
  const controls = card.querySelector(".jj2-combat-controls") ?? doc.createElement("div");
  controls.classList.add("jj2-combat-controls");
  const area = controls.querySelector(".jj2-combat-actions") ?? doc.createElement("div");
  area.classList.add("jj2-combat-actions");
  for (const button of actions) {
    const action = button.dataset.action ?? button.dataset.forwardAction;
    if (action !== "roll") {
      const label = doc.createElement("span");
      label.textContent = action === "rollSave" && !button.hasAttribute("data-group") && button.ariaLabel
        ? button.ariaLabel : ROLL_ACTIONS[action];
      button.append(label);
      if (action !== "rollSave") button.ariaLabel = label.textContent;
    }
    button.classList.remove("icon");
    const row = button.closest(".icon-row");
    const item = button.closest("li");
    area.appendChild(button);
    item?.remove();
    if (row && !row.querySelector("ul li")) row.remove();
  }
  controls.appendChild(area);
  card.appendChild(controls);
}

/** Compose public or authorized result messages inside their native originating card. */
export async function renderCombatChatCard(root, message) {
  if (!message.isContentVisible || !isHubCombatChatEnabled() || !isCombatChatCard(message)) return;
  const content = root.querySelector(".message-content");
  const card = content?.querySelector(".chat-card");
  if (!card) return;
  root.classList.add("jj2-combat-message");
  card.classList.add("jj2-combat-card");
  const doc = root.ownerDocument;
  const header = card.querySelector(".card-header");
  if (header) {
    const kind = doc.createElement("span");
    kind.className = "jj2-combat-kind";
    kind.textContent = KINDS[message.flags["jujutsu-system"].combatCard];
    (header.querySelector(".name-stacked") ?? header).prepend(kind);
    const activity = header.hasAttribute("data-concealed") ? null : message.getAssociatedActivity?.();
    const damage = activity?.labels?.damage?.map(({ label }) => label).filter(Boolean).join(" · ");
    if (damage) {
      const preview = doc.createElement("p");
      preview.className = "jj2-combat-damage-preview";
      const title = doc.createElement("strong");
      title.textContent = "Dano ";
      preview.append(title, damage);
      const anchor = card.querySelector(".card-description, .card-flavor") ?? header;
      anchor.after(preview);
    }
  }

  const results = message.getAssociatedRolls().filter(result => result.visible && Object.hasOwn(RESULTS, result.type)
    && (result.isContentVisible || (result.isAuthor && result.blind)))
    .sort((a, b) => Number(a.type === "damage") - Number(b.type === "damage"));
  addCardControls(card);

  const sections = await Promise.all(results.filter(result => result.isContentVisible).map(async result => {
    const label = result.type === "save" ? `${RESULTS.save} · ${result.alias}` : RESULTS[result.type];

    if (!isHubCombatChatEnabled() || !message.isContentVisible || !result.isContentVisible) return;
    let markup;
    try { markup = await result.system.render({ combatCard: true, combatLabel: label }); }
    catch (error) { if (isHubCombatChatEnabled()) throw error; return; }
    if (!isHubCombatChatEnabled() || !message.isContentVisible || !result.isContentVisible) return;
    if (!markup) return;
    const section = doc.createElement("section");
    section.className = "card-summary jj2-combat-result";
    section.dataset.messageId = result.id;
    section.dataset.jj2Result = result.type;
    section.insertAdjacentHTML("beforeend", markup);
    result.system._onRender?.(section, { summary: true });
    return section;
  }));
  if (!isHubCombatChatEnabled() || !message.isContentVisible) return;
  card.append(...sections.filter(Boolean));

  // A visible total replaces its action. Blind rolls stay locked without revealing a result.
  const controls = card.querySelector(".jj2-combat-controls");
  if (!controls) return;
  for (const button of controls.querySelectorAll("button[data-action='rollAttack'], button[data-action='rollDamage']")) {
    const type = button.dataset.action === "rollAttack" ? "attack" : "damage";
    if (card.querySelector(`[data-jj2-result="${type}"]`)) button.remove();
    else if (results.some(result => result.type === type
      || (type === "damage" && result.flags?.["jujutsu-system"]?.combatAttack?.blocked))) button.disabled = true;
  }
  if (!controls.querySelector("button")) controls.remove();
}
