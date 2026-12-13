import { documentoEstilo } from "../../systems/especializacoes-2.mjs";
import Ruleset from "../../systems/ruleset.mjs";
import { watchMangaTheme } from "../actor/jj/character-sheet-appearance.mjs";

const mountedDialogs = new WeakMap();

/** Keep a modal linked to its actor or item until the modal closes. */
export function mountMangaDialog(app, document) {
  const element = app?.element;
  if ( !element || !globalThis.game?.settings?.get || !Ruleset.isV2() ) return;
  const source = document?.documentName === "ActiveEffect" ? document.actor ?? document.parent : document;
  const isItem = source?.documentName === "Item";
  const actor = isItem ? source.actor : source;
  if ( actor ? !["character", "npc"].includes(actor.type) || actor.limited : !isItem ) return;

  const existing = mountedDialogs.get(app);
  if ( existing?.element === element && existing.actor === actor ) return;
  existing?.unwatch();
  const unwatch = watchMangaTheme(element, () => documentoEstilo(actor), { dialog: true });
  mountedDialogs.set(app, { element, actor, unwatch });
  if ( !existing ) app.addEventListener("close", () => {
    mountedDialogs.get(app)?.unwatch();
    mountedDialogs.delete(app);
  }, { once: true });
}

/** Add the theme to DialogV2 without changing its callbacks or dismissal result. */
export function withMangaDialog(document, options) {
  const { render } = options;
  return {
    ...options,
    render(event, app) {
      mountMangaDialog(app, document);
      return render?.call(this, event, app);
    }
  };
}
