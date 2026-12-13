import HitDice from "../../documents/actor/hit-dice.mjs";
import Proficiency from "../../documents/actor/proficiency.mjs";
import { defaultUnits, simplifyBonus } from "../../utils.mjs";
import FormulaField from "../fields/formula-field.mjs";
import LocalDocumentField from "../fields/local-document-field.mjs";
import CreatureTypeField from "../shared/creature-type-field.mjs";
import MovementField from "../shared/movement-field.mjs";
import RollConfigField from "../shared/roll-config-field.mjs";
import SensesField from "../shared/senses-field.mjs";
import SimpleTraitField from "./fields/simple-trait-field.mjs";
import AttributesFields from "./templates/attributes.mjs";
import CreatureTemplate from "./templates/creature.mjs";
import DetailsFields from "./templates/details.mjs";
import TraitsFields from "./templates/traits.mjs";

const {
  ArrayField, BooleanField, HTMLField, IntegerSortField, NumberField, SchemaField, SetField, StringField
} = foundry.data.fields;
import MappingField from "../fields/mapping-field.mjs";
import legacy2Schema from "./legacy2-schema.mjs";
import Ruleset from "../../systems/ruleset.mjs";
import { crSeisOlhos, rankSeisOlhos } from "../../systems/seis-olhos.mjs";
import { prepareLegacy2ArmorClass } from "../../systems/legacy2-armor.mjs";
import { applyCursedBenefitTraits1, cursedHitPointBonus1, cursedEnergyFormula1 } from "../../systems/seres-amaldicoados-1.mjs";
import { prepareLegacy2ResourceBases, prepareLegacy2ResourceBonuses } from "../../systems/legacy2-resources.mjs";
import { prepareSizeRules } from "../../systems/legacy2-size.mjs";

/**
 * @import { ActorFavorites5e, CharacterActorSystemData, ResourceData } from "./_types.mjs";
 */

/**
 * System data definition for Characters.
 * @extends {CreatureTemplate<CharacterActorSystemData>}
 * @mixes CharacterActorSystemData
 */
export default class CharacterData extends CreatureTemplate {

  /* -------------------------------------------- */
  /*  Model Configuration                         */
  /* -------------------------------------------- */

  /** @override */
  static LOCALIZATION_PREFIXES = ["DND5E.BONUSES", "DND5E.ROLL", "DND5E.CHARACTER"];

  /* -------------------------------------------- */

  /** @inheritDoc */
  static metadata = Object.freeze(foundry.utils.mergeObject(super.metadata, {
    supportsAdvancement: true
  }, { inplace: false }));

  /* -------------------------------------------- */

  /** @inheritDoc */
  static _systemType = "character";

  /* -------------------------------------------- */

