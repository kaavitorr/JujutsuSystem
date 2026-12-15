import Ruleset from "../../../systems/ruleset.mjs";
import { handSealCounter, handSealEdits } from "../../../systems/legacy2-hand-seals.mjs";
import { withMangaDialog } from "../../shared/manga-dialog-theme.mjs";

const canEdit = sheet => sheet.isEditable && sheet.actor.isOwner && !sheet.actor.limited && Ruleset.isV2();

// Don't submit the whole sheet when changing a balance also spent by activities.
export function bindHandSealInput(sheet) {
  const input = sheet.element.querySelector("[data-jj2-hand-seals]");
  if (!input || !canEdit(sheet)) return;
  input.onkeydown = event => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    input.blur();
  };
  input.onchange = async event => {
    event.stopPropagation();
    if (!canEdit(sheet)) return;
    const actor = sheet.actor;
    const updates = handSealEdits(actor, { value: input.valueAsNumber });
    if (!updates) {
      const counter = handSealCounter(actor);
      if (!counter) return;
      input.value = counter.value;
      return ui.notifications.warn(_loc("JUJUTSU.HandSeals.Invalid", { max: counter.max }));
    }
    await actor.update(updates);
  };
}

export async function configureHandSeals(sheet) {
  if (!canEdit(sheet)) return;
  const actor = sheet.actor, counter = handSealCounter(actor);
  if (!counter) return;
  const result = await foundry.applications.api.DialogV2.wait(withMangaDialog(actor, {
    classes: ["jj2-hand-seal-dialog"],
    position: { width: 380, height: "auto" },
    window: { title: _loc("JUJUTSU.HandSeals.Configure") },
    content: `<div class="jj2-seal-options">
      <label>${_loc("JUJUTSU.HandSeals.Maximum")}
        <input name="maximum" type="number" min="0" step="1" required value="${counter.max}" aria-describedby="jj2-seal-hint-${sheet.id}">
      </label>
      <p class="hint" id="jj2-seal-hint-${sheet.id}">${_loc("JUJUTSU.HandSeals.Hint", { max: counter.automatic })}</p>
    </div>`,
    buttons: [
      { action: "save", label: _loc("JUJUTSU.HandSeals.Save"), default: true,
        callback: (event, button, dialog) => ({ max: dialog.element.querySelector('[name="maximum"]').valueAsNumber }) },
      { action: "reset", label: _loc("JUJUTSU.HandSeals.Reset"), callback: () => ({ reset: true }) },
      { action: "cancel", label: _loc("JUJUTSU.HandSeals.Cancel"), callback: () => null }
    ],
    rejectClose: false, close: () => null
  }));
  if (!result || result === "cancel" || !canEdit(sheet)) return;
  const updates = handSealEdits(actor, result);
  if (updates) await actor.update(updates);
}
