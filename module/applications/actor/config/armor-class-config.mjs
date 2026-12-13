import { formatNumber, simplifyBonus } from "../../../utils.mjs";
import BaseConfigSheet from "../api/base-config-sheet.mjs";
import Ruleset from "../../../systems/ruleset.mjs";
import { armor2Configuration } from "../../../systems/legacy2-armor.mjs";

const { StringField } = foundry.data.fields;
const CR_LABEL = "JUJUTSU.ResistanceClass";
const CR_OPTIONS = ["balanced", "simple", "custom"].map(value => ({
  value, label: `${CR_LABEL}.Mode.${value}`
}));

/**
 * Configuration application for armor class calculation.
 */
export default class ArmorClassConfig extends BaseConfigSheet {
  /** @override */
  static DEFAULT_OPTIONS = {
    actions: {
      addFormula: ArmorClassConfig.#onAddFormula,
      deleteFormula: ArmorClassConfig.#onDeleteFormula
    },
    classes: ["armor-class"],
    position: {
      width: 420
    }
  };

  /* -------------------------------------------- */

  /** @override */
  static PARTS = {
    calculation: {
      template: "systems/jujutsu-system/templates/actors/config/armor-class-calculation.hbs"
    },
    config: {
      template: "systems/jujutsu-system/templates/actors/config/armor-class-config.hbs"
    }
  };

  /* -------------------------------------------- */
  /*  Properties                                  */
  /* -------------------------------------------- */

  get _usesResistanceClassConfig() {
    return Ruleset.isV2() && ["character", "npc"].includes(this.document.type);
  }

