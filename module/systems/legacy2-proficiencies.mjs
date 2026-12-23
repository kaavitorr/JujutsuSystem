/** Shared combat proficiency groups for both 2.0 presentation and roll calculations. */
import { savedSystemValue } from "./actor-source.mjs";
import { npcProficiencyBonus } from "./legacy2-npc-profiles.mjs";

/** Free steps remain derived; only the actor's individually assigned ranks are saved or charged. */
export function grantedProficiencySteps(actor, category, key) {
  const prepared = actor?.system?.legacy2?.[category] ?? {};
  const saved = savedSystemValue(actor, `legacy2.${category}`, prepared);
  // Native overrides record the result of actual effects before derived-data floors (e.g. Seis Olhos).
  const changed = actor?.overrides === undefined ? prepared[key] : actor.overrides?.system?.legacy2?.[category]?.[key];
  const effects = changed == null ? 0 : Math.max(0, (Number(changed) || 0) - (Number(saved[key]) || 0));
  return Math.min(4, Math.floor(effects) + npcProficiencyBonus(actor, category, key));
}

export const WEAPON_GROUPS = [
  { key: "martialM", label: "Pesada", aliases: ["siege"] },
  { key: "simpleM", label: "Leve", aliases: [] },
  { key: "simpleR", label: "Projétil", aliases: ["martialR"] },
  { key: "improv", label: "Desarmado", aliases: [] },
  { key: "natural", label: "Natural", aliases: [] },
  { key: "spell", label: "Feitiço", aliases: [] }
];

const rankOf = value => Math.floor(Math.min(4, Math.max(0, Number(value) || 0)));

/** Feitiço começa Treinado gratuitamente; os demais grupos começam Destreinados. */
export const minimumProficiencyRank = key => key === "spell" ? 1 : 0;

/** Preço dos degraus comprados, sem cobrar o grau inicial gratuito. */
export function proficiencyPointCost(key, value) {
  const rank = Number(value);
  return Number.isFinite(rank) ? Math.max(0, Math.floor(rank) - minimumProficiencyRank(key)) : 0;
}

/** NPCs start trained and advance after ND 5, 10 and 15, capped at Master. */
export function npcWeaponProficiency(nd) {
  const value = Number(nd);
  return Number.isFinite(value) ? Math.min(4, Math.max(1, Math.ceil(value / 5))) : 1;
}

/** A saved canonical rank wins; otherwise preserve the old category's proficiency. */
export function weaponGroupRank(ranks, category) {
  const group = WEAPON_GROUPS.find(g => g.key === category || g.aliases.includes(category));
  if ( !group ) return rankOf(ranks?.[category]);
  const minimum = minimumProficiencyRank(group.key);
  if ( ranks?.[group.key] !== undefined && ranks?.[group.key] !== null ) return Math.max(minimum, rankOf(ranks[group.key]));
  return Math.max(minimum, ...group.aliases.map(key => rankOf(ranks?.[key])));
}

/* ── Proficiência por Defeitos (regra 2.0) ────────────────────────────── */

/** Cada 2 Pontos de Defeito convertem em 1 Ponto de Proficiência. */
export const CONVERSAO_DEFEITO = 2;

/** Pontos de um feat de Defeito: flag `defeitoPontos` (gravada pelo
 * importador da personalização) ou, na falta dela, o sufixo "(N pontos)" no
 * nome; feats sem nenhum dos dois não pontuam. */
export function pontosDoItem(item) {
  const flag = Math.trunc(Number(item?.getFlag?.("jujutsu-system", "defeitoPontos")
    ?? item?.flags?.["jujutsu-system"]?.defeitoPontos));
  if ( Number.isFinite(flag) && flag > 0 ) return flag;
  return Number(/\((\d+)\s*pontos?\)/i.exec(item?.name ?? "")?.[1]) || 0;
}

/** Pontos totais dos Defeitos da ficha (soma de pontosDoItem dos feats da
 * seção jj-flaws). */
export function pontosDefeitos(actor) {
  return Array.from(actor?.items ?? [])
    .filter(item => (item.type === "feat")
      && (item.getFlag?.("jujutsu-system", "featureSection") ?? item.flags?.["jujutsu-system"]?.featureSection) === "jj-flaws")
    .reduce((total, item) => total + pontosDoItem(item), 0);
}

/** Proficiência concedida pelos Defeitos da ficha (pontos ÷ 2, piso inteiro). */
export function proficienciaPorDefeitos(actor) {
  return Math.floor(pontosDefeitos(actor) / CONVERSAO_DEFEITO);
}
