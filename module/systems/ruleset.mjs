import { WEAPON_GROUPS, weaponGroupRank, npcWeaponProficiency, proficienciaPorDefeitos, proficiencyPointCost } from "./legacy2-proficiencies.mjs";
import { extrasAtributosEstado, npcAttributeDistribution, npcNd, npcProfile, npcProficiencyRank } from "./legacy2-npc-profiles.mjs";
import { npcClassification } from "./legacy2-npc-classification.mjs";
import { ESCALA_DANO, linhaEscalaDano, formulaEscalaDano } from "./escala-dano.mjs";
import { alternativeSavesEnabled, alternativeSaveData } from "./legacy2-alternative-saves.mjs";
import { savedSystemValue } from "./actor-source.mjs";
import { imuneReducaoPA } from "./peculiaridades-data.mjs";
import { legacy2HitPointParts, legacy2EnergyParts, legacy2OriginBonus } from "./legacy2-resources.mjs";
import { restrictedEnergyMaximum } from "./energy-restrictions.mjs";
import { isSpiritDamageType } from "./legacy2-resistances.mjs";
import { evaluateResistanceFormula, resistanceClassConfiguration } from "./legacy2-armor.mjs";

/**
 * ── RULESET 2.0 ──────────────────────────────────────────────────────────────
 * Camada de regras alternativas ("Jujutsu Legacy 2.0") sobre o mesmo data
 * model do fork. Toda diferença de comportamento é gateada por
 * `Ruleset.isV2()`; com o setting em "1.0" o sistema permanece idêntico à
 * versão clássica.
 *
 * Regras da 2.0:
 *  • Atributos de 1 a 12, sem modificadores — o valor entra direto no d20.
 *  • Escada de proficiência (perícias, salvaguardas, armas):
 *      0 Destreinado (−4) · 1 Treinado (+0) · 2 Proficiente (+1)
 *      3 Especialista (+2) · 4 Mestre (+3)
 *    Sobe-se um degrau por ponto de treino (pool: criação + 1/nível + GM).
 *  • Rolagem = 1d20 + Atributo + degrau ± vantagens (cada vantagem +1,
 *    cada desvantagem −1, até 6 de cada; net entre elas).
 *  • Sem dados de Vida/Energia; Estilo de Combate define vidaBase/energiaBase
 *    e o atributo principal do CR.
 *  • PV = (nível × vidaBase) + (CON × vidaBase) + PV da espécie.
 *  • PA Total = (energiaBase × nível) + treinos intensos de Energia Máxima
 *    (cada um soma energiaBase de novo).
 *  • CR = 10 + floor((atributoPrincipal + AGI + CON) / 3).
 *  • Flanqueamento estilo Crucible: cada grau conta como 1 vantagem.
 */

/** Escada de proficiência da 2.0. Índice = nível do degrau. */
export const RANKS = Object.freeze([
  { level: 0, label: "Destreinado", bonus: -4 },
  { level: 1, label: "Treinado", bonus: 0 },
  { level: 2, label: "Proficiente", bonus: 1 },
  { level: 3, label: "Especialista", bonus: 2 },
  { level: 4, label: "Mestre", bonus: 3 }
]);

/** Máximo de vantagens/desvantagens empilháveis em uma rolagem. */
export const MAX_VANTAGENS = 6;

/** Bônus por vantagem (positivo) e por desvantagem (negativo). */
export const BONUS_POR_VANTAGEM = 1;

export default class Ruleset {

  /* ── Versão ativa ──────────────────────────────────────────────────────── */

  /** Versão das regras configurada no mundo ("1.0" | "2.0"). */
  static get version() {
    return game.settings.get("jujutsu-system", "rulesetVersion") ?? "1.0";
  }

  /** O mundo está rodando as regras 2.0? */
  static isV2() {
    return this.version === "2.0";
  }

  /** O mundo usa apenas Vida e Feridas para o dano na 2.0? */
  static spiritDisabled() {
    return globalThis.game?.settings?.get?.("jujutsu-system", "disableSpiritAndTrauma") === true;
  }

  /* ── Escada de proficiência ───────────────────────────────────────────── */

  /** Bônus do degrau na rolagem (−4 a +3); clamp em [0, 4]. */
  static rankBonus(rank) {
    return RANKS[Math.min(4, Math.max(0, Math.floor(Number(rank) || 0)))].bonus;
  }

