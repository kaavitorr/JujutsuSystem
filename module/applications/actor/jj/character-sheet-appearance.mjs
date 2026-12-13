import { documentoEstilo } from "../../../systems/especializacoes-2.mjs";

const SYSTEM = "jujutsu-system";
const SETTING = "characterSheetAppearance";
const PURPLE_PALETTE_SETTING = "characterSheetUsePurplePalette";
const DARK = "manga-dark";
const LIGHT = "manga-light";
const ORIGINAL = "original";
const LABEL = "JUJUTSU.SheetAppearance";
const MANGA_STYLE_IDS = new Set(["estrategista", "especialista", "lutador", "restringido", "sentinela"]);
const appearanceChoices = [
  [ORIGINAL, "Original"], [DARK, "MangaDark"], [LIGHT, "MangaLight"]
];
const fallbackLabels = {
  Label: "Aparência da ficha",
  Original: "Original",
  MangaDark: "Mangá Escuro",
  MangaLight: "Mangá Claro",
  UsePurplePalette: "Usar tema roxo",
  UseStylePalette: "Voltar ao tema do Estilo de Combate",
  PaletteSaveError: "Não foi possível salvar o tema da ficha.",
  SaveError: "Não foi possível salvar a aparência da ficha."
};
const sheets = new Set();
const pendingRenders = new WeakMap();
const themeListeners = new Set();

function localize(key) {
  const translationKey = `${LABEL}.${key}`;
  const translated = game.i18n.localize(translationKey);
  return translated === translationKey ? fallbackLabels[key] : translated;
}

function mangaAvailable() {
  const hub = game.modules?.get("legacy-hub");
  return hub?.active === true && hub.api?.hasMangaSheets?.() === true;
}

function sheetAppearance() {
  const appearance = game.settings.get(SYSTEM, SETTING);
  return appearance === ORIGINAL || appearance === LIGHT ? appearance : DARK;
}

export function usesMangaSheet() {
  return mangaAvailable() && sheetAppearance() !== ORIGINAL;
}

/** Combat styles with a dedicated Mangá palette and banner. */
export function mangaCombatStyleId(style) {
  const id = style?.identifier ?? style?.system?.identifier;
  return MANGA_STYLE_IDS.has(id) ? id : null;
}

function usesPurplePalette() {
  return game.settings.get(SYSTEM, PURPLE_PALETTE_SETTING);
}

function mangaPalette(style) {
  return usesPurplePalette() ? "purple" : mangaCombatStyleId(style) ?? "purple";
}

/** Resolve the shared Mangá palette for an application outside the character sheet. */
export function getMangaTheme(style) {
  const appearance = mangaAvailable() ? sheetAppearance() : ORIGINAL;
  if ( appearance === ORIGINAL ) return null;
  return { appearance, className: `jj2-manga-sheet jj2-${appearance}`, palette: mangaPalette(style) };
}

/** Watch client theme preferences and Legacy Hub access. */
export function onMangaThemeChange(callback) {
  themeListeners.add(callback);
  return () => themeListeners.delete(callback);
}

/** Keep a themed element in sync until its owning application releases it. */
export function watchMangaTheme(element, getStyle, { dialog = false } = {}) {
  const update = () => {
    const theme = getMangaTheme(getStyle());
    element.classList.toggle("jj2-manga-sheet", Boolean(theme));
    element.classList.toggle("jj2-manga-dark", theme?.appearance === DARK);
    element.classList.toggle("jj2-manga-light", theme?.appearance === LIGHT);
    if ( dialog ) element.classList.toggle("jj2-manga-dialog", Boolean(theme));
    if ( theme ) element.dataset.jj2MangaPalette = theme.palette;
    else delete element.dataset.jj2MangaPalette;
  };
  update();
  return onMangaThemeChange(update);
}

/** Build the native Toggle Controls option for the current preference. */
export function createMangaPaletteControl() {
  const purple = usesPurplePalette();
  return {
    icon: purple ? "fa-solid fa-toggle-on" : "fa-solid fa-toggle-off",
    label: localize(purple ? "UseStylePalette" : "UsePurplePalette"),
    onClick: async () => {
      try {
        if ( usesMangaSheet() ) await game.settings.set(SYSTEM, PURPLE_PALETTE_SETTING, !purple);
      } catch ( error ) {
        console.error("Jujutsu Legacy | Could not save the sheet palette.", error);
        ui.notifications.error(localize("PaletteSaveError"));
      }
    }
  };
}

