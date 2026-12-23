import Ruleset from "./ruleset.mjs";
import { medicoDeCampo, reversaDespertada, tem } from "./especializacoes-2.mjs";

/** Start from saved bases on every preparation, before additive or overriding effects. */
export function prepareReverseLimits(actor) {
  const pool = actor.system?.legacy2?.reverseEnergy;
  if (!pool || actor.type !== "character" || !Ruleset.isV2()) return;
  const source = actor._source?.system?.legacy2?.reverseEnergy ?? pool;
  const max = source.max ?? 30, perTurn = source.maxPerRound ?? 3;
  pool.max = !source.manualMax && max === 30 && medicoDeCampo(actor) ? 60 : max;
  pool.maxPerRound = !source.manualMaxPerRound && perTurn === 3
    && reversaDespertada(actor) && tem(actor, "Reversão Extrema") ? 5 : perTurn;
}

export function extraSpellAction(actor, activity, item = activity?.item) {
  if (item?.type !== "spell" || !activity || activity.type === "heal") return 0;
  if (!activity.damage?.parts?.length && !activity.damage?.includeBase) return 0;
  return actor && Ruleset.isV2() && medicoDeCampo(actor) ? 1 : 0;
}