  /** Label do degrau. */
  static rankLabel(rank) {
    return RANKS[Math.min(4, Math.max(0, Math.floor(Number(rank) || 0)))].label;
  }

  /** Parte de fórmula do degrau para o breakdown (null quando não altera). */
  static rankPart(rank) {
    const bonus = this.rankBonus(rank);
    return bonus === 0 ? null : bonus;
  }

  /* ── Pontos de treino ──────────────────────────────────────────────────── */

  /**
   * Pool total de pontos de treino de um ator na 2.0:
   * criação (CONFIG, calibrável) + 1 por nível + concessões do Mestre
   * + a conversão de Defeitos (cada 2 Pontos de Defeito = 1 Ponto).
   */
  static trainingPointsTotal(actor) {
    const stylePoints = this.isV2() ? this.estilo(actor)?.proficiencias : null;
    const creation = stylePoints ? ["armas", "salvaguardas", "pericias"].reduce((sum, key) => sum + (Number.isFinite(Number(stylePoints[key])) ? Math.max(0, Math.floor(Number(stylePoints[key]))) : 0), 0)
      : Number(CONFIG.JUJUTSU?.trainingPoints?.criacao ?? 4);
    const level = Number(actor?.system?.details?.level ?? 1);
    const extra = Number(actor?.system?.legacy2?.pontos?.extra ?? 0);
    const defeitos = proficienciaPorDefeitos(actor);
    const maestria = this.isV2() ? Math.max(0, Math.floor(Number(actor?.getFlag?.("jujutsu-system", "caminhoEstilo")?.pontosArmasExtras) || 0)) : 0;
    return creation + (stylePoints ? Math.max(0, level - 1) : level) + extra + defeitos + maestria;
  }

  /** Pontos ainda disponíveis (total − gastos). */
  static trainingPointsAvailable(actor) {
    const alternateRanks = actor?.system?.legacy2?.alternativeSaves;
    const weaponRanks = savedSystemValue(actor, "legacy2.armas", actor?.system?.legacy2?.armas);
    // Não depende do total antigo salvo para Feitiço: o primeiro degrau tornou-se gratuito.
    const spent = this.isV2() && (alternativeSavesEnabled() || Object.keys(alternateRanks ?? {}).length || Number(weaponRanks?.spell) > 0)
      ? this.trainingPointsSpent(actor) : Number(actor?.system?.legacy2?.pontos?.gastos ?? 0);
    return Math.max(0, this.trainingPointsTotal(actor) - spent);
  }

  /**
   * Soma todos os degraus gastos de um ator (perícias + salvaguardas +
   * armas) — usado para manter `pontos.gastos` coerente.
   */
  static trainingPointsSpent(actor) {
    const l2 = actor?.system?.legacy2;
    if ( !l2 ) return 0;
    const sum = (obj) => Object.values(obj ?? {}).reduce((t, n) => t + (Math.floor(Number(n) || 0)), 0);
    const saved = key => savedSystemValue(actor, `legacy2.${key}`, l2[key]);
    const weaponRanks = saved("armas");
    const weaponSpent = Object.entries(weaponRanks ?? {}).reduce((total, [key, rank]) => total + proficiencyPointCost(key, rank), 0);
    return sum(saved("skills")) + sum(saved(alternativeSavesEnabled() ? "alternativeSaves" : "saves"))
      + (this.isV2() ? weaponSpent : sum(weaponRanks));
  }

  /* ── Vantagens empilháveis ────────────────────────────────────────────── */

  /**
   * Converte contagens brutas de vantagem/desvantagem no modificador líquido
   * da rolagem (+1 por vantagem e −1 por desvantagem, limitado a ±6).
   * @param {number} vantagens   0-6.
   * @param {number} desvantagens 0-6.
   * @returns {number} Modificador líquido inteiro.
   */
  static netAdvantageBonus(vantagens, desvantagens) {
    const net = Math.min(MAX_VANTAGENS, Math.max(0, Math.floor(vantagens)))
              - Math.min(MAX_VANTAGENS, Math.max(0, Math.floor(desvantagens)));
    return net * BONUS_POR_VANTAGEM;
  }

  /** Categorias de ameaça do NPC 2.0 → multiplicador de PV e Espírito. */
  static get categoriasNpc() {
    return CONFIG.JUJUTSU?.categoriasNpc ?? { lacaio: 0.5, lacain: 0.5, normal: 1, elite: 1.5, chefe: 2 };
  }

