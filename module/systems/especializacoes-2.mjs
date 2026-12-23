import Ruleset from "./ruleset.mjs";
import { withActorWriteLock } from "./legacy2-actor-write-lock.mjs";
import { caberNoGrupo, creationCost, creationPayments, creationSpecializationSlots } from "./legacy2-creation-slots.mjs";
import { peculiaritySpecializationGroups } from "./peculiaridades-effects.mjs";
import { INHERENT_FEITICO_SLOT } from "./feitico-inerente.mjs";
import { isVesselName, isVesselVariant, obsoleteVesselGrant } from "./legacy2-origin-grants.mjs";
import { combatSpecializationTreeMetadata } from "./legacy2-combat-specialization-data.mjs";
import { CREATION_CATEGORY, CREATION_PATHS } from "./legacy2-creation-specialization-data.mjs";

/**
 * ── ESPECIALIZAÇÕES 2.0 (Skill Tree) ────────────────────────────────────────
 * Motor de dados da árvore: carrega os feats do compendium
 * "Geral - 2.0" (flags.jujutsu-system.especializacao = { categoria, caminho,
 * requisitos[] }), monta o grafo categoria → caminho → habilidades e avalia
 * requisitos contra o ator.
 *
 * Estado adquirido: flags.jujutsu-system.especializacoes = [nome, ...]
 * Orçamento de escolhas: estilo.espIniciais + 2×⌊nível/2⌋ + Surto de Potencial
 * (+2 no 5º nível, +3 no 10º, +3 no 15º) + concessão do Mestre
 * (system.legacy2.especiaisExtra).
 */

const PACK = "jujutsu-compendium.geral-2-0";

/** Cores por categoria (mesmas das pastas do compendium). */
export const CORES_CATEGORIA = Object.freeze({
  "Feitiço Inato": "#8a4fd0",
  "Técnicas de Barreira": "#4f8ad0",
  "Proezas Físicas": "#c05040",
  "Habilidades de Combate": "#ca704c",
  [CREATION_CATEGORY.name]: CREATION_CATEGORY.color,
  "Habilidades Especiais": "#d0a040",
  "Energia Reversa": "#40b070",
  "Domínio e Anti-Domínio": "#d04080"
});

/** Ordem fixa das categorias no hexágono (sentido horário, topo primeiro). */
export const ORDEM_CATEGORIAS = Object.freeze([
  "Feitiço Inato",
  "Técnicas de Barreira",
  "Proezas Físicas",
  "Habilidades de Combate",
  CREATION_CATEGORY.name,
  "Habilidades Especiais",
  "Energia Reversa",
  "Domínio e Anti-Domínio"
]);

/* ── Cache do grafo (recarregado quando o índice muda) ────────────────────── */

let _cache = null;
let _porNome = null;
const _hooksRegistrados = new WeakSet();

/** Invalida o catálogo somente quando seus documentos mudam. */
export function invalidarGrafo({ catalogo = true } = {}) {
  if (!_cache) return;
  _cache = { ..._cache, grafo: null, pendente: null,
    catalogo: catalogo ? null : _cache.catalogo,
    documentosPendentes: catalogo ? null : _cache.documentosPendentes };
  _porNome = null;
}

function registrarInvalidacao(hooks = globalThis.Hooks) {
  if (!hooks?.on || _hooksRegistrados.has(hooks)) return;
  _hooksRegistrados.add(hooks);
  const pacoteAlterado = pack => {
    if (pack?.collection === PACK) invalidarGrafo();
  };
  const itemAlterado = item => {
    if (item?.pack === PACK || item?.compendium?.collection === PACK) invalidarGrafo();
  };
  for (const event of ["createItem", "updateItem", "deleteItem"]) hooks.on(event, itemAlterado);
  for (const event of ["createCompendium", "updateCompendium", "deleteCompendium"]) hooks.on(event, pacoteAlterado);
  const requisitosAlterados = setting => {
    if (setting?.key === "jujutsu-system.especializacoesReq") invalidarGrafo({ catalogo: false });
  };
  for (const event of ["createSetting", "updateSetting", "deleteSetting"]) hooks.on(event, requisitosAlterados);
}

function contextoGrafo() {
  registrarInvalidacao();
  const world = game, pack = world.packs?.get(PACK);
  if (_cache?.world !== world || _cache?.pack !== pack) {
    _cache = { world, pack, catalogo: null, documentosPendentes: null, grafo: null, pendente: null };
    _porNome = null;
  }
  return _cache;
}

/**
 * Carrega o grafo de especializações do compendium.
 * @returns {Promise<{categorias: object[], porNome: Map}>}
 *   categorias: [{ nome, cor, caminhos: [{ nome, cor, nos: [no] }] }]
 *   no: { nome, categoria, caminho, requisitos[], uuid, img, descricao }
 */
export async function carregarGrafo() {
  return obterGrafo();
}

async function construirGrafo(cache) {
  // O índice do pack não inclui flags — carrega os documentos completos (em cache)
  const docs = cache.catalogo ?? await (cache.documentosPendentes ??= cache.pack?.getDocuments() ?? Promise.resolve([]));
  // Um evento pode invalidar o catálogo enquanto a leitura está em andamento.
  if (_cache !== cache) return obterGrafo();
  cache.catalogo = docs;

  const nos = [];
  for ( const doc of docs ) {
    const esp = combatSpecializationTreeMetadata(doc);
    if ( !esp ) continue;
    nos.push({
      nome: esp.chave ?? doc.name,
      titulo: doc.name,
      categoria: esp.categoria,
      caminho: esp.caminho ?? null,
      caminhosAdicionais: esp.caminhosAdicionais ?? [],
      requisitos: esp.requisitos ?? [],
      uuid: doc.uuid,
      img: doc.img ?? "systems/jujutsu-system/icons/svg/items/feature.svg",
      descricao: doc.system?.description?.value ?? "",
      ordem: esp.ordem
    });
  }
  // Camada de ADM: requisitos efetivos editados pelo GM (world setting)
  const overrides = cache.world.settings?.get("jujutsu-system", "especializacoesReq") ?? {};
  for ( const no of nos ) {
    if ( Array.isArray(overrides[no.nome]) ) no.requisitos = overrides[no.nome];
  }

  _porNome = new Map(nos.map(n => [n.nome, n]));

  // Categorias na ordem do hexágono; "Visão Geral" é nó de categoria, não de caminho
  const categorias = ORDEM_CATEGORIAS
    .filter(nome => nos.some(n => n.categoria === nome))
    .map(nome => ({
      nome,
      cor: CORES_CATEGORIA[nome] ?? "#888888",
      caminhos: []
    }));

  for ( const n of nos ) {
    const cat = categorias.find(c => c.nome === n.categoria);
    if ( !cat ) continue;
    if ( !n.caminho ) continue; // visão geral da categoria — não é nó de caminho
    for (const nome of [n.caminho, ...n.caminhosAdicionais]) {
      let caminho = cat.caminhos.find(c => c.nome === nome);
      if (!caminho) {
        caminho = { nome, cor: cat.cor, nos: [] };
        cat.caminhos.push(caminho);
      }
      caminho.nos.push(n);
    }
  }

  for (const category of categorias) for (const path of category.caminhos) {
    path.nos.sort((left, right) => (left.ordem ?? Infinity) - (right.ordem ?? Infinity));
  }
  const criacao = categorias.find(category => category.nome === CREATION_CATEGORY.name);
  if (criacao) {
    const ordem = new Map(CREATION_PATHS.map((path, index) => [path.name, index]));
    criacao.caminhos.sort((a, b) => (ordem.get(a.nome) ?? Infinity) - (ordem.get(b.nome) ?? Infinity));
  }

  cache.grafo = { categorias, porNome: _porNome };
  return cache.grafo;
}

