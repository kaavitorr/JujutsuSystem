import { withActorWriteLock } from "../../../systems/legacy2-actor-write-lock.mjs";

/** Lock both inventories in a stable order, even when two actors send items in opposite directions. */
export async function transferDroppedItems(sheet, event, sources, behavior, ItemClass, container = null) {
  const direct = container && sheet.item === container;
  const parent = direct ? container.actor : sheet.inventorySource;
  const moving = behavior === "move";
  const actors = new Map();
  for (const actor of [parent, ...(moving ? sources.map(item => item.actor) : [])]) {
    if (actor) actors.set(actor.uuid ?? actor, actor);
  }
  const ordered = [...actors.keys()].sort();
  const run = ordered.reduceRight((next, key) => () => withActorWriteLock(actors.get(key), "inventario", next),
    () => transfer({ sheet, event, sources, moving, ItemClass, container, direct, parent }));
  return (await run()) || [];
}

/** A second drop may refer to a document which the preceding move already deleted. */
function isCurrent(item) {
  return !item.actor?.items || item.actor.items.get(item.id) === item;
}

async function removeSource(source) {
  try {
    const deleted = await source.delete({ deleteContents: true });
    return !!deleted || !source.id || (source.actor?.items && !source.actor.items.has(source.id));
  } catch (error) {
    if (!isCurrent(source)) throw error;
    globalThis.ui?.notifications?.error?.(error.message);
    return false;
  }
}

/** Only undo IDs acknowledged by this attempt. Never recursively delete other contents of a bag. */
async function rollback(ItemClass, documents, context) {
  if (!documents.length) return;
  const ids = documents.map(doc => doc.id);
  const deleted = ItemClass.deleteDocuments
    ? await ItemClass.deleteDocuments(ids, context)
    : await Promise.all(documents.map(doc => doc.delete?.()));
  if (deleted?.filter(Boolean).length !== ids.length) {
    globalThis.ui?.notifications?.error?.("O destino recusou desfazer a transferência. Confira o inventário antes de repetir.");
  }
}

/** Match each generated subtree with its original, including descendants omitted at maximum depth. */
async function collectTree(data, source, children, ids) {
  ids.push(data._id);
  const nested = children.get(data._id) ?? [];
  const contents = Array.from(await source.system.contents ?? []);
  if (nested.length !== contents.length) return false;
  for (const [index, child] of nested.entries()) {
    if (!await collectTree(child, contents[index], children, ids)) return false;
  }
  return true;
}

async function transfer({ sheet, event, sources, moving, ItemClass, container, direct, parent }) {
  if (!direct && sheet.inventorySource !== parent) return [];
  if (container && !isCurrent(container)) return [];
  const originals = new Map();
  const items = await Promise.all(sources.filter(source => !moving || isCurrent(source)).map(async source => {
    const item = parent && source.actor?.system?.isNPC && source.actor !== parent && source.system.asGear
      ? await source.system.asGear() : source;
    originals.set(item, source);
    return item;
  }));
  const roots = [];
  const pending = await ItemClass.createWithContents(items, {
    container,
    // An open container sheet also transforms nested spells into scrolls.
    transformAll: direct ? (item, options) => originals.has(item) ? item
      : sheet._onDropSingleItem(item, { ...options, event }) : undefined,
    transformFirst: async item => {
      const source = originals.get(item);
      const options = { container: container?.id ?? null };
      if (moving) options.onStack = async stack => {
        const quantity = stack.system?.quantity;
        if (await removeSource(source)) return;
        // An individual preDelete hook can reject a move after a successful stack update.
        const before = quantity - Math.max(item.system.quantity, 1);
        if (stack.system.quantity !== quantity || (await stack.update({ "system.quantity": before }))?.system.quantity !== before) {
          globalThis.ui?.notifications?.error?.("A pilha mudou durante a transferência. Confira a quantidade antes de repetir.");
        }
      };
      if (item.pack) options.compendiumUuid = item.uuid;
      const data = item instanceof foundry.abstract.Document ? item.toObject() : item;
      const root = direct ? await sheet._onDropSingleItem(item.type === "spell" ? item : data, { ...options, event })
        : await sheet._onDropSingleItem(event, data, options);
      if (root) roots.push({ root, source });
      return root;
    }
  });
  if (!pending?.length) return [];
  const children = new Map();
  for (const data of pending) {
    const id = data.system?.container;
    if (!children.has(id)) children.set(id, []);
    children.get(id).push(data);
  }
  const plans = [];
  for (const { root, source } of roots) {
    const ids = [];
    if (await collectTree(root, source, children, ids)) plans.push({ source, ids });
    else globalThis.ui?.notifications?.warn?.("A mochila não cabe com todo o conteúdo. A transferência foi cancelada.");
  }
  const valid = new Set(plans.flatMap(plan => plan.ids));
  const batch = pending.filter(data => valid.has(data._id));
  if (!batch.length) return [];
  const context = { parent, pack: container?.pack };
  const dnd5e = {};
  const groups = plans.map(plan => plan.ids).filter(ids => ids.length > 1);
  if (groups.length) dnd5e.transferGroups = groups;
  for (const data of batch) {
    if (direct && container.folder) data.folder = container.folder.id;
    dnd5e.bastionClaim ??= foundry.utils.getProperty(data, "flags.jujutsu-system.bastionClaim");
    foundry.utils.deleteProperty(data, "flags.jujutsu-system.bastionClaim");
  }
  const created = await ItemClass.createDocuments(batch, { ...context, dnd5e, keepId: true });
  if (!created?.length) return [];
  const saved = new Map(created.map(doc => [doc.id, doc]));
  const committed = [];
  for (const { source, ids } of plans) {
    const docs = ids.map(id => saved.get(id)).filter(Boolean);
    if (docs.length !== ids.length || (moving && !await removeSource(source))) {
      await rollback(ItemClass, docs, { ...context });
      continue;
    }
    committed.push(...docs);
  }
  return committed;
}