  static categoriaMult(actor) {
    return npcClassification(actor).hpMultiplier;
  }

  /** Espírito Amaldiçoado (2.0): a energia que gasta É a própria vida. */
  static isEspirito(actor) {
    return this.isV2() && (npcProfile(actor, "taxonomy")?.vidaEnergia
      ?? (actor?.system?.legacy2?.taxonomia === "espirito"));
  }

  /** O ator compartilha PV e pool de energia (espíritos amaldiçoados)? */
  static vidaEnergia(actor) {
    return this.isEspirito(actor);
  }

  /** Espírito antes do Trauma: (nível + Presença) × base do estilo + 2 × Sabedoria + PV adicionais da espécie.
   *  NPCs usam ND e Presença, com a classificação aplicada como nos PV. */
  static maxEspirito(actor) {
    const base = Math.max(0, Number(this.estilo(actor)?.espiritoBase) || 0);
    const nivel = this.nivel(actor);
    const pre = Math.max(0, Number(actor?.system?.abilities?.cha?.value) || 0);
    // Sabedoria (2.0): cada Ponto de Atributo de Sabedoria adiciona 2 Pontos de Espírito
    // (personagens e NPCs).
    const bonusSab = (this.isV2() && ["character", "npc"].includes(actor?.type))
      ? 2 * Math.max(0, Number(actor?.system?.abilities?.wis?.value) || 0) : 0;
    // Como nos PV, a classificação escala a base e o bônus fixo de atributo entra depois.
    if ( this.isV2() && (actor?.type === "npc") ) {
      return Math.max(0, Math.round(((10 * nivel) + (15 * pre)) * this.categoriaMult(actor)) + bonusSab);
    }
    const bonusEspecie = this.isV2() && actor?.type === "character" ? legacy2OriginBonus(actor, "hp") : 0;
    return Math.max(0, ((nivel + pre) * base) + bonusSab + bonusEspecie);
  }

  /**
   * Prepara o Espírito na 2.0. O teto de Trauma usa o máximo anterior à penalidade.
   * @param {Actor5e} actor Ator cuja reserva de Espírito será preparada.
   */
  static prepareEspirito(actor) {
    if (this.spiritDisabled()) return;
    const { system } = actor;
    const espirito = system.legacy2.espirito ??= {};
    const trauma = Math.max(0, Number(system.legacy2.trauma?.value) || 0);
    const maxSemTrauma = this.maxEspirito(actor);
    const max = Math.max(0, maxSemTrauma - Math.floor(trauma / 2));
    const value = Math.max(0, Number(system._source?.legacy2?.espirito?.value) || 0);
    espirito.base = actor.type === "npc" ? 0 : Math.max(0, Number(this.estilo(actor)?.espiritoBase) || 0);
    espirito.maxSemTrauma = maxSemTrauma;
    espirito.max = max;
    espirito.value = Math.min(value, max);
  }

  /** @param {Actor5e} actor Ator que recebe Trauma. */
  static traumaMax(actor) {
    const spirit = actor.system.legacy2?.espirito;
    return 2 * Math.max(0, Number(spirit?.maxSemTrauma ?? spirit?.max) || 0);
  }

  /**
   * @param {Actor5e} actor Ator que recebe Trauma.
   * @param {number} damage Dano destinado ao Trauma após as defesas.
   * @returns {{value:number, added:number}} Valor final e pontos realmente acrescentados.
   */
  static applyTraumaDamage(actor, damage) {
    const current = Math.max(0, Number(actor.system.legacy2?.trauma?.value) || 0);
    const added = Math.min(damage, Math.max(0, this.traumaMax(actor) - current));
    return { value: current + added, added };
  }

  /**
   * @param {Actor5e} actor Ator que recebe Feridas.
   * @param {number} damage Dano destinado às Feridas após as defesas.
   * @returns {{value:number, added:number}} Valor final e pontos realmente acrescentados.
   */
  static applyWoundDamage(actor, damage) {
    const current = Math.max(0, Number(actor.system.legacy2?.wounds?.value) || 0);
    const max = 2 * Math.max(0, Number(actor.system.attributes.hp.max) || 0);
    const added = Math.min(damage, Math.max(0, max - current));
    return { value: current + added, added };
  }

