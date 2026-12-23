const SCOPES = ["jujutsu-system", "JujutsuLegacy"];
const normalize = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const flag = (item, key) => item.getFlag?.("jujutsu-system", key) ?? item.flags?.["jujutsu-system"]?.[key];
const numeric = value => value !== null && value !== undefined && String(value).trim() !== ""
  && Number.isFinite(Number(value)) ? Number(value) : null;
const canonical = value => String(value ?? "").replace(/^Compendium\.jujutsu-compendium\.geral\.Item\./,
  "Compendium.jujutsu-compendium.geral-2-0.Item.");
const identities = item => new Set([item.uuid, item._stats?.compendiumSource,
  ...SCOPES.flatMap(scope => [item.flags?.[scope]?.sourceId, item.flags?.[scope]?.creation2Source])]
  .filter(Boolean).map(canonical));
const ids = { receptaculo: "YVNqO37PTLGGdTBZ", inumaki: "jvZCIBvT8iyzhj6S", gojo: "jEqNlXpUdX4gMIN9",
  imaculado: "ktJGbevDfhFsZR0S", maldicao: "JEotq0xTcZTgJIqD", "energia-descomunal": "dsqcehOeUy6wDmu8" };
const sourceIs = (item, id) => identities(item).has(`Compendium.jujutsu-compendium.geral-2-0.Item.${id}`);

/**
 * Return the selected 2.0 origin rule, retaining stable identities on renamed copies.
 * @param {object} origin  Origin item source.
 * @returns {string|null} Recognized origin rule key.
 */
export function legacy2OriginKind(origin) {
  if (!origin || origin.type !== "race") return null;
  const name = normalize(origin.name).replace(/^(?:anomalia|linhagem)\s*[-–—]\s*/, "").replace(/\s+/g, "-");
  const names = [normalize(origin.system?.identifier), name];
  return Object.keys(ids).find(key => names.includes(key) || sourceIs(origin, ids[key])) ?? null;
}

/**
 * Read origin offsets without treating a flat bonus or nullable metadata as a scaling base.
 * @param {object} origin  Origin item source.
 * @returns {object} Authored scaling offsets.
 */
