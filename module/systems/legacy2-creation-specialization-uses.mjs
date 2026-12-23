import { CREATION_CATEGORY, CREATION_PATHS } from "./legacy2-creation-specialization-data.mjs";

const NS = "jujutsu-system";
const FLAG = "obraPrimaConsumida";

/** Scope the lifetime receipt to the author's actual specialization, not an unrelated homonym. */
export function isMasterpiece(item) {
  const meta = item?.flags?.[NS]?.especializacao;
  return item?.type === "feat" && item.system?.identifier === "obra-prima"
    && meta?.categoria === CREATION_CATEGORY.name && meta?.caminho === CREATION_PATHS[0].name;
}

const consumed = actor => actor?.getFlag?.(NS, FLAG) === true;

/** Restore the lifetime use on a new copy, including one re-created by the skill tree. */
export function restoreMasterpieceUse(item, actor = item?.parent) {
  if (!isMasterpiece(item) || !consumed(actor)) return;
  item.updateSource({ "system.uses.spent": 1 });
}

/** Before deleting a spent copy, record the use on its actor instead of losing it with the item. */
export async function preserveMasterpieceUse(documents, { parent: actor, dryRun } = {}) {
  if (dryRun || !["character", "npc"].includes(actor?.type) || consumed(actor)) return;
  if (!documents.some(item => isMasterpiece(item) && Number(item.system?.uses?.spent) >= 1)) return;
  await actor.setFlag(NS, FLAG, true);
  if (!consumed(actor)) throw Error("Não foi possível registrar o uso único de Obra-Prima.");
}
