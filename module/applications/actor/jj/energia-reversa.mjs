import { withMangaDialog } from "../../shared/manga-dialog-theme.mjs";
import Ruleset from "../../../systems/ruleset.mjs";
import { possuidas, reversaDespertada } from "../../../systems/especializacoes-2.mjs";
import { withActorWriteLock } from "../../../systems/legacy2-actor-write-lock.mjs";

/**
 * ── ENERGIA REVERSA (2.0) ───────────────────────────────────────────────────
 * Cada PER recupera Constituição em PV e Feridas; Espírito só na cura própria
 * com Corpo e Alma. Reversão Extrema
 * eleva o limite padrão por turno, sem regravar o ajuste da ficha.
 */

const MAXIMO_PADRAO_POR_RODADA = 3;
const PERMISSAO = "energiaReversaRodada";
const CUSTO_RECUPERACAO = 3;
const transacoes = new WeakSet();
const dialogos = new WeakSet();
const ofertas = new WeakMap();
const conversoesEmCurso = new WeakMap();
const turnoAtual = () => game.combat?.started
  ? `${game.combat.id}:${game.combat.round}:${game.combat.combatant?.id}` : null;
const integer = value => Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0;
const mesmoAtor = (a, b) => a === b || !!a?.uuid && a.uuid === b?.uuid;
const consciente = actor => Number(actor?.system?.attributes?.hp?.value) > 0
  && !["unconscious", "inconsciente", "jj-inconsciente"].some(status => actor.statuses?.has(status));