/** Grafo em cache (carrega na primeira chamada). */
export function obterGrafo() {
  const cache = contextoGrafo();
  if (cache.grafo) return cache.grafo;
  if (cache.pendente) return cache.pendente;
  const task = construirGrafo(cache).finally(() => {
    if (cache.pendente === task) cache.pendente = null;
    if (!cache.catalogo) cache.documentosPendentes = null;
  });
  cache.pendente = task;
  return task;
}

/* ── Estado adquirido ─────────────────────────────────────────────────────── */

const comprasRegistradas = actor => actor?.getFlag?.("jujutsu-system", "especializacoes") ?? [];
const custosRegistrados = actor => actor?.getFlag?.("jujutsu-system", "custosEspecializacoes") ?? [];

/** Pagamentos de fontes inativas saem do orçamento. Os dependentes continuam pagos. */
export function comprasPagas(actor) {
  const nomes = comprasRegistradas(actor);
  const suspensas = new Set();
  // Um despertar automático substitui a compra antiga enquanto estiver em vigor.
  if (nomes.includes("Energia Reversa") && despertarAutomatico(actor)) suspensas.add("Energia Reversa");
  let voto, caminho;
  for (const { nome, custo } of custosRegistrados(actor)) {
    if ((custo === MEDICO.id || custo === BARREIRAS.id)
      && (caminho ??= caminhoEstrategista(actor)?.id ?? "") !== custo) suspensas.add(nome);
    if (custo === "voto-vinculativo" && !(voto ??= temVoto(actor))) suspensas.add(nome);
  }
  return suspensas.size ? nomes.filter(nome => !suspensas.has(nome)) : nomes;
}

/** Antes de abrir a árvore, os itens da ficha já contêm os requisitos do compêndio. */
function grafoDaFicha(actor) {
  const grafo = new Map();
  const overrides = globalThis.game?.settings?.get?.("jujutsu-system", "especializacoesReq");
  for (const item of actor.items ?? []) {
    const no = item.flags?.["jujutsu-system"]?.especializacao;
    if (!no) continue;
    const nome = chaveEspecializacao(item);
    grafo.set(nome, { ...no, nome, requisitos: overrides?.[nome] ?? no.requisitos });
  }
  return grafo;
}

/** Suspender não apaga o recibo e não transforma a compra em uma escolha disponível. */
export function adquiridas(actor, concedidasAtuais = concedidas(actor)) {
  const pagas = comprasPagas(actor);
  const custos = custosRegistrados(actor);
  if (!pagas.length || actor.type !== "character" || !custos.length) return pagas;
  const nomes = comprasRegistradas(actor);
  const todas = [...new Set([...concedidasAtuais, ...nomes])];
  const retiradas = nomes.filter(n => !pagas.includes(n) && !concedidasAtuais.includes(n));
  const grafo = _porNome?.size ? _porNome : grafoDaFicha(actor);
  if (!todas.includes("Energia Reversa") && nomes.some(n => grafo.get(n)?.categoria === "Energia Reversa")) {
    todas.push("Energia Reversa");
    retiradas.push("Energia Reversa");
  }
  if (!retiradas.length && !custos.some(c => MARCOS.includes(c.custo))) return pagas;
  const suspensas = new Set(retiradas);
  while (true) {
    if (suspensas.size) {
      for (const nome of dependentesDe(actor, todas, [...suspensas], grafo)) {
        if (!concedidasAtuais.includes(nome)) suspensas.add(nome);
      }
    }
    const restantes = todas.filter(n => !suspensas.has(n));
    // Reavalie dependências quando algo foi suspenso. Um ciclo antigo sem perda de
    // benefício pode continuar sendo desfeito pelo fluxo de devolução conjunta.
    const falta = verificarMarcos(actor, restantes, custos, grafo, suspensas.size > 0);
    if (!falta) break;
    for (const nome of falta.extras) suspensas.add(nome);
  }
  return suspensas.size ? pagas.filter(nome => !suspensas.has(nome)) : pagas;
}

/** Concessões do Mestre, de origem e despertares gratuitos. */
export function concedidas(actor) {
  const automaticas = Array.from(actor?.items ?? []).filter(item =>
    item.flags?.["jujutsu-system"]?.especializacaoDeOrigem && !obsoleteVesselGrant(actor, item));
  const nomes = new Set([...concessoesDoMestre(actor), ...automaticas.map(chaveEspecializacao)]);
  if (despertarAutomatico(actor)) nomes.add("Energia Reversa");
  return [...nomes];
}

const concessoesDoMestre = actor => actor?.getFlag?.("jujutsu-system", "especializacoesConcedidas") ?? [];
const chaveEspecializacao = item => item.flags?.["jujutsu-system"]?.especializacao?.chave ?? item.name;

const temVoto = actor => peculiaritySpecializationGroups(actor).some(group => group.id === "voto-vinculativo");

/** O avanço atual do Estrategista prevalece sobre a escolha original do criador. */
function caminhoEstrategista(actor) {
  const estilo = documentoEstilo(actor) ?? actor?.itemTypes?.class?.[0];
  const chave = String(estilo?.system?.identifier || estilo?.name || "").trim().toLowerCase();
  if (chave !== "estrategista") return null;
  const caminhos = [MEDICO, BARREIRAS];
  const idEstilo = estilo.id ?? estilo._id;
  const avancos = estilo.system?.advancement;
  let encontrouVinculo = false;
  for (const item of actor.items ?? []) {
    if (!["feat", "subclass"].includes(item.type)) continue;
    const caminho = caminhos.find(c => (item.system?.identifier ?? item.identifier) === c.identificador || item.name === c.nome);
    if (!caminho) continue;
    const origem = item.flags?.["jujutsu-system"]?.advancementOrigin ?? item.flags?.JujutsuLegacy?.advancementOrigin;
    if (!idEstilo || typeof origem !== "string") continue;
    const [id, avancoId] = origem.split(".");
    if (id !== idEstilo || !avancoId) continue;
    encontrouVinculo = true;
    const avanco = avancos?.get?.(avancoId) ?? avancos?.[avancoId];
    if (avancos && !avanco) continue;
    const adicionados = avanco?.value?.added;
    if (!adicionados) return caminho;
    // ItemGrant registra o ID diretamente, ItemChoice organiza os IDs por nível.
    const itemId = item.id ?? item._id;
    if (itemId && (Object.hasOwn(adicionados, itemId) || Object.values(adicionados).some(nivel =>
      nivel && typeof nivel === "object" && Object.hasOwn(nivel, itemId)))) return caminho;
  }
  const escolhas = Array.from(avancos?.values?.() ?? Object.values(avancos ?? {}));
  if (encontrouVinculo || escolhas.some(a => a.type === "ItemChoice" && a.classRestriction !== "secondary"
    && Number(a.configuration?.choices?.[1]?.count) === 1)) return null;
  // A prévia e as fichas antigas sem o avanço nativo usam o registro do criador.
  const inicial = actor?.getFlag?.("jujutsu-system", "caminhoEstilo");
  return inicial?.vinculadoAoAvanco ? null : caminhos.find(c => c.id === inicial?.id) ?? null;
}

export function medicoDeCampo(actor) {
  return caminhoEstrategista(actor) === MEDICO;
}

const estiloRestringido = actor => Ruleset.isRestringido(actor) || !!restricaoDoEstilo(documentoEstilo(actor));

function despertarAutomatico(actor) {
  if (actor?.type !== "character" || estiloRestringido(actor)) return false;
  // O item da ficha é uma cópia para consulta. Uma importação avulsa não autoriza o despertar.
  return Ruleset.nivel(actor) >= 12 || actor.system?.manipulation?.abilities?.energiaReversa?.unlocked === true
    || medicoDeCampo(actor)
    || temVoto(actor);
}

export function reversaDespertada(actor) {
  if (actor?.type === "npc") return true;
  return !estiloRestringido(actor) && tem(actor, "Energia Reversa");
}

