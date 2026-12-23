/**
 * ── CARDS NATIVOS ────────────────────────────────────────────────────────────
 * Integra as mecânicas Jujutsu (Escala de Energia, Explosão Ofensiva com
 * Impacto Ecoante, Seis Olhos, Fulgor Negro, Crítico Excedente, Maestria,
 * consumo de PA com pagador de invocação e recurso customizado) ao pipeline
 * nativo de cards do dnd5e 6.0.0, no lugar dos cards customizados.
 *
 * Pontos de amarra:
 *  • `AttackActivity#rollAttack` (documents/activity/attack.mjs) chama
 *    `prepareJJAttackContext` ANTES da rolagem — os diálogos são assíncronos e
 *    não podem viver num hook (Hooks.call não awaita promessas).
 *  • `dnd5e.preRollDamage` injeta os dados extras (síncrono, lê o stash abaixo).
 *  • `dnd5e.rollAttack` detecta Fulgor Negro e Crítico Excedente (dados do
 *    acerto) e acrescenta ao stash antes do dano automático.
 *  • `dnd5e.rollDamage` posta o mini-card do Fulgor Negro (dano ×2,5).
 *  • `dnd5e.preActivityConsumption` tira os alvos `energy.*` do consumo nativo
 *    e os debita manualmente (com a redução do Seis Olhos) preservando o
 *    pagador (invocação → invocador).
 *  • `dnd5e.preUseActivity` valida o saldo. O consumo só ocorre após a confirmação.
 */
import { planCustomResource } from "../../../systems/activity-resource-cost.mjs";
import { withMangaDialog } from "../../shared/manga-dialog-theme.mjs";
import { chooseJJScale, applyScaleChoice, promptJJScale, scaleFormula } from "./jj-scale.mjs";
import { checkFulgorNegro } from "./fulgor-negro.mjs";
import { combatRollMessage } from "./combat-chat-card.mjs";
import { getMasteryTechniqueBonus } from "./mastery-milestones.mjs";
import { margemExcedente, peculiarityDamageDice } from "../../../systems/peculiaridades-automacao.mjs";
import { flawPreventsCriticals } from "../../../systems/defeitos-active-effects.mjs";
import { applyDamageToActor } from "./damage-application.mjs";
import aggregateDamageRolls from "../../../dice/aggregate-damage-rolls.mjs";
import { scaleTypedDamage } from "../../../systems/legacy2-resistances.mjs";
import { canReverseOffensively, damageForReversalTarget } from "../../../systems/legacy2-spell-reversal.mjs";
import { registrarGatilhoDano } from "../../../systems/condicoes-dano.mjs";
import Ruleset from "../../../systems/ruleset.mjs";
import { activationChoices, energyConsumptionPlan, hasLegacy2Activation } from "../../activity/legacy2-activation.mjs";
import { reducaoCustoSeisOlhos } from "../../../systems/seis-olhos.mjs";

/* ── PAGADOR DE PA (invocação pode pagar pelo invocador) ──────────────────── */

function _paPayer(actor) {
  const flags = actor?.flags ?? {};
  const summon = flags.JujutsuLegacy?.summon ?? flags["jujutsu-system"]?.summon;
  if ( !summon?.origin || summon.consumeSummoner !== true ) return actor;
  let doc = null;
  try { doc = fromUuidSync(summon.origin); } catch { doc = null; }
  return doc?.actor ?? doc?.parent ?? actor;
}

// Retorna quanto o Seis Olhos reduz do custo de PA do ator.
// Desvendado = 2; Vendado = 1 (2.0). Sem o item ou modo = 0.
function _seisOlhosReduction(actor) {
  return reducaoCustoSeisOlhos(actor);
}

/* ── EXPLOSÃO OFENSIVA (diálogo de PA) ────────────────────────────────────── */

