import DamageSheet from "../../applications/activity/damage-sheet.mjs";
import BaseDamageActivityData from "../../data/activity/damage-data.mjs";
import { maybePromptJJScale } from "../../applications/actor/jj/native-cards.mjs";
import { combatRollMessage, isCombatChatCard, isHubCombatChatEnabled, runCombatCardRoll } from "../../applications/actor/jj/combat-chat-card.mjs";
import ActivityMixin from "./mixin.mjs";

/**
 * Activity for rolling damage.
 */
export default class DamageActivity extends ActivityMixin(BaseDamageActivityData) {
  /* -------------------------------------------- */
  /*  Model Configuration                         */
  /* -------------------------------------------- */

  /** @inheritDoc */
  static LOCALIZATION_PREFIXES = [...super.LOCALIZATION_PREFIXES, "DND5E.DAMAGE"];

  /* -------------------------------------------- */

  /** @inheritDoc */
  static metadata = Object.freeze(
    foundry.utils.mergeObject(super.metadata, {
      type: "damage",
      img: "systems/jujutsu-system/icons/svg/activity/damage.svg",
      title: "DND5E.DAMAGE.Title",
      hint: "DND5E.DAMAGE.Hint",
      sheetClass: DamageSheet,
      usage: {
        actions: {
          rollDamage: DamageActivity.#rollDamage
        }
      }
    }, { inplace: false })
  );

  /* -------------------------------------------- */
  /*  Activation                                  */
  /* -------------------------------------------- */

  /** @override */
  _usageChatButtons(message) {
    if ( !this.damage.parts.length ) return super._usageChatButtons(message);
    return [{
      action: "rollDamage",
      icon: "fa-solid fa-burst",
      label: { value: "DND5E.Damage" }
    }].concat(super._usageChatButtons(message));
  }

  /* -------------------------------------------- */

  /** @override */
  async _triggerSubsequentActions(config, results) {
    this.rollDamage({ event: config.event }, {}, { data: { system: { origin: results.message?.id } } });
  }

  /* -------------------------------------------- */
  /*  Rolling                                     */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async rollDamage(config={}, dialog={}, message={}) {
    // jujutsu: diálogo assíncrono de Energia/PA da técnica antes de rolar.
    if ( await maybePromptJJScale(this) === false ) return null;
    return super.rollDamage(config, dialog, message);
  }

  /* -------------------------------------------- */
  /*  Event Listeners and Handlers                */
  /* -------------------------------------------- */

  /**
   * Handle performing a damage roll.
   * @this {DamageActivity}
   * @param {PointerEvent} event     Triggering click event.
   * @param {HTMLElement} target     The capturing HTML element which defined a [data-action].
   * @param {ChatMessage5e} message  Message associated with the activation.
   */
  static #rollDamage(event, target, message) {
    if (isCombatChatCard(message)) {
      const config = combatRollMessage(message);
      config.data.system.targets = message.system.targets;
      return runCombatCardRoll(message, "damage", () => this.rollDamage({ event }, { configure: !isHubCombatChatEnabled() }, config));
    }
    this.rollDamage({ event }, {}, { data: { system: { targets: message.system.targets } } });
  }
}
