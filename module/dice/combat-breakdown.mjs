/**
 * Read evaluated terms only. For an expression with multiplication or pools,
 * show the evaluated expression instead of guessing a flat modifier.
 */
export function combatBreakdown(roll, label = "", total = roll.total) {
  const faces = (roll.dice ?? []).flatMap(die => die.results.map(r => ({
    value: r.result, die: "d" + die.faces,
    discarded: r.active === false || !!r.discarded || !!r.rerolled
  })));
  const part = { label, total, faces, formula: roll.formula.replace(/^\s*\+\s*/, "") };
  let dice = 0, modifier = 0, sign = 1;
  for (const term of roll.terms) {
    if (term.operator === "+" || term.operator === "-") {
      if (term.operator === "-") sign *= -1;
      continue;
    }
    if (term.faces && Array.isArray(term.results)) dice += sign * term.total;
    else if (Number.isFinite(term.number) && !term.results) modifier += sign * term.total;
    else return { ...part, equation: roll.result };
    sign = 1;
  }
  if (!faces.length || dice + modifier !== total) return { ...part, equation: roll.result };
  return { ...part, split: true, dice, modifier: modifier > 0 ? "+" + modifier : String(modifier) };
}