/** 1.0 keeps existing unlocks and gains natural awakening at character level 12. */
export function energiaReversaDisponivel(actor) {
  if (!actor) return false;
  if (Ruleset.isV2()) return reversaDespertada(actor);
  const items = Array.from(actor.items ?? []);
  const normalized = name => String(name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (items.some(item => item.type === "class" && ((item.identifier ?? item.system?.identifier) === "restringido"
    || normalized(item.name).includes("restringido")))) return false;
  return !!actor.system?.manipulation?.abilities?.energiaReversa?.unlocked
    || Number(actor.system?.details?.level ?? 0) >= 12
    || items.some(item => ["energia reversa", "regeneracao amaldicoada"].includes(normalized(item.name)));
}

/** Opportunities are bounded and cannot migrate to another encounter. */
function creditoRecuperacao(actor) {
  if (Ruleset.isV2()) {
    const oferta = ofertas.get(actor);
    if (!oferta || oferta.turno !== turnoAtual()) return 0;
    if (oferta.tipo === "descanso") return oferta.turno === null ? oferta.limite : 0;
    return possuidas(actor).includes("Regeneração por Fulgor") ? oferta.limite : 0;
  }
  const credit = actor.getFlag?.("jujutsu-system", "reversaRecuperacao");
  const combat = game.combat?.started ? game.combat : null;
  if (!energiaReversaDisponivel(actor)) return 0;
  if (credit?.tipo === "descanso" && !combat) return integer(credit.restante);
  if (credit?.tipo === "fulgor" && credit.combatId === (combat?.id ?? null)) return Math.min(10, integer(credit.restante));
  return 0;
}

/** Reconcile missed turn events without granting an allowance on global round changes. */
export function usoReversaNoCombate(actor, combate = game.combat) {
  const flag = actor?.getFlag?.("jujutsu-system", PERMISSAO);
  if (!combate?.started) return { pontos: 0 };
  const combatante = combate.combatant;
  const turnKey = combatante?.id && mesmoAtor(actor, combatante.actor) ? `${combate.round}:${combatante.id}` : null;
  if (flag?.combatId !== combate.id) return { pontos: 0, turnKey };
  // Old flags lack a turn key. Preserve same-round spending when loading an existing session.
  const turnoNovo = turnKey && (flag.turnKey ? flag.turnKey !== turnKey : integer(flag.rodada) < combate.round);
  return { pontos: turnoNovo ? 0 : integer(flag.pontos), turnKey: turnKey ?? flag.turnKey };
}

export function contextoEnergiaReversa(actor) {
  const reversa = actor?.system?.legacy2?.reverseEnergy ?? { value: 0, max: 30 };
  const combate = game.combat?.started ? game.combat : null;
  const rodada = combate?.round ?? null;
  // Spending stays counted across global round changes until this actor starts their next turn.
  const pontosNaRodada = usoReversaNoCombate(actor, combate).pontos;
  const max = integer(reversa.max ?? 30);
  const value = Ruleset.isV2() ? Math.min(max, integer(reversa.value)) : integer(reversa.value);
  const habilidades = Ruleset.isV2() ? possuidas(actor) : [];
  const extrema = habilidades.includes("Reversão Extrema");
  // As bases de Médico e Extrema já foram aplicadas antes dos efeitos ativos.
  const maximoRodada = integer(reversa.maxPerRound ?? MAXIMO_PADRAO_POR_RODADA);
  const marcas = Math.min(6, maximoRodada);
  const energia = integer(actor?.system?.energy?.total);
  const recuperavel = !energiaReversaDisponivel(actor) ? 0
    : Math.min(Math.max(0, max - value), Math.floor(energia / CUSTO_RECUPERACAO), creditoRecuperacao(actor));
  const cura = Ruleset.isV2() ? integer(actor?.system?.abilities?.con?.value ?? 1)
    : Math.max(1, integer(actor?.system?.details?.level));
  const reacao = Ruleset.isV2() && !!combate?.combatant && !mesmoAtor(actor, combate.combatant.actor);
  const custoReacao = reacao ? custoAcaoCura(actor, true) : 0;
  const custoReservas = custoAcaoCura(actor, false);
  const contexto = {
    value, max, energia, recuperavel, podeRecuperar: recuperavel > 0, custoRecuperacao: CUSTO_RECUPERACAO,
    pct: max ? Math.min(100, 100 * value / max) : 0,
    pontosNaRodada, restanteRodada: Math.max(0, maximoRodada - pontosNaRodada),
    rodadaPontos: Array.from({ length: marcas }, (_, index) => ({ usado: pontosNaRodada >= Math.ceil((index + 1) * maximoRodada / marcas) })),
    emCombate: rodada !== null,
    reacao, custoReacao, custoReservas,
    regeneracao: habilidades.includes("Regeneração de Feridas"), consciente: consciente(actor),
    curaEspirito: habilidades.includes("Corpo e Alma") && !Ruleset.spiritDisabled(),
    externa: habilidades.includes("Reversão Externa"), extrema,
    reservas: habilidades.includes("Recuperando Reservas"), fulgor: habilidades.includes("Regeneração por Fulgor"),
    maximoRodada, con: cura, cura
  };
  if (Ruleset.isV2()) {
    contexto.podeCurar = !impedimentoCuraReversa(actor, contexto);
    contexto.podeUsarReservas = podeRecuperarReservas(actor, contexto);
  }
  return contexto;
}

/** Native and tracker events share one reset per combatant turn. */
export async function resetarUsoReversaNoTurno(actor, combate, combatante = combate?.combatant) {
  if (!energiaReversaDisponivel(actor) || !combate?.started || !actor?.system?.legacy2?.reverseEnergy) return false;
  const { id: combatId, round: rodada } = combate;
  const turnKey = combatante?.id ? `${rodada}:${combatante.id}` : null;
  return withActorWriteLock(actor, "cura", async () => {
    // O turno ou o contador podem ter mudado durante a espera pela vez de gravar.
    if (!combate.started || combate.round !== rodada || game.combat?.id !== combatId
      || (combate.combatant?.id && combate.combatant.id !== combatante?.id)
      || (combatante?.actor && !mesmoAtor(actor, combatante.actor)) || !energiaReversaDisponivel(actor)) return false;
    const flag = actor.getFlag?.("jujutsu-system", PERMISSAO);
    if (flag?.combatId === combatId && (turnKey ? flag.turnKey === turnKey : integer(flag.pontos) === 0)) return false;
    const salvo = await actor.update({ [`flags.jujutsu-system.${PERMISSAO}`]: {
      combatId, rodada, pontos: 0, ...(turnKey ? { turnKey } : {}),
      ...(!Ruleset.isV2() ? { dadosEmergencia: 0, bonusEmergencia: false } : {})
    } });
    const atual = actor.getFlag?.("jujutsu-system", PERMISSAO);
    return salvo !== false && atual?.combatId === combatId && atual.pontos === 0 && (!turnKey || atual.turnKey === turnKey);
  });
}

/** Detect entry into an actual turn, including changes to initiative order. */
async function resetarAoTrocarTurno(combate, anterior, atual, userId) {
  if (!combate.started || !atual?.combatantId) return;
  if (anterior?.combatantId === atual.combatantId && anterior.round === atual.round) return;
  const combatante = combate.combatants?.get(atual.combatantId) ?? combate.combatant;
  const actor = combatante?.actor;
  if (!actor) return;
  // Prefer the GM who advances the tracker: another GM session may still run older code.
  const autor = game.users?.get?.(userId ?? combate._stats?.lastModifiedBy);
  const autoridade = (autor?.active && autor.isGM ? autor : null) ?? game.users?.activeGM
    ?? game.users?.find?.(user => user.active && actor.testUserPermission?.(user, "OWNER"));
  if (autoridade ? autoridade.id !== game.user.id : !(game.user.isGM || actor.isOwner)) return;
  await resetarUsoReversaNoTurno(actor, combate, combatante);
}

Hooks.on("updateCombat", (combate, alteracoes, options, userId) => {
  if (options?.turnEvents === false || !("turn" in alteracoes || "round" in alteracoes)) return;
  return resetarAoTrocarTurno(combate, combate.previous, combate.current, userId);
});
Hooks.on("combatTurnChange", (combate, anterior, atual) => resetarAoTrocarTurno(combate, anterior, atual));

/** Na 2.0 o crédito existe só durante a escolha daquela ocasião, sem acumular usos para depois. */
async function oferecerConversao(actor, tipo, confirmarAcerto = false) {
  if (!Ruleset.isV2() || !actor?.isOwner || ofertas.has(actor) || !energiaReversaDisponivel(actor)) return false;
  const ctx = contextoEnergiaReversa(actor);
  if (tipo === "descanso" ? ctx.emCombate : !ctx.fulgor) return false;
  const limite = Math.min(ctx.max - ctx.value, Math.floor(ctx.energia / CUSTO_RECUPERACAO),
    tipo === "fulgor" ? 10 : Infinity);
  if (limite < 1) return false;
  ofertas.set(actor, { tipo, turno: turnoAtual(), limite, confirmarAcerto });
  try { return await escolherRecuperacaoReversa(actor); }
  finally { ofertas.delete(actor); }
}

Hooks.on("dnd5e.restCompleted", (actor, result) => {
  if (result?.longRest ?? result?.type === "long") return oferecerConversao(actor, "descanso");
});
Hooks.on("jujutsu.fulgorNegro", (actor, { manual, acertou } = {}) => {
  if (manual || acertou === false || !actor?.isOwner || !Ruleset.isV2()) return;
  // Cada acerto dá uma oportunidade. Não sobreponha os diálogos de um ataque múltiplo.
  const turno = turnoAtual();
  const converter = () => turno === turnoAtual() && oferecerConversao(actor, "fulgor", acertou !== true);
  const anterior = conversoesEmCurso.get(actor);
  const pendente = anterior ? anterior.then(converter, converter) : converter();
  conversoesEmCurso.set(actor, pendente);
  return pendente.finally(() => {
    if (conversoesEmCurso.get(actor) === pendente) conversoesEmCurso.delete(actor);
  });
});

// O usuário não pode confirmar duas vezes a mesma operação. Curadores diferentes
// aguardam a gravação do alvo em comum, na mesma ordem em todos os clientes.
async function transacaoReversa(actor, alvo, efetivar) {
  if (transacoes.has(actor)) return false;
  const turno = turnoAtual(), v2 = Ruleset.isV2();
  transacoes.add(actor);
  try {
    if (!v2) return await efetivar();
    const fichas = alvo === actor ? [actor] : [actor, alvo].sort((a, b) =>
      String(a.uuid) < String(b.uuid) ? -1 : String(a.uuid) > String(b.uuid) ? 1 : 0);
    const executar = indice => {
      if (indice < fichas.length) return withActorWriteLock(fichas[indice], "cura", () => executar(indice + 1));
      if (turno !== turnoAtual() || !Ruleset.isV2() || !energiaReversaDisponivel(actor)
        || actor.isOwner === false || alvo.isOwner === false) return false;
      return efetivar();
    };
    return await executar(0);
  } finally { transacoes.delete(actor); }
}

/** Convert total cursed energy into PER; refinement and the healing round allowance remain intact. */
export async function recuperarEnergiaReversa(actor, pontos = 1) {
  if (!energiaReversaDisponivel(actor) || actor.isOwner === false || transacoes.has(actor)) return false;
  const quantidade = Number(pontos);
  return transacaoReversa(actor, actor, async () => {
    const context = contextoEnergiaReversa(actor);
    if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > context.recuperavel) {
      ui.notifications.warn(creditoRecuperacao(actor) === 0
        ? "Converta energia após um descanso longo ou um Fulgor Negro (até 10 PER por Fulgor)."
        : "Confira o saldo de Energia Total e a capacidade. Recuperar 1 PER custa 3 PA.");
      return false;
    }
    const custo = quantidade * CUSTO_RECUPERACAO;
    const updates = { "system.energy.total": context.energia - custo,
      "system.legacy2.reverseEnergy.value": context.value + quantidade };
    if (!Ruleset.isV2()) updates["flags.jujutsu-system.reversaRecuperacao.restante"] = creditoRecuperacao(actor) - quantidade;
    const saved = await actor.update(updates, { isEnergySystem: true });
    if (saved === false || actor.system.energy.total !== context.energia - custo
      || actor.system.legacy2.reverseEnergy.value !== context.value + quantidade) return false;
    ofertas.delete(actor);
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
      content: `<strong>${foundry.utils.escapeHTML(actor.name)}</strong> converte <strong>${custo} PA</strong> de Energia Total em <strong>${quantidade} PER</strong>.` });
    return true;
  });
}