async function _paDialog(actor, profBonus, denomination) {
  const paDisp = actor.system?.energy?.generated ?? 0;
  // Impacto Ecoante (treinamento geral): amplia o limite de dados da Explosão
  // Ofensiva em +2 por rank (Base +2, Evolução +4, Perfeição +6). NPCs não têm
  // treinamentos — a leitura opcional cobre isso (limite normal).
  const ecoanteRank = actor.system?.trainings?.impactoEcoante?.rank ?? 0;
  const ecoanteBonus = ecoanteRank * 2;
  const maxPA = Math.min(profBonus + ecoanteBonus, paDisp);

  if ( maxPA === 0 ) return 0; // sem PA disponível, não pergunta

  return foundry.applications.api.DialogV2.wait(withMangaDialog(actor, {
    window: { title: "⚡ Explosão Ofensiva" },
    content: `
      <div style="padding: 8px 0;">
        <p style="margin:0 0 8px">Gastar PA para adicionar dados de dano?</p>
        <p style="margin:0 0 4px; font-size:12px; color:var(--jj2-manga-dialog-muted, #aaa);">
          PA Gerada disponível: <strong>${paDisp}</strong> &nbsp;|&nbsp;
          Máximo: <strong>${maxPA}</strong> d${denomination}${ecoanteBonus
            ? ` <span style="color:var(--jj2-manga-dialog-accent, #c0a0ff)">(limite ${profBonus} + ${ecoanteBonus} Impacto Ecoante)</span>`
            : ""}
        </p>
        <div style="display:flex; align-items:center; gap:8px; margin-top:8px;">
          <label style="flex:0 0 auto">Dados de PA:</label>
          <input type="number" id="jj-pa-input"
                 value="0" min="0" max="${maxPA}"
                 style="width:60px; text-align:center;">
          <span style="font-size:12px; color:var(--jj2-manga-dialog-muted, #aaa);">d${denomination} por dado</span>
        </div>
      </div>`,
    buttons: [
      {
        label:    "Confirmar",
        action:   "ok",
        default:  true,
        callback: (event, button, dialog) => {
          const input = dialog.element?.querySelector("#jj-pa-input") ?? document.querySelector("#jj-pa-input");
          return Math.max(0, Math.min(Number(input?.value ?? 0), maxPA));
        }
      },
      { label: "Sem PA", action: "skip", callback: () => 0 },
      { label: "Cancelar", action: "cancel", callback: () => null }
    ],
    rejectClose: false,
    close: () => null
  }));
}

async function _consumePA(actor, quantidade, reducaoJaAplicada = false) {
  // Se a técnica já teve custo de PA (activity targets), a redução do Seis
  // Olhos já foi aplicada lá — não aplica de novo na Explosão Ofensiva.
  const custo = reducaoJaAplicada ? quantidade : Math.max(0, quantidade - _seisOlhosReduction(actor));
  const payer = _paPayer(actor); // invocação → invocador; senão, o próprio
  const atual = payer.system?.energy?.generated ?? 0;
  if ( atual < custo ) {
    ui.notifications.warn(`${payer.name} não tem PA Gerada suficiente! (${atual} disponível, ${custo} necessário)`);
    return false;
  }
  await payer.update({ "system.energy.generated": atual - custo }, { isEnergySystem: true });
  if ( payer !== actor ) ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `🔗 <strong>${actor.name}</strong> (invocação) gastou <strong>${custo} PA Gerada</strong> de <strong>${payer.name}</strong>.`
  });
  return true;
}

/* ── CRÍTICO EXCEDENTE (acerto supera a CA em 10+) ─────────────────────────── */

/* ── CONTEXTO PENDENTE DE DANO (ataque → dano) ─────────────────────────────── */

const _pendingDamage = new Map(); // chave estável → contexto

/**
 * Chave estável de uma activity: o pipeline de uso roda sobre um CLONE do item
 * (mixin.use → item.clone com keepId), cujo uuid difere do original que o botão
 * de dano do card resolve depois — ids de item/activity são preservados no clone.
 */
function _stashKey(activity) {
  const item = activity?.item;
  return `${item?.actor?.uuid ?? item?.actor?.id ?? "?"}:${item?.id ?? "?"}:${activity?.id ?? "?"}`;
}

function _ensureExtras(activity) {
  const key = _stashKey(activity);
  let ctx = _pendingDamage.get(key);
  if ( !ctx ) {
    ctx = { rolls: [], masteryBonus: 0, fulgorAtivo: false };
    _pendingDamage.set(key, ctx);
  }
  return ctx;
}

/**
 * Kokusen (Fulgor Negro) ativo para o dano desta activity — o ataque tirou 20
 * natural e o Fulgor foi ativado. O dano automático então ROLA O BASE (sem os
 * dados dobrados do crítico) e o mini-card ×2,5 incide sobre esse base.
 * @param {Activity} activity A activity do ataque.
 * @returns {boolean}
 */
export function fulgorAtivoPara(activity) {
  const key = _stashKey(activity);
  return _pendingDamage.get(key)?.fulgorAtivo === true && _fulgorPendentes.get(key) === encontroAtual();
}

