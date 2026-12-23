/**
 * jj/fulgor-negro.mjs
 * Fulgor Negro — lógica de ativação, Zona e reset por combate.
 */
import { showBlackFlashPopup } from "./popup.mjs";
import { cursedPrimaryMargin1, cursedBenefitRules1 } from "../../../systems/seres-amaldicoados-1.mjs";
import { reversaDespertada, tem } from "../../../systems/especializacoes-2.mjs";

// Tokens desvinculados podem herdar flags da ficha-base. Guardar o UUID inteiro
// distingue esses tokens sem separar os que realmente usam a mesma ficha.
const NS = "jujutsu-system";
const chaveFulgor = id => `fulgorCombate-${id}`;
const fulgorTemporario = new WeakMap();

function jaAtivouNoCombate(actor, id) {
  if (!id) return false;
  if (!actor.uuid) return fulgorTemporario.get(actor) === id;
  return actor.getFlag?.(NS, chaveFulgor(id)) === actor.uuid;
}

async function registrarPrimeiroFulgor(actor, id) {
  if (!id || game.combat?.id !== id || !game.combat.started || actor.isOwner === false) return;
  if (!actor.uuid) return fulgorTemporario.set(actor, id);
  if (actor.setFlag) return actor.setFlag(NS, chaveFulgor(id), actor.uuid);
  return actor.update({ [`flags.${NS}.${chaveFulgor(id)}`]: actor.uuid });
}

export function getFulgorPrimaria(actor) {
  return cursedPrimaryMargin1(actor, actor?.getFlag?.("jujutsu-system", "fulgorPrimaria") ?? 20);
}

/**
 * Se o ator tem o TREINAMENTO de energia amaldiçoada "Fulgor Certeiro"
 * (rank ≥ 1, em system.trainings.fulgorCerteiro). O efeito base já reduz a
 * margem do dado secundário do Fulgor Negro para 11–20.
 * @param {Actor5e} actor
 * @returns {boolean}
 */
export function hasFulgorCerteiro(actor) {
  return (Number(actor?.system?.trainings?.fulgorCerteiro?.rank) || 0) > 0;
}

/**
 * Limiar do dado SECUNDÁRIO do Fulgor Negro (resultado ≥ X ativa).
 * Padrão 15 (margem 15–20). Com o treinamento "Fulgor Certeiro", a margem cai
 * para 11–20 (limiar ≤ 11). Um valor manual mais generoso é respeitado.
 * @param {Actor5e} actor
 * @returns {number}
 */
export function getFulgorSecundaria(actor) {
  const certeiro = hasFulgorCerteiro(actor);
  const flag = Number(actor?.getFlag?.("jujutsu-system", "fulgorSecundaria"));
  let v = Number.isFinite(flag) ? flag : (certeiro ? 11 : 15);
  if ( certeiro ) v = Math.min(v, 11); // Fulgor Certeiro garante no mínimo 11–20
  return v;
}

/**
 * Botão de teste do Fulgor: rola um 1d20 e roda a verificação
 * completa do Kokusen (≥ limiar principal → dado secundário → ativação).
 * @param {Actor5e} actor Ator que tenta o Kokusen.
 * @returns {Promise<boolean>} `true` quando o Kokusen ativou.
 */
export async function testarKokusen(actor) {
  const roll = await new Roll("1d20").evaluate();
  const resultado = roll.dice[0].results[0].result;
  await roll.toMessage({
    speaker: ChatMessage.getSpeaker({ actor }),
    flavor: "⚡ Black Flash (Kokusen) — teste manual"
  });
  return checkFulgorNegro(actor, resultado, { manual: true });
}

