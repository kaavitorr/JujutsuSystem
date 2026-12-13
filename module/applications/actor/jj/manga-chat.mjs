import { documentoEstilo } from "../../../systems/especializacoes-2.mjs";
import Ruleset from "../../../systems/ruleset.mjs";
import { getMangaTheme, onMangaThemeChange } from "./character-sheet-appearance.mjs";
import { isCombatChatCard, isEmbeddedCombatResult } from "./combat-chat-card.mjs";

const CARD = ".chat-card, .dice-roll:not(.secret-roll)";
const MARKER = "jj2-manga-chat";

/** Apply the sheet palette to visible roll cards, including their native breakdown. */
export function registerMangaChat() {
  const messages = new WeakMap();

  function refreshCard(root, message) {
    const actor = message.isContentVisible ? message.getAssociatedActor() : null;
    const theme = message.isContentVisible && Ruleset.isV2() && getMangaTheme(documentoEstilo(actor));
    root.classList.toggle("jj2-manga-sheet", Boolean(theme));
    root.classList.toggle("jj2-manga-dark", theme?.appearance === "manga-dark");
    root.classList.toggle("jj2-manga-light", theme?.appearance === "manga-light");
    if ( theme ) root.dataset.jj2MangaPalette = theme.palette;
    else delete root.dataset.jj2MangaPalette;
  }

  Hooks.on("dnd5e.renderChatMessage", (message, root) => {
    if ( !message.isContentVisible || !root.querySelector(CARD) ) return;
    root.classList.add(MARKER);
    messages.set(root, message);
    refreshCard(root, message);
  });

  onMangaThemeChange(() => {
    for ( const root of document.querySelectorAll(`.${MARKER}`) ) {
      const message = messages.get(root);
      if ( !message ) continue;
      refreshCard(root, message);
      if ( isCombatChatCard(message) || isEmbeddedCombatResult(message) ) ui.chat?.updateMessage(message);
    }
  });
}