/** O Narrador libera a raiz gratuitamente, inclusive quando o personagem está sem escolhas. */
export function podeDespertarReversa(actor) {
  return !!game.user?.isGM && !!actor?.isOwner && actor.type === "character" && Ruleset.isV2()
    && !estiloRestringido(actor) && !tem(actor, "Energia Reversa");
}

/** Todas as especializações que o ator possui (normais + concedidas). */
export function possuidas(actor) {
  const gratuitas = concedidas(actor);
  return [...new Set([...gratuitas, ...adquiridas(actor, gratuitas)])];
}

/** O ator possui a especialização? */
export function tem(actor, nome) {
  return possuidas(actor).includes(nome);
}

// O custo fica vinculado à compra. Conceder uma habilidade depois não muda o que já foi pago.
async function salvarEscolhas(actor, chave, nomes, custos, extras = {}, item = null) {
  const flags = { custosEspecializacoes: custos, [chave]: nomes, ...extras };
  // O histórico fica intacto inclusive ao comprar ou devolver outra habilidade durante a suspensão.
  const ativas = new Set(adquiridas(actor));
  const anteriores = comprasRegistradas(actor);
  const suspensas = anteriores.filter(n => !ativas.has(n));
  if (suspensas.length) {
    const compras = flags.especializacoes ?? anteriores;
    const ordem = [...new Set([...anteriores.filter(n => !ativas.has(n) || compras.includes(n)), ...compras])];
    if (flags.especializacoes) flags.especializacoes = ordem;
    const pagamentos = new Map([...custosRegistrados(actor), ...custos].map(c => [c.nome, c]));
    flags.custosEspecializacoes = ordem.map(n => pagamentos.get(n)).filter(Boolean);
  }
  const patch = Object.fromEntries(Object.entries(flags).map(([key, value]) => [`flags.jujutsu-system.${key}`, value]));
  if (item && actor.performBulkUpdate) {
    // Um único pedido ao Foundry para a concessão e sua cópia na ficha, inclusive para tokens.
    await actor.performBulkUpdate({ actor: patch, create: [item] }, { createOptions: opcoesDeCriacao(item) });
  } else if (actor.update) {
    if (await actor.update(patch) === false) return false;
  } else {
    for (const [key, value] of Object.entries(flags)) await actor.setFlag("jujutsu-system", key, value);
  }
  return ["especializacoes", "especializacoesConcedidas"].every(key => {
    if (!flags[key]) return true;
    const salvo = actor.getFlag("jujutsu-system", key);
    return Array.isArray(salvo) && salvo.length === flags[key].length && flags[key].every((n, i) => salvo[i] === n);
  });
}

// Reavalie o saldo após a gravação anterior, inclusive ao confirmar dois diálogos abertos.
const enfileirar = (actor, tarefa) => withActorWriteLock(actor, "arvore", tarefa);

export async function aprender(actor, nome, custoEscolhido) {
  if (!_porNome) await obterGrafo();
  const no = _porNome?.get(nome);
  if (!no) return false;
  // Fixe o gasto antes de entrar na fila, inclusive para chamadas sem diálogo.
  const custo = custoEscolhido ?? slotRestritoPara(actor, no)?.id ?? "normal";
  return enfileirar(actor, () => comprar(actor, nome, custo));
}

async function comprar(actor, nome, custoEscolhido) {
  if (!_porNome) await obterGrafo();
  if (actor.isOwner === false || nome === "Energia Reversa" || tem(actor, nome)) return false;
  const no = _porNome?.get(nome);
  if (!no) return false;
  const item = itemPresente(actor, nome) ? null : await prepararItemEspecializacao(actor, no);
  // Outra sessão pode ter revogado o despertar ou usado a última escolha durante a consulta.
  if (actor.isOwner === false || tem(actor, nome) || comprasRegistradas(actor).includes(nome)
    || no !== _porNome?.get(nome)) return false;
  const lista = adquiridas(actor);
  if (habilidadeReversa(no) && !reversaDespertada(actor)) return false;
  const { grupos, custos } = distribuirEscolhas(actor);
  // Revalida o saldo após a confirmação. Nunca substitua uma extra esgotada por uma normal.
  if (custoEscolhido === "forcada") {
    if (!game.user?.isGM || opcoesDeCompra(actor, no, grupos).length) return false;
  } else if (!opcoesDeCompra(actor, no, grupos).some(o => o.id === custoEscolhido)) return false;
  if (!game.user?.isGM && avaliarNo(actor, no).estado !== "disponivel") return false;
  custos.push({ nome, custo: custoEscolhido === "forcada" ? "normal" : custoEscolhido });
  return registrarEspecializacao(actor, "especializacoes", lista, nome, custos, item);
}

/**
 * Revalida a devolução após a confirmação, antes de remover qualquer habilidade da ficha.
 * @param {Actor} actor
 * @param {string} nome
 * @param {string[]} [confirmadas] Conjunto exato exibido no diálogo.
 * @returns {Promise<boolean>}
 */
export function esquecer(actor, nome, confirmadas = [nome]) {
  return enfileirar(actor, () => devolver(actor, nome, confirmadas));
}

async function devolver(actor, nome, confirmadas, concessao = false) {
  if (actor.isOwner === false) return false;
  if (!_porNome) await obterGrafo();
  const { nomes, concessoes = [] } = planejarDevolucao(actor, nome, concessao);
  if (!nomes || nomes.length !== confirmadas.length || nomes.some((n, i) => n !== confirmadas[i])) return false;
  if (actor.isOwner === false || (concessoes.length && !podeConceder(actor))) return false;
  const compras = nomes.filter(n => !concessoes.includes(n));
  const custos = distribuirEscolhas(actor).custos.filter(entry => !compras.includes(entry.nome));
  const extras = {};
  if (concessoes.length) {
    extras.especializacoesConcedidas = concessoesDoMestre(actor).filter(n => !concessoes.includes(n));
    if (concessoes.some(n => dominioDespertado(actor, n))) {
      extras.dominiosDespertados = dominiosDespertados(actor).filter(n => !concessoes.includes(n));
    }
  }
  const salvo = compras.length
    ? await salvarEscolhas(actor, "especializacoes", adquiridas(actor).filter(n => !compras.includes(n)), custos, extras)
    : await salvarEscolhas(actor, "especializacoesConcedidas", extras.especializacoesConcedidas, custos, extras);
  if (!salvo) return false;
  for (const n of nomes) if (!tem(actor, n)) await removerItemEspecializacao(actor, n);
  return true;
}

/** Apenas a evolução conquistada por rolagem dispensa o nível na aba Feitiço. */
const dominiosDespertados = actor => actor?.getFlag?.("jujutsu-system", "dominiosDespertados") ?? [];
export function dominioDespertado(actor, nome) {
  return dominiosDespertados(actor).includes(nome) && concessoesDoMestre(actor).includes(nome);
}

const podeConceder = actor => !!game.user?.isGM && !!actor?.isOwner && Ruleset.isV2();

/** Uma concessão manual nunca pode simular uma evolução por rolagem. */
export function conceder(actor, nome) {
  if (!podeConceder(actor)) return Promise.resolve(false);
  return enfileirar(actor, () => concederUma(actor, nome, () => podeConceder(actor)));
}

async function concederUma(actor, nome, autorizado, evolucaoDominio) {
  if (!_porNome) await obterGrafo();
  const permitido = () => autorizado() && !comprasRegistradas(actor).includes(nome)
    && (nome === "Energia Reversa" ? podeDespertarReversa(actor) : !tem(actor, nome));
  if (!permitido()) return false;
  const no = _porNome?.get(nome);
  const item = itemPresente(actor, nome) ? null : await prepararItemEspecializacao(actor, no);
  if (!permitido() || no !== _porNome?.get(nome)) return false;
  const lista = concessoesDoMestre(actor);
  const extras = evolucaoDominio ? {
    [evolucaoDominio.flag]: evolucaoDominio.value,
    dominiosDespertados: [...new Set([...dominiosDespertados(actor), nome])]
  } : {};
  return registrarEspecializacao(actor, "especializacoesConcedidas", lista, nome, distribuirEscolhas(actor).custos, item, extras);
}