  /**
   * Separa o dano já calculado entre Vida, Espírito, Trauma e Feridas na 2.0.
   * Reduções compartilhadas são repartidas proporcionalmente entre os recursos;
   * cura e alterações de PV temporários continuam no fluxo de Vida.
   * @param {Actor5e} actor Ator atingido.
   * @param {DamageDescription[]} damages Partes após resistências e multiplicadores.
   * @param {number} amount Total antes das reduções pendentes.
   * @param {number} [reduction=0] Dano evitado pelas reduções compartilhadas.
   * @returns {{hp:number, spirit:number, trauma:number, wounds:number}} Deltas destinados a cada recurso.
   */
  static damagePools(actor, damages, amount, reduction = 0) {
    const remaining = amount - reduction;
    const pools = { hp: remaining, spirit: 0, trauma: 0, wounds: 0 };
    if (!this.isV2() || !["character", "npc"].includes(actor?.type) || !Array.isArray(damages)) return pools;
    const spiritDisabled = this.spiritDisabled();
    let spirit = 0, direct = 0;
    for (const damage of damages) {
      if (!isSpiritDamageType(damage.type) || !(damage.value > 0)) continue;
      if (spiritDisabled) {
        if (damage.applyToWounds === true) direct += damage.value;
      } else if (damage.applyToTrauma === true) direct += damage.value;
      else spirit += damage.value;
    }
    const spiritualTotal = spirit + direct;
    if (!spiritualTotal) return pools;
    const spiritual = Math.trunc(spiritualTotal);
    pools.hp = Math.trunc(remaining);
    if (!spiritual) return pools;
    // Round the spiritual subtotal once, then distribute the remainder between its two destinations.
    const positive = Math.max(Math.trunc(amount), spiritual);
    const avoided = Math.min(spiritual, Math.round((Math.trunc(amount) - Math.trunc(remaining)) * spiritual / positive));
    const afterReduction = spiritual - avoided;
    const directDamage = Math.round(afterReduction * direct / spiritualTotal);
    pools.hp -= afterReduction;
    pools.spirit = afterReduction - directDamage;
    pools[spiritDisabled ? "wounds" : "trauma"] = directDamage;
    return pools;
  }

  /** Nível de Exaustão: condição Exausto (jj-exausto) ou exaustão do core,
   *  o que for maior — teto de 6 (nível 6 = Energia Esgotada). */
  static nivelExaustao(actor) {
    const efeito = actor?.effects?.find?.(e => e.statuses?.has?.("jj-exausto"));
    const condicao = Number(efeito?.getFlag?.("jujutsu-system", "exaustoNivel")) || 0;
    return Math.min(6, Math.max(condicao, Number(actor?.system?.attributes?.exhaustion) || 0));
  }

  /* ── NPCs estilo Crucible (2.0) ────────────────────────────────────────── */

  /**
   * Todos os NPCs recebem 20 pontos no ND 1 e +1 por ND seguinte —
   * Elite/Chefe somam +2/+3 a cada 4 NDs, independentes do arquétipo.
   */
  static npcAttributeBudget(actor) {
    return 20 + npcNd(actor?.system?.legacy2?.nd) - 1
      + extrasAtributosEstado(actor?.system?.legacy2?.categoria, actor?.system?.legacy2?.nd);
  }

  /**
   * Taxonomia define os 20 pontos iniciais; Arquétipo define apenas o crescimento.
   */
  static npcAbilityValues(actor) {
    return npcAttributeDistribution(actor)?.values ?? null;
  }

  /** Atributo principal do NPC (maior peso do Arquétipo) para o CR. */
  static npcPrincipal(actor) {
    const arq = npcProfile(actor, "archetype") ?? npcProfile(actor, "taxonomy");
    const pesos = arq?.pesos ?? {};
    let principal = arq?.atributoPrincipal ?? null;
    if ( !principal ) {
      let melhor = -1;
      for ( const [key, peso] of Object.entries(pesos) ) {
        if ( Number(peso || 0) > melhor ) { melhor = Number(peso || 0); principal = key; }
      }
    }
    return principal ?? "str";
  }

  /* ── Ranks por contexto (2.0) ─────────────────────────────────────────── */

  /** Rank 0-4 da perícia (null quando não mapeada). */
  static skillRank(actor, skillId) {
    if (this.isV2() && actor?.type === "npc") return npcProficiencyRank(actor, "skills", skillId);
    return Number(actor?.system?.legacy2?.skills?.[skillId] ?? 0);
  }