/** Select a quantity, preview its cost, then revalidate the live actor balance on acceptance. */
export async function escolherRecuperacaoReversa(actor) {
  if (!energiaReversaDisponivel(actor) || actor.isOwner === false || dialogos.has(actor)) return false;
  const context = contextoEnergiaReversa(actor);
  if (!context.podeRecuperar) return recuperarEnergiaReversa(actor, 1);
  const oferta = ofertas.get(actor);
  dialogos.add(actor);
  try {
    const quantidade = await foundry.applications.api.DialogV2.wait(withMangaDialog(actor, {
      classes: ["dnd5e2", "jj2-document", "jj2-er-recovery-dialog"],
      window: { title: oferta?.tipo === "fulgor" ? "Regeneração por Fulgor" : "Recuperar Energia Reversa" },
      content: `<div class="jj2-er-recovery-form">
        <p>Converta Energia Total em Energia Reversa.</p>
        ${oferta?.confirmarAcerto ? "<p>Confirme a conversão somente se o Fulgor Negro acertou uma criatura.</p>" : ""}
        <label class="jj2-er-quantity">PER a recuperar <input type="number" name="per" value="1" min="1" max="${context.recuperavel}" step="1" required></label>
        <div class="jj2-er-conversion"><strong><output data-er-cost>3</output> PA</strong><span aria-hidden="true">→</span><strong><output data-er-gain>1</output> PER</strong></div>
        <p class="hint">${context.energia} PA de Energia Total disponíveis. Até ${context.recuperavel} PER nesta conversão.</p>
      </div>`,
      render: (event, dialog) => {
        const root = dialog.element;
        const input = root.querySelector('[name="per"]');
        const preview = () => {
          const amount = Number(input.value);
          const valid = Number.isInteger(amount) && amount >= 1 && amount <= context.recuperavel;
          root.querySelector('[data-er-cost]').textContent = valid ? String(amount * CUSTO_RECUPERACAO) : "—";
          root.querySelector('[data-er-gain]').textContent = valid ? String(amount) : "—";
          const button = root.querySelector('[data-action="recover"]');
          if (button) button.disabled = !valid;
        };
        input.addEventListener("input", preview);
        preview();
      },
      buttons: [{ action: "recover", label: oferta?.confirmarAcerto ? "Acertei e quero converter" : "Converter",
        default: !oferta?.confirmarAcerto,
        callback: (event, button, dialog) => Number(dialog.element.querySelector('[name="per"]').value) },
      { action: "cancel", label: "Cancelar", default: !!oferta?.confirmarAcerto, callback: () => false }],
      rejectClose: false, close: () => null
    }));
    if (typeof quantidade !== "number") return false;
    return await recuperarEnergiaReversa(actor, quantidade);
  } finally { dialogos.delete(actor); }
}

