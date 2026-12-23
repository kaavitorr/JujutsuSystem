import { extraSpellAction } from "./legacy2-reverse-limits.mjs";
import Ruleset from "./ruleset.mjs";
import { potentialDiscount } from "./legacy2-potential-points.mjs";
import { handSealsAvailable } from "./legacy2-hand-seals.mjs";

// Consultas sem hooks ou alterações na ficha, compartilhadas com a confirmação de uso.
export const CUSTOM_RESOURCE_PATH = "flags.jujutsu-system.customResources";

/**
 * Custo em ações da ativação da activity (0 quando ausente). O nível da
 * activity vence; sem valor na activity, cai para a ativação do ITEM
 * (fichas de técnica sem activity configuram o custo no item).
 */
function custoBaseEmAcoes(activity, usageConfig) {
  const valor = activity?.activation?.value ?? activity?.item?.system?.activation?.value;
  const cost = Math.max(0, Math.floor(Number(valor) || 0));
  // The two sidebar attacks cost 2 even on older weapons saved with a zero.
  // A free activity explicitly used outside the shortcuts remains free.
  if (activity?.type === "attack" && activity.item?.type === "weapon"
    && (usageConfig?.jj2SheetAttack || valor == null)) return cost || 2;
  return cost;
}

/**
 * Custo efetivo com as escolhas do modal (2.0): Selos de Mão reduzem o custo
 * da ativação (mínimo 1 ação) e o gesto escolhido soma +1 ação. Os selos
 * usados são limitados ao pool disponível do ator.
 */
export function custoAntesDePotencial(activity, usageConfig, actor) {
  let base = custoBaseEmAcoes(activity, usageConfig) + extraSpellAction(actor, activity);
  // Recarga (lod): atacar com a arma descarregada custa +1 Ponto de Ação
  // (marcando "Recarregar agora" no dialog, o ataque sai carregado).
  const item = activity?.item;
  if ( (item?.type === "weapon") && Ruleset.temPropriedade(item, "lod")
    && (item.getFlag?.("jujutsu-system", "carregada") === false) && !usageConfig?.legacy2?.recarregar ) base += 1;
  // Desorientado: qualquer ação que use PA custa 1 ⬢ adicional.
  if ( actor?.statuses?.has?.("jj-desorientado") && (base > 0) ) base += 1;
  // Seis Olhos reduces cursed energy in energyConsumptionPlan, never action points.
  const l2 = usageConfig?.legacy2 ?? {};
  const pool = l2.selos && !l2.manipulacao ? handSealsAvailable(actor) : 0;
  const selos = Math.min(Math.max(0, Math.floor(Number(l2?.selos) || 0)), 2, l2?.manipulacao ? 2 : pool);
  const gestoAcao = l2?.gesto ? 1 : 0;
  if ( base <= 0 ) return gestoAcao;
  return Math.max(1, base + gestoAcao - selos);
}

export function custoEfetivoEmAcoes(activity, usageConfig, actor) {
  const cost = custoAntesDePotencial(activity, usageConfig, actor);
  return cost - potentialDiscount(activity, usageConfig, actor, cost);
}

/** Read-only during validation. Build the final patch again after dialog confirmation. */
export function planCustomResource(payer, activity) {
  const cost = activity.flags?.["jujutsu-system"]?.resourceCost;
  if (!cost?.id || Number(cost.amount) === 0) return {};
  const amount = Number(cost.amount);
  const resources = payer.getFlag("jujutsu-system", "customResources") ?? [];
  const index = resources.findIndex(resource => resource.id === cost.id);
  if (index < 0) throw new Error(`O recurso de ${activity.name} não existe mais em ${payer.name}. Confira o custo configurado.`);
  const resource = resources[index];
  const current = Number(resource.current ?? 0);
  if (!Number.isFinite(current) || !Number.isFinite(amount) || amount < 0 || current < amount)
    throw new Error(`${payer.name} precisa de ${amount} de ${resource.name} (${current} disponíveis).`);
  return { [CUSTOM_RESOURCE_PATH]: resources.map((entry, i) =>
    i === index ? { ...entry, current: current - amount } : entry) };
}