/** O jogador só recebe a concessão gratuita para a etapa e os dados definidos pelas regras. */
export async function rolarEvolucaoDominio(actor, stage, combat) {
  const { domainAttempt } = await import("./legacy2-domain.mjs");
  const tentativa = domainAttempt(actor, stage);
  if (!tentativa || game.combat !== combat || !_porNome?.get(tentativa.target)?.uuid) return;
  const { target, count, flag, value } = tentativa;
  const valida = () => game.combat === combat && domainAttempt(actor, stage)?.value === value;
  const messageMode = game.settings.get("core", "messageMode");
  // Não bloqueie a edição da árvore enquanto aguarda a rolagem interativa.
  const roll = await new Roll(`${count}d20`).evaluate({ allowInteractive: messageMode !== "blind" });
  const faces = roll.dice.flatMap(die => die.results.filter(r => r.active !== false).map(r => r.result));
  const sucesso = faces.length === count && faces.every(face => face === 20);
  try {
    const salvo = await enfileirar(actor, async () => {
      if (!valida()) return false;
      if (sucesso) return concederUma(actor, target, valida, tentativa);
      await actor.setFlag("jujutsu-system", flag, value);
      return actor.getFlag("jujutsu-system", flag) === value;
    });
    return { roll, messageMode, sucesso, salvo };
  } catch (erro) {
    // A rolagem ainda deve aparecer no chat se a gravação falhar.
    return { roll, messageMode, sucesso, salvo: false, erro };
  }
}

/** Retira uma concessão do Mestre (e o feat espelhado na ficha). */
export function revogarConcessao(actor, nome, confirmadas = [nome]) {
  if (!podeConceder(actor)) return Promise.resolve(false);
  return enfileirar(actor, () => devolver(actor, nome, confirmadas, true));
}

const itemDaArvore = item => !!(item.flags?.["jujutsu-system"]?.especializacaoAdquirida
  || item.getFlag?.("jujutsu-system", "especializacaoAdquirida"));
const itemPresente = (actor, nome) => actor.items.some(i => chaveEspecializacao(i) === nome
  && (itemDaArvore(i) || (i.type === "feat" && i.flags?.["jujutsu-system"]?.especializacao)));
const opcoesDeCriacao = dados => ({ keepId: !!dados._id, jjDespertarReversa: chaveEspecializacao(dados) === "Energia Reversa" });

async function prepararItemEspecializacao(actor, no) {
  if (!no?.uuid) return null;
  const doc = await fromUuid(no.uuid);
  if (!doc) return null;
  const dados = doc.toObject();
  // A mesma especialização tem o mesmo ID no ator, inclusive em duas sessões simultâneas.
  if (dados._id && actor.items.get?.(dados._id)) delete dados._id;
  const flags = (dados.flags ??= {})["jujutsu-system"] ??= {};
  flags.especializacao ??= no;
  flags.especializacaoAdquirida = true;
  flags.featureSection = "jj-combat";
  return dados;
}

async function registrarEspecializacao(actor, chave, anteriores, nome, custos, item, extras = {}) {
  const nova = !itemPresente(actor, nome);
  // Não grave uma compra se o item desapareceu do compêndio enquanto a árvore estava aberta.
  if (nova && !item && (_porNome?.get(nome)?.uuid || actor.performBulkUpdate)) return false;
  const criar = nova ? item : null;
  const nomes = [...anteriores, nome];
  const anterioresExtras = Object.fromEntries(Object.keys(extras).map(key =>
    [key, actor.getFlag("jujutsu-system", key) ?? (key === "dominiosDespertados" ? [] : null)]));
  const salvo = await salvarEscolhas(actor, chave, nomes, custos, extras, criar);
  if (!salvo) return false;
  if (!criar) return true;
  if (!actor.performBulkUpdate) await Item.implementation.create(criar, { parent: actor, ...opcoesDeCriacao(criar) });
  if (itemPresente(actor, nome)) return true;
  // O Foundry pode recusar só a criação do item no lote. Não deixe uma escolha paga sem sua habilidade.
  await salvarEscolhas(actor, chave, anteriores, custos.filter(c => c.nome !== nome), anterioresExtras);
  return false;
}

/** Remove da ficha o feat concedido pela árvore para a especialização. */
async function removerItemEspecializacao(actor, nome) {
  const itens = actor.items.filter(i =>
    chaveEspecializacao(i) === nome && itemDaArvore(i));
  if ( itens.length ) await actor.deleteEmbeddedDocuments("Item", itens.map(i => i.id));
}

/**
 * Concilia itens ↔ estado da árvore: cria o feat de especializações
 * adquiridas sem item (ex.: aprendidas antes desta sincronização) e
 * preserva cópias sem registro para revisão. Somente a devolução explícita
 * remove compras, pois o registro pode estar desatualizado ou suspenso.
 */
export function sincronizarEspecializacoes(actor, grafo) {
  if (!actor || !grafo?.porNome || actor.isOwner === false) return;
  return enfileirar(actor, () => conciliar(actor, grafo));
}

async function conciliar(actor, grafo) {
  const compras = comprasRegistradas(actor);
  const registro = actor.getFlag?.("jujutsu-system", "custosEspecializacoes");
  if (actor.type === "character" && (actor.update || actor.setFlag)) {
    const salvo = actor.getFlag("jujutsu-system", "caminhoEstilo");
    const atual = caminhoEstrategista(actor);
    const extras = {};
    if (atual && salvo?.id !== atual.id) {
      const anterior = [MEDICO, BARREIRAS].find(c => c.id === salvo?.id);
      const outros = Math.max(0, (salvo?.slotsExtras ?? 0) - (anterior?.quantidade ?? 0));
      extras.caminhoEstilo = { ...salvo, id: atual.id, label: atual.nome, estilo: "Estrategista",
        slotsExtras: outros + atual.quantidade, vinculadoAoAvanco: true };
    }
    const criacao = actor.getFlag("jujutsu-system", "creation2");
    const iniciais = pagamentosIniciais(actor, grafo.porNome);
    if (iniciais && !criacao.specializationPayments) extras.creation2 = { ...criacao, specializationPayments: true };
    const incompleto = compras.length && compras.every(nome => grafo.porNome.has(nome))
      && (!registro || compras.some(nome => !registro.some(c => c.nome === nome)));
    if (incompleto || Object.keys(extras).length) {
      await salvarEscolhas(actor, "especializacoes", compras, distribuirEscolhas(actor).custos, extras);
    }
  }
  const lista = possuidas(actor);
  const vistos = new Set(), remover = [];
  for (const item of actor.items) {
    const nome = chaveEspecializacao(item);
    const obsoleto = obsoleteVesselGrant(actor, item);
    if (!itemDaArvore(item) && !obsoleto) continue;
    if ((!lista.includes(nome) && obsoleto)
      || (nome === "Energia Reversa" && lista.includes(nome) && vistos.has(nome) && itemDaArvore(item))) {
      remover.push(item.id);
    }
    vistos.add(nome);
  }
  if (remover.length) await actor.deleteEmbeddedDocuments("Item", remover);
  for (const nome of lista) {
    if (itemPresente(actor, nome)) continue;
    const dados = await prepararItemEspecializacao(actor, grafo.porNome.get(nome));
    if (dados && tem(actor, nome) && !itemPresente(actor, nome)) {
      await Item.implementation.create(dados, { parent: actor, ...opcoesDeCriacao(dados) });
    }
  }
}

/* ── Orçamento de escolhas ───────────────────────────────────────────────── */

