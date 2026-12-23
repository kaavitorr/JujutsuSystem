/**
 * Read evaluated terms only. For an expression with multiplication or pools,
 * show the evaluated expression instead of guessing a flat modifier.
 */
export function combatBreakdown(roll, label = "", total = roll.total) {
  const faces = (roll.dice ?? []).flatMap(die => die.results.map(r => ({
    value: r.result, die: "d" + die.faces,
    discarded: r.active === false || !!r.discarded || !!r.rerolled
  })));
  const part = { label, total, faces, formula: roll.formula.replace(/^\s*\+\s*/, "") };
  let dice = 0, modifier = 0, sign = 1;
  for (const term of roll.terms) {
    if (term.operator === "+" || term.operator === "-") {
      if (term.operator === "-") sign *= -1;
      continue;
    }
    if (term.faces && Array.isArray(term.results)) dice += sign * term.total;
    else if (Number.isFinite(term.number) && !term.results) modifier += sign * term.total;
    else return { ...part, equation: roll.result };
    sign = 1;
  }
  if (!faces.length || dice + modifier !== total) return { ...part, equation: roll.result };
  return { ...part, split: true, dice, modifier: modifier > 0 ? "+" + modifier : String(modifier) };
}

const detailsTemplate = "systems/jujutsu-system/templates/chat/parts/jj2-roll-detail.hbs";
// Bind the system's native compact roll. The optional renderer arrives with the signed profile.
const selector = ":is(details.jj2-combat-breakdown, .roll-breakdown[popover])[data-jj2-roll-detail]";
const bindings = new WeakMap();
let formatter;

export function hasDetailedRolls() {
  const hub = game.modules?.get("legacy-hub");
  return typeof formatter === "function" && hub?.active === true && hub.api?.hasPremiumRolls?.() === true;
}

function visible(target, message) {
  if (!target.isConnected || !message.isContentVisible || message.visible === false
      || target.closest(".secret-roll, [hidden], [aria-hidden=true], [data-visibility]")) return false;
  if (game.messages?.get && game.messages.get(message.id) !== message) return false;
  const source = target.closest(".card-summary[data-message-id], .chat-message[data-message-id]");
  if (source && source.dataset.messageId !== message.id) return false;
  const host = target.closest(".chat-message[data-message-id]");
  if (!host || host.dataset.messageId === message.id) return true;
  const owner = game.messages?.get(host.dataset.messageId);
  return owner?.visible !== false && !!owner?.isContentVisible && message.getOriginatingMessage?.()?.id === owner.id;
}

function clear(target, record) {
  record.version++;
  delete target.dataset.jj2PremiumRoll;
  for (const node of record.nodes ?? []) node.remove();
  record.nodes = undefined;
}

async function present(target, record) {
  clear(target, record);
  const {message, version} = record;
  if (!visible(target, message)) return;
  const key = target.dataset.jj2RollDetail;
  const render = hasDetailedRolls() ? formatter : undefined;
  try {
    let html;
    if (key === "damage") {
      const context = message.system.damagePresentation(target.tagName === "DETAILS");
      if (render) html = await render(context);
      else {
        const parts = context.components.map(({roll, label, config}) => ({...roll.aggregateTerms(), config, label}));
        html = await foundry.applications.handlebars.renderTemplate(
          "systems/jujutsu-system/templates/chat/parts/damage-breakdown.hbs", {parts});
      }
    } else {
      if (!/^\d+$/.test(key)) return;
      const roll = message.rolls?.[Number(key)];
      if (!roll) return;
      html = render ? await render({components: [{roll}]}) : await roll.getTooltip();
    }
    if (!html || record.version !== version || bindings.get(target) !== record
        || !visible(target, message) || render !== (hasDetailedRolls() ? formatter : undefined)) return;
    const body = target.ownerDocument.createElement("template");
    body.innerHTML = html;
    record.nodes = [...body.content.childNodes];
    if (render) target.dataset.jj2PremiumRoll = "";
    target.append(body.content);
  } catch (error) {
    if (record.version === version) console.error("Jujutsu | Falha ao exibir a rolagem.", error);
  }
}

function toggle(event) {
  const target = event.currentTarget;
  const record = bindings.get(target);
  if (event.newState !== "open") {
    clear(target, record);
    return;
  }
  if (!visible(target, record.message)) {
    clear(target, record);
    if (event.cancelable) event.preventDefault();
    else if (target.tagName === "DETAILS") target.open = false;
    return;
  }
  void present(target, record);
}

// The parent card and a summary can be rendered by different viewers.
export function bindRollDetails(element, message) {
  if (!message.isContentVisible || message.visible === false) return;
  for (const target of element.querySelectorAll(selector)) {
    const row = target.closest(".card-summary[data-message-id]");
    if (row && row.dataset.messageId !== message.id) continue;
    const previous = bindings.get(target);
    if (previous?.message === message) continue;
    if (previous) clear(target, previous);
    bindings.set(target, {message, version: 0});
    target.addEventListener(target.tagName === "DETAILS" ? "toggle" : "beforetoggle", toggle);
  }
}

// Recheck already open cards and pending tooltip requests when the license or profile changes.
export function setRollRenderer(next) {
  formatter = next;
  const documents = new Set([document]);
  for (const [, entry] of foundry.applications.detached?.windows ?? []) {
    if (entry.window && !entry.window.closed) documents.add(entry.window.document);
  }
  for (const doc of documents) for (const target of doc.querySelectorAll(selector)) {
    const record = bindings.get(target);
    if (!record) continue;
    if (target.open || target.matches(":popover-open")) void present(target, record);
    else clear(target, record);
  }
}

// Apenas no sistema original de desenvolvimento. A distribuição conta com o perfil assinado.
function renderLocal({components, onSave}) {
  if (!hasDetailedRolls()) return null;
  return foundry.applications.handlebars.renderTemplate(detailsTemplate, {
    components: components.map(({roll,label,total}) => combatBreakdown(roll,label,total)), onSave
  });
}
formatter = renderLocal;
Hooks.on("legacyHubPremiumRollsChanged", () => {
  setRollRenderer(renderLocal);
  for (const row of document.querySelectorAll(".chat-message[data-message-id]")) {
    const message = game.messages?.get(row.dataset.messageId);
    if (!message?.isContentVisible || message.visible === false) continue;
    if (message.flags?.["jujutsu-system"]?.combatCard || message.system?.origin?.flags?.["jujutsu-system"]?.combatCard) {
      ui.chat?.updateMessage(message);
    }
  }
});