  /** Rank 0-4 da salvaguarda do atributo. */
  static saveRank(actor, abilityId) {
    const alternative = this.alternativeSave(actor, abilityId);
    if ( alternative ) return alternative.rank;
    if (this.isV2() && actor?.type === "npc") return npcProficiencyRank(actor, "saves", abilityId);
    return Number(actor?.system?.legacy2?.saves?.[abilityId] ?? 0);
  }

  static alternativeSave(actor, abilityId) {
    return alternativeSaveData(actor, abilityId, this);
  }

  /** Free weapon rank for every NPC category: ND 0–5 / 6–10 / 11–15 / 16+. */
  static npcWeaponRank(actor) {
    if (!this.isV2() || actor?.type !== "npc") return 0;
    return npcWeaponProficiency(this.nivel(actor));
  }

  /** Keep higher manual/effect ranks while deriving the NPC floor anew from its current ND. */
  static weaponRank(actor, category) {
    return Math.max(weaponGroupRank(actor?.system?.legacy2?.armas, category), this.npcWeaponRank(actor));
  }

  /** Cada atividade de ataque da técnica pode usar um grupo diferente. */
  static techniqueAttackGroup(item, attack) {
    if (!["spell", "feat"].includes(item?.type) || !this.isV2()) return;
    // Preserva um grupo válido escolhido manualmente. Feitiços sem grupo válido
    // (inclusive dados antigos) sempre recorrem à sua própria proficiência.
    return WEAPON_GROUPS.find(group => group.key === attack?.proficiencyGroup)
      ?? (item.type === "spell" ? WEAPON_GROUPS.find(group => group.key === "spell") : undefined);
  }

  /** Feitos sem grupo mantêm o ajuste neutro de Treinado (+0). */
  static armaRank(actor, item, attack) {
    if (item?.type !== "weapon") {
      const group = this.techniqueAttackGroup(item, attack);
      return group && actor ? this.weaponRank(actor, group.key) : 1;
    }
    // "" (Automático do seletor) conta como ausente — ||, não ??
    const override = item.getFlag?.("jujutsu-system", "grupo") || null;
    const category = override ?? item.system?.type?.value ?? item.system?.weaponType;
    return this.weaponRank(actor, category);
  }

  /** A arma tem uma propriedade (Set ou objeto, conforme a versão do dado). */
  static temPropriedade(item, chave) {
    const p = item?.system?.properties;
    if ( !p ) return false;
    return typeof p.has === "function" ? p.has(chave) : !!p[chave];
  }

  /**
   * Pontos de atributo adicionais concedidos pela Origem (flag viva no item
   * race) — somam ao orçamento de atributos na criação e na ficha.
   */
  static atributosAdicionais(actor) {
    return (actor?.itemTypes?.race ?? []).reduce((soma, r) =>
      soma + (Number(r.getFlag?.("jujutsu-system", "atributosAdicionais")) || 0), 0);
  }

  /**
   * Bônus de proficiência do ataque com ESTA arma — a propriedade Intuitiva
   * reduz a penalidade de Destreinado de −4 para −2.
   */
  static bonusArma(actor, item, attack) {
    const bonus = this.rankBonus(this.armaRank(actor, item, attack));
    if ( (bonus <= -4) && item.type === "weapon" && this.temPropriedade(item, "intu") ) return -2;
    return bonus;
  }

  /** Parte de fórmula do bônus de proficiência da arma (Intuitiva inclusa). */
  static rankPartArma(actor, item, attack) {
    const bonus = this.bonusArma(actor, item, attack);
    return bonus === 0 ? null : bonus;
  }

  /**
   * Parte de fórmula do bônus líquido de vantagens empilháveis (null quando
   * zero). `extra` soma graus extras (ex.: flanqueamento) às vantagens.
   */
  static advantagePart({ vantagens = 0, desvantagens = 0, grausFlanqueamento = 0 } = {}) {
    const bonus = this.netAdvantageBonus(vantagens + grausFlanqueamento, desvantagens);
    return bonus === 0 ? null : bonus;
  }

  /* ── Estatísticas derivadas ───────────────────────────────────────────── */