function avisar(mensagem) {
  ui.notifications.warn(mensagem);
  return false;
}

function custoAcaoCura(actor, reacao) {
  return 1 + (actor.statuses?.has("jj-desorientado") ? 1 : 0)
    + (reacao && actor.statuses?.has("jj-incapacitado") ? 1 : 0);
}

function impedimentoAcaoCura(actor, reacao) {
  if (actor.statuses?.has("jj-paralisado")) return "Um personagem Paralisado não pode realizar ações.";
  if (actor.statuses?.has("jj-enfurecido")) return "Um personagem Enfurecido só pode gastar ações com ataques.";
  if (reacao && actor.statuses?.has("jj-desatento")) return "Um personagem Desatento não pode realizar reações.";
  if (reacao && actor.statuses?.has("jj-bebado")) return "Um personagem Bêbado não pode realizar reações.";
  return null;
}

function podeRecuperarReservas(actor, ctx) {
  const hp = actor.system.attributes?.hp;
  return ctx.reservas && !ctx.value && ctx.consciente && !ctx.reacao && ctx.con > 0
    && !actor.statuses?.has("jj-energia-esgotada") && !impedimentoAcaoCura(actor, false)
    && integer(actor.system.energy?.generated) >= 2
    && integer(actor.system.legacy2.actions?.value) >= ctx.custoReservas && hp.value < (hp.effectiveMax ?? hp.max);
}