  /** @override */
  get title() {
    return _loc(this._usesResistanceClassConfig ? `${CR_LABEL}.Label` : "DND5E.ArmorClass");
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _prepareContext(options) {
    const data = this.document.system.attributes.ac;
    const source = this.document.system._source.attributes;
    const resistanceClass = this._usesResistanceClassConfig ? Ruleset.resistanceClassConfiguration(this.document) : null;
    const manual = this.document.type === "npc" ? Number(source.acOverride) : 0;
    return {
      ...await super._prepareContext(options),
      data,
      fields: this.document.system.schema.fields.attributes.fields.ac.fields,
      source: source.ac,
      resistanceClass: resistanceClass ? {
        ...resistanceClass,
        options: CR_OPTIONS,
        isCustom: resistanceClass.mode === "custom",
        armored: Boolean(data.equippedArmor),
        overridden: Number.isFinite(data.override) || (Number.isFinite(manual) && manual > 0)
      } : null
    };
  }

  /* -------------------------------------------- */

  /** @override */
  async _preparePartContext(partId, context, options) {
    context = await super._preparePartContext(partId, context, options);
    switch ( partId ) {
      case "calculation": return this._prepareCalculationContext(context, options);
      case "config": return this._prepareConfigurationContext(context, options);
    }
    return context;
  }

  /* -------------------------------------------- */

  /**
   * Prepare rendering context for the calculation section.
   * @param {ApplicationRenderContext} context  Context being prepared.
   * @param {HandlebarsRenderOptions} options   Options which configure application rendering behavior.
   * @returns {ApplicationRenderContext}
   * @protected
   */
  async _prepareCalculationContext(context, options) {
    if (this._usesResistanceClassConfig && context.data.equippedArmor) {
      const armor = armor2Configuration(context.data.equippedArmor);
      if (armor.ability) context.ability = { label: `${armor.abilityLabel} (valor inteiro)`,
        value: Math.min(Number(this.document.system.abilities?.[armor.ability]?.value ?? 0), armor.limit ?? Infinity) };
    } else if ( context.data.formula.includes("@attributes.ac.dex") ) {
      context.ability = { label: CONFIG.DND5E.abilities.dex?.label, value: context.data.dex };
    } else if ( context.data.formula.includes("@attributes.ac.clamped.") ) {
      const ability = context.data.formula.match(/@attributes\.ac\.clamped\.([a-zA-Z]+)/);
      context.ability = { label: CONFIG.DND5E.abilities[ability[1]]?.label, value: context.data.clamped[ability[1]] };
    }

    context.calculations = [];
    if ( context.data.formula.includes("@attributes.ac.armor") ) {
      for ( const key of ["armor", "shield"] ) {
        const item = context.data[`equipped${key.capitalize()}`];
        if ( !item ) continue;
        const magicalBonus = simplifyBonus(item.system.armor.magicalBonus, item.getRollData({ deterministic: true }));
        const val = item.system.armor.value - (item.system.magicAvailable ? magicalBonus : 0);
        context.calculations.push({
          anchor: item.toAnchor().outerHTML,
          img: item.img,
          magicalBonus: item.system.properties.has("mgc") ? formatNumber(magicalBonus, { signDisplay: "always" }) : "—",
          name: item.name,
          value: formatNumber(val, { signDisplay: key === "shield" ? "always" : "auto" })
        });
      }
    }
    if ( !context.resistanceClass?.overridden && !context.data.override ) {
      for ( const bonus of this.document._prepareActiveEffectAttributions("system.attributes.ac.bonus") ) {
        if ( bonus.type !== "add" ) continue;
        context.calculations.push({
          anchor: bonus.document.toAnchor().outerHTML,
          img: bonus.document.img,
          magicalBonus: formatNumber(bonus.value, { signDisplay: "always" }),
          name: bonus.label,
          value: "—"
        });
      }
    }

    if ( context.resistanceClass?.overridden ) {
      context.formulaLabel = `${CR_LABEL}.Override`;
      context.formula = String(context.data.value);
    } else {
      context.formulaLabel = context.data.activeFormula?.label ?? context.data.label;
      context.formula = context.data.formula;
    }

    return context;
  }

  /* -------------------------------------------- */

  /**
   * Prepare rendering context for the configuration section.
   * @param {ApplicationRenderContext} context  Context being prepared.
   * @param {HandlebarsRenderOptions} options   Options which configure application rendering behavior.
   * @returns {ApplicationRenderContext}
   * @protected
   */
  async _prepareConfigurationContext(context, options) {
    if ( context.resistanceClass ) return context;

    context.customFormulas = (context.source.formulas ?? []).map((source, index) => ({
      source,
      fields: context.fields.formulas.element.fields,
      limitFields: ["armored", "shielded"].map(k => ({
        classes: "label-top",
        field: new StringField({
          required: true, blank: false,
          label: _loc(`DND5E.ARMORCLASS.FIELDS.attributes.ac.formulas.element.${k}.label`)
        }),
        name: `system.attributes.ac.formulas.${index}.${k}`,
        options: [
          { value: null, label: "" },
          { value: true, label: _loc(`DND5E.ARMORCLASS.FIELDS.attributes.ac.formulas.element.${k}.required`) },
          { value: false, label: _loc(`DND5E.ARMORCLASS.FIELDS.attributes.ac.formulas.element.${k}.excluded`) }
        ],
        value: source[k]
      })),
      prefix: `system.attributes.ac.formulas.${index}.`
    }));
    context.formulaOptions = Object.entries(CONFIG.DND5E.armorClasses).map(([value, { label }]) => ({ value, label }));
    return context;
  }

  /* -------------------------------------------- */
  /*  Event Listeners and Handlers                */
  /* -------------------------------------------- */

  /**
   * Handle adding a new custom formula.
   * @this {ArmorClassConfig}
   * @param {Event} event         Triggering click event.
   * @param {HTMLElement} target  Button that was clicked.
   */
  static #onAddFormula(event, target) {
    this.document.update({
      "system.attributes.ac.formulas": [...(this.document.system.toObject().attributes.ac.formulas ?? []), {}]
    });
  }

  /* -------------------------------------------- */

  /**
   * Handle removing a custom formula.
   * @this {ArmorClassConfig}
   * @param {Event} event         Triggering click event.
   * @param {HTMLElement} target  Button that was clicked.
   */
  static #onDeleteFormula(event, target) {
    const formulas = this.document.system.toObject().attributes.ac.formulas;
    formulas.splice(target.closest("[data-index]").dataset.index, 1);
    this.document.update({ "system.attributes.ac.formulas": formulas });
  }

  /* -------------------------------------------- */
  /*  Form Handling                               */
  /* -------------------------------------------- */

  /** @inheritDoc */
  _processFormData(event, form, formData) {
    const submitData = super._processFormData(event, form, formData);
    if ( this._usesResistanceClassConfig ) {
      const config = submitData.system?.legacy2?.resistanceClass;
      if ( typeof config?.formula === "string" ) {
        const formula = config.formula.trim();
        if ( formula && !Ruleset.validateResistanceFormula(this.document, formula) ) {
          ui.notifications.error(`${CR_LABEL}.InvalidFormula`, { localize: true });
          delete config.formula;
        } else config.formula = formula;
      }
      return submitData;
    }
    for ( const formula of Object.values(submitData.system?.attributes?.ac?.formulas ?? {}) ) {
      for ( const field of ["armored", "shielded"] ) {
        formula[field] = formula[field] === "null" ? null : formula[field];
      }
    }
    return submitData;
  }
}