/**
 * Total de escolhas de especialização do ator:
 * Estilo (grátis iniciais) + 2 por nível par + Surto de Potencial
 * (+2 no 5º, +3 no 10º, +3 no 15º) + concessão do Mestre + slots do
 * caminho do Estilo na criação (Médico de Campo +1, Mestre de Barreiras +3).
 */
function escolhasOrdinarias(actor) {
  const estilo = Ruleset.estilo(actor) ?? {};
  const nivel = Ruleset.nivel(actor);
  const iniciais = Number(estilo.espIniciais ?? 0);
  const porNivel = 2 * Math.floor(nivel / 2);
  const surto = (nivel >= 5 ? 2 : 0) + (nivel >= 10 ? 3 : 0) + (nivel >= 15 ? 3 : 0);
  const extra = Number(actor?.system?.legacy2?.especiaisExtra ?? 0);
  const caminho = slotsDoCaminho(actor);
  return iniciais + porNivel + surto + extra + caminho;
}

export function escolhasTotais(actor, grupos = escolhasRestritas(actor)) {
  return escolhasOrdinarias(actor) + extrasDeCaminho(grupos)
    + grupos.reduce((total, grupo) => total + (grupo.progressao ? grupo.quantidade : 0), 0);
}

/** Escolhas ainda disponíveis. */
export function escolhasDisponiveis(actor, groups = escolhasRestritas(actor)) {
  const reserved = groups.filter(group => !group.progressao).reduce((sum, group) => sum + group.disponiveis, 0);
  const gratuitos = groups.filter(group => group.progressao).reduce((sum, group) => sum + group.usados, 0);
  return Math.max(0, escolhasOrdinarias(actor) + extrasDeCaminho(groups) - comprasPagas(actor).length + gratuitos - reserved);
}

/* ── Slots restritos de caminho (Mestre de Barreiras / Médico de Campo) ─────
 * Feats de caminho concedem escolhas que SÓ podem ser gastas na categoria/
 * habilidade deles. Contagem dinâmica: cada habilidade já adquirida que casa
 * com o grupo consome um slot — sem dupla contagem com a criação (as escolhas
 * feitas lá já estão em adquiridas). */
const MEDICO = { id: "medico-campo", identificador: "medico-de-campo", nome: "Médico de Campo",
  rotulo: "Energia Reversa", quantidade: 1, casa: no => habilidadeReversa(no) };
const BARREIRAS = { id: "mestre-barreiras", identificador: "mestre-de-barreiras", nome: "Mestre de Barreiras",
  rotulo: "Técnicas de Barreira", quantidade: 3, casa: no => no.categoria === "Técnicas de Barreira" };
const SENTINELA = { id: "forma-dominada", rotulo: "Domínio Simples", quantidade: 1,
  casa: no => no.nome === "Domínio Simples" };

function slotsDoCaminho(actor) {
  if (actor?.getFlag?.("jujutsu-system", "creation2")?.completed) return 0;
  const caminho = actor?.getFlag?.("jujutsu-system", "caminhoEstilo");
  const anterior = [MEDICO, BARREIRAS].find(c => c.id === caminho?.id);
  return Math.max(0, Number(caminho?.slotsExtras ?? 0) - (anterior?.quantidade ?? 0));
}

const origemAtual = actor => actor.itemTypes?.race?.[0] ?? Array.from(actor.items ?? []).find(i => i.type === "race");

/** Só reconstrua o recibo inicial quando a distribuição original inteira for reconhecida. */
function pagamentosIniciais(actor, grafo) {
  const inicial = actor.getFlag?.("jujutsu-system", "creation2");
  if (!inicial?.completed || !inicial.specializations?.length || !grafo?.size) return null;
  if (inicial.specializationPayments && custosRegistrados(actor).length) return null;
  const slots = creationSpecializationSlots(documentoEstilo(actor), inicial.caminho, origemAtual(actor));
  if (inicial.specializations.length !== slots.total) return null;
  return creationPayments(slots.grupos, inicial.specializations, grafo);
}

function gruposIniciais(actor, estilo) {
  if (!actor.getFlag?.("jujutsu-system", "creation2")?.completed) return [];
  const { grupos } = creationSpecializationSlots(estilo, null, origemAtual(actor));
  return grupos.filter(g => g.quantidade && creationCost(g) !== "normal")
    .map(g => ({ ...g, id: creationCost(g), adicionais: g.id === "base" ? 0 : g.quantidade, casa: no => caberNoGrupo(g, no) }));
}

const PRIMEIRAS_ANTI_DOMINIO = new Set(["Domínio Simples", "Cesta Oca de Vime", "Emoção da Flor Caída"]);
const INTERVALO_ESCOLHAS = 6;
const MARCOS = ["progressao-reversa", "progressao-dominio"];
const habilidadeReversa = no => no.categoria === "Energia Reversa" && no.nome !== "Energia Reversa";
const habilidadeExpansao = no => no.caminho === "Técnicas de Expansão de Domínio";

export function progressoDeEscolhas(actor, no, aprendidas = possuidas(actor)) {
  if (!no || actor?.type !== "character" || estiloRestringido(actor)) return null;
  const reversa = no.categoria === "Energia Reversa";
  if (!reversa && !habilidadeExpansao(no)) return null;
  return {
    requerDespertar: reversa && !aprendidas.includes("Energia Reversa"),
    atual: aprendidas.length,
    proxima: (Math.floor(aprendidas.length / INTERVALO_ESCOLHAS) + 1) * INTERVALO_ESCOLHAS,
    intervalo: INTERVALO_ESCOLHAS
  };
}

function slotsDeProgressao(actor, aprendidas = possuidas(actor)) {
  if (actor?.type !== "character" || estiloRestringido(actor)) return [];
  const escolhas = Math.floor(aprendidas.length / INTERVALO_ESCOLHAS);
  const opcoes = [
    { id: "progressao-reversa", rotulo: "Energia Reversa", intervalo: INTERVALO_ESCOLHAS,
      quantidade: aprendidas.includes("Energia Reversa") ? escolhas : 0, casa: habilidadeReversa },
    { id: "progressao-dominio", rotulo: "Expansão de Domínio", intervalo: INTERVALO_ESCOLHAS,
      quantidade: escolhas, casa: habilidadeExpansao },
    { id: "progressao-anti-dominio", rotulo: "Técnicas Anti-Domínio", quantidade: Ruleset.nivel(actor) >= 6 ? 1 : 0,
      casa: no => PRIMEIRAS_ANTI_DOMINIO.has(no.nome) && no.caminho === "Técnicas Anti-Domínio" }
  ];
  return opcoes.filter(grupo => grupo.quantidade).map(grupo => ({ ...grupo, progressao: true }));
}