/** Recupere apenas PV. A reserva vazia não permite trocar esta ação por uma reação. */
export async function recuperarReservas(actor) {
  if (!Ruleset.isV2() || !actor?.isOwner || !energiaReversaDisponivel(actor)) return false;
  const { podeUsarReservas, custoReservas } = contextoEnergiaReversa(actor);
  const acoes = custoReservas === 1 ? "1 ação" : `${custoReservas} ações`;
  if (!podeUsarReservas) return avisar(`Recuperando Reservas exige 0 PER, PV a recuperar, 2 PA refinados e ${acoes} no seu turno.`);
  const podeUsar = () => {
    const atual = contextoEnergiaReversa(actor);
    return atual.podeUsarReservas && atual.custoReservas === custoReservas;
  };
  return transacaoReversa(actor, actor, async () => {
    if (!podeUsar()) return false;
    const turno = turnoAtual();
    const roll = await new Roll("1d4").evaluate();
    if (turno !== turnoAtual() || !Ruleset.isV2() || !actor.isOwner || !energiaReversaDisponivel(actor) || !podeUsar()) return false;
    const hp = actor.system.attributes.hp;
    const recuperados = Math.min(integer(roll.total), contextoEnergiaReversa(actor).con, (hp.effectiveMax ?? hp.max) - hp.value);
    if (recuperados < 1) return false;
    const updates = { "system.energy.generated": actor.system.energy.generated - 2,
      "system.legacy2.actions.value": actor.system.legacy2.actions.value - custoReservas,
      "system.attributes.hp.value": hp.value + recuperados };
    if (await actor.update(updates, { isEnergySystem: true }) === false || !gravado(actor, updates)) return false;
    await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }),
      flavor: `Recuperando Reservas · 2 PA refinados e ${acoes} · ${recuperados} PV recuperados` });
    return true;
  });
}

