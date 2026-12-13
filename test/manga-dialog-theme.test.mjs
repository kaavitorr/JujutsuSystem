import assert from "node:assert/strict";
import test from "node:test";
import { registerCharacterSheetAppearance } from "../module/applications/actor/jj/character-sheet-appearance.mjs";
import { mountMangaDialog, withMangaDialog } from "../module/applications/shared/manga-dialog-theme.mjs";

function dialogFixture() {
  const app = new EventTarget();
  const classes = new Set();
  app.element = {
    classList: { toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name) },
    dataset: {}
  };
  return { app, classes };
}

test("actor dialogs follow the client theme and release their listener on close", t => {
  const settings = new Map([["rulesetVersion", "2.0"]]);
  const refreshers = new Map();
  const hookCallbacks = new Map();
  let hasAccess = true;
  t.after(() => { delete globalThis.game; delete globalThis.Hooks; });
  globalThis.game = {
    settings: {
      register: (_system, name, { default: value, onChange }) => {
        settings.set(name, value);
        refreshers.set(name, onChange);
      },
      get: (_system, name) => settings.get(name)
    },
    modules: new Map([["legacy-hub", { active: true, api: { hasMangaSheets: () => hasAccess } }]])
  };
  globalThis.Hooks = { on: (hook, callback) => hookCallbacks.set(hook, callback) };
  registerCharacterSheetAppearance();

  const { app, classes } = dialogFixture();
  const actor = {
    type: "character",
    itemTypes: { class: [{ system: { identifier: "lutador" }, getFlag: () => true }] }
  };
  const render = t.mock.fn(() => "rendered");
  const close = () => null;
  const native = withMangaDialog(actor, { render, close, rejectClose: false });
  const event = new Event("render");
  const appearance = "characterSheetAppearance";
  const purple = "characterSheetUsePurplePalette";

  assert.equal(native.render(event, app), "rendered");
  assert.deepEqual(render.mock.calls[0].arguments, [event, app]);
  assert.equal(native.close, close);
  assert.equal(native.rejectClose, false);
  assert(classes.has("jj2-manga-dialog"));
  assert(classes.has("jj2-manga-dark"));
  assert.equal(app.element.dataset.jj2MangaPalette, "lutador");

  settings.set(appearance, "manga-light");
  refreshers.get(appearance)();
  assert(classes.has("jj2-manga-light"));
  assert(!classes.has("jj2-manga-dark"));

  settings.set(purple, true);
  refreshers.get(purple)();
  assert.equal(app.element.dataset.jj2MangaPalette, "purple");

  settings.set(appearance, "original");
  refreshers.get(appearance)();
  assert.equal(classes.size, 0);
  assert.equal(app.element.dataset.jj2MangaPalette, undefined);

  settings.set(appearance, "manga-dark");
  hasAccess = false;
  hookCallbacks.get("legacyHubMangaSheetsChanged")();
  assert(!classes.has("jj2-manga-dialog"));
  hasAccess = true;
  hookCallbacks.get("legacyHubMangaSheetsChanged")();
  assert(classes.has("jj2-manga-dialog"));

  native.render(event, app);
  app.dispatchEvent(new Event("close"));
  settings.set(appearance, "original");
  refreshers.get(appearance)();
  assert(classes.has("jj2-manga-dark"), "closed roots stop receiving updates");
  mountMangaDialog(app, actor);
  assert.equal(classes.size, 0, "reopening uses the current client theme");
  app.dispatchEvent(new Event("close"));

  settings.set(appearance, "manga-dark");
  settings.set("rulesetVersion", "1.0");
  mountMangaDialog(app, actor);
  assert.equal(classes.size, 0);

  settings.set("rulesetVersion", "2.0");
  settings.set(appearance, "manga-light");
  settings.set(purple, false);
  const technique = { documentName: "Item", type: "spell", pack: "jujutsu-system.technicas", actor: null };
  const standalone = dialogFixture();
  const child = dialogFixture();
  const linked = dialogFixture();
  const blocked = dialogFixture();
  const unrelated = dialogFixture();
  withMangaDialog(technique, {}).render(event, standalone.app);
  mountMangaDialog(child.app, { documentName: "ActiveEffect", parent: technique });
  mountMangaDialog(linked.app, { documentName: "Item", actor });
  mountMangaDialog(blocked.app, { documentName: "Item", actor: { ...actor, limited: true } });
  mountMangaDialog(unrelated.app, null);

  assert(standalone.classes.has("jj2-manga-light"));
  assert(child.classes.has("jj2-manga-light"));
  assert.equal(standalone.app.element.dataset.jj2MangaPalette, "purple");
  assert.equal(child.app.element.dataset.jj2MangaPalette, "purple");
  assert.equal(linked.app.element.dataset.jj2MangaPalette, "lutador");
  assert.equal(blocked.classes.size, 0);
  assert.equal(unrelated.classes.size, 0);

  hasAccess = false;
  hookCallbacks.get("legacyHubMangaSheetsChanged")();
  for ( const fixture of [standalone, child, linked] ) {
    assert.equal(fixture.classes.size, 0);
    fixture.app.dispatchEvent(new Event("close"));
  }
});