export function originResourceMetadata(origin) {
  const flags = origin.flags?.["jujutsu-system"] ?? {};
  const authored = flag(origin, "legacy2"); const rules = authored ?? {};
  const modern = (authored !== null && typeof authored === "object")
    || ["pvAdicional", "energiaAdicional"].some(key => numeric(flag(origin, key) ?? flags[key]) !== null);
  const text = (origin.system?.description?.value ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ");
  return { pvEspecie: numeric(rules.pvEspecie) ?? numeric(rules.vidaBase)
      ?? (modern ? 0 : Number(/(?:Pontos de Vida Base|Vida Base)\s*:\s*([+-]?\d+)/i.exec(text)?.[1] ?? 0)),
  energiaEspecie: numeric(rules.energiaEspecie)
      ?? (modern ? 0 : Number(/Energia Base\s*:\s*([+-]?\d+)/i.exec(text)?.[1] ?? 0)) };
}

/**
 * Sources currently owned by the origin, including selected native advancement descendants.
 * @param {object} origin  Selected origin source.
 * @param {object[]} items  Owned item sources.
 * @returns {Set<object>} Selected origin and its owned grants.
 */
function originItems(origin, items) {
  const related = new Set([origin]); let changed = true;
  while (changed) {
    changed = false;
    const owners = new Set([...related].map(item => item._id ?? item.id).filter(Boolean));
    const sources = new Set();
    for (const item of related) for (const advancement of Object.values(item.system?.advancement ?? {})) {
      const config = advancement.configuration ?? {};
      if (advancement.type === "ItemGrant" && Number(advancement.level ?? 0) <= 1) {
        for (const grant of config.items ?? []) if (grant.uuid) sources.add(canonical(grant.uuid));
      }
      if (advancement.type === "ItemChoice" && [0, 1].some(level => Number(config.choices?.[level]?.count) > 0)) {
        for (const grant of config.pool ?? []) if (grant.uuid) sources.add(canonical(grant.uuid));
      }
    }
    for (const item of items) {
      if (related.has(item)) continue;
      const belongs = SCOPES.some(scope => ["advancementOrigin", "advancementRoot"].some(key =>
        owners.has(item.flags?.[scope]?.[key]?.split(".")[0])));
      if (belongs || [...identities(item)].some(id => sources.has(id))) { related.add(item); changed = true; }
    }
  }
  return related;
}

/**
 * Check whether a serialized or plain conditions object is empty.
 * @param {string|object|null} conditions  Effect conditions.
 * @returns {boolean} Whether the effect has no restriction.
 */
function unconditional(conditions) {
  if (!conditions) return true;
  if (typeof conditions === "string") { try { conditions = JSON.parse(conditions); } catch { return false; } }
  return conditions && typeof conditions === "object" && Object.keys(conditions).length === 0;
}

/**
 * Only the origin's matching ADD replaces metadata; unrelated effects keep their own contribution.
 * @param {Set<object>} related  Origin and its owned grants.
 * @param {string} key  Legacy resource key.
 * @param {number} amount  Origin contribution to recognize.
 * @returns {number} Contribution already supplied by enabled unconditional effects.
 */
function suppliedOffset(related, key, amount) {
  if (!amount) return 0;
  const keys = [`system.legacy2.${key}`, key === "pvEspecie" ? "system.attributes.hp.base" : "system.energy.base"];
  let supplied = 0;
  for (const item of related) for (const effect of item.effects?.contents ?? item.effects ?? []) {
    if (!effect.transfer || effect.disabled || effect.active === false || effect.isSuppressed
      || !unconditional(effect.system?.conditions)) continue;
    for (const change of effect.system?.changes ?? effect.changes ?? []) {
      const add = change.type === "add" || (!change.type && Number(change.mode) === 2);
      if (add && keys.includes(change.key) && numeric(change.value) === amount && unconditional(change.conditions)) {
        supplied += amount;
      }
    }
  }
  return supplied;
}

/**
 * Resolve live origin choices before resource effects, with caps confined to the origin contribution.
 * @param {Iterable<object>} items  Current owned sources or item documents.
 * @param {object} [options]  Resolution options.
 * @param {object|null} [options.style=null]  Style document or rules metadata.
 * @param {object} [options.actorFlags={}]  Explicit origin choices saved on an older actor.
 * @returns {object|null} Total and source contributions, or null without an origin.
 */
export function legacy2OriginResourceState(items, { style = null, actorFlags = {} } = {}) {
  items = Array.from(items?.contents ?? items ?? [], item => {
    const data = item.toObject?.() ?? item;
    return item.uuid && !data.uuid ? { ...data, uuid: item.uuid } : data;
  });
  const origin = items.find(item => item.type === "race");
  if (!origin) return null;
  const offsets = originResourceMetadata(origin); const matching = { ...offsets }; const managed = new Set();
  const related = originItems(origin, items); const kind = legacy2OriginKind(origin);
  const choices = items.filter(item => item.type === "feat");
  const eyes = choices.some(item => sourceIs(item, "H3NQzS9ioMwybCCd") || normalize(item.system?.identifier) === "seis-olhos"
    || normalize(item.name) === "seis olhos");
  const colossalGojo = choices.some(item => flag(item, "gojoEnergiaColossal") === true);
  const destined = actorFlags.receptaculoDestinado === true || choices.some(item => flag(item, "receptaculoDestinado") === true
    || normalize(item.system?.identifier) === "receptaculo-destinado" || normalize(item.name) === "receptaculo destinado");
  const hand = normalize(actorFlags.inumakiMarca) === "mao" || choices.some(item => normalize(flag(item, "inumakiMarca")) === "mao"
    || normalize(item.system?.identifier) === "marca-fala-amaldicoada-mao");
  if (kind === "receptaculo") { offsets.energiaEspecie = destined ? 0 : -3; matching.energiaEspecie = -3; managed.add("energiaEspecie"); }
  if (kind === "inumaki") { offsets.energiaEspecie = hand ? -1 : 0; matching.energiaEspecie = -1; managed.add("energiaEspecie"); }
  if (kind === "maldicao") { offsets.energiaEspecie = 5; matching.energiaEspecie = 5; managed.add("energiaEspecie"); }
  if (kind === "gojo") {
    offsets.pvEspecie = eyes ? -1 : 0; offsets.energiaEspecie = eyes || colossalGojo ? 0 : 2;
    matching.pvEspecie = -1; matching.energiaEspecie = 2;
    managed.add("pvEspecie"); managed.add("energiaEspecie");
  }
  if (kind === "imaculado") {
    style ??= items.find(item => item.type === "class");
    const rules = flag(style ?? {}, "legacy2") ?? style ?? {};
    offsets.pvEspecie = Math.min(1, Math.max(0, 7 - (numeric(rules.vidaBase) ?? 0)));
    offsets.energiaEspecie = Math.min(2, Math.max(0, 20 - (numeric(rules.energiaBase) ?? 0)));
    matching.pvEspecie = 1; matching.energiaEspecie = 2;
    managed.add("pvEspecie"); managed.add("energiaEspecie");
  }
  const totalOffsets = { ...offsets };
  // Older characters may still own the optional power that is incompatible with Seis Olhos.
  if (kind === "gojo") for (const item of choices) if (sourceIs(item, "kTJxk9JvrOMOfOMF")
    || normalize(item.name) === "poder da linhagem") related.add(item);
  for (const key of Object.keys(offsets)) offsets[key] -= suppliedOffset(related, key, matching[key]);
  return { origin, kind, offsets, totalOffsets, managed };
}
