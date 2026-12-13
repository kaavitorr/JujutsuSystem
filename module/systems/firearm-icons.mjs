import { canRunCatalogRepair, catalogRepairDocuments, catalogRepairGroups, registerCatalogRepair,
  registerCatalogRepairHooks, runCatalogRepair } from "./catalog-repair-cache.mjs";
import { CONSUMABLE_ICON_ART } from "./consumable-icon-art.mjs";
import { UTENSIL_ICON_ART } from "./utensil-icon-art.mjs";

const PACK = "jujutsu-compendium.equipamentos";
const PREFIX = `Compendium.${PACK}.`;
const ASSETS = "systems/jujutsu-system/assets/armas-de-fogo-pintadas-v1";
const registered = new WeakSet();
const artwork = new Map([
  ["2ufUn2EJkj8aBcmF", "escopeta-automatica", "Imagens Hunter/Pump-shotgun-icon.webp"],
  ["4wcZcvKflh3iRrG9", "pistola-automatica", "Imagens Hunter/Pistol-icon.webp"],
  ["752rRxheyV4LV6cx", "metralhadora-pesada", "Imagens Hunter/Assault-shotgun-icon.webp"],
  ["9hfUd9O3HRu3Qddu", "micro-smg", "Imagens Hunter/micro-uzi.webp"],
  ["9mAFgEc0kYJsV6va", "magnum", "Imagens Hunter/revolver.webp"],
  ["DJf0D2dvWWdltl0y", "rifle-de-caca", "Imagens Hunter/ewqsda.webp"],
  ["FI7PjRebW4DmN9GX", "revolver", "Imagens Hunter/Heavy-revolver-mk2-icon.webp"],
  ["N3mN3wp4fknVwxkF", "rifle-de-precisao", "Imagens Hunter/ewqsda.png"],
  ["QVhfvPyJOvpTPbsq", "lanca-missil", "Imagens Hunter/rocket-launcher-icon.webp"],
  ["SQpNi2iOihYlJ4Do", "pistola", "Imagens Hunter/dwqdas.webp"],
  ["U18mllH8HcxoNanV", "rifle-de-assalto", "Imagens Hunter/Advanced-rifle-icon.webp"],
  ["UPn8nil9XTJiV18w", "metralhadora-leve", "Imagens Hunter/lmg.png"],
  ["YaQJS0DdKv0r7yfb", "submachine", "Imagens Hunter/Smg-icon.webp"],
  ["dFjFFXUxwuPpVidT", "canhao-de-assalto", "Imagens Hunter/Railgun-icon.png"],
  ["dQQiacd4qUWKR6MG", "escopeta-de-combate", "Imagens Hunter/Sawed-off-shotgun-icon.webp"],
  ["oPZPWbwbsnYHIpm9", "lanca-chamas", "Imagens Hunter/louis-marshall-highresscreenshot00007.jpg"],
  ["wBPOuotA7XOnEB2o", "escopeta-de-barril-duplo", "Imagens Hunter/escopeta.webp"],
  ["wMUDfXx77mDLIZ0X", "lancador-de-granadas", "Imagens Hunter/grenade-launcher-icon.webp"],
  ["yT0aAIiPexbdHqAB", "escopeta-de-cano-serrado", "icons/weapons/guns/gun-double-barrel.webp"]
].map(([id, slug, previousImg]) => [id, { type: "weapon", img: `${ASSETS}/${id.toLowerCase()}-${slug}.webp`, previousImg }]));

// Ammunition shares the equipment catalog and the same cached, image-only repair.
for (const [id, slug, type, previousImg] of [
  ["8SnX5tYviOG2ppLF", "bala", "consumable", "icons/skills/ranged/bullets-triple-ball-orange.webp"],
  ["DLCJA6Bqj36zinFL", "cartucho", "consumable", "Imagens Hunter/dqweadsa.png"],
  ["7qn0mfLDDSXHWe8J", "combustivel", "consumable", "Imagens Hunter/Petrolcan-icon.webp"],
  ["3oBNT9lIVOuJIvLv", "dardo", "consumable", "icons/weapons/ammunition/arrow-broadhead-bent-teal.webp"],
  ["qMs8HOMZklF8jmFe", "flecha", "consumable", "icons/weapons/ammunition/arrow-head-war.webp"],
  ["NMCCSdnO0oFOket0", "foguete", "consumable", "Imagens Hunter/weqwd.webp"],
  ["P81ozXdRuTnIc08y", "c4", "consumable", "icons/magic/fire/barrier-shield-explosion-yellow.webp"],
  ["UflMNe5wk3ykr8JZ", "granada", "consumable", "Imagens Hunter/wqedsada.webp"],
  ["KONDDu63oaJUMkhF", "municao-incendiaria", "weapon", "Imagens Hunter/HV_Pistol_Ammo_icon.webp"]
]) artwork.set(id, { type, allActivities: true, previousImg,
  img: `systems/jujutsu-system/assets/municoes-pintadas-v1/${id.toLowerCase()}-${slug}.webp` });