  /**
   * Nível efetivo do ator na 2.0: jogadores usam details.level, NPCs usam o
   * ND gravado em legacy2.nd (details.level de NPC é derivado de CR).
   */
  static nivel(actor) {
    if (actor?.type === "npc" && this.isV2()) return npcNd(actor.system?.legacy2?.nd);
    const nd = Number(actor?.system?.legacy2?.nd);
    return Number.isFinite(nd) && (nd > 0) ? nd : Number(actor?.system?.details?.level ?? 1);
  }

  /* ── Escala de Dano de NPC (2.0) ───────────────────────────────────────── */

  /** Tabela canônica da Escala de Dano (linhas { nd, dados }). */
  static ESCALA_DANO = ESCALA_DANO;

  /** Linha da Escala de Dano para um ND (ímpar cai no par anterior). */
  static escalaDano(nd) {
    return linhaEscalaDano(nd);
  }

  /**
   * Fórmula de dano da escala: `formulaEscalaDano(nd, { atributo })` — com
   * número ("1d6 + 3") ou placeholder ("1d6 + @mod"). Armas de NPC usam
   * "@escala + @mod" no dano e o rolldata resolve a linha pelo ND.
   */
  static formulaEscalaDano(nd, options) {
    return formulaEscalaDano(nd, options);
  }

  /**
   * Config do Estilo de Combate do ator — lida do item de Classe criado a
   * partir do compendium "Geral - 2.0" (flag jujutsu-system.legacy2 no item):
   * { vidaBase, energiaBase, atributoPrincipal, principalEscolhivel }.
   * Null quando o ator não tem Estilo.
   */
  static estilo(actor) {
    const classe = actor?.itemTypes?.class?.find(c =>
      !!c.getFlag("jujutsu-system", "legacy2"));
    return classe?.getFlag("jujutsu-system", "legacy2") ?? null;
  }

  /** Match the combat-style identifier even when the owned item is renamed. */
  static isRestringido(actor) {
    return !!actor?.itemTypes?.class?.some(item =>
      (item.identifier ?? item.system?.identifier) === "restringido") && this.isV2();
  }

  static staminaMax(actor) {
    const con = Math.max(0, Math.floor(Number(actor?.system?.abilities?.con?.value) || 0));
    return (this.nivel(actor) >= 10 ? 8 : 4) + con;
  }

  static physicalImpulseLimit(actor) {
    return Math.max(0, Math.ceil(this.nivel(actor) / 2));
  }

  /**
   * Iniciativa 2.0 — bônus passivo: ((Agilidade + Intelecto) / 2), arredondado
   * para baixo (a rolagem é 1d20 [Vantagens] + este valor).
   */
  static iniciativa(actor) {
    const attribute = key => {
      const value = Number(actor?.system?.abilities?.[key]?.value ?? 1);
      return Number.isFinite(value) ? value : 1;
    };
    const agi = attribute("dex"), int = attribute("int");
    return Math.floor((agi + int) / 2);
  }

  /** PA disponíveis na virada, dentro do máximo preparado; entram no limite geral de vantagens. */
  static iniciativaAcoes(actor) {
    if (actor?.statuses?.has?.("jj-paralisado") && !imuneReducaoPA(actor)) return 0;
    const actions = actor?.system?.legacy2?.actions;
    const value = Number(actions?.value ?? 0), maximum = Number(actions?.max ?? 6);
    const available = Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
    const limit = Number.isFinite(maximum) ? Math.max(0, Math.floor(maximum)) : 6;
    return Math.min(available, limit);
  }

  /** Habilidades de especialização grátis iniciais concedidas pelo Estilo. */
  static especializacoesIniciais(actor) {
    return Number(this.estilo(actor)?.espIniciais ?? 0);
  }

  /**
   * Pontos de Proficiência destinados pelo Estilo na criação:
   * { armas, salvaguardas, pericias } (padrão 0 quando ausente).
   */
  static proficienciasDoEstilo(actor) {
    const p = this.estilo(actor)?.proficiencias ?? {};
    return {
      armas: Number(p.armas ?? 0),
      salvaguardas: Number(p.salvaguardas ?? 0),
      pericias: Number(p.pericias ?? 0)
    };
  }

