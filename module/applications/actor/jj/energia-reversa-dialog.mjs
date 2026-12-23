import Ruleset from "../../../systems/ruleset.mjs";
import { withMangaDialog } from "../../shared/manga-dialog-theme.mjs";
import { contextoEnergiaReversa, energiaReversaDisponivel, impedimentoCuraReversa, usarEnergiaReversa } from "./energia-reversa.mjs";

const dialogos = new WeakSet();
const escapar = nome => foundry.utils.escapeHTML(String(nome));
const turno = () => game.combat?.started
  ? `${game.combat.id}:${game.combat.round}:${game.combat.combatant?.id}` : null;
const erro = texto => { ui.notifications.warn(texto); return false; };
const custoReacao = ctx => `${ctx.custoReacao} ${ctx.custoReacao === 1 ? "Ponto" : "Pontos"} de Ação`;

/** Só o dono da ficha ou o Narrador aplica a cura. Pedir autorização não consome recursos. */
async function pedirCura(actor, alvo, pontos, membro, custoConfirmado) {
  const gm = game.users?.activeGM;
  if (!gm) return erro("É preciso um Narrador conectado para aplicar a cura nessa ficha.");
  const pedido = await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }), whisper: [gm.id],
    content: `<strong>${escapar(actor.name)}</strong> solicita ${membro ? "regeneração de membro" : "cura"} de ${escapar(alvo.name)} (${pontos} PER).`,
    flags: { "jujutsu-system": { pedidoReversa: { origem: actor.uuid, alvo: alvo.uuid, pontos, membro, custoConfirmado, turno: turno() } } }
  });
  return !!pedido || erro("Não foi possível pedir autorização ao Narrador.");
}

Hooks.on("createChatMessage", async (message, options, userId) => {
  const pedido = message.flags?.["jujutsu-system"]?.pedidoReversa;
  if (!pedido || !game.user.isGM || game.users.activeGM?.id !== game.user.id || !Ruleset.isV2()) return;
  const autor = game.users.get(userId);
  const { origem, alvo: destino, pontos, membro } = pedido;
  if (!autor || message.author?.id !== userId || !message.whisper?.includes(game.user.id)
    || !Number.isInteger(pontos) || pontos < 1 || pontos > 3 || typeof membro !== "boolean" || (membro && pontos !== 2)
    || typeof origem !== "string" || typeof destino !== "string" || origem === destino || pedido.turno !== turno()) return;
  const [actor, alvo] = await Promise.all([fromUuid(origem), fromUuid(destino)]);
  if (![actor, alvo].every(doc => doc?.documentName === "Actor" && !doc.pack && ["character", "npc"].includes(doc.type))
    || !actor.testUserPermission(autor, "OWNER") || !energiaReversaDisponivel(actor)) return;
  const ctx = contextoEnergiaReversa(actor);
  if (impedimentoCuraReversa(actor, ctx, { membro, externo: true })
    || (pedido.custoConfirmado !== undefined && pedido.custoConfirmado !== ctx.custoReacao)) return;
  const confirmou = await foundry.applications.api.DialogV2.confirm(withMangaDialog(actor, {
    window: { title: "Reversão Externa" }, position: { width: 370, height: "auto" },
    content: `<p><strong>${escapar(actor.name)}</strong> quer ${membro ? "restaurar um membro de" : "curar"} <strong>${escapar(alvo.name)}</strong>.</p>
      <p>Custo de ${pontos} PER${ctx.reacao ? " e " + custoReacao(ctx) : ""}.</p>`,
    rejectClose: false
  }));
  try {
    if (confirmou && pedido.turno === turno() && actor.testUserPermission(autor, "OWNER")
      && game.users.activeGM?.id === game.user.id && Ruleset.isV2()
      && await usarEnergiaReversa(actor, pontos, { alvo, membro, solicitanteId: userId, custoConfirmado: ctx.custoReacao })) return;
  } catch (error) {
    console.error(error);
    ui.notifications.warn(error.message);
    return ChatMessage.create({ whisper: [userId], content: "Aconteceu um erro ao aplicar a Reversão Externa. Confira os saldos com o Narrador." });
  }
  await ChatMessage.create({ whisper: [userId], content: "A Reversão Externa não foi aplicada. Nenhum recurso foi gasto." });
});

