/**
 * jj/damage-application.mjs
 * Aplicação de dano com a ordem de absorção do sistema:
 *   1. Reduções pendentes (Explosão Defensiva)
 *   2. Aplica as partes destinadas a Espírito, Trauma ou Feridas na 2.0.
 *   3. Pontos de Armadura (Foco Defensivo)
 *   4. Pontos de Vida Temporários
 *   5. Pontos de Vida
 */
import { aplicarCondicaoPorDano } from "../../../systems/condicoes-dano.mjs";
import Ruleset from "../../../systems/ruleset.mjs";
import { applyNumericResistances } from "../../../systems/legacy2-resistances.mjs";
import { absorbShieldDamage } from "../../../systems/legacy2-shield.mjs";
import { cursedBenefitRules1 } from "../../../systems/seres-amaldicoados-1.mjs";
import { preparePeculiarityDamage } from "../../../systems/peculiaridades-automacao.mjs";

/**
 * Aplica dano a um único ator seguindo a ordem de absorção.
 * Posta a mensagem de chat da Explosão Defensiva (uso único) quando aplicável.
 *
 * @param {Actor5e} actor    Ator que recebe o dano
 * @param {number}  amount   Quantidade bruta de dano
 * @param {object}  [options]
 * @param {string[]|string} [options.damageTypes]  Tipo(s) de dano (chaves do sistema).
 *          Escudo protege as partes destinadas aos PV.
 *          A exceção de dano Verdadeiro (force) é exclusiva da 1.0.
 * @param {boolean} [options.diretoNaVida]  Ignora escudo, armadura e pontos
 *          temporários: o dano vai direto nos Pontos de Vida (Efeito Colateral —
 *          Sobrecarga dos Seis Olhos, custo de técnica etc.).
 * @returns {Promise<{resist:number, reducao:number, armor:number, temp:number, hp:number, spirit?:number, trauma?:number, wounds?:number}|null>}
 *          Resumo do que foi absorvido em cada camada, ou null se o ator não tem PV.
 */