/**
 * Crítico Excedente ativo para o dano desta activity — o acerto superou a CA
 * do alvo na margem sem ser crítico. O dano automático rola como crítico
 * (dados dobrados), igual ao 20 natural sem Black Flash.
 * @param {Activity} activity A activity do ataque.
 * @returns {boolean}
 */
export function excedenteCriticoPara(activity) {
  return _pendingDamage.get(_stashKey(activity))?.excedenteCritico === true;
}

/**
 * Dados extras da técnica (Explosão Ofensiva, Maestria) — guardados para o dano.
 */
function _buildTechniqueExtras(actor, item, { paGastos = 0, physicalImpulse = Ruleset.isRestringido(actor) } = {}) {
  const rolls = [];
  if ( paGastos > 0 ) rolls.push({ parts: [`${paGastos * (physicalImpulse ? 2 : 1)}d`], label: physicalImpulse ? "Impulso Físico (PE)" : "⚡ Explosão Ofensiva (PA)", paDice: true });
  return { rolls, masteryBonus: getMasteryTechniqueBonus(actor, item) };
}

/**
 * Roda os diálogos Jujutsu antes da rolagem de ataque (Escala de Energia →
 * Explosão Ofensiva), consome o PA escolhido e guarda os dados extras que
 * serão injetados na rolagem de dano. Chamado por AttackActivity#rollAttack.
 * @returns {Promise<boolean>} `false` quando o jogador cancelou (não rola).
 */
export async function prepareJJAttackContext(activity) {
  if (Ruleset.isV2()) return true;
  const actor = activity?.item?.actor;
  const item = activity?.item;
  if ( !actor || !item ) return true;

  const damageParts = activity.damage?.parts ?? [];
  const isSpell = item.type === "spell";
  const profBonus = actor.system?.attributes?.prof ?? 2;
  const paDenomination = isSpell ? (damageParts[0]?.denomination ?? 6) : 4;

  // 1º — Escala de Energia: escolhe (não deduz) para permitir cancelar tudo.
  const escolhaEscala = await chooseJJScale({ actor, activity });
  if ( escolhaEscala === null ) return false;

  // 2º — Explosão Ofensiva: PA escolhido e consumido ANTES da rolagem.
  const paGastos = await _paDialog(actor, profBonus, paDenomination);
  if ( paGastos === null ) return false;
  if ( paGastos > 0 ) {
    const tecnicaTemCustoPA = (activity.consumption?.targets ?? []).some(
      t => t.target === "energy.generated" || t.target === "energy.total"
    );
    if ( !(await _consumePA(actor, paGastos, tecnicaTemCustoPA)) ) return false;
  }

  // 3º — Deduz o PA da escala e reserva o bônus para o dano.
  const escala = await applyScaleChoice({ actor, activity, incrementos: escolhaEscala.incrementos });

  const extras = _buildTechniqueExtras(actor, item, { paGastos });
  if ( escala.bonusFormula ) {
    extras.rolls.push({ parts: [escala.bonusFormula], label: "↗ Escala de Energia" });
  }
  // Denominação do dado de PA definida aqui (o preRollDamage injeta a fórmula).
  extras.paDenomination = paDenomination;
  _pendingDamage.set(_stashKey(activity), extras);
  return true;
}

/**
 * Pede a Escala de Energia para técnicas de dano/cura/salvaguarda (deduz na
 * hora) e guarda o contexto para a injeção no dano. Em salvaguardas sem etapa
 * de ataque, pergunta também a Explosão Ofensiva (PA). Chamado pelos wrappers
 * de `rollDamage` das activities (diálogo assíncrono não cabe em hook).
 * @returns {Promise<boolean>} `false` quando o jogador cancelou (não rola).
 */
