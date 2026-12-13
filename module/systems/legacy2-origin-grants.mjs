import Ruleset from "./ruleset.mjs";

const SCOPE = "jujutsu-system";
const sourceOf = item => item.flags?.JujutsuLegacy?.sourceId ?? item.flags?.[SCOPE]?.sourceId
  ?? item._stats?.compendiumSource;

/**
 * Apply the required grant of the optional Receptáculo variant on an advancement preview.
 * @param {Actor} preview  Actor cloned by the advancement manager.
 */
export async function applyReceptaculoGrants(preview) {
  if (!Ruleset.isV2()) return;
  const variants = Array.from(preview.items ?? []).filter(item => item.flags?.[SCOPE]?.receptaculoDestinado);
  for (const variant of variants) for (const grant of variant.system.advancement ?? []) {
    if (grant.type !== "ItemGrant" || grant.level !== 0 || grant.configuration.optional) continue;
    for (const { uuid, optional } of grant.configuration.items) {
      if (optional) continue;
      const existing = Array.from(preview.items).find(item => sourceOf(item) === uuid);
      if (existing && (!grant.value?.added?.[existing.id] || existing.flags?.[SCOPE]?.especializacaoDeOrigem)) continue;
      if (existing) {
        preview.updateSource({ items: [{
          _id: existing.id, [`flags.${SCOPE}.especializacaoDeOrigem`]: true,
          [`flags.${SCOPE}.featureSection`]: "jj-combat"
        }] });
        continue;
      }
      const data = await grant.createItemData(uuid);
      if (!data) throw new Error("A especialização concedida por Receptáculo Destinado não está disponível.");
      const flags = (data.flags ??= {})[SCOPE] ??= {};
      flags.especializacaoDeOrigem = true;
      flags.featureSection = "jj-combat";
      const origin = `${variant.id}.${grant.id}`;
      flags.sourceId = uuid;
      flags.advancementOrigin = origin;
      flags.advancementRoot = variant.flags?.JujutsuLegacy?.advancementRoot ?? origin;
      Object.assign(data.flags.JujutsuLegacy ??= {}, {
        sourceId: uuid, advancementOrigin: origin, advancementRoot: flags.advancementRoot
      });
      grant.updateSource({ [`value.added.${data._id}`]: uuid });
      preview.updateSource({ items: [data] });
    }
  }
}
