/** The common 2.0 technique DC uses the prepared principal and Constitution scores. */
export function techniqueDifficulty(actor, ruleset) {
  const ability = actor.type === "npc" ? ruleset.npcPrincipal(actor) : ruleset.atributoPrincipal(actor);
  const score = key => {
    const value = Number(actor.system.abilities?.[key]?.value);
    return Number.isFinite(value) ? value : 0;
  };
  const attribute = score(ability);
  const constitution = score("con");
  return { ability, attribute, constitution, value: 10 + Math.floor((attribute + constitution) / 2) };
}