for (const art of CONSUMABLE_ICON_ART) artwork.set(art.id, art);
for (const art of UTENSIL_ICON_ART) artwork.set(art.id, art);

function imagePath(value) {
  let result = String(value ?? "");
  try { result = decodeURIComponent(result); } catch { /* Keep malformed custom paths untouched. */ }
  return result.replace(/\\/g, "/").replace(/^\/+/, "").replace(/^data\//i, "").toLowerCase();
}
const placeholders = new Set(["", "icons/svg/item-bag.svg", "icons/svg/sword.svg",
  "systems/jujutsu-system/icons/svg/items/weapon.svg", "systems/jujutsu-system/icons/svg/items/consumable.svg",
  "systems/jujutsu-system/icons/svg/items/loot.svg"]);
function stockImage(value, art) {
  const normalized = imagePath(value);
  return placeholders.has(normalized) || normalized === imagePath(art.previousImg) || normalized === imagePath(art.img);
}
function sourceArtwork(item, pack) {
  const data = item._source ?? item;
  const id = item.id ?? data._id;
  if ((pack ?? item.pack) === PACK) return artwork.get(id);
  const origins = [data._stats?.compendiumSource, data.flags?.core?.sourceId];
  for (const origin of origins) {
    if (!origin?.startsWith(PREFIX)) continue;
    const sourceId = origin.slice(PREFIX.length).replace(/^Item\./, "");
    if (artwork.has(sourceId)) return artwork.get(sourceId);
  }
  // Exported stock Items retain their native IDs even when no provenance was serialized.
  if (!pack && !item.pack && !origins.some(Boolean)) return artwork.get(id);
}

/** Repair only known stock art; retain custom portraits, activity icons and every mechanical field. */
export function firearmIconPatch(item, { pack } = {}) {
  const data = item._source ?? item;
  if (!["weapon", "consumable", "loot"].includes(data.type)) return null;
  const art = sourceArtwork(item, pack);
  if (!art || data.type !== art.type) return null;
  const update = {};
  if (data.img !== art.img && stockImage(data.img, art)) update.img = art.img;
  const activities = data.system?.activities;
  const entries = activities?.entries ? activities.entries() : Object.entries(activities ?? {});
  for (const [id, activity] of entries) {
    const source = activity._source ?? activity;
    if ((source.type === "attack" || art.allActivities) && source.img !== art.img && stockImage(source.img, art))
      update[`system.activities.${id}.img`] = art.img;
  }
  return Object.keys(update).length ? update : null;
}
const updatesFor = (items, options) => Array.from(items ?? []).flatMap(item => {
  const patch = firearmIconPatch(item, options);
  return patch ? [{ _id: item.id ?? item._id, ...patch }] : [];
});

/** Old module releases and later imports receive the system's portable art through native document writes. */
export async function refreshFirearmIcons(world = game, scope = {}) {
  if (!canRunCatalogRepair(world, scope)) return;
  return runCatalogRepair(world, "firearm-icons", async () => {
    const ItemClass = CONFIG.Item.documentClass;
    for (const [actor, items] of catalogRepairGroups(world, scope)) {
      const updates = updatesFor(items);
      if (!updates.length) continue;
      if (actor) await actor.updateEmbeddedDocuments("Item", updates, { jjCatalogRepair: true });
      else await ItemClass.updateDocuments(updates, { jjCatalogRepair: true });
    }
    if (scope.items !== undefined || scope.actors !== undefined) return;
    const pack = world.packs?.get(PACK);
    if (!pack) return;
    const updates = updatesFor(await catalogRepairDocuments(world, PACK), { pack: PACK });
    if (!updates.length) return;
    const locked = pack.locked;
    try {
      if (locked) await pack.configure({ locked: false });
      await ItemClass.updateDocuments(updates, { pack: pack.collection, jjCatalogRepair: true });
    } finally {
      if (locked) await pack.configure({ locked });
    }
  }, scope);
}

registerCatalogRepair("firearm-icons", { packs: [PACK], refresh: refreshFirearmIcons });

export function registerFirearmIconHooks(hooks = Hooks) {
  if (registered.has(hooks)) return;
  registered.add(hooks);
  registerCatalogRepairHooks(hooks);
  hooks.on("preCreateItem", (item, _data, options) => {
    const patch = firearmIconPatch(item, { pack: options?.pack });
    if (patch) item.updateSource(patch);
  });
  hooks.once("dnd5e.ready", () => refreshFirearmIcons().catch(error => {
    console.error("Jujutsu: falha ao atualizar os ícones dos equipamentos.", error);
    ui.notifications.error("Não foi possível atualizar os ícones dos equipamentos.");
  }));
}
