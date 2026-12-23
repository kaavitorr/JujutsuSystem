import ActivitySheet from "./activity-sheet.mjs";
import { WEAPON_GROUPS } from "../../systems/legacy2-proficiencies.mjs";

/**
 * Sheet for the attack activity.
 */
export default class AttackSheet extends ActivitySheet {

  /** @inheritDoc */
  static DEFAULT_OPTIONS = {
    classes: ["attack-activity"]
  };

  /* -------------------------------------------- */

  /** @inheritDoc */
  static PARTS = {
    ...super.PARTS,
    identity: {
      template: "systems/jujutsu-system/templates/activity/attack-identity.hbs",
      templates: [
        ...super.PARTS.identity.templates,
        "systems/jujutsu-system/templates/activity/parts/attack-identity.hbs"
      ]
    },
    effect: {
      template: "systems/jujutsu-system/templates/activity/attack-effect.hbs",
      templates: [
        ...super.PARTS.effect.templates,
        "systems/jujutsu-system/templates/activity/parts/attack-damage.hbs",
        "systems/jujutsu-system/templates/activity/parts/attack-details.hbs",
        "systems/jujutsu-system/templates/activity/parts/damage-part.hbs",
        "systems/jujutsu-system/templates/activity/parts/damage-parts.hbs",
        "systems/jujutsu-system/templates/activity/parts/jj-scale.hbs"
      ]
    }
  };

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _prepareEffectContext(context, options) {
    context = await super._prepareEffectContext(context, options);

    const availableAbilities = this.activity.availableAbilities;
    context.abilityOptions = [
      {
        value: "", label: _loc("DND5E.DefaultSpecific", {
          default: this.activity.attack.type.classification === "spell"
            ? _loc("DND5E.Spellcasting").toLowerCase()
            : availableAbilities.size
              ? game.i18n.getListFormatter({ style: "short", type: "disjunction" }).format(
                Array.from(availableAbilities).map(a => CONFIG.DND5E.abilities[a].label.toLowerCase())
              )
              : _loc("DND5E.None").toLowerCase()
        }), rule: true
      },
      { value: "none", label: _loc("DND5E.None") },
      { value: "spellcasting", label: _loc("DND5E.Spellcasting") },
      ...Object.entries(CONFIG.DND5E.abilities).map(([value, config]) => ({
        value, label: config.label, group: _loc("DND5E.Abilities")
      }))
    ];

    context.hasBaseDamage = this.item.system.offersBaseDamage;
    if (context.jj2Acoes && ["spell", "feat"].includes(this.item.type)) {
      context.proficiencyGroups = Object.fromEntries(WEAPON_GROUPS.map(group => [group.key, group.label]));
      context.proficiencyBlank = this.item.type === "spell" ? "Automático (Feitiço)" : "Sem grupo (+0)";
    }

    return context;
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  async _prepareIdentityContext(context, options) {
    context = await super._prepareIdentityContext(context, options);

    context.attackTypeOptions = Object.entries(CONFIG.DND5E.attackTypes)
      .map(([value, config]) => ({ value, label: config.label }));
    if ( this.item.system.validAttackTypes?.size ) context.attackTypeOptions.unshift({
      value: "",
      label: _loc("DND5E.DefaultSpecific", {
        default: game.i18n.getListFormatter({ type: "disjunction" }).format(
          Array.from(this.item.system.validAttackTypes).map(t => CONFIG.DND5E.attackTypes[t].label.toLowerCase())
        )
      })
    });

    context.attackClassificationOptions = Object.entries(CONFIG.DND5E.attackClassifications)
      .map(([value, config]) => ({ value, label: config.label }));
    if ( this.item.system.attackClassification ) context.attackClassificationOptions.unshift({
      value: "",
      label: _loc("DND5E.DefaultSpecific", {
        default: CONFIG.DND5E.attackClassifications[this.item.system.attackClassification].label.toLowerCase()
      })
    });

    return context;
  }
}
