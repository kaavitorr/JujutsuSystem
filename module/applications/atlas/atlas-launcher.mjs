import { closeJujutsuAtlas, openJujutsuAtlas } from "./jujutsu-atlas.mjs";
import { registerAtlasWorld } from "./atlas-world.mjs";
import { ensureJapanStyle, japanHud, canEditJapan, japanReadOnly } from "../japan-hud.mjs";

const SYSTEM = "jujutsu-system";
const SETTING = "japanAtlas";
const TITLE = "Atlas do Japão";
const SHORTCUT_ID = "jujutsu-world-atlas-shortcut";
const ASSETS = "systems/jujutsu-system/assets/atlas-japao/";
const FEATURE = "jujutsu-japan-atlas";

function hasAtlasAccess() {
  const hub = game.modules.get("legacy-hub");
  return game.system.id === SYSTEM
    && hub?.active === true
    && hub.api?.canUsePremiumFeatures?.() === true;
}

export function canUseJapanAtlas() {
  return hasAtlasAccess() && game.settings.get(SYSTEM, SETTING) === true;
}

async function launchAtlas() {
  try {
    await openJujutsuAtlas({ baseUrl: ASSETS, canOpen: canUseJapanAtlas });
  } catch (error) {
    console.error("Jujutsu Legacy | Erro ao abrir o Atlas do Japão", error);
    ui.notifications.error("Não foi possível abrir o Atlas do Japão.");
  }
}

// Use o modelo de cartão do Hub, mantendo a preferência no mundo do Jujutsu.
function prepareHubAtlas(app, context) {
  if (game.system.id !== SYSTEM || !Array.isArray(context.features)
    || context.features.some(feature => feature.id === FEATURE)) return;
  const premium = hasAtlasAccess();
  const enabled = canUseJapanAtlas();
  context.showWorldAtlas = enabled;
  context.worldAtlasTitle = TITLE;
  context.features = [...context.features, {
    id: FEATURE, name: TITLE, art: context.worldAtlasArt,
    description: "Explore o Japão, suas cidades e as escolas de Jujutsu de Tóquio e Kyoto.",
    enabled, blocked: !premium, canToggle: premium && canEditJapan(),
    reason: !premium ? "Requer Legacy Hub Premium ativo nesta mesa." : game.user.isGM && !canEditJapan() ? japanReadOnly : ""
  }];
  context.featureCount = context.features.length;
  if (enabled) context.enabledCount++;
}

async function toggleAtlas(event) {
  if (!canEditJapan()) return ui.notifications.warn(japanReadOnly);
  if (!hasAtlasAccess()) return;
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await game.settings.set(SYSTEM, SETTING, !game.settings.get(SYSTEM, SETTING));
  } catch (error) {
    console.error("Jujutsu Legacy | Erro ao configurar o atlas", error);
    ui.notifications.error("Não foi possível alterar a configuração do atlas.");
  } finally {
    button.disabled = !canEditJapan() || !hasAtlasAccess();
  }
}

function bindHubAtlas(app, element, context) {
  if (game.system.id !== SYSTEM || !context.features?.some(feature => feature.id === FEATURE)) return;
  // As ações nativas do Hub abrem o mapa de One Piece ou salvam na lista de módulos.
  const quick = element.querySelector('.lh-quick [data-action="openWorldAtlas"]');
  if (quick) {
    quick.removeAttribute("data-action");
    quick.setAttribute("aria-haspopup", "dialog");
    quick.querySelector("small").textContent = "Explorar cidades e escolas de Jujutsu";
    quick.addEventListener("click", launchAtlas);
  }
  const toggle = element.querySelector(`.lh-feature-toggle[data-id="${FEATURE}"]`);
  if (!toggle) return;
  toggle.removeAttribute("data-action");
  if (game.user.isGM) toggle.addEventListener("click", toggleAtlas);
  else toggle.hidden = true;
  if (!canUseJapanAtlas()) return;
  const open = document.createElement("button");
  open.type = "button";
  open.className = "lh-btn lh-feature-config";
  open.textContent = "Abrir mapa";
  open.setAttribute("aria-haspopup", "dialog");
  open.addEventListener("click", launchAtlas);
  toggle.before(open);
}

function refreshShortcut() {
  const shortcut = document.getElementById(SHORTCUT_ID);
  if (!canUseJapanAtlas()) {
    shortcut?.remove();
    closeJujutsuAtlas();
    return;
  }

  const host = japanHud();
  if (shortcut || !host) return;
  const button = document.createElement("button");
  button.id = SHORTCUT_ID;
  button.type = "button";
  button.title = TITLE;
  button.setAttribute("aria-label", `Abrir ${TITLE}`);
  button.setAttribute("aria-haspopup", "dialog");

  const icon = document.createElement("i");
  icon.className = "fa-solid fa-map-location-dot";
  icon.setAttribute("aria-hidden", "true");
  button.append(icon);
  button.addEventListener("click", launchAtlas);
  host.append(button);
}

export function registerJapanAtlas() {
  Hooks.once("init", () => {
    ensureJapanStyle("atlas");
    registerAtlasWorld(closeJujutsuAtlas);
    game.settings.register(SYSTEM, SETTING, {
      name: TITLE,
      hint: "Exibe o atlas e seu atalho na mesa quando o Legacy Hub Premium está ativo.",
      scope: "world",
      config: true,
      type: Boolean,
      default: true,
      onChange() {
        refreshShortcut();
        const hub = globalThis.foundry?.applications.instances.get("legacy-hub-panel");
        if (hub?.rendered) void hub.render();
      },
    });
  });
  Hooks.on("preRenderLegacyHubApp", prepareHubAtlas);
  Hooks.on("renderLegacyHubApp", bindHubAtlas);
  Hooks.once("ready", () => queueMicrotask(refreshShortcut));
  for (const event of ["canvasReady", "renderSceneNavigation", "legacyHubPremiumChanged", "legacyHubWorldAccessChanged"]) {
    Hooks.on(event, refreshShortcut);
  }
}
