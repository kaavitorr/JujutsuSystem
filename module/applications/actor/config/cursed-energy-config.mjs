import BaseConfigSheet from "../api/base-config-sheet.mjs";
import Ruleset from "../../../systems/ruleset.mjs";

/**
 * Configuration application for cursed energy values.
 */
export default class CursedEnergyConfig extends BaseConfigSheet {
  /** @override */
  static DEFAULT_OPTIONS = {
    classes: ["cursed-energy"],
    position: { width: 360 }
  };

  /** @override */
  static PARTS = {
    config: {
      template: "systems/jujutsu-system/templates/actors/config/cursed-energy-config.hbs"
    }
  };

  /** @override */
  get title() {
    return game.i18n.localize("JUJUTSU.Energy.Config");
  }

  /** @inheritDoc */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    context.data = this.document.system.energy;
    context.fields = this.document.system.schema.fields.energy.fields;
    context.source = this.document.system._source.energy;
    // Restrições só existem no schema de personagem (NPC tem máximo manual)
    context.ehPersonagem = this.document.type === "character";
    context.levels = Ruleset.nivel(this.document);
    context.legacy2 = Ruleset.isV2();
    context.showQuarter = !context.legacy2 || context.source.restrictions?.quarter;
    context.showHalf = !context.legacy2 || context.source.restrictions?.half;
    context.usesEnergyBase = !context.legacy2 || !(Ruleset.isEspirito(this.document) || Ruleset.isRestringido(this.document));
    return context;
  }

  /** Only cap the current reserve when a new restriction reduces its maximum. */
  _processSubmitData(event, form, submitData) {
    const energy = submitData.system?.energy;
    const losses = energy?.restrictions;
    if (losses) {
      const source = this.document.system._source.energy;
      for (const key of ["base", "flat"]) {
        if (key in losses) losses[key] = Math.max(0, Math.trunc(Number(losses[key]) || 0));
      }
      if (Object.entries(losses).some(([key, value]) => value !== source.restrictions?.[key])) {
        const next = this.document.clone(foundry.utils.deepClone(submitData)).system.energy;
        const current = energy.total ?? source.total;
        if (next.max < this.document.system.energy.max && current > next.max) energy.total = next.max;
      }
    }
    return super._processSubmitData(event, form, submitData);
  }
}