  /**
   * Atributo principal resolvido: para Estilos com escolha (Restringido:
   * FOR ou AGI) usa system.legacy2.principalEscolhido; para os demais, o
   * valor fixo do Estilo.
   */
  static atributoPrincipal(actor) {
    const estilo = this.estilo(actor);
    if ( !estilo ) return "str";
    if ( Array.isArray(estilo.atributoPrincipal) ) {
      const escolha = actor?.system?.legacy2?.principalEscolhido;
      return estilo.atributoPrincipal.includes(escolha) ? escolha : estilo.atributoPrincipal[0];
    }
    if ( estilo.principalEscolhivel && estilo.atributoPrincipal === "str" ) {
      return actor?.system?.legacy2?.principalEscolhido === "dex" ? "dex" : "str";
    }
    return estilo.atributoPrincipal ?? "str";
  }

  /**
   * Pontos de Vida máximos na 2.0:
   * • NPC: 10 × ND + 15 × CON, reduzido/ampliado pelo estado
   *   (Lacaio ×0.5, Normal ×1, Elite ×1.5, Chefe ×2). Espíritos usam a mesma
   *   base — a energia deles É essa vida (vidaEnergia).
   * • Personagem: (nível + CON) × hp.base + hp.bonus.
   *   Aumentos de base e bônus fixos são campos independentes.
   */
  static maxHitPoints(actor, { ignoreOverride = false } = {}) {
    if (this.isV2() && !ignoreOverride && ["character", "npc"].includes(actor?.type)) {
      // Read the saved maximum, never the calculated value from a previous preparation.
      const source = actor.system?._source?.attributes?.hp ?? actor._source?.system?.attributes?.hp;
      const override = actor.type === "npc" ? (source?.maxOverride ?? actor.system?.attributes?.hp?.maxOverride) : source?.max;
      if (override !== null && override !== undefined && String(override).trim() !== ""
        && Number.isFinite(Number(override)) && Number(override) >= 0) return Math.trunc(Number(override));
    }
    const nd = this.nivel(actor);
    const con = Number(actor?.system?.abilities?.con?.value ?? 1);
    if ( this.isV2() && (actor?.type === "npc") ) {
      // Força (2.0): cada Ponto de Atributo de Força adiciona 2 Pontos de Vida também ao NPC.
      const bonusForca = 2 * Math.max(0, Number(actor?.system?.abilities?.str?.value) || 0);
      return Math.max(1, Math.round(((10 * nd) + (15 * con)) * this.categoriaMult(actor)) + bonusForca);
    }
    return legacy2HitPointParts(actor, this).total;
  }

  /**
   * PA Total (energia máxima) na 2.0:
   * (energiaBase × nível) + (treinos intensos de Energia Máxima × energiaBase)
   * + Energia Adicional da Origem (bônus fixo vivo no item race), onde a
   * Energia Base da Origem (energiaEspecie) SOMA à energiaBase do Estilo.
   * @param {object} [options] Evita recomputar o treino intenso quando o
   *                            chamador já o tem em mãos.
   */
  static maxEnergy(actor, { intenseMax = null } = {}) {
    if (this.isRestringido(actor)) return 0;
    // Espírito Amaldiçoado (2.0): a energia máxima é o próprio PV máximo.
    if ( this.isEspirito(actor) ) return restrictedEnergyMaximum(this.maxHitPoints(actor), actor.system?.energy?.restrictions);
    // NPC 2.0: Energia = 30 × ND, sempre (o Refinamento, 2 × ND, vive no
    // genMax da ficha — npc.mjs).
    if ( this.isV2() && (actor?.type === "npc") ) return Math.max(0, 30 * this.nivel(actor));
    return restrictedEnergyMaximum(legacy2EnergyParts(actor, this, { intenseMax }).total, actor.system?.energy?.restrictions);
  }

  /** Ganho real entre dois totais de treinos, inclusive quando a restrição arredonda por etapas. */
  static trainingEnergyGain(actor, from, to) {
    if (from === to) return 0;
    return this.maxEnergy(actor, { intenseMax: to }) - this.maxEnergy(actor, { intenseMax: from });
  }

  static resistanceClassPrincipal(actor) {
    return actor?.type === "npc" && npcProfile(actor, "archetype")
      ? this.npcPrincipal(actor) : this.atributoPrincipal(actor);
  }

  static resistanceClassConfiguration(actor, choices) {
    return resistanceClassConfiguration(actor, this.resistanceClassPrincipal(actor), choices);
  }

  static validateResistanceFormula(actor, formula) {
    return evaluateResistanceFormula(actor, this.resistanceClassPrincipal(actor), formula) !== null;
  }

  static resistanceClass(actor) {
    return this.resistanceClassConfiguration(actor).value;
  }
}