export async function maybePromptJJScale(activity) {
  if (hasLegacy2Activation(activity)) return true; // Choices are made in activation; damage resolves their saved card snapshot.
  const actor = activity?.item?.actor;
  const item = activity?.item;
  if ( !actor || !item ) return true;
  const hasScale = !!(activity.jjScale?.formula ?? "").trim() || !!activity.jjScale?.enabled;
  const isSave = activity.type === "save";
  // Técnicas de dano/cura sem Escala e sem salvaguarda não abrem diálogo, mas a
  // Maestria 3 (bônus passivo) ainda precisa ser injetada no dano.
  const isDamageOrHeal = (activity.type === "damage") || (activity.type === "heal");
  if ( !hasScale && !isSave && !isDamageOrHeal ) return true;
  if ( _pendingDamage.has(_stashKey(activity)) ) return true; // contexto do ataque pendente

  let escolhaEscala = null;
  if ( hasScale ) {
    escolhaEscala = await chooseJJScale({ actor, activity });
    if ( escolhaEscala === null ) return false; // cancelado
  }

  // Salvaguarda: a Explosão Ofensiva (PA) é perguntada aqui, no dano.
  let paGastos = 0;
  if ( isSave && !Ruleset.isV2() ) {
    const damageParts = activity.damage?.parts ?? [];
    const isSpell = item.type === "spell";
    const paDenomination = isSpell ? (damageParts[0]?.denomination ?? 6) : 4;
    const profBonus = actor.system?.attributes?.prof ?? 2;
    const escolhido = await _paDialog(actor, profBonus, paDenomination);
    if ( escolhido === null ) return false;
    paGastos = escolhido;
    if ( paGastos > 0 ) {
      const tecnicaTemCustoPA = (activity.consumption?.targets ?? []).some(
        t => t.target === "energy.generated" || t.target === "energy.total"
      );
      if ( !(await _consumePA(actor, paGastos, tecnicaTemCustoPA)) ) return false;
    }
  }

  const escala = escolhaEscala
    ? await applyScaleChoice({ actor, activity, incrementos: escolhaEscala.incrementos })
    : { bonusFormula: null };

  const extras = _buildTechniqueExtras(actor, item, { paGastos });
  if ( escala.bonusFormula ) {
    extras.rolls.push({ parts: [escala.bonusFormula], label: "↗ Escala de Energia" });
  }
  const damageParts = activity.damage?.parts ?? [];
  extras.paDenomination = Ruleset.isV2() ? 4 : item.type === "spell" ? (damageParts[0]?.denomination ?? 6) : 4;
  _pendingDamage.set(_stashKey(activity), extras);
  return true;
}

/** Activation has already paid: reserve d4s for its damage without a second PA dialog or debit. */
export function stashLegacy2Activation(activity, choices, { origin } = {}) {
  const actor = activity.item.actor;
  const config = activationChoices(activity, choices);
  const extras = _buildTechniqueExtras(actor, activity.item, { paGastos: config.pa, physicalImpulse: config.physicalImpulse });
  extras.paDenomination = 4;
  const formula = scaleFormula(activity.jjScale?.formula, config.scale ?? 0);
  if (formula) extras.rolls.push({ parts: [formula], label: "Escala de Energia" });
  extras.origin = origin;
  extras.legacy2 = config;
  _pendingDamage.set(_stashKey(activity), extras);
}

/** Read the specific paid activation, including after reload or from another user's client. */
export function legacy2DamageContext(activity, config = {}) {
  const origin = config.jj2Origin;
  const message = origin ? game.messages?.get(origin) : null;
  const snapshot = message?.flags?.["jujutsu-system"]?.activation;
  const applied = snapshot?.damageApplied || (origin && Array.from(game.messages?.values?.() ?? [])
    .some(card => card.flags?.["jujutsu-system"]?.activationDamage === origin));
  const pending = _pendingDamage.get(_stashKey(activity));
  // The final attack dialog can explicitly change the use of reverse energy from the initial activation.
  const reverse = config.legacy2?.reversaoOfensiva;
  if (pending && pending.origin === origin && !applied) {
    if (reverse === undefined) return pending;
    return { ...pending, legacy2: { ...pending.legacy2, reversaoOfensiva: reverse } };
  }
  const choices = snapshot && !applied ? snapshot : {};
  const extras = _buildTechniqueExtras(activity.item.actor, activity.item, { paGastos: choices.pa ?? 0, physicalImpulse: choices.physicalImpulse === true });
  extras.legacy2 = !applied && reverse !== undefined ? { ...choices, reversaoOfensiva: reverse } : choices;
  extras.paDenomination = 4;
  const formula = scaleFormula(choices.scaleFormula ?? activity.jjScale?.formula, choices.scale ?? 0);
  if (formula) extras.rolls.push({ parts: [formula], label: "Escala de Energia" });
  return extras;
}

/** Paid dice remain until success. The new damage card records usage; its author need not own the old card. */
export async function finishLegacy2Damage(activity, config = {}) {
  const origin = config.jj2Origin;
  const pending = _pendingDamage.get(_stashKey(activity));
  if (pending?.origin === origin) _pendingDamage.delete(_stashKey(activity));
}