const gravado = (actor, updates) => Object.entries(updates).every(([path, value]) =>
  path.split(".").reduce((data, key) => data?.[key], actor) === value);

/** As mesmas restrições valem na escolha, na aprovação e ao gravar a cura. */
export function impedimentoCuraReversa(actor, context, { externo = false, membro = false, pago = false } = {}) {
  if ((membro || externo || context.reacao) && !context.consciente) return "É necessário estar consciente para realizar esta cura.";
  if (actor.statuses?.has("jj-energia-esgotada")) return "Energia Esgotada impede o uso de habilidades.";
  if (context.reacao) {
    const bloqueio = impedimentoAcaoCura(actor, true);
    if (bloqueio) return bloqueio;
    if (!pago && integer(actor.system.legacy2?.actions?.value) < context.custoReacao) {
      return `Você precisa de ${context.custoReacao} ${context.custoReacao === 1 ? "Ponto" : "Pontos"} de Ação para reagir.`;
    }
  }
  if (externo && !context.externa) return "É preciso aprender Reversão Externa para curar outra criatura.";
  if (membro && !context.regeneracao) return "Aprenda Regeneração de Feridas para restaurar membros.";
  if (membro && externo && !context.extrema) return "Aprenda Reversão Extrema para restaurar membros de outra criatura.";
  return null;
}

// Calcule os valores com os dados atuais do alvo, inclusive quando recebeu dano
// enquanto a ficha do curador era atualizada. Não altere Trauma.
function calcularCura(alvo, cura, metade, v2, curarEspirito = false) {
  const updates = {};
  const hp = alvo.system.attributes.hp;
  const feridas = v2 ? integer(alvo.system.legacy2?.wounds?.value) : 0;
  const feridasFinais = Math.max(0, feridas - cura);
  const feridasCuradas = feridas - feridasFinais;
  if (feridasCuradas > 0) updates["system.legacy2.wounds.value"] = feridasFinais;
  const espirito = v2 && curarEspirito && !Ruleset.spiritDisabled() ? alvo.system.legacy2?.espirito : null;
  const espiritoAtual = integer(espirito?.value);
  const espiritoCurado = Math.min(cura, Math.max(0, integer(espirito?.max) - espiritoAtual));
  if (espiritoCurado > 0) updates["system.legacy2.espirito.value"] = espiritoAtual + espiritoCurado;
  const teto = Math.max(0, feridasCuradas > 0
    ? Number(hp.max ?? 0) - Math.floor(feridasFinais / 2) + Number(hp.tempmax ?? 0)
    : Number(hp.effectiveMax ?? hp.max ?? 0));
  const atual = Number(hp.value ?? 0);
  const pvRecuperados = Math.max(0, Math.min(teto - atual, metade ? Math.floor(cura / 2) : cura));
  if (pvRecuperados > 0) updates["system.attributes.hp.value"] = atual + pvRecuperados;
  return { updates, feridasCuradas, espiritoCurado, pvRecuperados };
}

