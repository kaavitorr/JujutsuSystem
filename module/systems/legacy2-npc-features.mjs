import { npcNd, npcProfile } from "./legacy2-npc-profiles.mjs";

const FLAG = "npcProfileFeature";
const NS = "jujutsu-system", BODY_FLAG = "corpoResistenteShield";
const queues = new WeakMap();

export function isResistantBody(item) {
  return item?.type === "feat" && (item.system?.identifier === "corpo-resistente"
    || item.name?.trim().toLowerCase() === "corpo resistente"
    || item.flags?.[NS]?.encyclopedia?.edition === "2.0" && item.flags[NS].encyclopedia.key === "feature:18");
}

export function resistantBodyDescriptionPatch(item) {
  if (!isResistantBody(item)) return null;
  const patch = {};
  for (const field of ["value","chat"]) {
    const before = item.system?.description?.[field];
    if (typeof before !== "string") continue;
    const after = before.replace(/40\s+Pontos de Escudo/gi, "uma quantidade de Pontos de Escudo igual ao dobro do seu ND (2 × ND)");
    if (after !== before) patch[`system.description.${field}`] = after;
  }
  return Object.keys(patch).length ? patch : null;
}

/** Store the already granted capacity so damage, reloads and duplicate features never refill the shield. */
export function resistantBodyShieldPatch(actor, { migrateLegacy = true } = {}) {
  if (actor?.type !== "npc") return null;
  const hasBody = Array.from(actor.items ?? []).some(isResistantBody);
  const recorded = actor.flags?.[NS]?.[BODY_FLAG];
  if (!hasBody && recorded == null) return null;
  const points = actor.system?._source?.armorPoints ?? actor.system?.armorPoints;
  if (!points) return null;
  const max = Math.max(0, Number(points.max) || 0), value = Math.max(0, Number(points.value) || 0);
  // Existing creatures with exactly 40 capacity may have the old manual grant already applied.
  const previous = recorded == null ? (migrateLegacy && hasBody && max === 40 ? 40 : 0) : Math.max(0, Number(recorded) || 0);
  const next = hasBody ? 2 * npcNd(actor.system.legacy2?.nd) : 0;
  if (recorded === next) return null;
  const delta = next - previous;
  return {
    "system.armorPoints.value": Math.max(0, value + delta),
    "system.armorPoints.max": Math.max(0, max + delta),
    [`flags.${NS}.${BODY_FLAG}`]: next
  };
}

async function applyResistantBody(actor, migrateLegacy) {
  const patch = resistantBodyShieldPatch(actor, { migrateLegacy });
  if (patch) await actor.update(patch, { jjResistantBody: true });
}

const DAMAGE_SCALE = [[1, "1d4"], [2, "1d6"], [4, "1d8"], [6, "1d10"], [8, "1d12"],
  [10, "2d8"], [12, "3d6"], [14, "2d10"], [16, "3d8"], [18, "3d10"], [20, "4d8"],
  [22, "3d12"], [26, "5d8"], [28, "4d12"], [30, "5d10"]];

/** Current values, rather than fixed numbers baked into a copied compendium feature. */
export function npcFeatureRollData(actor, principal) {
  const nd = npcNd(actor.system.legacy2?.nd);
  return { npcPrincipal: Number(actor.system.abilities?.[principal]?.value) || 0,
    npcDamageDice: DAMAGE_SCALE.findLast(([level]) => level <= nd)?.[1] ?? "1d4" };
}