/** A ficha antiga só registra os nomes. Conserve os benefícios já usados, sem criar saldo transferível. */
function distribuirEscolhas(actor) {
  const todas = possuidas(actor);
  const registro = actor.getFlag?.("jujutsu-system", "custosEspecializacoes");
  const anteriores = new Map((registro ?? []).map(entry => [entry.nome, entry.custo]));
  for (const { nome, custo } of pagamentosIniciais(actor, _porNome) ?? []) {
    if (!anteriores.has(nome) || anteriores.get(nome) === "normal") anteriores.set(nome, custo);
  }
  const estilo = documentoEstilo(actor);
  const sentinela = estilo?.system?.identifier === "sentinela" || estilo?.name === "Sentinela";
  const definitions = gruposIniciais(actor, estilo);
  const caminho = caminhoEstrategista(actor);
  if (caminho) definitions.push({ ...caminho, adicionais: caminho.quantidade });
  if (sentinela && !definitions.some(g => g.id === SENTINELA.id)) {
    definitions.push({ ...SENTINELA, adicionais: Math.max(0, SENTINELA.quantidade - slotsDoCaminho(actor)) });
  }
  definitions.push(...slotsDeProgressao(actor, todas), ...peculiaritySpecializationGroups(actor));
  const aprendidas = [...new Set(comprasPagas(actor))];
  const grupos = definitions.map(def => ({ ...def, id: def.id ?? def.identificador, usados: 0, disponiveis: def.quantidade }));
  const custos = [];
  const antigas = !registro && actor.type === "character" && !restricaoDoEstilo(estilo);
  // Os intervalos antigos só servem para identificar compras já cobertas na ficha anterior.
  const limites = antigas ? { "progressao-reversa": todas.includes("Energia Reversa") ? Math.floor(todas.length / 4) : 0,
    "progressao-dominio": Math.floor(todas.length / 5) } : {};
  const concedidasSemCompra = todas.length - aprendidas.length;
  let preservadas = 0;
  for (const [indice, nome] of aprendidas.entries()) {
    const no = _porNome?.get(nome) ?? { nome };
    const salvo = anteriores.get(nome);
    const antes = concedidasSemCompra + indice;
    const caminho = habilidadeReversa(no) ? "progressao-reversa" : habilidadeExpansao(no) ? "progressao-dominio" : null;
    // A cobertura antiga fica vinculada àquela habilidade e não gera crédito ao desfazê-la.
    const legado = salvo === "legado" || (!salvo && limites[caminho] > 0);
    if (legado && antigas) limites[caminho]--;
    const grupo = grupos.find(g => {
      if (salvo) return g.id === salvo;
      if (legado) return g.id === caminho && g.disponiveis > 0;
      return g.disponiveis > 0 && g.casa(no) && (!g.intervalo || antes >= (g.usados + 1) * g.intervalo);
    });
    const custo = salvo ?? grupo?.id ?? (legado ? "legado" : "normal");
    // Uma extra antiga sem grupo ativo continua paga, sem abrir crédito ou consumir uma normal.
    if (custo === "legado" || (!grupo && /^progressao-(reversa|dominio|anti-dominio)$/.test(custo))) preservadas++;
    custos.push({ nome, custo });
    if (grupo) { grupo.usados++; grupo.disponiveis = Math.max(0, grupo.disponiveis - 1); }
  }
  if (preservadas) grupos.push({ id: "legado", progressao: true, quantidade: preservadas,
    usados: preservadas, disponiveis: 0, casa: () => false });
  const gratuitos = grupos.filter(group => group.progressao).reduce((sum, group) => sum + group.usados, 0);
  let remaining = Math.max(0, escolhasOrdinarias(actor) + extrasDeCaminho(grupos) - aprendidas.length + gratuitos);
  for (const group of grupos.filter(group => !group.progressao)) {
    group.disponiveis = Math.min(group.disponiveis, remaining);
    remaining -= group.disponiveis;
  }
  return { grupos, custos };
}

const extrasDeCaminho = grupos => grupos.reduce((soma, g) => soma + (g.adicionais ?? 0), 0);
export function escolhasRestritas(actor) {
  return distribuirEscolhas(actor).grupos;
}

/** Slot restrito livre que pode pagar este nó (ou null). */
export function slotRestritoPara(actor, no, grupos = escolhasRestritas(actor)) {
  return grupos.find(grupo => grupo.disponiveis > 0 && grupo.casa(no)) ?? null;
}

/** Somente saldos que podem pagar esta técnica, sem expor extras de outros caminhos. */
export function opcoesDeCompraReversa(actor, no, grupos = escolhasRestritas(actor)) {
  if (!no || !habilidadeReversa(no) || !reversaDespertada(actor)) return [];
  return opcoesDeCompra(actor, no, grupos);
}

export function opcoesDeCompra(actor, no, grupos = escolhasRestritas(actor)) {
  const opcoes = grupos.filter(g => g.disponiveis > 0 && g.casa(no)).map(g => ({
    id: g.id, rotulo: g.progressao ? "extra" : g.id === "medico-campo" ? "de Médico de Campo"
      : g.id === "voto-vinculativo" ? "de Voto Vinculativo" : `de ${g.rotulo}`, disponiveis: g.disponiveis
  }));
  const normais = escolhasDisponiveis(actor, grupos);
  if (normais) opcoes.push({ id: "normal", rotulo: "normal", disponiveis: normais });
  return opcoes;
}

/* ── Motor de requisitos ─────────────────────────────────────────────────── */

const RX_CONTAGEM = /^(?:todas as outras\s+)?(\d+)\s*[Hh]abilidades?\s*(?:de\s+especializa[çc][ãa]o\s+)?(?:do|da|de)\s+(.+)$/i;
const RX_NIVEL = /^(?:\d+)º?\s*n[íi]vel(?:\s+(?:de\s+personagem))?(?:\s*ou\s*superior)?$/i;
const RX_ATRIBUTO = /^(\d+)\s*[Pp]ontos?\s*de\s+([A-ZÀ-Ú][a-zà-ú]+)$/;

const NIVEL_PAR_TEXTO = { "4": 4, "3": 3, "2": 2, "1": 1 };

/** Nome do atributo em pt → chave (Força→str, Presença→cha…). */
const MAPA_ATRIBUTOS = {
  "forca": "str", "força": "str", "agilidade": "dex", "constituicao": "con",
  "constituição": "con", "intelecto": "int", "sabedoria": "wis", "presenca": "cha", "presença": "cha"
};

const ESTILOS_CONHECIDOS = ["Restringido", "Lutador", "Sentinela", "Especialista", "Estrategista"];

const NOMES_REQUISITOS = new Map([
  ["Impulso Físico", "Impulso Físico (Defensivo)"],
  ["Domínio Completo", "Expansão de Domínio"],
  ["Domínio Incompleto ou Superior", "Domínio Incompleto ou Expansão de Domínio"]
]);

export function normalizarRequisito(texto) {
  const nome = String(texto).replaceAll(">", "").replaceAll("<", "").trim();
  return NOMES_REQUISITOS.get(nome) ?? nome;
}

function possuiFeiticoInato(actor) {
  if (actor?.itemTypes?.race?.some(item => item.system?.identifier === "feitico-inato" || item.name === "Feitiço Inato")) return true;
  if (actor?.getFlag?.("jujutsu-system", "feiticoName")?.trim()) return true;
  return Array.from(actor?.items ?? []).some(item => {
    if (item.type !== "spell") return false;
    const feitico = item.flags?.["jujutsu-system"]?.feitico;
    return [feitico?.slot, feitico?.parent].some(slot => [INHERENT_FEITICO_SLOT.id, "m1", "m2", "m3"].includes(slot));
  });
}

/* ── Restrições de Estilo sobre a árvore ─────────────────────────────────────
 * Restringido: sem Feitiço Inato, Técnicas de Barreira, Domínio e
 * Anti-Domínio nem Energia Reversa; em Proezas Físicas só Corpo de Guerreiro
 * (sem Punho Divergente nem Canalização de Energia); em Habilidades
 * Especiais só Existência Aprimorada (Ofensivo/Defensivo) — sem Novo Estilo
 * das Sombras nem Ressonância da Alma. Vale na skill tree E no creation. */
export const RESTRICOES_ESTILO = Object.freeze({
  restringido: Object.freeze({
    categoriasBloqueadas: ["Feitiço Inato", "Técnicas de Barreira", "Domínio e Anti-Domínio", "Energia Reversa"],
    caminhosBloqueados: Object.freeze({
      "Proezas Físicas": ["Punho Divergente", "Canalização de Energia"],
      "Habilidades Especiais": ["Novo Estilo das Sombras", "Ressonância da Alma"]
    })
  })
});

/** O documento de classe do estilo do ator (não só as flags legacy2). */
export function documentoEstilo(actor) {
  return actor?.itemTypes?.class?.find(c => !!c.getFlag?.("jujutsu-system", "legacy2")) ?? null;
}