// Devolva apenas os recursos desta operação, sem restaurar saldos antigos de outro gasto.
async function estornarCura(actor, pontos, ctx, saldoAnterior, uso) {
  const dados = actor.system.legacy2;
  const { custoReacao } = ctx;
  const saldo = integer(dados.reverseEnergy.value), max = integer(dados.reverseEnergy.max ?? 30);
  // Uma tentativa recusada não deve descartar um excedente anterior, nem criar crédito
  // se outra alteração tiver modificado o saldo ou o teto durante a gravação do alvo.
  const devolverOriginal = saldoAnterior > ctx.max && max === ctx.max && saldo === ctx.value - pontos;
  const updates = { "system.legacy2.reverseEnergy.value": devolverOriginal ? saldoAnterior : Math.min(max, saldo + pontos) };
  const atual = actor.getFlag?.("jujutsu-system", PERMISSAO);
  // Antes do primeiro turno a chave pode ser nula (atividade) ou omitida (cura).
  const mesmoTurno = uso && uso.combatId === atual?.combatId && (uso.turnKey ?? null) === (atual.turnKey ?? null);
  if (mesmoTurno) {
    updates[`flags.jujutsu-system.${PERMISSAO}`] = { ...atual, pontos: Math.max(0, integer(atual.pontos) - pontos) };
  }
  if (custoReacao && (!uso || mesmoTurno)) {
    updates["system.legacy2.actions.value"] = Math.min(dados.actions.max ?? Infinity, integer(dados.actions.value) + custoReacao);
  }
  if (await actor.update(updates) === false || actor.system.legacy2.reverseEnergy.value !== updates["system.legacy2.reverseEnergy.value"]) {
    throw new Error("Não foi possível devolver os recursos da cura. Confira a ficha do curador.");
  }
}

