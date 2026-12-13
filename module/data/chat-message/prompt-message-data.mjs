import ChatMessageDataModel from "../abstract/chat-message-data-model.mjs";
import { createRollLabel, roll } from "../../enrichers.mjs";
import { combatRollMessage, isHubCombatChatEnabled, runCombatCardRoll } from "../../applications/actor/jj/combat-chat-card.mjs";
import Ruleset from "../../systems/ruleset.mjs";

const { ArrayField, BooleanField, NumberField, StringField, TypedSchemaField } = foundry.data.fields;

/**
 * @import { PromptMessageSystemData } from "./_types.mjs";
 */

/**
 * Data stored in a chat message prompting a player to roll or take an action.
 * @extends {ChatMessageDataModel<PromptMessageSystemData>}
 * @mixes PromptMessageSystemData
 */
export default class PromptMessageData extends ChatMessageDataModel {

  /* -------------------------------------------- */
  /*  Model Configuration                         */
  /* -------------------------------------------- */

  /** @override */
  static defineSchema() {
    return {
      broadcast: new BooleanField({ initial: true }),
      buttons: new ArrayField(new TypedSchemaField({
        check: PromptMessageData.#d20TestFields(),
        concentration: PromptMessageData.#d20TestFields(),
        endConcentration: PromptMessageData.#sharedFields(),
        save: PromptMessageData.#d20TestFields(),
        skill: {
          ...PromptMessageData.#d20TestFields(),
          skill: new StringField({ blank: false, required: false }),
          usingTool: new StringField({ blank: false, required: false })
        },
        tool: {
          ...PromptMessageData.#d20TestFields(),
          tool: new StringField({ blank: false, required: false })
        }
      }))
    };
  }

  /* -------------------------------------------- */

  /**
   * Fields shared by the button types that trigger a d20 test.
   * @returns {Record<string, DataField>}
   */
  static #d20TestFields() {
    return {
      ...PromptMessageData.#sharedFields(),
      ability: new StringField({ blank: false, required: false }),
      dc: new NumberField({ integer: true, nullable: true, required: false }),
      format: new StringField({ choices: ["long", "short"], initial: "short", required: true })
    };
  }

  /* -------------------------------------------- */

  /**
   * Fields shared by every button type.
   * @returns {Record<string, DataField>}
   */
  static #sharedFields() {
    return {
      visibility: new StringField({ choices: ["all", "creator", "gm"], initial: "all", required: true })
    };
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  static metadata = Object.freeze(foundry.utils.mergeObject(super.metadata, {
    actions: {
      endConcentration: PromptMessageData.#endConcentration,
      roll: PromptMessageData.#roll
    },
    template: "systems/jujutsu-system/templates/chat/prompt-card.hbs"
  }, { inplace: false }));

  get #combatSave() {
    return !this.broadcast && this.parent.flags?.["jujutsu-system"]?.combatCard === "save";
  }

  #ownsCombatSave(actor) {
    return !!actor && (actor.isOwner || game.user.isGM);
  }

  /* -------------------------------------------- */
  /*  Rendering                                   */
  /* -------------------------------------------- */

  /** @override */
  _getEnrichmentOptions() {
    return { avatar: false };
  }

  /* -------------------------------------------- */

  /** @override */
  async _prepareContext(options) {
    const combatSave = this.#combatSave;
    if ( combatSave && !this.parent.isContentVisible ) return {};
    const actor = this.parent.getAssociatedActor();
    const canRollCombatSave = combatSave && this.#ownsCombatSave(actor)
      && !this.parent.getAssociatedRolls("save").length;
    if ( combatSave && isHubCombatChatEnabled() ) {
      const button = this.buttons[0];
      const alternative = actor && Ruleset.alternativeSave(actor, button?.ability);
      const ability = alternative?.label ?? CONFIG.DND5E.abilities[button?.ability]?.label ?? "";
      return {
        combatCard: {
          name: actor?.name ?? this.parent.speaker.alias,
          img: actor?.img,
          title: _loc("DND5E.SavePromptTitle", { ability }),
          canRoll: canRollCombatSave && button?.type === "save"
        }
      };
    }
    const isCreator = game.user.isGM || actor?.isOwner || this.parent.isAuthor;
    return {
      buttons: this.buttons.map((button, index) => ({
        index,
        action: button.type === "endConcentration" ? "endConcentration" : "roll",
        hidden: ((button.visibility === "gm") && !game.user.isGM)
          || ((button.visibility === "creator") && !isCreator)
          || (combatSave && !canRollCombatSave),
        label: {
          hidden: createRollLabel({ ...button, hideDC: true, icon: true }),
          value: createRollLabel({ ...button, icon: true })
        }
      }))
    };
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _onRender(element, options={}) {
    super._onRender(element, options);
    element.classList.add("compact");
    if ( this.parent.shouldDisplayChallenge ) element.dataset.displayChallenge = "";
  }

  /* -------------------------------------------- */
  /*  Event Listeners & Handlers                  */
  /* -------------------------------------------- */

  /**
   * End concentration for the actor associated with this message.
   * @this {PromptMessageData}
   * @param {Event} event         Triggering click event.
   * @param {HTMLElement} target  Button that was clicked.
   */
  static async #endConcentration(event, target) {
    target.disabled = true;
    try {
      await this.parent.getAssociatedActor()?.endConcentration();
    } finally {
      target.disabled = false;
    }
  }

  /* -------------------------------------------- */

  /**
   * Perform the roll described by the clicked button.
   * @this {PromptMessageData}
   * @param {Event} event         Triggering click event.
   * @param {HTMLElement} target  Button that was clicked.
   */
  static async #roll(event, target) {
    const button = this.#getButton(target);
    if ( !button ) return;
    const actor = this.broadcast ? null : this.parent.getAssociatedActor();
    if ( this.#combatSave && (!this.parent.isContentVisible || !this.#ownsCombatSave(actor) || button.type !== "save") ) return;
    target.disabled = true;
    try {
      if ( this.#combatSave ) {
        const config = { ability: button.ability, event };
        if ( Number.isFinite(button.dc) ) config.target = button.dc;
        const message = combatRollMessage(this.parent);
        message.data.speaker = this.parent.speaker;
        if ( this.parent.flags["jujutsu-system"].combatSaveRollMode === "blind" ) {
          message.rollMode = "blind";
          message.data.blind = true;
        }
        return await runCombatCardRoll(this.parent, "save", () => actor.rollSavingThrow(
          config, {}, message
        ));
      }
      await roll({ ...button, actor }, event);
    } finally {
      target.disabled = false;
    }
  }

  /* -------------------------------------------- */

  /**
   * Retrieve the configuration for the button that was clicked.
   * @param {HTMLElement} target  Button that was clicked.
   * @returns {object|void}
   */
  #getButton(target) {
    return this.buttons[Number(target.dataset.index)];
  }
}