export async function applyDamageToActor(actor, amount, { damageTypes = [], damages, diretoNaVida = false, origin } = {}) {
  if ( diretoNaVida ) {
    const hp = actor?.system?.attributes?.hp;
    if ( !hp ) return null;
    const dano = Math.max(0, Number(amount) || 0);
    await actor.update({ "system.attributes.hp.value": Math.max(0, (hp.value ?? 0) - dano) });
    ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
      content: `🩸 <strong>${actor.name}</strong>: ${dano} de dano direto na vida.` });
    return { resist: 0, reducao: 0, armor: 0, temp: 0, hp: dano };
  }
  let restante = Math.max(0, Number(amount) || 0);
  if (origin) {
    const parts = damages ?? [{ type: Array.isArray(damageTypes) ? damageTypes[0] : damageTypes, value: restante }];
    const expanded = await preparePeculiarityDamage(actor, parts, { origin });
    if (expanded !== parts) {
      damages = expanded;
      restante = expanded.reduce((sum, damage) => sum + damage.value, 0);
    }
  }
  let numericAdjustment = 0;
  let damageParts = [];
  const cursedRules = cursedBenefitRules1(actor);
  if ((cursedRules.soulKnowledge || cursedRules.destinedVessel) && typeof actor.calculateDamage === "function") {
    const types = [...new Set((Array.isArray(damageTypes) ? damageTypes : [damageTypes]).filter(Boolean))];
    const parts = damages?.map(damage => ({ type: damage.type, value: damage.value })) ?? [{ type: types[0], value: restante }];
    if (types.includes("soul") || parts.some(part => part.type === "soul")) {
      if ((!damages && types.length > 1) || parts.some(part => !Number.isFinite(part.value) || part.value < 0)
        || Math.abs(parts.reduce((sum, part) => sum + part.value, 0) - restante) > 0.000001) {
        ui.notifications.warn("Este card não informa o dano por tipo corretamente. Role o dano novamente para aplicar a resistência à Alma.");
        return false;
      }
      const calculated = actor.calculateDamage(parts);
      if (calculated === false) return false;
      restante = Math.max(0, calculated.amount);
    }
  }
  if (Ruleset.isV2()) {
    const types = [...new Set((Array.isArray(damageTypes) ? damageTypes : [damageTypes]).filter(Boolean))];
    if (!damages && types.length > 1) {
      ui.notifications.warn("Este card antigo não informa o dano por tipo. Role o dano novamente para aplicar as resistências.");
      return false;
    }
    const parts = damages?.map(damage => ({ ...damage }))
      ?? [{type: types[0], value: restante}];
    if (parts.some(damage => !Number.isFinite(damage.value) || damage.value < 0)
      || Math.abs(parts.reduce((sum, damage) => sum + damage.value, 0) - restante) > 0.000001) {
      ui.notifications.warn("O total deste card não corresponde ao dano por tipo. Role o dano novamente.");
      return false;
    }
    applyNumericResistances(actor, parts);
    damageParts = parts;
    const adjusted = parts.reduce((sum, damage) => sum + damage.value, 0);
    numericAdjustment = restante - adjusted;
    restante = adjusted;
    damageTypes = parts.filter(damage => damage.value > 0).map(damage => damage.type).filter(Boolean);
  }
  // Condições de dano (8.3): crítico de 20 natural / Fulgor Negro dispara a
  // salvaguarda do alvo no momento em que o dano é aplicado.
  const danoAplicado = aplicarCondicaoPorDano(actor, { tiposAplicados: damageTypes });
  const hp = actor?.system?.attributes?.hp;
  if ( !hp ) return null;

  const updates = {};
  const log = { resist: 0, reducao: 0, armor: 0, temp: 0, hp: 0 };
  const beforeReductions = restante;

  const armorAtual = actor.system?.armorPoints?.value ?? 0;

  // A resistência é dos PONTOS DE ARMADURA, não do personagem: ela só vale na
  // camada de PA (ver passo 2). O dano que passa para o PV NÃO é reduzido.
  // 1.0: dano Verdadeiro (force) ignora a resistência da armadura.
  const tipos = (Array.isArray(damageTypes) ? damageTypes : [damageTypes])
    .filter(Boolean).map(t => String(t).toLowerCase());
  const soVerdadeiro = tipos.length > 0 && tipos.every(t => t === "force");

  // 1. Reduções pendentes (Explosão Defensiva) — uso único
  let reduExpDef = 0, reduEscudo = 0;
  const pendingDefense = actor.getFlag("jujutsu-system", "explosaoDefensivaPendente");
  const expDefPendente = pendingDefense?.reducao ?? 0;
  if ( expDefPendente > 0 && restante > 0 ) {
    reduExpDef = Math.min(expDefPendente, restante);
    restante -= reduExpDef;
    log.reducao += reduExpDef;
    // Remove a flag no mesmo update (atômico) — uso único
    updates["flags.jujutsu-system.-=explosaoDefensivaPendente"] = null;
  }

  // 1b. Redução de Dano (escudo da atividade): único consome; persistente fica até o turno
  const red = actor.getFlag("jujutsu-system", "reducaoDano");
  const redValor = red?.valor ?? 0;
  if ( redValor > 0 && restante > 0 ) {
    reduEscudo = Math.min(redValor, restante);
    restante -= reduEscudo;
    log.reducao += reduEscudo;
    if ( !red.persistente ) updates["flags.jujutsu-system.-=reducaoDano"] = null;
  }

  const pools = Ruleset.damagePools(actor, damageParts, beforeReductions, beforeReductions - restante);
  restante = pools.hp;
  if (pools.spirit > 0) {
    const current = Math.max(0, Number(actor.system.legacy2?.espirito?.value) || 0);
    updates["system.legacy2.espirito.value"] = Math.max(0, current - pools.spirit);
    log.spirit = Math.min(current, pools.spirit);
  }
  if (pools.trauma > 0) {
    const trauma = Ruleset.applyTraumaDamage(actor, pools.trauma);
    if (trauma.added) updates["system.legacy2.trauma.value"] = trauma.value;
    log.trauma = trauma.added;
  }
  if (pools.wounds > 0) {
    const wounds = Ruleset.applyWoundDamage(actor, pools.wounds);
    if (wounds.added) updates["system.legacy2.wounds.value"] = wounds.value;
    log.wounds = wounds.added;
  }

  // 2. Pontos de Armadura (Foco Defensivo) — a armadura TEM resistência: cada
  //    ponto absorve 2 de dano (metade), parando o dobro do valor em PA. O que
  //    sobra segue para o PV em cheio. A 1.0 mantém a exceção de force.
  if ( armorAtual > 0 && restante > 0 ) {
    if ( Ruleset.isV2() ) {
      const shield = absorbShieldDamage(armorAtual, restante);
      restante = shield.remaining;
      log.armor = shield.absorbed;
      log.resist = shield.absorbed - shield.spent;
      updates["system.armorPoints.value"] = shield.value;
    } else if ( soVerdadeiro ) {
      const consumido = Math.min(armorAtual, restante);
      restante -= consumido;
      log.armor = consumido;
      updates["system.armorPoints.value"] = armorAtual - consumido;
    } else {
      const maxAbsorvivel = armorAtual * 2;                 // cada PA para 2 de dano
      const absorvido = Math.min(restante, maxAbsorvivel);  // dano bruto parado pela armadura
      const paGasto = Math.ceil(absorvido / 2);             // pontos consumidos (metade)
      restante -= absorvido;
      log.armor = absorvido;
      log.resist = absorvido - paGasto;                     // dano extra evitado pela resistência
      updates["system.armorPoints.value"] = armorAtual - paGasto;
    }
  }

  // 3. Pontos de Vida Temporários
  const tempAtual = hp.temp ?? 0;
  if ( tempAtual > 0 && restante > 0 ) {
    const consumido = Math.min(tempAtual, restante);
    restante -= consumido;
    log.temp = consumido;
    updates["system.attributes.hp.temp"] = tempAtual - consumido;
  }

  // 4. Pontos de Vida
  if ( restante > 0 ) {
    log.hp = restante;
    updates["system.attributes.hp.value"] = Math.max(0, (hp.value ?? 0) - restante);
    restante = 0;
  }

  if ( Object.keys(updates).length ) await actor.update(updates);

  // Feedback — só após o update ser aplicado, descrevendo cada camada
  const partes = [];
  if (numericAdjustment > 0) partes.push(`Resistência ou imunidade evitou <strong>${numericAdjustment}</strong>`);
  else if (numericAdjustment < 0) partes.push(`Vulnerabilidade acrescentou <strong>${-numericAdjustment}</strong>`);
  if ( log.armor > 0 ) {
    const paGasto = armorAtual - (updates["system.armorPoints.value"] ?? armorAtual);
    const extra = log.resist > 0 ? ` — resistência evitou ${log.resist} a mais` : "";
    partes.push(`Pontos de Armadura absorveram <strong>${log.armor}</strong> (${paGasto} PA${extra})`);
  }
  if ( reduExpDef ) partes.push(`${pendingDefense?.physicalImpulse ? "Impulso Físico" : "Explosão Defensiva"} reduziu <strong>${reduExpDef}</strong>`);
  if ( reduEscudo ) partes.push(`Redução de Dano reduziu <strong>${reduEscudo}</strong>`);
  if ( log.spirit > 0 ) partes.push(`Espírito perdeu <strong>${log.spirit}</strong>`);
  if ( log.trauma > 0 ) partes.push(`Trauma aumentou em <strong>${log.trauma}</strong>`);
  if ( log.wounds > 0 ) partes.push(`Feridas aumentaram em <strong>${log.wounds}</strong>`);
  if ( partes.length ) {
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `🛡️ <strong>${actor.name}</strong>: ${partes.join("; ")}.`
    });
  }

  await danoAplicado;
  return log;

}