/** O atalho antigo de 2 PER restaura um membro. A cura comum da 2.0 passa membro=false explicitamente. */
export async function usarEnergiaReversa(actor, pontos = 1, {
  alvo = actor, metade = false, membro = pontos === 2, solicitanteId, custoConfirmado
} = {}) {
  if (!energiaReversaDisponivel(actor) || actor.isOwner === false || transacoes.has(actor)) return false;
  const v2 = Ruleset.isV2();
  if (!Number.isInteger(pontos) || pontos < 1 || pontos > (v2 ? 3 : 2) || (membro && pontos !== 2)) return false;
  if (!v2) membro = pontos === 2;
  if (mesmoAtor(actor, alvo)) alvo = actor;
  if (!alvo?.system?.attributes?.hp || alvo.isOwner === false) return false;
  const externo = alvo !== actor;
  if (!v2 && externo && !actor.system?.manipulation?.abilities?.energiaFlexivel?.unlocked) return false;
  return transacaoReversa(actor, alvo, async () => {
    const ctx = contextoEnergiaReversa(actor);
    const turno = turnoAtual();
    const motivo = v2 ? impedimentoCuraReversa(actor, ctx, { externo, membro })
      : membro && !ctx.consciente ? "É necessário estar consciente para regenerar um membro perdido." : null;
    if (motivo) return avisar(motivo);
    const acoes = integer(actor.system.legacy2?.actions?.value);
    if (custoConfirmado !== undefined && custoConfirmado !== ctx.custoReacao) {
      return avisar("O custo da reação mudou. Escolha a cura novamente.");
    }
    if (ctx.value < pontos) return avisar(`Energia Reversa insuficiente. São necessários ${pontos} PER e você tem ${ctx.value}.`);
    if (ctx.emCombate && pontos > ctx.restanteRodada) {
      return avisar(`Máximo de ${ctx.maximoRodada} PER por rodada. Você já usou ${ctx.pontosNaRodada}. O limite renova no início do seu turno.`);
    }
    const calcular = () => calcularCura(alvo, ctx.cura * pontos, v2 ? externo : metade, v2,
      !externo && ctx.curaEspirito);
    let cura = calcular();
    const semEfeito = () => v2 && !membro && !Object.keys(cura.updates).length;
    if (semEfeito()) return avisar("Esta cura não recuperaria nenhum ponto.");
    const saldoAnterior = integer(actor.system.legacy2.reverseEnergy.value);
    const updates = { "system.legacy2.reverseEnergy.value": ctx.value - pontos };
    if (ctx.reacao) updates["system.legacy2.actions.value"] = acoes - ctx.custoReacao;
    if (!externo) Object.assign(updates, cura.updates);
    const uso = usoReversaNoCombate(actor);
    if (ctx.emCombate) {
      const anterior = actor.getFlag?.("jujutsu-system", PERMISSAO);
      updates[`flags.jujutsu-system.${PERMISSAO}`] = {
        ...(!v2 ? anterior : {}),
        combatId: game.combat.id, rodada: game.combat.round, pontos: uso.pontos + pontos,
        ...(uso.turnKey || anterior?.turnKey ? { turnKey: uso.turnKey ?? null } : {})
      };
    }
    if (solicitanteId !== undefined) {
      const autor = game.users.get(solicitanteId);
      if (!autor || !game.user.isGM || game.users.activeGM?.id !== game.user.id
        || !actor.testUserPermission(autor, "OWNER")) return false;
    }
    if (await actor.update(updates) === false || integer(actor.system.legacy2.reverseEnergy.value) !== ctx.value - pontos) return false;
    if (externo) {
      try {
        const atual = v2 && contextoEnergiaReversa(actor);
        if (v2 && (turno !== turnoAtual() || !energiaReversaDisponivel(actor) || atual.custoReacao !== ctx.custoReacao
          || impedimentoCuraReversa(actor, atual, { externo, membro, pago: true }))) {
          throw new Error("O turno ou as condições do curador mudaram.");
        }
        cura = calcular();
        if (semEfeito()) throw new Error("O alvo já recuperou todos os pontos.");
        if (Object.keys(cura.updates).length) {
          const saved = await alvo.update(cura.updates);
          if (saved === false || !gravado(alvo, cura.updates)) throw new Error("A ficha do alvo recusou a cura.");
        }
      }
      catch (error) {
        await estornarCura(actor, pontos, ctx, saldoAnterior, updates[`flags.jujutsu-system.${PERMISSAO}`]);
        throw error;
      }
    }
    const detalhe = `recupera <strong>${cura.pvRecuperados} PV</strong>`
      + (cura.espiritoCurado > 0 ? ` e <strong>${cura.espiritoCurado} de Espírito</strong>` : "")
      + (cura.feridasCuradas > 0 ? ` e cura <strong>${cura.feridasCuradas} ferimentos</strong>` : "")
      + (membro ? " e recupera <strong>um membro perdido</strong>" : "");
    const rodadaTexto = ctx.emCombate ? ` (${uso.pontos + pontos}/${ctx.maximoRodada} PER desde o início do seu turno)` : "";
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }),
      content: `<strong>${foundry.utils.escapeHTML(actor.name)}</strong> usa ${pontos} PER de Energia Reversa`
        + (ctx.reacao ? ` como reação (${ctx.custoReacao} ${ctx.custoReacao === 1 ? "Ponto" : "Pontos"} de Ação)` : "")
        + (externo ? `. <strong>${foundry.utils.escapeHTML(alvo.name)}</strong> ` : " e ")
        + `${detalhe}.${rodadaTexto}` });
    return true;
  });
}

// A mesma ficha pode pertencer a mais de um combate.
Hooks.on("deleteCombat", async (combat) => {
  if (!game.user.isGM) return;
  for (const { actor } of combat.combatants.values()) {
    if (!actor) continue;
    await withActorWriteLock(actor, "cura", () => {
      if (actor.getFlag?.("jujutsu-system", PERMISSAO)?.combatId === combat.id) {
        return actor.unsetFlag?.("jujutsu-system", PERMISSAO);
      }
    });
  }
});