/** Grant genuine feature Items at their acquisition ND, without touching manual features. */
export async function syncNpcProfileFeatures(actor, { resolve = globalThis.fromUuid,
  rulesetVersion = game.settings.get("jujutsu-system", "rulesetVersion"), migrateLegacy = false, shieldOnly = false } = {}) {
  if (actor?.type !== "npc" || !actor.isOwner || rulesetVersion !== "2.0") return false;
  const pending = (queues.get(actor) ?? Promise.resolve()).catch(() => {}).then(async () => {
    if (shieldOnly) {
      await applyResistantBody(actor, migrateLegacy);
      return true;
    }
    const hadBody = Array.from(actor.items).some(isResistantBody);
    const nd = npcNd(actor.system.legacy2?.nd), wanted = new Set();
    for (const type of ["taxonomy", "archetype"]) {
      for (const entry of npcProfile(actor, type)?.habilidades ?? []) {
        if (entry.uuid && Number.isFinite(Number(entry.nd)) && Number(entry.nd) <= nd) wanted.add(entry.uuid);
      }
    }
    const retained = new Set(), remove = [], create = [];
    const items = Array.from(actor.items);
    // A manually acquired copy also satisfies the grant; it must never be removed on ND/profile changes.
    for (const item of items) {
      if (item.type !== "feat" || item.flags?.["jujutsu-system"]?.[FLAG]) continue;
      const source = item._stats?.compendiumSource ?? item.flags?.core?.sourceId;
      if (source) retained.add(source);
    }
    for (const item of items.filter(i => i.flags?.["jujutsu-system"]?.[FLAG])) {
      const uuid = item.flags["jujutsu-system"][FLAG].source;
      if (!wanted.has(uuid) || retained.has(uuid)) remove.push(item.id);
      else retained.add(uuid);
    }
    for (const uuid of wanted) {
      if (retained.has(uuid)) continue;
      let source;
      try { source = await resolve?.(uuid); } catch { /* Keep unrelated grants when a pack is unavailable. */ }
      if (source?.type !== "feat" || !(source.testUserPermission?.(game.user, "OBSERVER") ?? source.visible !== false)) {
        ui.notifications.warn("Uma característica da Taxonomia ou do Arquétipo está indisponível.");
        continue;
      }
      const data = source.toObject();
      for (const [key,value] of Object.entries(resistantBodyDescriptionPatch(data) ?? {}))
        data.system.description[key.split(".").at(-1)] = value;
      delete data._id; delete data.folder; delete data.ownership;
      ((data.flags ??= {})["jujutsu-system"] ??= {})[FLAG] = { source: uuid };
      data._stats = { compendiumSource: source.pack ? source.uuid : null };
      create.push(data);
    }
    if (create.length) await actor.createEmbeddedDocuments("Item", create);
    if (remove.length) await actor.deleteEmbeddedDocuments("Item", remove);
    await applyResistantBody(actor, migrateLegacy && hadBody);
    return true;
  });
  queues.set(actor, pending);
  try { return await pending; }
  finally { if (queues.get(actor) === pending) queues.delete(actor); }
}

export function registerNpcFeatureHooks(hooks = Hooks) {
  const run = (actor, options) => syncNpcProfileFeatures(actor, options).catch(error => {
    console.error("Jujutsu: falha ao aplicar características dos perfis do NPC.", error);
    ui.notifications.error("Não foi possível aplicar as características da Taxonomia ou do Arquétipo.");
  });
  for (const event of ["createItem", "updateItem", "deleteItem"]) hooks.on(event, (item, ...args) => {
    if (item.parent?.type !== "npc" || args.at(-1) !== game.user.id) return;
    if (["taxonomy", "archetype"].includes(item.type)) return run(item.parent);
    if (item.type === "feat" && (isResistantBody(item) || item.parent.flags?.[NS]?.[BODY_FLAG]))
      return run(item.parent, { shieldOnly: true });
  });
  hooks.on("preCreateItem", item => {
    if (game.settings.get(NS, "rulesetVersion") !== "2.0") return;
    const patch = resistantBodyDescriptionPatch(item);
    if (patch) item.updateSource(patch);
  });
  hooks.on("createActor", (actor, options, userId) => {
    if (userId === game.user.id && actor.type === "npc") return run(actor);
  });
  hooks.on("updateActor", (actor, changes, options, userId) => {
    if (userId !== game.user.id || actor.type !== "npc" || options?.jjResistantBody) return;
    if (Object.keys(changes).some(key => key.startsWith("system.legacy2")) || changes.system?.legacy2) return run(actor);
  });
  hooks.on("createToken", (token, options, userId) => {
    if (userId === game.user.id && !token.actorLink && token.actor?.type === "npc")
      return run(token.actor, { shieldOnly: true, migrateLegacy: true });
  });
  hooks.on("ready", async () => {
    // One GM handles pre-existing creatures; simultaneous clients must not create duplicate copies.
    if (game.users?.activeGM?.id !== game.user.id) return;
    // Synthetic actors may have their own spent shield; migrate them before the
    // base Actor changes the inherited grant marker.
    const actors = new Set();
    for (const scene of game.scenes ?? []) for (const token of scene.tokens ?? []) if (!token.actorLink && token.actor) actors.add(token.actor);
    for (const actor of game.actors ?? []) actors.add(actor);
    for (const actor of actors) if (actor.type === "npc") await run(actor, { migrateLegacy: true });
  });
}