/**
 * Aplica dano a todos os tokens selecionados no canvas, seguindo a ordem de
 * absorção, e dá feedback visual num botão do card.
 *
 * @param {number}       amount   Dano bruto
 * @param {HTMLElement}  card     Card de chat
 * @param {string}       btnSelector  Seletor do botão "Aplicar" para feedback
 * @param {string[]|string} [damageTypes]  Tipo(s) de dano (para a resistência de PA)
 */
export async function applyDamageToSelectedTokens(amount, card, btnSelector, damageTypes = [], damages) {
  const tokens = canvas.tokens?.controlled ?? [];
  if ( !tokens.length ) {
    ui.notifications.warn("Selecione um ou mais tokens no canvas antes de aplicar o dano.");
    return;
  }

  for ( const token of tokens ) {
    if ( token.actor && await applyDamageToActor(token.actor, amount, { damageTypes, damages }) === false ) return;
  }

  const nomes = tokens.map(t => t.name).join(", ");
  ui.notifications.info(`${amount} de dano aplicado em: ${nomes}`);

  const btn = btnSelector ? card?.querySelector(btnSelector) : null;
  if ( btn ) {
    btn.textContent = `✓ ${amount} aplicado`;
    btn.disabled = true;
    btn.style.opacity = "0.6";
  }
}
