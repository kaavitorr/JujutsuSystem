/** Armor in 2.0 replaces the unarmored formula and uses whole attributes. */
export const ARMOR_ABILITIES_2 = Object.freeze([
  { value: "", label: "Nenhum" }, { value: "str", label: "Força" }, { value: "dex", label: "Agilidade" },
  { value: "con", label: "Constituição" }, { value: "int", label: "Intelecto" },
  { value: "wis", label: "Sabedoria" }, { value: "cha", label: "Presença" }
]);
const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;
const specified = value => value !== null && value !== undefined && value !== "";

const BALANCED = "10 + (@principal + @agi + @con) / 3";
const SIMPLE = "10 + (@principal + @con) / 2";

function defenseScores(actor, principal) {
  const score = key => {
    const value = Number(actor?.system?.abilities?.[key]?.value ?? 1);
    return Number.isFinite(value) ? value : 1;
  };
  return { principal: score(principal), agi: score("dex"), con: score("con") };
}

/** Evaluate a custom CR as a deterministic Foundry formula, with prepared actor values. */
export function evaluateResistanceFormula(actor, principal, formula) {
  if ( typeof formula !== "string" || !formula.trim() ) return null;
  try {
    const data = { ...(actor?.getRollData?.({ deterministic: true }) ?? actor?.system),
      ...defenseScores(actor, principal) };
    const expression = formula.replace(/@([a-z.0-9_-]+)/gi, (_match, key) => {
      if ( /^attributes\.ac(?:\.|$)/i.test(key) ) throw new Error("Recursive resistance formula");
      const value = key.split(".").reduce((object, field) => object?.[field], data);
      if ( typeof value !== "number" || !Number.isFinite(value) ) throw new Error("Unknown numeric value");
      return value < 0 ? `(${value})` : String(value);
    });
    const roll = new Roll(expression);
    if ( !roll.isDeterministic ) return null;
    const { total } = roll.evaluateSync({ strict: true });
    return Number.isFinite(total) ? Math.floor(total) : null;
  } catch {
    return null;
  }
}

/** The chosen unarmored CR applies to both player characters and NPCs. */
export function resistanceClassConfiguration(actor, principal, choices = {}) {
  const saved = actor?.system?.legacy2?.resistanceClass;
  const mode = choices.mode ?? saved?.mode;
  const customFormula = choices.formula ?? saved?.formula ?? "";
  const scores = defenseScores(actor, principal);
  const balanced = { mode: "balanced", label: "Padrão", formula: BALANCED, customFormula,
    value: 10 + Math.floor((scores.principal + scores.agi + scores.con) / 3), valid: true };
  if ( mode === "simple" ) return { ...balanced, mode, label: "Simplificada", formula: SIMPLE,
    value: 10 + Math.floor((scores.principal + scores.con) / 2) };
  if ( mode === "custom" ) {
    const value = evaluateResistanceFormula(actor, principal, customFormula);
    if ( value === null ) return { ...balanced, mode, valid: false };
    return { mode, label: "Personalizada", formula: customFormula, customFormula, value, valid: true };
  }
  return balanced;
}

/** Existing natural armors already contain base/attribute flags; retain them as defaults. */
export function armor2Configuration(item) {
  const system = item?.system ?? {}, armor = system.armor ?? {};
  const source = system._source?.armor ?? item?._source?.system?.armor ?? armor;
  const legacy = item?.flags?.["jujutsu-system"]?.cr;
  const candidate = armor.ability ?? legacy?.atributo ?? (system.type?.value === "heavy" ? "" : "dex");
  const ability = ARMOR_ABILITIES_2.some(entry => entry.value === candidate) ? candidate : "";
  const base = specified(source.value) ? number(source.value) : number(legacy?.base);
  const natural = system.type?.value === "natural";
  const configuredLimit = Object.hasOwn(armor, "dex") ? armor.dex : natural ? legacy?.limite : null;
  const limit = specified(configuredLimit) && Number.isFinite(Number(configuredLimit)) ? Math.max(0, Number(configuredLimit)) : null;
  const legacyBaseMissing = !specified(source.value) && legacy && armor.base !== base;
  const preparedBase = legacyBaseMissing ? base + number(armor.value) : specified(armor.value) ? number(armor.value) : base;
  const abilityLabel = ARMOR_ABILITIES_2.find(entry => entry.value === ability).label;
  const term = label => limit === null ? label : natural ? `max(0, ${label} - ${limit})` : `min(${label}, ${limit})`;
  return { base, preparedBase, ability, abilityLabel, limit, natural, choices: ARMOR_ABILITIES_2,
    shield: system.type?.value === "shield", formula: `${base}${ability ? ` + ${term(abilityLabel)}` : ""}` };
}

export function prepareLegacy2ArmorClass(actor, unarmoredBase, { bonus = 0, maximum = Infinity, unarmored } = {}) {
  const ac = actor.system.attributes.ac;
  const equipment = actor.itemTypes?.equipment ?? Array.from(actor.items ?? []);
  const equipped = equipment.filter(item => item.type === "equipment" && item.system.equipped
    && Object.hasOwn(globalThis.CONFIG?.DND5E?.armorTypes ?? { light: 1, medium: 1, heavy: 1, natural: 1, shield: 1 }, item.system.type?.value));
  const item = equipped.find(item => item.system.type.value !== "shield");
  const shield = equipped.find(item => item.system.type.value === "shield");
  const config = item ? armor2Configuration(item) : null;
  const fullAttribute = config?.ability ? number(actor.system.abilities?.[config.ability]?.value) : 0;
  const appliedAttribute = config?.limit == null ? fullAttribute
    : config.natural ? Math.max(0, fullAttribute - config.limit) : Math.min(fullAttribute, config.limit);
  const base = config ? config.preparedBase + appliedAttribute : unarmoredBase;
  ac.equippedArmor = item;
  ac.equippedShield = shield;
  ac.base = base;
  ac.armor = config?.preparedBase ?? unarmoredBase;
  ac.shield = shield ? armor2Configuration(shield).preparedBase : 0;
  ac.calc = config ? "armored" : "resistencia";
  ac.label = item?.name ?? unarmored?.label ?? "Defesa padrão (2.0)";
  const attr = config?.ability ? `@abilities.${config.ability}.value` : "";
  const term = config?.limit == null ? attr : config.natural ? `max(0, ${attr} - ${config.limit})` : `min(${attr}, ${config.limit})`;
  ac.formula = config ? `@attributes.ac.armor${attr ? ` + ${term}` : ""}`
    : (unarmored?.formula ?? String(unarmoredBase));
  ac.activeFormula = { id: ac.calc, type: "base", label: ac.label, formula: ac.formula };
  ac.value = Math.max(0, Math.min(maximum, base + ac.shield + bonus));
  if (Number.isFinite(ac.override)) ac.value = ac.override;
  return { item, config, fullAttribute, appliedAttribute, base, shield: ac.shield, value: ac.value };
}

/** The old natural-armor ADD effect is replaced by the equipped item's formula, never stacked on top. */
export function isLegacyArmorClassChange(model, change) {
  return globalThis.game?.settings?.get("jujutsu-system", "rulesetVersion") === "2.0"
    && ["character", "npc"].includes(model?.type) && change.key === "system.attributes.ac.bonus"
    && !!change.effect?.flags?.["jujutsu-system"]?.armaduraNaturalCR;
}
