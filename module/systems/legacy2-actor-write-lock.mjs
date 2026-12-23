/**
 * Serializa alterações que dependem de uma leitura anterior. O árbitro reserva
 * apenas a vez do cliente. Toda escrita continua com as permissões do autor.
 */
const QUERY = "jujutsu-system.actorWriteLock";
const queues = { arvore: new Map(), cura: new Map(), inventario: new Map(), reversoes: new Map() };
const leases = new Map();
const pendingSync = new WeakMap();
const timeout = 15_000;

async function enqueue(actor, scope, run) {
  const key = actor.uuid || actor;
  const queue = queues[scope];
  const next = (queue.get(key) ?? Promise.resolve()).catch(() => {}).then(run);
  queue.set(key, next);
  try { return await next; }
  finally { if (queue.get(key) === next) queue.delete(key); }
}

const owner = (actor, user) => user?.active && (user.isGM || actor.testUserPermission(user, "OWNER"));
const coordinator = actor => game.users.activeGM ?? game.users.getDesignatedUser(user => owner(actor, user));

// Alterar um Item embutido nem sempre atualiza o horário de modificação do ator.
// Compare os vínculos e os custos com o árbitro antes de usar o saldo local.
function reversalRevision(actor) {
  const spells = [];
  for (const item of actor.items) {
    if (item.type !== "spell") continue;
    const data = item._source ?? item;
    const link = data.flags?.["jujutsu-system"]?.feitico;
    if (link?.slot !== "inata" && link?.parent !== "inata") continue;
    const activities = data.system?.activities ?? {};
    const list = typeof activities.values === "function" ? Array.from(activities.values()) : Object.values(activities);
    spells.push([item.id, link.slot, link.parent, link.requirements, link.reversalLevel,
      list.map(a => a.consumption?.targets?.map(t => [t.target, t.value]))]);
  }
  return JSON.stringify(spells.sort(byId));
}

// Os clientes podem usar idiomas diferentes, mas a ordem do recibo deve ser idêntica.
const byId = ([a], [b]) => a < b ? -1 : a > b ? 1 : 0;

function revisionFor(actor, scope) {
  if (scope === "reversoes") return reversalRevision(actor);
  if (scope !== "inventario") return actor._stats?.modifiedTime;
  const items = Array.from(actor.items?.values() ?? [], item => {
    const data = item._source ?? item;
    return [item.id, data._stats?.modifiedTime, data.system?.container, data.system?.quantity];
  });
  return JSON.stringify(items.sort(byId));
}

// Depois de uma confirmação atrasada, a fila pode andar, mas a versão antiga
// não pode autorizar outra despesa. A atualização da ficha libera a operação.
function needsSync(actor, scope) {
  const pending = pendingSync.get(actor);
  if (!pending?.has(scope)) return false;
  if (pending.get(scope) === revisionFor(actor, scope)) return true;
  pending.delete(scope);
  return false;
}

async function reserve({ uuid, scope, release, revision }, { user }) {
  if (release) {
    const lease = leases.get(release);
    if (!lease || lease.userId !== user.id) return false;
    // A confirmação local pode chegar antes da atualização da ficha no árbitro.
    try {
      const deadline = Date.now() + 1000;
      while (revision != null && leases.has(release) && Date.now() < deadline) {
        const current = revisionFor(lease.actor, lease.scope);
        if (current === revision || (typeof current === "number" && current > revision)) break;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      if (revision != null && revision !== lease.initial && revisionFor(lease.actor, lease.scope) === lease.initial) {
        const pending = pendingSync.get(lease.actor) ?? new Map();
        pending.set(lease.scope, lease.initial);
        pendingSync.set(lease.actor, pending);
      }
    } finally { lease.finish(); }
    return true;
  }
  if (!Object.hasOwn(queues, scope) || typeof uuid !== "string"
    || !/^(?:Scene\.[\w-]+\.Token\.[\w-]+\.)?Actor\.[\w-]+$/.test(uuid)) return false;
  const actor = fromUuidSync(uuid);
  if (!actor || !owner(actor, user) || coordinator(actor)?.id !== game.user.id) return false;
  const deadline = Date.now() + timeout - 500;
  return new Promise((grant, reject) => {
    enqueue(actor, scope, async () => {
      if (Date.now() >= deadline || !owner(actor, user) || coordinator(actor)?.id !== game.user.id
        || needsSync(actor, scope)) {
        grant(false);
        return;
      }
      const token = foundry.utils.randomID(), initial = revisionFor(actor, scope);
      // Uma aba fechada ou uma perda de conexão não pode travar a ficha.
      await new Promise(finish => {
        const timer = setTimeout(finish, 30_000);
        leases.set(token, { actor, scope, initial, userId: user.id, finish: () => { clearTimeout(timer); finish(); } });
        grant({ token, modifiedTime: actor._stats?.modifiedTime, revision: initial });
      });
      leases.delete(token);
    }).catch(reject);
  });
}

globalThis.Hooks?.once?.("init", () => {
  if (globalThis.CONFIG?.queries) CONFIG.queries[QUERY] = reserve;
  Hooks.on?.("userConnected", (user, connected) => {
    if (!connected) for (const lease of leases.values()) if (lease.userId === user.id) lease.finish();
  });
});

function denied() {
  globalThis.ui?.notifications?.warn?.("Não foi possível sincronizar a ficha. Aguarde a atualização e tente novamente.");
  return false;
}

export async function withActorWriteLock(actor, scope, run) {
  if (!actor || !Object.hasOwn(queues, scope) || actor.isOwner === false) return false;
  // Documentos provisórios e rotinas sem sessão não têm outros clientes.
  if (!actor.uuid || !globalThis.game?.users?.getDesignatedUser || !actor.testUserPermission
    || (!game.ready && !globalThis.CONFIG?.queries)) {
    return enqueue(actor, scope, run);
  }
  const arbiter = coordinator(actor);
  if (!arbiter) return denied();
  if (arbiter.id === game.user.id) return enqueue(actor, scope, () => needsSync(actor, scope) ? denied() : run());
  let lease;
  try { lease = await arbiter.query(QUERY, { uuid: actor.uuid, scope }, { timeout }); }
  catch { return denied(); }
  if (!lease?.token) return denied();
  let started = false;
  try {
    if (actor.isOwner === false || arbiter.id !== coordinator(actor)?.id
      || actor._stats?.modifiedTime < lease.modifiedTime
      || lease.revision !== revisionFor(actor, scope)) return denied();
    started = true;
    return await run();
  } finally {
    try {
      const revision = started ? revisionFor(actor, scope) : undefined;
      await arbiter.query(QUERY, { release: lease.token, revision }, { timeout: 3000 });
    }
    catch { /* A reserva expira mesmo se o árbitro desconectar. */ }
  }
}