/** Restrições que o estilo do documento impõe à árvore (null se nenhuma). */
export function restricaoDoEstilo(estilo) {
  const chave = String(estilo?.system?.identifier ?? estilo?.name ?? "").toLowerCase().trim();
  return RESTRICOES_ESTILO[chave] ?? null;
}

/** Motivo pelo qual o estilo não permite o nó — ou null se permitido. */
export function bloqueioDeEstilo(estilo, no) {
  const restricao = restricaoDoEstilo(estilo);
  if ( !restricao || !no?.caminho ) return null;
  if ( restricao.categoriasBloqueadas.includes(no.categoria) )
    return `O Restringido não pode aprender habilidades de ${no.categoria}.`;
  const caminhos = restricao.caminhosBloqueados[no.categoria];
  if ( caminhos?.includes(no.caminho) )
    return `O Restringido não pode aprender o caminho ${no.caminho}.`;
  return null;
}

/**
 * Avalia UM requisito textual contra o ator.
 * @returns {{ok: boolean, texto: string, tipo: string}} tipo: nó|contagem|nivel|atributo|estilo|contextual|info
 */
function avaliarRequisito(actor, requisito, nomeNo, aprendidas = possuidas(actor), grafo = _porNome) {
  const req = normalizarRequisito(requisito);

  // (a) nome de outro nó do grafo (com ou sem >< na fonte original)
  if ( grafo?.has(req) ) {
    return { ok: aprendidas.includes(req), texto: req, tipo: "no" };
  }
  // Ferramenta Amaldiçoada é uma condição de uso, validada pelo Mestre.
  // O inventário 2.0 não distingue arma comum de ferramenta amaldiçoada;
  // permitir escolher a especialização sem presumir que qualquer arma satisfaz o requisito.
  if ( /^ferramenta amaldiçoada$/i.test(req) ) {
    return { ok: true, texto: req, tipo: "contextual" };
  }
  const vedado = /^não possuir (.+)$/i.exec(req)?.[1];
  if (vedado?.toLocaleLowerCase() === "feitiço inato") {
    const dispensado = /^abençoados? pelas faíscas negras$/i.test(nomeNo?.trim()) && temVarianteReceptaculo(actor);
    return { ok: dispensado || !possuiFeiticoInato(actor), texto: req, tipo: "exclusao", dispensado };
  }
  if (vedado && grafo?.has(vedado)) {
    return { ok: !aprendidas.includes(vedado), texto: req, tipo: "exclusao" };
  }

  // "A ou B (ou C…)" — requisitos alternativos: basta UMA das partes. Só vale
  // como alternativa se TODAS as partes forem requisitos reconhecíveis; com
  // qualquer parte desconhecida o texto inteiro cai no teste a seguir.
  if ( req.includes(" ou ") ) {
    const partes = req.split(/\s+ou\s+/i).map(p => p.trim());
    if ( partes.length > 1 ) {
      const res = partes.map(p => avaliarRequisito(actor, p, nomeNo, aprendidas, grafo));
      if ( res.every(r => r.tipo !== "info") ) {
        return { ok: res.some(r => r.ok), texto: req, tipo: "alternativo" };
      }
    }
  }

  // "A e B" — cumulativos: TODAS as partes obrigatórias, mesma guarda do OU.
  // (Nós com " e " no nome — "Cone e Leque", "Domínio e Anti-Domínio" — já
  // foram resolvidos no (a); parte desconhecida rejeita o split inteiro.)
  if ( req.includes(" e ") ) {
    const partes = req.split(/\s+e\s+/).map(p => p.trim());
    if ( partes.length > 1 ) {
      const res = partes.map(p => avaliarRequisito(actor, p, nomeNo, aprendidas, grafo));
      if ( res.every(r => r.tipo !== "info") ) {
        return { ok: res.every(r => r.ok), texto: req, tipo: "cumulativo" };
      }
    }
  }

  // (b) "N Habilidades do/de <alvo>" — alvo pode ser caminho ("Existência
  //     Aprimorada - Ofensivo"), categoria ("Energia Reversa") ou o total
  //     geral ("Especialização [Totais]"). Aceita prefixo "Todas as outras".
  const mCont = req.match(RX_CONTAGEM);
  if ( mCont ) {
    const qtd = Number(mCont[1]);
    const alvo = mCont[2].trim().replace(/\s+totais?$/i, "").trim();
    if ( /^especializa/i.test(alvo) ) {
      return { ok: aprendidas.length >= qtd, texto: req, tipo: "contagem" };
    }
    const norm = (s) => (s ?? "").toLowerCase();
    const ehCategoria = [...new Set([...(grafo?.values() ?? [])].map(n => n.categoria))]
      .some(c => norm(c) === norm(alvo));
    const tem = aprendidas.filter(nome => {
      const no = grafo?.get(nome);
      if ( !no ) return false;
      return ehCategoria ? norm(no.categoria) === norm(alvo)
                         : [no.caminho, ...(no.caminhosAdicionais ?? [])].some(caminho => norm(caminho) === norm(alvo));
    }).length;
    return { ok: tem >= qtd, texto: req, tipo: "contagem" };
  }

  // (c) nível
  if ( RX_NIVEL.test(req) ) {
    const num = parseInt(req, 10);
    return { ok: Ruleset.nivel(actor) >= num, texto: req, tipo: "nivel" };
  }

  // (d) atributo
  const mAtr = req.match(RX_ATRIBUTO);
  if ( mAtr ) {
    const chave = MAPA_ATRIBUTOS[mAtr[2].toLowerCase()];
    if ( chave ) {
      const valor = Number(actor?.system?.abilities?.[chave]?.value ?? 0);
      return { ok: valor >= Number(mAtr[1]), texto: req, tipo: "atributo" };
    }
  }

  // (e) estilo de combate
  if ( ESTILOS_CONHECIDOS.some(e => req.toLowerCase() === e.toLowerCase()) ) {
    const classe = actor?.itemTypes?.class?.find(c => !!c.getFlag("jujutsu-system", "legacy2"));
    return { ok: classe?.name?.toLowerCase() === req.toLowerCase(), texto: req, tipo: "estilo" };
  }

  // (f) requisito-informativo (validação fica com o Mestre)
  return { ok: false, texto: req, tipo: "info" };
}

function temVarianteReceptaculo(actor) {
  const flags = actor?.flags?.["jujutsu-system"];
  return flags?.receptaculoDestinado === true || flags?.receptaculoPerfeito === true
    || (Array.isArray(flags?.modLendarioNomes) && flags.modLendarioNomes.some(isVesselName))
    || Array.from(actor?.items ?? []).some(isVesselVariant);
}

export const origemMaldicao = actor => actor?.itemTypes?.race?.some(item =>
  item.system?.identifier === "maldicao" || item.name === "Maldição");

export function requisitosEfetivos(actor, no) {
  const requisitos = no?.requisitos ?? [];
  if (!origemMaldicao(actor) || !["Reversão Extrema", "Reverter Esgotamento"].includes(no?.nome)) return requisitos;
  return requisitos.map(texto => texto.replace(/^(7|8)(?= Habilidades de Energia Reversa$)/i, n => String(Number(n) - 2)));
}

/** A descrição original também inclui o requisito em texto corrido. */
export function descricaoEfetiva(actor, no) {
  let html = no?.descricao ?? "";
  const requisitos = requisitosEfetivos(actor, no);
  for (const [indice, texto] of requisitos.entries()) {
    if (texto !== no.requisitos[indice]) html = html.replace(no.requisitos[indice], texto);
  }
  return html;
}

function mantidaAposRemocao(actor, nome, concessao = false) {
  return (concessao ? adquiridas(actor) : concessoesDoMestre(actor)).includes(nome)
    || (nome === "Energia Reversa" && despertarAutomatico(actor))
    || Array.from(actor.items ?? []).some(i => i.flags?.["jujutsu-system"]?.especializacaoDeOrigem
      && chaveEspecializacao(i) === nome && !obsoleteVesselGrant(actor, i));
}