  /** @inheritDoc */
  static defineSchema() {
    return this.mergeSchema(super.defineSchema(), {
      legacy2: legacy2Schema(),
      attributes: new SchemaField({
        ...AttributesFields.common,
        ...AttributesFields.creature,
        hp: new SchemaField({
          ...AttributesFields.hitPoints,
          base: new NumberField({ nullable: true, integer: true, min: 0, initial: null, label: "Vida Base" }),
          bonus: new NumberField({ nullable: false, integer: true, initial: 0, label: "Vida Bônus (fixa)" }),
          bloodied: new NumberField({
            nullable: false, min: 0, max: 100, persisted: false, initial: () => CONFIG.DND5E.bloodied.threshold,
            label: "DND5E.HITPOINTS.Bloodied.label"
          }),
          max: new NumberField({
            nullable: true, integer: true, min: 0, initial: null, label: "DND5E.HitPointsOverride",
            hint: "DND5E.HitPointsOverrideHint"
          }),
          bonuses: new SchemaField({
            level: new FormulaField({ deterministic: true, label: "DND5E.HitPointsBonusLevel" }),
            overall: new FormulaField({ deterministic: true, label: "DND5E.HitPointsBonusOverall" })
          })
        }, { label: "DND5E.HitPoints" }),
        death: new RollConfigField({
          ability: false,
          success: new NumberField({
            required: true, nullable: false, integer: true, min: 0, initial: 0, label: "DND5E.DeathSaveSuccesses"
          }),
          failure: new NumberField({
            required: true, nullable: false, integer: true, min: 0, initial: 0, label: "DND5E.DeathSaveFailures"
          }),
          bonuses: new SchemaField({}, { persisted: false })
        }, { label: "DND5E.DeathSave", labelPrefix: "DND5E.DEATH.FIELDS.attributes.death.roll." }),
        inspiration: new BooleanField({ required: true, label: "DND5E.Inspiration" }),
        piety: new SchemaField({
          value: new NumberField({
            min: 1, initial: null, nullable: true, integer: true, label: "DND5E.PIETY.FIELDS.value.label", placeholder: "0"
          })
        })
      }, { label: "DND5E.Attributes" }),
      bastion: new SchemaField({
        name: new StringField({ required: true }),
        description: new HTMLField()
      }),
      details: new SchemaField({
        ...DetailsFields.common,
        ...DetailsFields.creature,
        background: new LocalDocumentField(foundry.documents.BaseItem, {
          required: true, fallback: true, label: "DND5E.Background"
        }),
        originalClass: new StringField({ required: true, label: "DND5E.ClassOriginal" }),
        xp: new SchemaField({
          value: new NumberField({
            required: true, nullable: false, integer: true, min: 0, initial: 0, label: "DND5E.ExperiencePoints.Current"
          })
        }, { label: "DND5E.ExperiencePoints.Label" }),
        appearance: new StringField({ required: true, label: "DND5E.Appearance" }),
        trait: new StringField({ required: true, label: "DND5E.PersonalityTraits" }),
        gender: new StringField({ label: "DND5E.Gender" }),
        eyes: new StringField({ label: "DND5E.Eyes" }),
        height: new StringField({ label: "DND5E.Height" }),
        faith: new StringField({ label: "DND5E.Faith" }),
        hair: new StringField({ label: "DND5E.Hair" }),
        skin: new StringField({ label: "DND5E.Skin" }),
        age: new StringField({ label: "DND5E.Age" }),
        weight: new StringField({ label: "DND5E.Weight" })
      }, { label: "DND5E.Details" }),
      traits: new SchemaField({
        ...TraitsFields.common,
        ...TraitsFields.creature,
        weaponProf: new SimpleTraitField({
          mastery: new SchemaField({
            value: new SetField(new StringField()),
            bonus: new SetField(new StringField())
          })
        }, { label: "DND5E.TRAIT.Weapon.title" }),
        armorProf: new SimpleTraitField({}, { label: "DND5E.TRAIT.Armor.title" })
      }, { label: "DND5E.Traits" }),
      resources: new SchemaField({
        primary: makeResourceField({ label: "DND5E.ResourcePrimary" }),
        secondary: makeResourceField({ label: "DND5E.ResourceSecondary" }),
        tertiary: makeResourceField({ label: "DND5E.ResourceTertiary" })
      }, { label: "DND5E.Resources" }),
      energy: new SchemaField({
        base: new NumberField({ nullable: true, integer: true, min: 0, initial: null, label: "Energia Base" }),
        bonus: new NumberField({ nullable: false, integer: true, initial: 0, label: "Energia Bônus (fixa)" }),
        trainingBonus: new NumberField({ nullable: false, integer: true, initial: 0, persisted: false }),
        max: new NumberField({
          required: true, nullable: false, integer: true, min: 0, initial: 0,
          label: "JUJUTSU.Energy.Max"
        }),
        total: new NumberField({
          required: true, nullable: false, integer: true, min: 0, initial: 0,
          label: "JUJUTSU.Energy.Total"
        }),
        generated: new NumberField({
          required: true, nullable: false, integer: true, min: 0, initial: 0,
          label: "JUJUTSU.Energy.Generated"
        }),
        bonuses: new SchemaField({
          overall: new FormulaField({ deterministic: true, label: "JUJUTSU.Energy.BonusOverall" }),
          level: new FormulaField({ deterministic: true, label: "JUJUTSU.Energy.BonusLevel" }),
          temp: new NumberField({
            required: true, nullable: false, integer: true, initial: 0,
            label: "JUJUTSU.Energy.BonusTemp"
          }),
          generatedEnergy: new NumberField({
            required: true, nullable: false, integer: true, initial: 0,
            label: "JUJUTSU.Energy.BonusGenerated"
          })
        }, { label: "JUJUTSU.Energy.Bonuses" }),
        intensiveTraining: new SchemaField({
          maxEnergy: new NumberField({
            required: true, nullable: false, integer: true, min: 0, initial: 0,
            label: "JUJUTSU.IntensiveTraining.MaxEnergy"
          }),
          generatedEnergy: new NumberField({
            required: true, nullable: false, integer: true, min: 0, initial: 0,
            label: "JUJUTSU.IntensiveTraining.GeneratedEnergy"
          }),
          cursePoints: new NumberField({
            required: true, nullable: false, integer: true, min: 0, initial: 0,
            label: "JUJUTSU.IntensiveTraining.CursePoints"
          })
        }, { label: "JUJUTSU.IntensiveTraining.Label" }),
        generation: new SchemaField({
          baseMultiplier: new NumberField({
            required: true, nullable: false, integer: true, min: 1, initial: 2,
            label: "JUJUTSU.Energy.BaseMultiplier"
          }),
          turnMultiplier: new NumberField({
            required: true, nullable: false, integer: true, min: 1, initial: 1,
            label: "JUJUTSU.Energy.TurnMultiplier"
          }),
          bonusFlat: new NumberField({
            required: true, nullable: false, integer: true, initial: 0,
            label: "JUJUTSU.Energy.BonusFlat"
          })
        }, { label: "JUJUTSU.Energy.Generation" }),
        restrictions: new SchemaField({
          quarter: new BooleanField({ required: true, initial: false, label: "JUJUTSU.Energy.RestrictionQuarter" }),
          half: new BooleanField({ required: true, initial: false, label: "JUJUTSU.Energy.RestrictionHalf" }),
          flat: new NumberField({
            required: true, nullable: false, integer: true, min: 0, initial: 0,
            label: "JUJUTSU.Energy.RestrictionFlat"
          })
        }, { label: "JUJUTSU.Energy.Restrictions" })
      }, { label: "JUJUTSU.Energy.Label" }),
      curseResources: new SchemaField({
        cursePoints: new NumberField({
          required: true, nullable: false, integer: true, min: 0, initial: 0,
          label: "JUJUTSU.CursePoints"
        }),
        trainingPoints: new NumberField({
          required: true, nullable: false, integer: true, min: 0, initial: 0,
          label: "JUJUTSU.TrainingPoints"
        }),
        lostTrainingPoints: new NumberField({
          required: true, nullable: false, integer: true, min: 0, initial: 0,
          label: "JUJUTSU.LostTrainingPoints"
        }),
        narratorTrainingPoints: new NumberField({
          required: true, nullable: false, integer: true, min: 0, initial: 0,
          label: "JUJUTSU.NarratorTrainingPoints"
        }),
        spentTrainingPoints: new NumberField({
          required: true, nullable: false, integer: true, min: 0, initial: 0,
          label: "JUJUTSU.SpentTrainingPoints"
        })
      }, { label: "JUJUTSU.CurseResources" }),
      energyAbilities: new SchemaField({
        accumulation: new SchemaField({
          uses: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 3 }),
          max: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 3 }),
          enabled: new BooleanField({ initial: false })
        }),
        liberation: new SchemaField({
          uses: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 1 }),
          max: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 1 }),
          enabled: new BooleanField({ initial: false })
        })
      }, { label: "JUJUTSU.EnergyAbilities" }),

      // Habilidades de Manipulação de Energia (Skill Tree — Cap. 6)
      manipulation: new SchemaField({
        // Pontos investidos em habilidades de manipulação (determina estágio)
        pointsInvested: new NumberField({
          required: true, nullable: false, integer: true, min: 0, initial: 0,
          label: "JUJUTSU.Manipulation.PointsInvested"
        }),
        // Habilidades desbloqueadas: { [id]: { unlocked, dcReduction, count } }
        abilities: new MappingField(new SchemaField({
          unlocked: new BooleanField({ initial: false }),
          dcReduction: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 }),
          count: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 })
        }), { label: "JUJUTSU.Manipulation.Abilities" })
      }, { label: "JUJUTSU.Manipulation.Label" }),

      // Treinamentos de Energia (Cap. 6.5)
      trainings: new MappingField(new SchemaField({
        // 0 = não aprendido, 1 = Base ★, 2 = Evolução ★★, 3 = Perfeição ★★★
        rank: new NumberField({ required: true, nullable: false, integer: true, min: 0, max: 3, initial: 0 }),
        // CD atual (reduzida por falhas)
        currentDC: new NumberField({ required: true, nullable: false, integer: true, min: 0, initial: 0 })
      }), { label: "JUJUTSU.Trainings.Label" }),

      // Pontos de Treinamento investidos (para Nível de Maestria)
      masteryPoints: new NumberField({
        required: true, nullable: false, integer: true, min: 0, initial: 0,
        label: "JUJUTSU.MasteryPoints"
      }),
      energyDice: new SchemaField({
        value: new NumberField({
          required: true, nullable: false, integer: true, min: 0, initial: 0,
          label: "JUJUTSU.EnergyDice.Current"
        }),
        max: new NumberField({
          required: true, nullable: false, integer: true, min: 0, initial: 0,
          label: "JUJUTSU.EnergyDice.Max"
        }),
        bonus: new NumberField({
          required: true, nullable: false, integer: true, min: 0, initial: 0,
          label: "JUJUTSU.EnergyDice.Bonus"
        }),
        denomination: new StringField({
          required: true, initial: "d4", blank: false,
          label: "JUJUTSU.EnergyDice.Denomination"
        })
      }, { label: "JUJUTSU.EnergyDice.Label" }),
      // Pontos de Armadura (efeito do Foco Defensivo). O máximo é derivado das
      // habilidades; o valor atual é armazenado e editável na sidebar.
      armorPoints: new SchemaField({
        value: new NumberField({
          required: true, nullable: false, integer: true, min: 0, initial: 0,
          label: "JUJUTSU.ArmorPoints.Current"
        })
      }, { label: "JUJUTSU.ArmorPoints.Label" }),
      favorites: new ArrayField(new SchemaField({
        type: new StringField({ required: true, blank: false }),
        id: new StringField({ required: true, blank: false }),
        sort: new IntegerSortField()
      }), { label: "DND5E.Favorites" })
    });
  }

  /* -------------------------------------------- */
  /*  Properties                                  */
  /* -------------------------------------------- */

  get isCharacter() {
    return true;
  }

  /* -------------------------------------------- */
  /*  Data Migration                              */
  /* -------------------------------------------- */

  /** @inheritDoc */
  static _migrateData(source) {
    super._migrateData(source);
    AttributesFields._migrateArmorClass(source.attributes);
    AttributesFields._migrateInitiative(source.attributes);
    MovementField._migrate(source.attributes?.movement);
    return source;
  }

  /* -------------------------------------------- */
  /*  Data Preparation                            */
  /* -------------------------------------------- */

  /** @inheritDoc */
  prepareBaseData() {
    this.attributes.hd = new HitDice(this.parent);

    for ( const item of this.parent.items ) {
      if ( item.type === "class" ) this.details.level += item.system.levels;
    }

    this.attributes.prof = Proficiency.calculateMod(this.details.level);

    const { xp, level } = this.details;
    xp.max = level >= CONFIG.DND5E.maxLevel ? Infinity : this.parent.getLevelExp(level || 1);
    xp.min = level ? this.parent.getLevelExp(level - 1) : 0;
    if ( Number.isFinite(xp.max) ) {
      const required = xp.max - xp.min;
      const pct = Math.round((xp.value - xp.min) * 100 / required);
      xp.pct = Math.clamp(pct, 0, 100);
    } else if ( game.settings.get("jujutsu-system", "levelingMode") === "xpBoons" ) {
      const overflow = xp.value - this.parent.getLevelExp(CONFIG.DND5E.maxLevel);
      xp.boonsEarned = Math.max(0, Math.floor(overflow / CONFIG.DND5E.epicBoonInterval));
      const progress = overflow - (CONFIG.DND5E.epicBoonInterval * xp.boonsEarned);
      xp.pct = Math.clamp(Math.round((progress / CONFIG.DND5E.epicBoonInterval) * 100), 0, 100);
    } else {
      xp.pct = 100;
    }

    AttributesFields.prepareBaseArmorClass.call(this);
    AttributesFields.prepareBaseEncumbrance.call(this);
    MovementField._shim(this.attributes.movement);
    SensesField._shim(this.attributes.senses);
    this.shimBonusData();
  }

  /* -------------------------------------------- */

  prepareEmbeddedData() {
    super.prepareEmbeddedData();
    if ( this.details.race instanceof Item ) {
      AttributesFields.prepareRace.call(this, this.details.race);
      this.details.type = this.details.race.system.type;
    } else {
      this.details.type = new CreatureTypeField({ swarm: false }).initialize({ value: "humanoid" }, this);
    }
    for ( const key of Object.keys(CONFIG.DND5E.movementTypes) ) this.attributes.movement.speeds[key] ??= 0;
    for ( const key of Object.keys(CONFIG.DND5E.senses) ) this.attributes.senses.ranges[key] ??= 0;
    this.attributes.movement.units ??= defaultUnits("length");
    this.attributes.senses.units ??= defaultUnits("length");
    prepareLegacy2ResourceBases(this, this.parent, Ruleset, { projectColossal: false });
  }

  /* -------------------------------------------- */

  prepareDerivedData() {
    applyCursedBenefitTraits1(this.parent);
    prepareSizeRules(this.parent);
    const rollData = this.parent.getRollData({ deterministic: true });
    const { originalSaves, originalSkills } = this.parent.getOriginalStats();

    this.details.tier = Math.ceil((this.details.level - 4) / 6) + 1;

    AttributesFields.prepareExhaustionLevel.call(this);
    this.prepareAbilities({ rollData, originalSaves });
    this.prepareCurrency();
    this.prepareSkills({ rollData, originalSkills });
    this.prepareTools({ rollData });
    AttributesFields.prepareSpellcastingAbility.call(this);
    AttributesFields.prepareArmorClass.call(this, rollData);
    AttributesFields.prepareConcentration.call(this, rollData);
    AttributesFields.prepareEncumbrance.call(this, rollData);
    AttributesFields.prepareInitiative.call(this, rollData);
    AttributesFields.prepareMovement.call(this, rollData);
    TraitsFields.prepareLanguages.call(this);
    TraitsFields.prepareResistImmune.call(this);

    const hpOptions = {};
    if ( this.attributes.hp.max === null ) {
      hpOptions.advancement = Object.values(this.parent.classes)
        .map(c => c.advancement.byType.HitPoints?.[0]).filter(a => a);
      hpOptions.bonus = (simplifyBonus(this.attributes.hp.bonuses.level, rollData) * this.details.level)
        + simplifyBonus(this.attributes.hp.bonuses.overall, rollData) + cursedHitPointBonus1(this.parent);
      hpOptions.mod = this.abilities[CONFIG.DND5E.defaultAbilities.hitPoints ?? "con"]?.mod ?? 0;
    }
    AttributesFields.prepareHitPoints.call(this, this.attributes.hp, hpOptions);

    const level = this.details?.level ?? 1;
    this.energyDice.max = (level * 2) + (this.energyDice.bonus ?? 0);

    const bonusOverall = simplifyBonus(this.energy.bonuses?.overall, rollData);
    const bonusLevel = simplifyBonus(this.energy.bonuses?.level, rollData) * level;
    const bonusTemp = this.energy.bonuses?.temp ?? 0;
    const hasEnormousEnergy = this.parent?.items?.some(
      i => i.type === "race" && (i.system?.identifier ?? i.name?.slugify()) === "energia-descomunal"
    ) ?? false;
    if ( hasEnormousEnergy ) this.energy.generation.baseMultiplier = 3;
    let energyMax = cursedEnergyFormula1(this.parent, { enormous: hasEnormousEnergy, bonus: bonusOverall + bonusLevel + bonusTemp });
    // Restrições permanentes de energia em DEGRAUS: perde 5 a cada 20 COMPLETADOS (1/4)
    // ou 5 a cada 10 COMPLETADOS (metade). Ganhos parciais (ex.: +5 do Treinamento
    // Intenso) ficam inteiros até fechar o degrau. A perda fixa sai por último.
    const restr = this.energy.restrictions ?? {};
    if ( restr.quarter ) energyMax -= Math.floor(energyMax / 20) * 5;
    if ( restr.half ) energyMax -= Math.floor(energyMax / 10) * 5;
    this.energy.max = Math.max(0, energyMax - (restr.flat ?? 0));

    // ── Jujutsu Legacy 2.0: fórmulas alternativas e sem dados ────────────
    // PV = (nível + CON) × vidaBase + PV da espécie · PA = energiaBase ×
    // (nível + treinos intensos) · CR = 10 + floor((principal + AGI + CON)/3).
    // Restrições permanentes de energia (degraus) continuam valendo sobre a
    // nova base. Dados de Vida/Energia zerados — a 2.0 não usa dados.
    if ( Ruleset.isV2() ) {
      const actor2 = this.parent;
      // PV: o clamp de prepareHitPoints rodou com o max pré-2.0 (ex.: só o
      // bônus de espécie) e amputava o valor gravado a cada preparação —
      // reclampa a partir do valor-fonte. Ferimentos derrubam o PV máximo
      // efetivo (a cada 2 pontos de Ferimento, −1 PV máx).
      prepareLegacy2ResourceBonuses(this, actor2, Ruleset);
      const hp2 = this.attributes.hp;
      const feridas2 = Math.floor(Math.max(0, Math.floor(Number(this.legacy2?.wounds?.value) || 0)) / 2);
      hp2.max = Ruleset.maxHitPoints(actor2);
      hp2.effectiveMax = Math.max(hp2.max - feridas2 + (hp2.tempmax ?? 0), 0);
      hp2.value = Math.min(this._source?.attributes?.hp?.value ?? hp2.value ?? 0, hp2.effectiveMax);
      hp2.damage = hp2.effectiveMax - hp2.value;
      hp2.pct = Math.clamp(hp2.effectiveMax ? (hp2.value / hp2.effectiveMax) * 100 : 0, 0, 100);
      let energyMax2 = Ruleset.maxEnergy(actor2);
      const restr2 = this.energy.restrictions ?? {};
      if ( restr2.quarter ) energyMax2 -= Math.floor(energyMax2 / 20) * 5;
      if ( restr2.half ) energyMax2 -= Math.floor(energyMax2 / 10) * 5;
      this.energy.max = Math.max(0, energyMax2 - (restr2.flat ?? 0));
      // Exaustão nível 6: Energia Esgotada — sem energia amaldiçoada disponível.
      if ( Ruleset.nivelExaustao(actor2) >= 6 ) this.energy.generated = 0;
      // Espírito (mente e alma), com o máximo efetivo reduzido por Trauma.
      Ruleset.prepareEspirito(actor2);
      if (Ruleset.isRestringido(actor2)) {
        this.energy.total = 0;
        this.energy.generated = Math.min(this.energy.generated, Ruleset.staminaMax(actor2));
      }
      // Seis Olhos (identificador seis-olhos): CR +2 desvendado / +1 vendado,
      // com o TOTAL limitado a 28; e progressão mínima Mestre/Proficiente em
      // Feitiço (arc) e Percepção (prc).
      const seisCr = crSeisOlhos(actor2);
      // Modificadores de CR de efeitos (Enfurecido/Exposto −2, manipulações
      // etc.): a diferença entre o bônus preparado (com Active Effects) e o da
      // fonte — o valor próprio do ator fica fora da fórmula, como antes.
      const bonusCREfeitos = Math.trunc(Number(this.attributes.ac.bonus ?? 0)
        - Number(this._source?.attributes?.ac?.bonus ?? 0)) || 0;
      const unarmored = Ruleset.resistanceClassConfiguration(actor2);
      prepareLegacy2ArmorClass(actor2, unarmored.value, { bonus: seisCr + bonusCREfeitos, maximum: 28, unarmored });
      // Override de CR por efeito (ex.: Inconsciente automático a 0 PV): vence
      // sobre a fórmula.
      if ( Number.isFinite(this.attributes.ac.override) ) {
        this.attributes.ac.value = this.attributes.ac.override;
      }
      const rankSeis = rankSeisOlhos(actor2);
      if ( rankSeis ) {
        this.legacy2.skills.arc = Math.max(this.legacy2.skills.arc ?? 0, rankSeis);
        this.legacy2.skills.prc = Math.max(this.legacy2.skills.prc ?? 0, rankSeis);
      }
      // Iniciativa 2.0: ((AGI + INT) / 2) — substitui o mod de DES do 1.0
      // (sem proficiência, alerta ou bônus do sistema base).
      const iniciativa2 = Ruleset.iniciativa(actor2);
      this.attributes.init.mod = iniciativa2;
      this.attributes.init.total = iniciativa2;
      this.attributes.init.score = CONFIG.DND5E.skillPassive.base + iniciativa2;
      // Dados de Vida/Energia: a 2.0 não os usa — zera quando o campo é
      // gravável; hd.max é getter-only (derivado das classes) e fica como
      // estiver (a Dice Row não existe na ficha 2.0).
      try { this.energyDice.max = 0; } catch { /* Derivado */ }
      try {
        this.attributes.hd.value = 0;
        this.attributes.hd.max = 0;
      } catch { /* Getter-only */ }
    }

    // Acúmulo de Energia disponível a partir do nível 5
    if ( level >= 5 ) this.energyAbilities.accumulation.enabled = true;

    // Estágio de Manipulação (baseado em PM investidos em habilidades de manipulação)
    const invested = this.manipulation?.pointsInvested ?? 0;
    if ( invested >= 46 ) this.manipulation.stage = "master";
    else if ( invested >= 15 ) this.manipulation.stage = "expert";
    else this.manipulation.stage = "beginner";

    // Nível de Maestria (baseado em Pontos de Treinamento investidos)
    const mp = this.masteryPoints ?? 0;
    const masteryTable = [
      { level: 10, pts: 150, sorcerer: "special", die: null, evolution: "expansionSemBarreiras" },
      { level: 9, pts: 130, sorcerer: "special", die: null, evolution: null },
      { level: 8, pts: 115, sorcerer: "1º", die: null, evolution: null },
      { level: 7, pts: 100, sorcerer: "1º", die: "d12", evolution: "expansaoDominio" },
      { level: 6, pts: 75, sorcerer: "2º", die: null, evolution: null },
      { level: 5, pts: 60, sorcerer: "2º", die: "d10", evolution: "feiticoMaximo" },
      { level: 4, pts: 35, sorcerer: "3º", die: null, evolution: null },
      { level: 3, pts: 20, sorcerer: "3º", die: "d8", evolution: "feiticoEstendido" },
      { level: 2, pts: 10, sorcerer: "4º", die: null, evolution: null },
      { level: 1, pts: 1, sorcerer: "4º", die: "d6", evolution: "feiticoBasico" }
    ];
    let mastery = masteryTable.find(m => mp >= m.pts) ?? { level: 0, pts: 0, sorcerer: "4º", die: null, evolution: null };
    // Trava da Maestria 7: não progride acima do 7º nível até expandir o domínio.
    const dominioExpandido = this.parent?.flags?.["jujutsu-system"]?.dominioExpandido === true;
    if ( mastery.level > 7 && !dominioExpandido ) {
      mastery = masteryTable.find(m => m.level === 7) ?? mastery;
    }
    this.masteryLevel = mastery.level;
    this.masterySorcerer = mastery.sorcerer;
    this.masteryDie = mastery.die;
    this.masteryEvolution = mastery.evolution;
    this.masteryLocked = (masteryTable.find(m => mp >= m.pts)?.level ?? 0) > 7 && !dominioExpandido;

    // Pontos de Armadura (Foco Defensivo) — máximo derivado das habilidades:
    // Na 2.0 a especialização Foco Múltiplo usa o mesmo atributo persistente.
    if ( Ruleset.isV2() ) {
      this.armorPoints ??= {};
      this.armorPoints.max = (this.parent?.itemTypes?.feat ?? []).some(item =>
        item.system?.identifier === "foco-multiplo" || item.name === "Foco Múltiplo") ? 20 : 0;
      // Edições manuais e efeitos continuam válidos sem o desbloqueio antigo da 1.0.
      this.armorPoints.value = Math.max(0, this._source?.armorPoints?.value ?? this.armorPoints.value ?? 0);
      return;
    }
    //  • Foco Defensivo desbloqueado → 20
    //  • Fluxo Constante desbloqueado → +20 adicionais
    //  • Resistência Aprimorada (rank 1/2/3) → +rank por Nível de Maestria
    const abilities = this.manipulation?.abilities ?? {};
    let armorMax = 0;
    if ( abilities.focoDefensivo?.unlocked ) {
      armorMax += 20;
      if ( abilities.fluxoConstante?.unlocked ) armorMax += 20;
      const resRank = this.trainings?.resistenciaAprimorada?.rank ?? 0;
      if ( resRank > 0 ) armorMax += resRank * this.masteryLevel;
    }
    this.armorPoints ??= {};
    this.armorPoints.max = armorMax;
    // Garante que o valor atual nunca exceda o máximo derivado
    this.armorPoints.value = Math.min(this.armorPoints.value ?? 0, armorMax);
    // A resistência dos Pontos de Armadura NÃO é resistência do personagem:
    // ela é aplicada só na camada de PA ao receber dano (damage-application.mjs),
    // por isso NÃO entra em traits.dr (que reduziria também o dano no PV).
  }

  /* -------------------------------------------- */
  /*  Socket Event Handlers                       */
  /* -------------------------------------------- */

  /** @inheritDoc */
  async _preCreate(data, options, user) {
    if ( (await super._preCreate(data, options, user)) === false ) return false;
    await TraitsFields.preCreateSize.call(this, data, options, user);

    if ( this.parent._stats?.compendiumSource?.startsWith("Compendium.") ) return;
    this.parent.updateSource({
      prototypeToken: {
        actorLink: true,
        disposition: CONST.TOKEN_DISPOSITIONS.FRIENDLY,
        sight: { enabled: true }
      }
    });
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  async _preUpdate(changes, options, user) {
    if ( (await super._preUpdate(changes, options, user)) === false ) return false;
    await AttributesFields.preUpdateHP.call(this, changes, options, user);
    await TraitsFields.preUpdateSize.call(this, changes, options, user);
  }

  /* -------------------------------------------- */

  /** @inheritDoc */
  _onUpdate(changed, options, userId) {
    super._onUpdate(changed, options, userId);
    AttributesFields.onUpdateHP.call(this, changed, options, userId);
    AttributesFields.onUpdateDeathSaves.call(this, changed, options, userId);

    const hp = foundry.utils.getProperty(changed, "system.attributes.hp.value");
    if ( !options.isAdvancement && (hp === 0) && (this.attributes.hp.max > 0) && this.parent.sheet?.rendered ) {
      this.parent.sheet._deathTrayOpen = true;
    }
  }

  /* -------------------------------------------- */
  /*  Helpers                                     */
  /* -------------------------------------------- */

  cantripLevel(spell) {
    return this.details.level;
  }

  hasFavorite(favoriteId) {
    return !!this.favorites.find(f => f.id === favoriteId);
  }

  addFavorite(favorite) {
    if ( this.hasFavorite(favorite.id) ) return Promise.resolve(this.parent);

    if ( favorite.id.startsWith(".") && fromUuidSync(favorite.id, { relative: this.parent }) === null ) {
      throw new Error(`The item with id ${favorite.id} is not owned by actor ${this.parent.id}`);
    }

    let maxSort = 0;
    const favorites = this.favorites.map(f => {
      if ( f.sort > maxSort ) maxSort = f.sort;
      return { ...f };
    });
    favorites.push({ ...favorite, sort: maxSort + CONST.SORT_INTEGER_DENSITY });
    return this.parent.update({ "system.favorites": favorites });
  }

  removeFavorite(favoriteId) {
    if ( favoriteId.startsWith("resources.") ) return this.parent.update({ [`system.${favoriteId}.max`]: 0 });
    const favorites = this.favorites.filter(f => f.id !== favoriteId);
    return this.parent.update({ "system.favorites": favorites });
  }
}

/* -------------------------------------------- */

/**
 *
 * @param schemaOptions
 */
function makeResourceField(schemaOptions={}) {
  return new SchemaField({
    value: new NumberField({required: true, integer: true, initial: 0, labels: "DND5E.ResourceValue"}),
    max: new NumberField({required: true, integer: true, initial: 0, labels: "DND5E.ResourceMax"}),
    sr: new BooleanField({required: true, labels: "DND5E.REST.Short.Recovery"}),
    lr: new BooleanField({required: true, labels: "DND5E.REST.Long.Recovery"}),
    label: new StringField({required: true, labels: "DND5E.ResourceLabel"})
  }, schemaOptions);
}