export async function checkFulgorNegro(actor, d20Result, { audience, rollMode, acertou, manual = false } = {}) {
  if ( !actor || !d20Result ) return false;
  const desbloqueado = actor.system.manipulation?.abilities?.fulgorNegro?.unlocked;
  // A árvore 2.0 não concede o desbloqueio de Manipulação da 1.0. A especialização
  // precisa poder receber o evento de acerto sem conceder o teste manual ou o +5 da Zona.
  if (!desbloqueado && (manual || acertou === false
    || globalThis.game?.settings?.get?.("jujutsu-system", "rulesetVersion") !== "2.0"
    || !tem(actor, "Regeneração por Fulgor") || !reversaDespertada(actor))) return false;
  const primaria   = getFulgorPrimaria(actor);
  const secundaria = getFulgorSecundaria(actor);
  const combateId = globalThis.game?.combat?.started ? game.combat.id : null;
  const jaAtivou = jaAtivouNoCombate(actor, combateId);

  // Verificar se possui a subclasse Mestre do Fulgor
  const mestredoFulgor = actor.itemTypes?.subclass?.some(s =>
    (s.identifier ?? s.system?.identifier) === "mestre-do-fulgor"
  ) ?? false;

  // Já ativou o primeiro Fulgor nesse combate: >= primária ativa direto
  if ( jaAtivou ) {
    if ( d20Result >= primaria ) {
      if (!audience?.blind || game.user.isGM) showBlackFlashPopup();
      ChatMessage.create({
        ...audience,
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<strong>⚡ FULGOR NEGRO!</strong> ${actor.name} ativou o Fulgor Negro! (${d20Result} ≥ ${primaria})`
      });
      Hooks.callAll("jujutsu.fulgorNegro", actor, { acertou, manual });
      return true;
    }
    return false;
  }

  // Primeiro Fulgor do combate: precisa >= primária → rola secundário (a menos que seja Mestre do Fulgor)
  if ( d20Result < primaria ) return false;

  // Mestre do Fulgor: ativa direto sem secundário
  if ( mestredoFulgor ) {
    await registrarPrimeiroFulgor(actor, combateId);
    if (!audience?.blind || game.user.isGM) showBlackFlashPopup();
    if (desbloqueado) {
      await actor.setFlag("jujutsu-system", "fulgorZona", true);
      await applyFulgorZonaEffect(actor, true);
    }
    ChatMessage.create({
      ...audience,
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<strong>⚡ FULGOR NEGRO!</strong> ${actor.name} ativou o Fulgor Negro! (${d20Result} ≥ ${primaria})<br><em>Mestre do Fulgor — sem dado secundário. A partir de agora, todo resultado ≥ ${primaria} ativa o Fulgor.</em>`
    });
    Hooks.callAll("jujutsu.fulgorNegro", actor, { acertou, manual });
    return true;
  }

  const rollSecundario = await new Roll("1d20").evaluate();
  const resultSecundario = rollSecundario.dice[0].results[0].result;

  const certeiro = hasFulgorCerteiro(actor);
  const ativou = resultSecundario >= secundaria;
  const certeiroNota = certeiro ? ` <em>(Fulgor Certeiro: ${secundaria}–20)</em>` : "";
  const veredito = ativou
    ? `<strong style="color:#2e8b57;">✓ ${resultSecundario} ≥ ${secundaria} — ATIVOU!</strong>`
    : `<strong style="color:#b22222;">✗ ${resultSecundario} &lt; ${secundaria} — não ativou.</strong>`;

  await rollSecundario.toMessage({
    ...audience,
    speaker: ChatMessage.getSpeaker({ actor }),
    flavor: `🎯 Dado Secundário do Fulgor — precisa <strong>≥ ${secundaria}</strong>${certeiroNota}<br>${veredito}`
  }, rollMode ? { rollMode } : {});

  if ( !ativou ) return false;

  // Primeiro Fulgor ativado!
  await registrarPrimeiroFulgor(actor, combateId);
  if (!audience?.blind || game.user.isGM) showBlackFlashPopup();

  // Ativar a Zona automaticamente
  if (desbloqueado) {
    await actor.setFlag("jujutsu-system", "fulgorZona", true);
    await applyFulgorZonaEffect(actor, true);
  }

  ChatMessage.create({
    ...audience,
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<strong>⚡ FULGOR NEGRO!</strong> ${actor.name} ativou o Fulgor Negro! (${d20Result} ≥ ${primaria}, secundário ${resultSecundario} ≥ ${secundaria})<br><em>A partir de agora, todo resultado ≥ ${primaria} ativa o Fulgor até o fim do encontro.</em>`
  });
  Hooks.callAll("jujutsu.fulgorNegro", actor, { acertou, manual });
  return true;
}

/**
 * Aplica ou remove o Active Effect de +5 em ataques da Zona do Fulgor Negro.
 */
export async function applyFulgorZonaEffect(actor, active) {
  const FLAG_ID = "jj-fulgor-zona";
  const existing = actor.effects.find(e => e.getFlag("jujutsu-system", "fulgorZonaId") === FLAG_ID);
  if ( existing ) await existing.delete();
  if ( !active ) return;

  await actor.createEmbeddedDocuments("ActiveEffect", [{
    name: "Fulgor Negro — Zona",
    icon: "icons/magic/lightning/bolt-strike-gold-orange.webp",
    origin: actor.uuid,
    disabled: false,
    changes: [
      { key: "system.bonuses.mwak.attack", mode: 2, value: "5", priority: 20 },
      { key: "system.bonuses.rwak.attack", mode: 2, value: "5", priority: 20 },
      { key: "system.bonuses.msak.attack", mode: 2, value: "5", priority: 20 },
      { key: "system.bonuses.rsak.attack", mode: 2, value: "5", priority: 20 }
    ],
    flags: { "jujutsu-system": { fulgorZonaId: FLAG_ID } }
  }]);
}

/**
 * Configura os listeners do Fulgor (Efeitos na 2.0; sidebar na 1.0).
 */
const boundFulgorBoxes = new WeakSet();
export function setupFulgorNegro(element, actor) {
  const box = element.querySelector(".jj-fulgor-box, .jj2-fulgor-box");
  if ( !box || actor.isOwner === false || boundFulgorBoxes.has(box) ) return;
  boundFulgorBoxes.add(box);

  const btnTestar = box.querySelector("[data-action='jj-fulgor-testar']");
  if ( btnTestar ) btnTestar.addEventListener("click", () => testarKokusen(actor));

  const inputPrimaria = box.querySelector("[data-fulgor-primaria]");
  if ( inputPrimaria ) {
    inputPrimaria.addEventListener("change", async event => {
      // The displayed threshold includes the benefit; the Actor stores the configurable base.
      event.stopPropagation();
      const val = Math.min(20, Math.max(1, parseInt(inputPrimaria.value) || 20));
      const base = Math.min(20, val + cursedBenefitRules1(actor).destinedVessel);
      inputPrimaria.value = cursedPrimaryMargin1(actor, base);
      await actor.setFlag("jujutsu-system", "fulgorPrimaria", base);
    });
  }

  const inputSecundaria = box.querySelector("[name='flags.jujutsu-system.fulgorSecundaria']");
  if ( inputSecundaria ) {
    inputSecundaria.addEventListener("change", async () => {
      const val = Math.min(20, Math.max(1, parseInt(inputSecundaria.value) || 15));
      inputSecundaria.value = val;
      await actor.setFlag("jujutsu-system", "fulgorSecundaria", val);
    });
  }

  const btnZona = box.querySelector("[data-action='jj-fulgor-zona']");
  if ( btnZona ) {
    btnZona.addEventListener("click", async () => {
      const current = actor.getFlag("jujutsu-system", "fulgorZona") ?? false;
      const next = !current;
      await actor.setFlag("jujutsu-system", "fulgorZona", next);
      await applyFulgorZonaEffect(actor, next);
      btnZona.classList.toggle("active", next);
      btnZona.setAttribute("aria-pressed", String(next));
      const label = btnZona.querySelector("[data-fulgor-zone-label]");
      if ( label ) label.textContent = next ? "Desativar Zona" : "Ativar Zona";
      else btnZona.innerHTML = next
        ? `<i class="fas fa-eye" inert></i> <span>Desativar Zona</span>`
        : `<i class="fas fa-eye" inert></i> <span>Ativar Zona</span>`;
    });
  }
}

async function resetFulgorZona(combat) {
  const id = combat.id ?? game.combat?.id;
  const gm = game.users?.activeGM;
  for ( const combatant of combat.combatants ) {
    const actor = combatant.actor;
    if ( !actor ) continue;
    if (fulgorTemporario.get(actor) === id) fulgorTemporario.delete(actor);
    if (actor.isOwner === false || (gm && gm.id !== game.user?.id)) continue;
    if (actor.uuid && jaAtivouNoCombate(actor, id)) {
      if (actor.unsetFlag) await actor.unsetFlag(NS, chaveFulgor(id));
      else await actor.update({ [`flags.${NS}.-=${chaveFulgor(id)}`]: null });
    }
    if (game.combat?.started && id !== game.combat.id && jaAtivouNoCombate(actor, game.combat.id)) continue;
    if ( !actor.system.manipulation?.abilities?.fulgorNegro?.unlocked ) continue;
    // Desativar a zona também
    const zonaAtiva = actor.getFlag("jujutsu-system", "fulgorZona") ?? false;
    if ( zonaAtiva ) {
      await actor.setFlag("jujutsu-system", "fulgorZona", false);
      await applyFulgorZonaEffect(actor, false);
    }
  }
}

// Resetar no início de um novo combate
Hooks.on("combatStart", async (combat) => {
  await resetFulgorZona(combat);
});

// Resetar ao encerrar o combate
Hooks.on("deleteCombat", async (combat) => {
  await resetFulgorZona(combat);
});

