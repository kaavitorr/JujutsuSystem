import aggregateDamageRolls from "../../dice/aggregate-damage-rolls.mjs";
import { isSpiritDamageType } from "../../systems/legacy2-resistances.mjs";
import Ruleset from "../../systems/ruleset.mjs";
import RollMessageData from "./roll-message-data.mjs";

const { StringField } = foundry.data.fields;

/**
 * @import { DamageMessageSystemData } from "./_types.mjs";
 */

/**
 * Data stored in a damage chat message.
 * @extends {RollMessageData<DamageMessageSystemData>}
 * @mixes DamageMessageSystemData
 */
export default class DamageMessageData extends RollMessageData {

  /* -------------------------------------------- */
  /*  Model Configuration                         */
  /* -------------------------------------------- */

  /** @inheritDoc */
  static defineSchema() {
    return {
      ...super.defineSchema(),
      onSave: new StringField({ blank: false, initial: null, nullable: true, required: false })
    };
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  static metadata = Object.freeze(foundry.utils.mergeObject(super.metadata, {
    template: "systems/jujutsu-system/templates/chat/damage-card.hbs"
  }, { inplace: false }));

  /* -------------------------------------------- */
  /*  Properties                                  */
  /* -------------------------------------------- */

  /** @override */
  get canApplyDamage() {
    return true;
  }

  /* -------------------------------------------- */

  /**
   * Whether the results of this message should be applied as healing rather than damage.
   * @type {boolean}
   */
  get isHealing() {
    return false;
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /**
   * Marshal salient properties for this damage roll.
   * @param {Activity} [activity]  The associated activity.
   * @returns {{ [css]: string, label: string }[]}
   * @protected
   */
  _getDamageProperties(activity) {
    activity ??= this.parent.getAssociatedActivity();
    const { isSpell=false } = activity ?? {};
    const isCritical = this.parent.rolls[0]?.isCritical === true;
    const isWeapon = this.item?.type === "weapon";
    const props = new Set(this.parent.rolls.flatMap(r => r.options.properties ?? []));
    const tags = [];
    if ( isCritical ) tags.push({ css: "critical", label: _loc("DND5E.Critical") });
    if ( isSpell ) tags.push({ label: _loc(CONFIG.Item.typeLabels.spell) });
    else if ( isWeapon ) tags.push({ label: _loc(CONFIG.Item.typeLabels.weapon) });
    tags.push(...Array.from(props, p => ({ label: CONFIG.DND5E.itemProperties[p]?.label })).filter(p => p.label));
    return tags;
  }

  /* -------------------------------------------- */

  /** Grouping may change the displayed total because each damage type is clamped independently. */
  _displayRolls() {
    return CONFIG.DND5E.aggregateDamageDisplay ? aggregateDamageRolls(this.parent.rolls) : this.parent.rolls;
  }

  /** Read the already evaluated result only after the user requests its details. */
  damagePresentation(combatCard) {
    const isV2 = Ruleset.isV2();
    const spiritDisabled = isV2 && Ruleset.spiritDisabled();
    const components = this._displayRolls().map(roll => {
      const type = roll.options.type;
      const config = CONFIG.DND5E.damageTypes[type] ?? CONFIG.DND5E.healingTypes[type];
      let label = config?.label || config?.labelShort || roll.options.flavor || (this.isHealing ? "Cura" : "Dano");
      if ( isV2 && isSpiritDamageType(type) ) {
        if ( spiritDisabled && roll.options.applyToWounds === true ) {
          label = game.i18n.format("JUJUTSU.Damage.WoundsDestination", { type: label });
        } else if ( !spiritDisabled && roll.options.applyToTrauma === true ) {
          label = game.i18n.format("JUJUTSU.Damage.TraumaDestination", { type: label });
        }
      }
      if (roll.options.jj2ReversaoOfensiva) label = `Reversão Ofensiva · ${label}`;
      return { roll, label, config, total: Math.max(0, roll.total) };
    });
    return { components, onSave: combatCard && this.onSave ? this._onSaveLabel() : null };
  }

  _onSaveLabel() {
    return _loc(`DND5E.SAVE.FIELDS.damage.onSave.${this.onSave.capitalize()}`);
  }

  /** @override */
  async _prepareContext(options) {
    const isPrivate = !this.parent.isContentVisible;
    const context = { isPrivate, combatCard: options.combatCard };
    if ( isPrivate ) return context;
    context.showTray = game.user.isGM || dnd5e.settings.allowPlayerDamageTray;
    const rolls = this._displayRolls();
    const bonus = this.parent.flags?.["jujutsu-system"]?.reversaoOfensiva
      ? rolls.reduce((sum, roll) => sum + (roll.options.jj2ReversaoOfensiva ? Math.max(0, roll.total) : 0), 0) : 0;
    context.total = rolls.reduce((total, roll) => total + Math.max(0, roll.total), 0) - bonus;
    if (bonus) context.reversalBonus = bonus;
    if ( options.combatCard ) {
      context.label = options.combatLabel ?? "Dano";
      context.rollIndex = "damage";
      if ( this.parent.rolls.some(roll => roll.isCritical) ) context.classes = "critical";
      return context;
    }

    const activity = this.parent.getAssociatedActivity();
    context.rows = {
      properties: {
        entries: this._getDamageProperties(activity),
        icon: "fa-solid fa-tag",
        label: "DND5E.CHATMESSAGE.Row.Properties"
      }
    };
    const item = this.parent.getAssociatedItem();
    if ( item ) context.header = {
      item,
      activity: this.activity,
      subtitle: [this.activity.name, activity?.damageFlavor].filterJoin(" • ")
    };
    if ( this.onSave ) context.onSave = this._onSaveLabel();
    return context;
  }
}
