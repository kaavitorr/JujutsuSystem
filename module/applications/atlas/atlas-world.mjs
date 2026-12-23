import { canEditJapan, japanReadOnly } from "../japan-hud.mjs";

const SYSTEM = "jujutsu-system";
const SETTING = "japanAtlasLocations";
const FLAG = "japanAtlasRoom";
let opening = false;

export function registerAtlasWorld(closeAtlas) {
  game.settings.register(SYSTEM, SETTING, {
    scope: "world", config: false, type: Object, default: { locations: [] },
    onChange: () => Hooks.callAll("jujutsuAtlasLocationsChanged")
  });
  // Uma ativação nova e o retorno à cena já ativa seguem eventos diferentes no Foundry.
  Hooks.on("updateScene", (_scene, changes) => {
    if (changes.active === true) closeAtlas();
  });
  Hooks.once("ready", () => game.socket?.on("pullToScene", () => closeAtlas()));
}

export function worldLocations() {
  return globalThis.game?.settings?.get(SYSTEM, SETTING)?.locations ?? [];
}

export async function saveLocation(location, remove = false) {
  if (!canEditJapan()) throw new Error(japanReadOnly);
  const locations = worldLocations().filter(row => row.id !== location.id || row.mapId !== location.mapId);
  if (!remove) locations.push(location);
  await game.settings.set(SYSTEM, SETTING, { locations });
}

export function sceneSource(mapId, sceneId) {
  return `systems/${SYSTEM}/assets/atlas-japao/cenarios/${mapId}/${sceneId}.webp`;
}

async function getRoom(mapId, room, canOpen) {
  const key = mapId + "/" + room.id;
  const existing = game.scenes.find(s => s.getFlag(SYSTEM, FLAG) === key);
  if (existing) return existing;

  const src = sceneSource(mapId, room.id);
  const image = new Image();
  image.src = src;
  await image.decode();
  if (!canOpen() || !game.user.isGM) return;
  const Scene = CONFIG.Scene.documentClass;
  const levelId = Scene.metadata.defaultLevelId;
  return Scene.create({
    name: room.title, active: false, navigation: false,
    levels: [{ _id: levelId, name: room.title, background: { src } }], initialLevel: levelId,
    width: image.naturalWidth, height: image.naturalHeight, padding: 0,
    grid: { type: CONST.GRID_TYPES.GRIDLESS, size: 100, alpha: 0 },
    tokenVision: false, fog: { mode: CONST.FOG_EXPLORATION_MODES.DISABLED },
    environment: { darknessLevel: 0, darknessLock: true, cycle: false, globalLight: { enabled: false } },
    weather: "", flags: { [SYSTEM]: { [FLAG]: key } }
  }, { renderSheet: false });
}

// Procura espaço livre a partir da frente da ilustração, sem deslocar tokens já posicionados.
function entrance(scene, occupied, size) {
  const columns = Math.floor(scene.width / size);
  const rows = Math.floor(scene.height / size);
  for (let y = rows - 1; y >= 0; y--) {
    for (let i = 0; i < columns; i++) {
      const col = Math.floor(columns / 2) + (i % 2 ? -(i + 1) / 2 : i / 2);
      const x = Math.round((scene.width - columns * size) / 2 + col * size);
      const top = Math.round((scene.height - rows * size) / 2 + y * size);
      if (!occupied.some(t => x < t.x + t.width * size && x + size > t.x
        && top < t.y + t.height * size && top + size > t.y)) return { x, y: top };
    }
  }
}

async function placePlayers(scene, canOpen) {
  const occupied = [...scene.tokens];
  const present = new Set(occupied.map(t => t.actorId));
  const tokens = [];
  for (const user of game.users) {
    if (!user.active || user.isGM) continue;
    const actor = user.character;
    if (!actor || present.has(actor.id) || !actor.testUserPermission(user, "OWNER")) continue;
    const slot = entrance(scene, occupied, scene.grid.size);
    if (!slot) break;
    const token = await actor.getTokenDocument({
      ...slot, width: 1, height: 1, actorLink: true, level: scene.initialLevel.id,
      hidden: false, locked: false, sight: { enabled: false }, light: { dim: 0, bright: 0 }
    }, { parent: scene });
    tokens.push(token.toObject());
    occupied.push(token);
    present.add(actor.id);
  }
  if (tokens.length && canOpen() && game.user.isGM) await scene.createEmbeddedDocuments("Token", tokens);
}

export async function enterAtlasScene({ mapId, room, sceneId }, canOpen) {
  if (opening || !game.user.isGM || !canOpen()) return false;
  opening = true;
  try {
    if (globalThis.canvas?.loading) throw new Error("Aguarde o carregamento da cena atual.");
    const scene = room ? await getRoom(mapId, room, canOpen) : game.scenes.get(sceneId);
    if (!canOpen() || !game.user.isGM) return false;
    if (!scene) throw new Error("Cena indisponível. Verifique o vínculo deste local.");
    if (room) await placePlayers(scene, canOpen);
    if (!canOpen() || !game.user.isGM) return false;
    await scene.activate({ pullUsers: true });
    return true;
  } finally {
    opening = false;
  }
}
