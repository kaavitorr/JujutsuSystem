import Ruleset from "./ruleset.mjs";

const SCOPE = "jujutsu-system";
const BLESSING = "jj2a000000000065";
const VARIANT = "jj2o000000000002";
const variantName = /^recept[áa]culo[ -](?:destinado|perfeito)$/i;
export const isVesselName = name => variantName.test(String(name ?? "").trim());
export const isVesselVariant = item => item?.flags?.[SCOPE]?.receptaculoDestinado === true
  || item?.flags?.[SCOPE]?.receptaculoPerfeito === true
  || (item?.type === "feat" && (isVesselName(item.name) || isVesselName(item.system?.identifier)
    || item.id === VARIANT || item._id === VARIANT));
export const isVesselBlessing = (item, uuid) => typeof uuid === "string" && uuid.endsWith(`.${BLESSING}`) && isVesselVariant(item);
const sourceOf = item => item.flags?.JujutsuLegacy?.sourceId ?? item.flags?.[SCOPE]?.sourceId
  ?? item._stats?.compendiumSource;

/** Only the original, linked automatic copy. Never match a manual choice by name. */
export function obsoleteVesselGrant(actor, item) {
  const flags = item.flags?.[SCOPE];
  if (!flags?.especializacaoDeOrigem || flags.especializacaoAdquirida) return false;
  const origin = item.flags?.JujutsuLegacy?.advancementOrigin ?? flags.advancementOrigin;
  const [owner, grant] = origin?.split(".") ?? [];
  if (!owner || grant !== "jj2origa00000003") return false;
  const variant = actor.items.get?.(owner) ?? actor.items.find(entry => entry.id === owner);
  return isVesselBlessing(variant, sourceOf(item));
}

/** Remove only the obsolete grant from canonical entries, leaving unrelated advances intact. */
export function vesselCatalogPatch(item) {
  const id = item.pack ? item.id : sourceOf(item)?.split(".").at(-1) ?? item.id ?? item._id;
  if (![VARIANT, "YVNqO37PTLGGdTBZ", "eCDfHA1ISbXGj6aO"].includes(id)) return null;
  const patch = {};
  const text = item.system?.description?.value ?? "";
  const corrected = text.replace(/; e aprende automaticamente (@UUID\[[^\]]+\.jj2a000000000065\]\{[^}]+\}) sem cumprir seus requisitos\./i,
    ". Você pode escolher $1 mesmo que possua Feitiço Inato. Os demais requisitos e o custo da escolha continuam valendo.");
  if (corrected !== text) patch["system.description.value"] = corrected;
  if (id === VARIANT) {
    const grants = item.system?.advancement ?? {};
    for (const grant of grants.values?.() ?? Object.values(grants)) {
      if (grant.type !== "ItemGrant") continue;
      const items = grant.configuration.items;
      const remaining = items.filter(entry => !isVesselBlessing(item, entry.uuid));
      if (remaining.length === items.length) continue;
      const key = `system.advancement.${grant.id ?? grant._id}`;
      if (!remaining.length) patch[key] = _del;
      else patch[`${key}.configuration.items`] = remaining;
    }
  }
  return Object.keys(patch).length ? patch : null;
}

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
      if (optional || isVesselBlessing(variant, uuid)) continue;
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