function applyAppearance(element, available, appearance, hasMangaLayout) {
  const light = hasMangaLayout && (appearance === LIGHT
    || (appearance === ORIGINAL && element.classList.contains("jj2-manga-light")));
  element.classList.toggle("jj2-manga-sheet", hasMangaLayout);
  element.classList.toggle("jj2-manga-dark", hasMangaLayout && !light);
  element.classList.toggle("jj2-manga-light", light);

  const header = element.querySelector(".window-header");
  if ( !header ) return;
  const existing = header.querySelector(".jj2-appearance");
  if ( !available ) {
    existing?.remove();
    return;
  }
  if ( existing ) {
    existing.querySelector("select").value = appearance;
    return;
  }

  const document = element.ownerDocument;
  const label = document.createElement("label");
  label.className = "jj2-appearance";
  label.title = localize("Label");
  const select = document.createElement("select");
  select.className = "always-interactive";
  select.setAttribute("aria-label", label.title);
  for ( const [value, key] of appearanceChoices ) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = localize(key);
    select.append(option);
  }
  select.value = appearance;
  for ( const type of ["pointerdown", "mousedown", "click", "dblclick", "keydown"] ) {
    label.addEventListener(type, event => event.stopPropagation());
  }
  select.addEventListener("change", async event => {
    event.stopPropagation();
    select.disabled = true;
    try {
      if ( mangaAvailable() ) await game.settings.set(SYSTEM, SETTING, select.value);
    } catch ( error ) {
      console.error("Jujutsu Legacy | Could not save the sheet appearance.", error);
      ui.notifications.error(localize("SaveError"));
    } finally {
      select.value = sheetAppearance();
      select.disabled = false;
    }
  });
  label.append(select);
  const title = header.querySelector(".window-title");
  if ( title ) title.after(label);
  else header.prepend(label);
}

async function renderAppearance(app, wantsManga) {
  const pending = { wantsManga, retry: false };
  pendingRenders.set(app, pending);
  try {
    await app.render();
  } catch ( error ) {
    console.error("Jujutsu Legacy | Could not render the sheet appearance.", error);
    return;
  } finally {
    pendingRenders.delete(app);
  }
  if ( pending.retry && sheets.has(app) ) synchronizeAppearance(app);
}

function synchronizeAppearance(app, context) {
  const element = app.element;
  if ( !element ) return;

  const available = element.classList.contains("jj2-ruptura") && mangaAvailable();
  const appearance = available ? sheetAppearance() : ORIGINAL;
  const wantsManga = appearance !== ORIGINAL;
  const hasMangaLayout = Boolean(element.querySelector(".jj2-manga-vitals"));
  applyAppearance(element, available, appearance, hasMangaLayout);
  if ( hasMangaLayout ) element.dataset.jj2MangaPalette = mangaPalette(documentoEstilo(app.actor));
  else delete element.dataset.jj2MangaPalette;

  // An asynchronous render may finish using an earlier preference or access state.
  const staleContext = context && Boolean(context.mangaSheet) !== wantsManga;
  if ( wantsManga === hasMangaLayout && !staleContext ) return;
  const pending = pendingRenders.get(app);
  if ( pending ) pending.retry ||= staleContext || wantsManga !== pending.wantsManga;
  else void renderAppearance(app, wantsManga);
}

function refreshAppearance() {
  for ( const app of sheets ) synchronizeAppearance(app);
  for ( const refresh of themeListeners ) refresh();
}

export function registerCharacterSheetAppearance() {
  game.settings.register(SYSTEM, SETTING, {
    name: `${LABEL}.Label`,
    scope: "user",
    config: false,
    type: String,
    default: DARK,
    onChange: refreshAppearance
  });
  game.settings.register(SYSTEM, PURPLE_PALETTE_SETTING, {
    name: `${LABEL}.UsePurplePalette`,
    scope: "user",
    config: false,
    type: Boolean,
    default: false,
    onChange: refreshAppearance
  });
  Hooks.on("renderCharacterActorSheet", (app, _html, context) => {
    if ( app.actor?.type !== "character" || !app.element ) return;
    sheets.add(app);
    synchronizeAppearance(app, context);
  });
  Hooks.on("closeCharacterActorSheet", app => sheets.delete(app));
  Hooks.on("legacyHubMangaSheetsChanged", refreshAppearance);
}