/** Direct attacks pay only after their configuration is accepted, before evaluating the roll. */
export async function commitLegacy2Attack(activity, choices, { prepaid = false } = {}) {
  if (!Ruleset.isV2()) return true;
  const config = activationChoices(activity, choices);
  if (!prepaid) {
    try {
      const plan = energyConsumptionPlan(activity, { consume: false, legacy2: config });
      if (Object.keys(plan.updates).length) await plan.payer.update(plan.updates, { isEnergySystem: true });
      stashLegacy2Activation(activity, config);
    } catch (error) { ui.notifications.warn(error.message); return false; }
  }
  return true;
}

/**
 * Consome o contexto pendente de uma activity (usado no dano).
 * @returns {object|null} O contexto, ou null se não houver.
 */
export function popPendingDamage(activity) {
  if ( !activity ) return null;
  const key = _stashKey(activity);
  const ctx = _pendingDamage.get(key) ?? null;
  _pendingDamage.delete(key);
  return ctx;
}

/* ── FULGOR NEGRO (×2,5) ───────────────────────────────────────────────────── */

// Ator+atividade com Fulgor ativado no ataque — o mini-card ×2,5 é postado no
// rollDamage e o estado sai daqui.
const _fulgorPendentes = new Map(); // stashKey → combate, sem invalidar outros dados já pagos
const encontroAtual = () => game.combat?.started ? game.combat.id ?? null : null;

function _fulgorCardHTML(actor, totalBase, totalMult, damageTypes, damages, standardDamage) {
  const tipos = JSON.stringify(damageTypes ?? []);
  const standard = standardDamage?.reduce((sum, damage) => sum + damage.value, 0);
  const standardData = standardDamage ? `data-standard-damage="${foundry.utils.escapeQuotes(JSON.stringify(standardDamage))}"` : "";
  return `
<div class="jj-fulgor-mini" data-amount="${totalMult}" data-damage-types="${foundry.utils.escapeQuotes(tipos)}" ${standardData} ${damages ? `data-damages="${foundry.utils.escapeQuotes(JSON.stringify(damages))}"` : ""}>
  <span class="jj-fulgor-label"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="m13 2-9 12h7l-1 8 10-12h-7z"/></svg> Fulgor Negro ×2,5</span>
  <span class="jj-fulgor-totals">${standardDamage ? `<strong>${standard}</strong> · Espíritos amaldiçoados <strong>${totalMult}</strong>` : `${totalBase} → <strong>${totalMult}</strong>`}</span>
  <button class="jj-fulgor-aplicar" data-action="jj-fulgor-aplicar">Aplicar</button>
</div>`;
}

/**
 * Pós-acerto: Fulgor Negro (dado natural) e Crítico Excedente (acerto ≥ CA do
 * alvo + 10, quando não é crítico) alimentam o stash do dano. Chamado com
 * await pelo wrapper de AttackActivity#rollAttack ENTRE a rolagem de acerto e
 * o dano automático — hook (Hooks.callAll) não awaita promessas, e aqui há
 * rolagem secundária/setFlag no caminho do Fulgor.
 * @param {Activity} activity A activity do ataque.
 * @param {D20Roll[]} rolls   Rolagens de acerto.
 */