/** Escolha explícita evita curar um inimigo ainda marcado como alvo do último ataque. */
export async function escolherCuraReversa(actor, membro = false) {
  if (!Ruleset.isV2() || !actor?.isOwner || !energiaReversaDisponivel(actor) || dialogos.has(actor)) return false;
  const ctx = contextoEnergiaReversa(actor);
  const motivo = impedimentoCuraReversa(actor, ctx, { membro });
  if (motivo) return erro(motivo);
  const maximo = Math.min(3, ctx.value, ctx.emCombate ? ctx.restanteRodada : Infinity);
  if (maximo < (membro ? 2 : 1)) return erro("PER insuficientes na reserva ou no limite deste turno.");
  const externa = !impedimentoCuraReversa(actor, ctx, { externo: true, membro });
  const alvos = [actor];
  if (externa) {
    for (const { actor: alvo } of game.user.targets ?? []) {
      if (alvo && ["character", "npc"].includes(alvo.type) && !alvos.some(a => a.uuid === alvo.uuid)) alvos.push(alvo);
    }
  }
  const atual = turno();
  dialogos.add(actor);
  try {
    const escolha = await foundry.applications.api.DialogV2.wait(withMangaDialog(actor, {
      position: { width: 370, height: "auto" },
      window: { title: membro ? "Restaurar membro" : "Curar com Energia Reversa" },
      content: `<div class="jj2-extra-resource-config">
        ${alvos.length > 1 ? `<label class="form-group">Alvo<select name="alvo">${alvos.map((alvo, i) =>
          `<option value="${i}">${escapar(alvo.name)}${i === 0 ? " (você)" : ""}</option>`).join("")}</select></label>` : ""}
        ${externa ? `<p class="hint">${alvos.length > 1 ? "Outras criaturas recuperam metade dos PV." : "Para curar outra criatura, marque o alvo antes de abrir esta janela."}</p>` : ""}
        ${!Ruleset.spiritDisabled() ? `<p class="hint">${ctx.curaEspirito ? "Corpo e Alma: recupera Espírito somente ao curar a si mesmo." : "Para recuperar Espírito com Energia Reversa, aprenda Corpo e Alma."}</p>` : ""}
        ${membro ? "<p>Restaurar um membro custa 2 PER.</p>" : `<label class="form-group">Gastar<select name="per">
          ${Array.from({ length: maximo }, (_, i) => `<option value="${i + 1}">${i + 1} PER</option>`).join("")}</select></label>`}
        ${ctx.reacao ? `<p>Reagir fora do turno custa ${custoReacao(ctx)}.</p>` : ""}
      </div>`,
      buttons: [{ action: "heal", label: membro ? "Restaurar" : "Curar", default: true,
        callback: (event, button, dialog) => ({
          alvo: alvos[dialog.element.querySelector('[name="alvo"]')?.value ?? 0],
          pontos: membro ? 2 : Number(dialog.element.querySelector('[name="per"]').value)
        }) }, { action: "cancel", label: "Cancelar", callback: () => null }],
      rejectClose: false, close: () => null
    }));
    if (!escolha?.alvo) return false;
    if (!Ruleset.isV2() || !actor.isOwner) return false;
    if (atual !== turno()) return erro("O turno mudou. Escolha a cura novamente.");
    const { alvo, pontos } = escolha;
    const agora = contextoEnergiaReversa(actor);
    if (agora.custoReacao !== ctx.custoReacao) return erro("O custo da reação mudou. Escolha a cura novamente.");
    const bloqueio = impedimentoCuraReversa(actor, agora, { externo: alvo !== actor, membro });
    if (bloqueio) return erro(bloqueio);
    if (!alvo.isOwner) return await pedirCura(actor, alvo, pontos, membro, ctx.custoReacao);
    return await usarEnergiaReversa(actor, pontos, { alvo, membro, custoConfirmado: ctx.custoReacao });
  } catch (error) {
    console.error(error);
    return erro(error.message);
  } finally { dialogos.delete(actor); }
}