// Reavalie alternativas e contagens a cada etapa, sem usar a própria habilidade no requisito.
function dependentesDe(actor, todas, retiradas, grafo = _porNome) {
  const dependentes = [];
  let restantes = todas.filter(n => !retiradas.includes(n));
  while (restantes.length) {
    const afetadas = restantes.filter(nome => {
      const no = grafo.get(nome);
      if (!no || (nome.toLocaleLowerCase() === "conhecimento da alma" && temVarianteReceptaculo(actor))) return false;
      if (retiradas.includes("Energia Reversa") && habilidadeReversa(no)) return true;
      const requisitos = requisitosEfetivos(actor, no);
      if (!requisitos.length) return false;
      const antes = todas.filter(n => n !== nome);
      const depois = restantes.filter(n => n !== nome);
      return requisitos.some(req =>
        avaliarRequisito(actor, req, nome, antes, grafo).ok && !avaliarRequisito(actor, req, nome, depois, grafo).ok);
    });
    if (!afetadas.length) break;
    dependentes.push(...afetadas);
    restantes = restantes.filter(n => !afetadas.includes(n));
  }
  return dependentes;
}

// Para cada marco, só contam habilidades possíveis antes de gastar as extras daquele marco.
function marcoSemBase(actor, restantes) {
  return verificarMarcos(actor, restantes, distribuirEscolhas(actor).custos, _porNome);
}

function verificarMarcos(actor, restantes, custos, grafo, avaliarDependencias = true) {
  const porGrupo = MARCOS.map(id =>
    custos.filter(c => c.custo === id && restantes.includes(c.nome)).map(c => c.nome));
  for (let indice = 0; ; indice++) {
    const extras = porGrupo.flatMap(nomes => nomes.slice(indice));
    if (!extras.length) return null;
    const marco = (indice + 1) * INTERVALO_ESCOLHAS;
    const dependentes = avaliarDependencias ? dependentesDe(actor, restantes, extras, grafo) : [];
    if (restantes.length - extras.length - dependentes.length < marco) return { marco, extras, dependentes };
  }
}

/**
 * Valida a remoção individual de uma compra ou concessão.
 * @param {Actor} actor
 * @param {string} nome
 * @param {boolean} [concessao]
 * @returns {string|null} Motivo do bloqueio, ou null se a remoção for válida.
 */
export function impedimentoRemocao(actor, nome, concessao = false) {
  if (mantidaAposRemocao(actor, nome, concessao)) return null;
  if (!_porNome) return "Aguarde a atualização da árvore de especializações.";
  const todas = possuidas(actor);
  const [outra] = dependentesDe(actor, todas, [nome]);
  if (outra) return `Desfaça primeiro a habilidade ${outra}, que depende de ${nome}.`;
  const falta = marcoSemBase(actor, todas.filter(n => n !== nome));
  if (!falta) return null;
  const primeira = falta.dependentes.at(-1) ?? falta.extras.at(-1);
  return `Desfaça primeiro ${primeira}. A escolha extra exige ${falta.marco} especializações independentes dela.`;
}

/**
 * Somente fichas já travadas podem devolver em conjunto as compras que formam o ciclo.
 * @param {Actor} actor
 * @param {string} nome
 * @param {boolean} [concessao]
 * @returns {{nomes: string[], concessoes?: string[]}|{motivo: string}}
 */
export function planejarDevolucao(actor, nome, concessao = false) {
  const compras = adquiridas(actor);
  const concedidas = concessoesDoMestre(actor);
  if (!(concessao ? concedidas : compras).includes(nome)) return { motivo: "Habilidade não adquirida." };
  const requerMestre = { motivo: "Peça ao Narrador para desfazer as escolhas vinculadas à concessão." };
  if (concessao && !podeConceder(actor)) return requerMestre;
  const motivo = impedimentoRemocao(actor, nome, concessao);
  if (!motivo) return concessao ? { nomes: [nome], concessoes: [nome] } : { nomes: [nome] };
  if (!_porNome) return { motivo };
  const todas = possuidas(actor);
  const falta = marcoSemBase(actor, todas);
  if (!falta || ![...falta.extras, ...falta.dependentes].includes(nome)) return { motivo };
  const nomes = [...falta.extras, ...falta.dependentes];
  const concessoes = nomes.filter(n => concedidas.includes(n));
  if (nomes.some(n => (!compras.includes(n) && !concessoes.includes(n))
    || mantidaAposRemocao(actor, n, concessoes.includes(n)) || !impedimentoRemocao(actor, n, concessoes.includes(n)))) {
    return { motivo };
  }
  if (concessoes.length && !podeConceder(actor)) return requerMestre;
  return concessoes.length ? { nomes, concessoes } : { nomes };
}

/** Evaluate a single requirement with its node identity, even after learning it. */
export function avaliarRequisitoDaArvore(actor, no, texto, aprendidas = possuidas(actor)) {
  const indice = no.requisitos?.indexOf(texto) ?? -1;
  const result = avaliarRequisito(actor, indice >= 0 ? requisitosEfetivos(actor, no)[indice] : texto, no.nome, aprendidas);
  if (!result.ok && result.tipo === "nivel" && dominioDespertado(actor, no.nome)) {
    return { ok: true, despertado: true };
  }
  if (result.tipo === "contextual") return { ok: false, informativo: true };
  return { ok: result.ok, informativo: result.tipo === "info", dispensado: result.dispensado };
}

/** Estado de um nó para o ator: adquirido | disponível | bloqueado. */
export function avaliarNo(actor, no, aprendidas = possuidas(actor)) {
  if (aprendidas.includes(no.nome)) return { estado: "adquirido", pendencias: [], informativos: [] };
  if (comprasRegistradas(actor).includes(no.nome)) {
    const custo = custosRegistrados(actor).find(c => c.nome === no.nome)?.custo;
    const origem = custo === MEDICO.id ? MEDICO.nome : custo === BARREIRAS.id ? BARREIRAS.nome
      : custo === "voto-vinculativo" ? "Voto Vinculativo" : null;
    return { estado: "bloqueado", suspensa: true, informativos: [],
      pendencias: [{ texto: origem ? `Escolha suspensa. Reative ${origem} para recuperar esta habilidade.`
        : "Escolha suspensa até recuperar os requisitos da habilidade ou da escolha extra. O pagamento foi preservado." }] };
  }

  const pendencias = [];
  const informativos = [];
  const bloqueio = bloqueioDeEstilo(documentoEstilo(actor), no);
  if ( bloqueio ) pendencias.push({ texto: bloqueio });
  if (habilidadeReversa(no) && !no.requisitos?.includes("Energia Reversa") && !aprendidas.includes("Energia Reversa")) {
    pendencias.push({ texto: "Despertar a Energia Reversa" });
  }
  if (no.nome === "Energia Reversa") pendencias.push({ texto: "Despertar pelo Narrador, por um benefício ou no nível 12." });
  const maldicao = origemMaldicao(actor);
  if (maldicao && ["Reversão Ofensiva", "Reversão de Feitiço"].includes(no.nome)) {
    pendencias.push({ texto: "A origem Maldição não pode aprender esta especialização." });
  }
  for (const req of requisitosEfetivos(actor, no)) {
    const res = avaliarRequisito(actor, req, no.nome, aprendidas);
    if ( res.tipo === "info" ) informativos.push(res.texto);
    else if ( !res.ok ) pendencias.push(res);
  }
  if ( no.nome?.trim().toLocaleLowerCase() === "conhecimento da alma" && temVarianteReceptaculo(actor) ) {
    pendencias.length = 0;
    informativos.length = 0;
  }
  const estado = (pendencias.length === 0) && (informativos.length === 0)
    ? "disponivel"
    : "bloqueado";
  return { estado, pendencias, informativos };
}
