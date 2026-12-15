/** Losses are positive point counts. Never let a penalty turn into a bonus. */
export function energyBaseAfterLoss(base, restrictions) {
  return Math.max(0, base - Math.max(0, Math.trunc(Number(restrictions?.base) || 0)));
}

/** Existing fractional restrictions use complete steps. Fixed loss applies only once, last. */
export function restrictedEnergyMaximum(maximum, restrictions) {
  let result = Math.max(0, maximum);
  if (restrictions?.quarter) result -= Math.floor(result / 20) * 5;
  if (restrictions?.half) result -= Math.floor(result / 10) * 5;
  return Math.max(0, result - Math.max(0, Math.trunc(Number(restrictions?.flat) || 0)));
}