export async function postJJAttackRoll(activity, rolls, { deferred = false } = {}) {
  const actor = activity?.item?.actor;
  if ( !actor ) return;
  const roll = rolls?.[0];
  if ( !roll ) return;
  const visibility = deferred && roll.parent ? combatRollMessage(roll.parent) : undefined;
  const audience = visibility && { blind: visibility.data.blind, whisper: visibility.data.whisper };

  const d20Results = roll.dice?.[0]?.results ?? [];
  const d20Ativo = (d20Results.find(r => !r.discarded) ?? d20Results[0])?.result;

  // ── CRÍTICO EXCEDENTE (auto) ────────────────────────────────────────────
  // Com um alvo marcado, se o acerto superar a CA dele na margem (10, ou 8
  // com Rastro da Desgraça) e NÃO for crítico, o dano é rolado como CRÍTICO —
  // mesmo funcionamento do 20 natural sem Black Flash: os dados de dano são
  // dobrados. Síncrono — o stash precisa estar pronto antes do dano automático.
  const noCriticals = flawPreventsCriticals(actor);
  let excedenteCritico = false;
  if ( !roll.isCritical && !noCriticals ) {
    const alvo = Array.from(game.user.targets ?? [])[0];
    const caAlvo = Number(alvo?.actor?.system?.attributes?.ac?.value);
    if ( Number.isFinite(caAlvo) && roll.total >= (caAlvo + margemExcedente(actor)) ) {
      excedenteCritico = true;
      if (!deferred) _ensureExtras(activity).excedenteCritico = true;
      ChatMessage.create({
        ...audience,
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<span class="jj-pa-badge" style="color:#50b0ff;border-color:#205080;">★ Crítico Excedente! (${roll.total} ≥ CA ${caAlvo}+${margemExcedente(actor)} — dados de dano dobrados)</span>`
      });
    }
  }

  // ── FULGOR NEGRO ────────────────────────────────────────────────────────
  const defenses = Array.from(game.user.targets ?? [], t => t.actor?.system?.attributes?.ac?.value).filter(Number.isFinite);
  const acertou = roll.isFumble ? false : !defenses.length ? undefined : roll.isCritical ? true
    : defenses.some(ac => roll.total >= ac);
  const isFulgor = await checkFulgorNegro(actor, d20Ativo, { audience, rollMode: visibility?.rollMode, acertou });
  if ( isFulgor && !deferred ) {
    _fulgorPendentes.set(_stashKey(activity), encontroAtual());
    _ensureExtras(activity).fulgorAtivo = true;
  }

  // ── CONDIÇÕES DE DANO (8.3) ─────────────────────────────────────────────
  // Crítico de 20 natural ou Fulgor Negro dispara a salvaguarda do alvo
  // quando o dano for aplicado (gatilho por atacante+alvo, com TTL).
  if ( (d20Ativo === 20 && !noCriticals) || isFulgor ) {
    const alvo = Array.from(game.user.targets ?? [])[0];
    if ( alvo?.actor && alvo.actor !== actor ) {
      registrarGatilhoDano(alvo.actor, {
        tipos: [...new Set((activity.damage?.parts ?? []).flatMap(p => Array.from(p.types ?? [])))],
        atacante: actor, fulgor: isFulgor
      });
      ChatMessage.create({
        ...audience,
        speaker: ChatMessage.getSpeaker({ actor }),
        content: `<span class="jj-pa-badge">☠️ ${isFulgor ? "Fulgor Negro" : "Crítico de 20 natural"} — ${alvo.actor.name} deverá passar na Salvaguarda quando o dano for aplicado.</span>`
      });
    }
  }
  return { excedenteCritico, fulgorAtivo: Boolean(isFulgor) };
}

/* ── HOOKS ─────────────────────────────────────────────────────────────────── */

(function _registerNativeCardHooks() {

  // Validação sem reservas ou gravações durante a configuração.
  Hooks.on("dnd5e.preUseActivity", (activity) => {
    const actor = activity?.item?.actor;
    if ( !actor ) return;
    const payer = _paPayer(actor);

    // PA da técnica (alvos energy.*): valida saldo líquido do Seis Olhos.
    for ( const target of Ruleset.isV2() ? [] : activity.consumption?.targets ?? [] ) {
      const isGerada = target.target === "energy.generated";
      const isTotal  = target.target === "energy.total";
      if ( !isGerada && !isTotal ) continue;
      const custo = Math.max(0, Number(target.value ?? 0) - _seisOlhosReduction(actor));
      if ( custo <= 0 ) continue;
      const atual = isGerada ? (payer.system?.energy?.generated ?? 0) : (payer.system?.energy?.total ?? 0);
      const label = isGerada ? "PA Gerada" : "PA Total";
      if ( atual < custo ) {
        ui.notifications.warn(`${payer.name} não tem ${label} suficiente! (${atual} disponível, ${custo} necessário)`);
        return false;
      }
    }

    try { planCustomResource(payer, activity); }
    catch (error) {
      ui.notifications.warn(error.message);
      return false;
    }
  });

  // Tira os alvos energy.* do consumo nativo e os debita manualmente
  // (preserva pagador de invocação, redução do Seis Olhos e a flag
  // isEnergySystem).
  Hooks.on("dnd5e.preActivityConsumption", (activity, usageConfig) => {
    if (Ruleset.isV2()) return; // Native awaited batch includes technique PA and offensive burst together.
    const actor = activity?.item?.actor;
    if ( !actor ) return;
    const targets = activity.consumption?.targets ?? [];
    const ehPA = i => {
      const t = targets[i]?.target;
      return (t === "energy.generated") || (t === "energy.total");
    };
    const consume = usageConfig?.consume;
    if ( !consume ) return;
    if ( Array.isArray(consume.resources) ) {
      if ( !consume.resources.some(ehPA) ) return;
      consume.resources = consume.resources.filter(i => !ehPA(i));
    } else if ( consume.resources === true ) {
      consume.resources = targets.map((_, i) => i).filter(i => !ehPA(i));
    } else return;

    // Débito manual pós-confirmação do diálogo.
    const payer = _paPayer(actor);
    (async () => {
      let gastoTotal = 0;
      let poolLabel = null;
      for ( const target of targets ) {
        const isGerada = target.target === "energy.generated";
        const isTotal  = target.target === "energy.total";
        if ( !isGerada && !isTotal ) continue;
        const custo = Math.max(0, Number(target.value ?? 0) - _seisOlhosReduction(actor));
        if ( custo <= 0 ) continue;
        const campo = isGerada ? "system.energy.generated" : "system.energy.total";
        const atual = isGerada ? (payer.system?.energy?.generated ?? 0) : (payer.system?.energy?.total ?? 0);
        const label = isGerada ? "PA Gerada" : "PA Total";
        if ( atual < custo ) {
          ui.notifications.warn(`${payer.name} não tem ${label} suficiente! (${atual} disponível, ${custo} necessário)`);
          continue;
        }
        await payer.update({ [campo]: atual - custo }, { isEnergySystem: true });
        gastoTotal += custo;
        poolLabel = (poolLabel === null || poolLabel === label) ? label : "PA";
      }
      if ( gastoTotal > 0 && payer !== actor ) {
        ChatMessage.create({
          speaker: ChatMessage.getSpeaker({ actor }),
          content: `🔗 <strong>${actor.name}</strong> (invocação) gastou <strong>${gastoTotal} ${poolLabel ?? "PA"}</strong> de <strong>${payer.name}</strong>.`
        });
      }
    })();
  });



  // Injeta os dados extras do ataque na rolagem de dano (síncrono).
  Hooks.on("dnd5e.preRollDamage", (config, dialog, message) => {
    const activity = config?.subject;
    if ( !activity ) return;
    const extras = Ruleset.isV2() ? legacy2DamageContext(activity, config) : popPendingDamage(activity);
    if ( !extras ) return;

    const rollData = activity.getRollData({ roll: { ability: config.ability, attackMode: config.attackMode } });
    const temDadoBase = (config.rolls ?? []).some(entry =>
      String((entry?.parts ?? []).join(" ")).match(/\d*d\d+/i));

    // Use the die actually rolled after changing the technique's gesture. A fixed hit has no die to copy.
    if (extras.legacy2?.reversaoOfensiva === true && canReverseOffensively(activity)) {
      const base = config.rolls?.[0];
      const faces = Number(String(base?.parts?.[0] ?? "").match(/(?:^|[^\w@])\d*d(\d+)/i)?.[1]);
      if (faces > 1) {
        if (message?.data) foundry.utils.setProperty(message.data, "flags.jujutsu-system.reversaoOfensiva", true);
        config.rolls.push({
          data: rollData, parts: [`2d${faces}`],
          options: { flavor: "Reversão Ofensiva", jj2ReversaoOfensiva: true, jj2InheritDamageType: true,
            type: base.options?.type, properties: base.options?.properties }
        });
      } else ui.notifications.warn("Reversão Ofensiva requer um dado de dano base. O dano fixo foi mantido.");
    }

    for ( const extra of extras.rolls ) {
      // Dado de PA: denominação resolvida no contexto do ataque/salvaguarda.
      const parts = extra.paDice
        ? extra.parts.map(p => String(p).replace(/d$/, `d${extras.paDenomination ?? 4}`))
        : extra.parts;
      config.rolls ??= [];
      config.rolls.push({
        data: rollData,
        parts,
        options: { flavor: extra.label, ...(Ruleset.isV2() ? {
          jj2InheritDamageType: true, type: config.rolls[0]?.options?.type
        } : {}) }
      });
    }
    // Maestria 3: modificador principal somado ao dano de técnicas — APENAS
    // quando o dano base é rolagem de dado (não em valores fixos).
    if ( extras.masteryBonus && temDadoBase ) {
      config.rolls.push({
        data: rollData,
        parts: [String(extras.masteryBonus)],
        options: { flavor: "★ Maestria" }
      });
    }
  });

  // Mini-card do Fulgor Negro: total ×2,5 com botão de aplicar.
  Hooks.on("dnd5e.rollDamage", (rolls, data) => {
    const activity = data?.subject;
    if ( !activity ) return;
    const key = _stashKey(activity);
    const pending = _fulgorPendentes.get(key) === encontroAtual();
    if (pending && data.config?.jj2CombatFulgor == null) _fulgorPendentes.delete(key);
    if ( !(data.config?.jj2CombatFulgor ?? pending) ) return;
    const message = data.config?.jj2CombatFulgor && rolls?.[0]?.parent;

    const actor = activity.item?.actor;
    const typed = Ruleset.isV2() ? aggregateDamageRolls(rolls ?? []).map(roll => ({
      type: roll.options.type, applyToTrauma: roll.options.applyToTrauma, applyToWounds: roll.options.applyToWounds,
      ...(roll.options.jj2ReversaoOfensiva ? { jj2ReversaoOfensiva: true } : {}),
      value: Math.max(0, roll.total)
    })) : null;
    const damages = typed ? scaleTypedDamage(typed, 2.5) : undefined;
    // Distribute rounding separately for non-curses, excluding the conditional dice before multiplication.
    const standardDamage = typed?.some(d => d.jj2ReversaoOfensiva)
      ? scaleTypedDamage(typed.filter(d => !d.jj2ReversaoOfensiva), 2.5) : undefined;
    const totalBase = typed ? typed.reduce((sum, damage) => sum + damage.value, 0) : (rolls ?? []).reduce((sum, r) => sum + (r?.total ?? 0), 0);
    const totalMult = damages ? damages.reduce((sum, damage) => sum + damage.value, 0) : Math.ceil(totalBase * 2.5);
    const damageTypes = typed ? [...new Set(typed.map(damage => damage.type).filter(Boolean))] : [...new Set((activity.damage?.parts ?? []).flatMap(p => Array.from(p.types ?? [])))];
    const baseDamage = typed?.find(damage => damage.type === damageTypes[0]);
    ChatMessage.create({
      ...(message ? { blind: message.blind, whisper: message.whisper } : {}),
      speaker: ChatMessage.getSpeaker({ actor }),
      content: _fulgorCardHTML(actor, totalBase, totalMult, damageTypes, damages, standardDamage),
      flags: { "jujutsu-system": { peculiarityDamageSource: { itemType: activity.item?.type,
        dice: peculiarityDamageDice(rolls ?? []),
         type: damageTypes[0], ...(baseDamage?.applyToTrauma ? { applyToTrauma: true } : {}),
         ...(baseDamage?.applyToWounds ? { applyToWounds: true } : {}) } } }
    });
  });

  // Botão "Aplicar" do mini-card do Fulgor Negro nos tokens selecionados.
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const root = html instanceof HTMLElement ? html : html?.[0];
    if ( !root ) return;
    if ( root.querySelector(".jujutsu-card") ) return; // card customizado legado
    root.querySelectorAll("[data-action='jj-fulgor-aplicar']").forEach(btn => {
      btn.addEventListener("click", async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const mini = btn.closest(".jj-fulgor-mini");
        if ( !mini ) return;
        const amount = Number(mini.dataset.amount ?? 0);
        let tipos = [];
        try { tipos = JSON.parse(mini.dataset.damageTypes || "[]"); } catch { tipos = []; }
        let damages, standardDamage;
        try {
          if (mini.dataset.damages) damages = JSON.parse(mini.dataset.damages);
          if (mini.dataset.standardDamage) standardDamage = JSON.parse(mini.dataset.standardDamage);
        } catch { return; }
        const tokens = canvas.tokens?.controlled ?? [];
        if ( !tokens.length ) {
          ui.notifications.warn("Selecione um ou mais tokens no canvas antes de aplicar o dano.");
          return;
        }
        const applied = [];
        for ( const token of tokens ) {
          if (!token.actor) continue;
          const eligible = damageForReversalTarget(token.actor, damages);
          const parts = eligible === damages ? damages : standardDamage ?? eligible;
          const total = parts === damages ? amount : parts.reduce((sum, damage) => sum + damage.value, 0);
          if (await applyDamageToActor(token.actor, total, { damageTypes: tipos, damages: parts, origin: message }) === false) return;
          applied.push(standardDamage ? `${token.name} (${total})` : token.name);
        }
        const summary = standardDamage ? "Dano de Fulgor Negro" : `${amount} de dano (Fulgor Negro)`;
        ui.notifications.info(`${summary} aplicado em: ${applied.join(", ")}`);
        btn.textContent = standardDamage ? "Aplicado" : `✓ ${amount} aplicado`;
        btn.disabled = true;
        btn.style.opacity = "0.6";
      });
    });
  });
})();
