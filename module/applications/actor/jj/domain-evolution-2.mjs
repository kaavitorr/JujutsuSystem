import { withMangaDialog } from "../../shared/manga-dialog-theme.mjs";
import { domainAttempt, expansionStage } from "../../../systems/legacy2-domain.mjs";
import { obterGrafo, rolarEvolucaoDominio } from "../../../systems/especializacoes-2.mjs";
import { registrarExpansao } from "./domain-exhaustion.mjs";

const pending = new Set();

function confirmAttempt(actor, { target, count, limit }) {
  const goal = count === 1 ? "um 20 natural" : "um 20 natural em cada dado";
  return foundry.applications.api.DialogV2.wait(withMangaDialog(actor, {
    classes: ["jj2-domain-evolution"],
    position: { width: 390, height: "auto" },
    window: { title: "Evolução de domínio" },
    content: `<p>Esta luta oferece <strong>risco de morte</strong>?</p>
      <p>Com ${goal}, você aprende <strong>${target}</strong> sem gastar uma escolha de especialização.</p>
      <p class="hint">Você pode tentar ${limit}. Se passar agora, mantém a tentativa.</p>`,
    buttons: [
      { action: "roll", label: `Sim, rolar ${count}d20`, callback: () => true },
      { action: "skip", label: "Passar", default: true, callback: () => false }
    ],
    rejectClose: false, close: () => false
  }));
}

/** Called on the activating client only, after use. Never charge the technique a second time. */
export async function offerDomainEvolution(item, activity, templates) {
  const actor = item?.actor;
  if (!actor) return;
  const stage = expansionStage(item, activity, { includeOpen: true });
  if (!stage) return;
  return handleDomainOpening(actor, stage, () => registrarExpansao(item, activity, templates));
}

/** Native activities and the sidebar share a single roll after a confirmed opening. */
export async function handleDomainOpening(actor, stage, register) {
  const key = actor.uuid ?? actor;
  const combat = game.combat;
  // Only the evolution prompt is exclusive. A second paid area must still be tracked.
  const alreadyPending = pending.has(key);
  if (!alreadyPending) pending.add(key);
  try {
    if (!await register() || alreadyPending) return;
    if (!combat?.started || game.combat !== combat || stage === "open") return;
    const attempt = domainAttempt(actor, stage);
    if (!attempt || await confirmAttempt(actor, attempt) !== true) return;
    const { target, value } = attempt;
    const graph = await obterGrafo();
    if (!graph.porNome.get(target)?.uuid) {
      ui.notifications.warn(`Não encontrei ${target} no compêndio Geral 2.0. A tentativa foi preservada.`);
      return;
    }
    if (game.combat !== combat || domainAttempt(actor, stage)?.value !== value) return;
    const result = await rolarEvolucaoDominio(actor, stage, combat);
    if (!result) return;
    const { roll, messageMode, sucesso, salvo, erro } = result;
    const description = !salvo ? "Tentativa não registrada. Confira a ficha."
      : sucesso ? "Evolução em combate sem gastar escolha!" : "O domínio não evoluiu.";
    await roll.toMessage({
      speaker: ChatMessage.getSpeaker({ actor }), flavor: `<strong>${target}</strong> · ${description}`
    }, { messageMode });
    if (erro) throw erro;
  } catch (error) {
    console.error("Jujutsu Legacy | Evolução de domínio", error);
    ui.notifications.error("Não foi possível concluir a evolução de domínio. Confira a rolagem e a árvore de especialização.");
  } finally {
    if (!alreadyPending) pending.delete(key);
  }
}
