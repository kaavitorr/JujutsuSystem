import DocumentSheet5e from "../../api/document-sheet.mjs";
import { mountMangaDialog } from "../../shared/manga-dialog-theme.mjs";

/**
 * Base document sheet from which all actor configuration sheets should be based.
 */
export default class BaseConfigSheet extends DocumentSheet5e {
  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["config-sheet"],
    sheetConfig: false,
    form: {
      submitOnChange: true
    }
  };

  /* -------------------------------------------- */

  /** @inheritDoc */
  async _onRender(context, options) {
    await super._onRender(context, options);
    mountMangaDialog(this, this.document.actor ?? this.document);
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.advantageModeOptions = [
      { value: -1, label: _loc("DND5E.Disadvantage") },
      { value: 0, label: _loc("DND5E.Normal") },
      { value: 1, label: _loc("DND5E.Advantage") }
    ];
    return context;
  }
}
