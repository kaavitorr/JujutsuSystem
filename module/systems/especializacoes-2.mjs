import Ruleset from "./ruleset.mjs";
import { peculiaritySpecializationGroups } from "./peculiaridades-effects.mjs";
import { INHERENT_FEITICO_SLOT } from "./feitico-inerente.mjs";
import { isVesselName, isVesselVariant, obsoleteVesselGrant } from "./legacy2-origin-grants.mjs";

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
    const esp = doc.flags?.["jujutsu-system"]?.especializacao;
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

/** Nomes das especializações adquiridas pelo ator. */
export function adquiridas(actor) {
  const nomes = actor?.getFlag?.("jujutsu-system", "especializacoes") ?? [];
  // Fichas de Médico anteriores à separação entre o despertar e a escolha.
  return nomes.includes("Energia Reversa") && medicoDeCampo(actor)
    ? nomes.filter(nome => nome !== "Energia Reversa") : nomes;
}

/** Concessões do Mestre, de origem e despertares gratuitos. */
export function concedidas(actor) {
  const automaticas = Array.from(actor?.items ?? []).filter(item =>
    item.flags?.["jujutsu-system"]?.especializacaoDeOrigem && !obsoleteVesselGrant(actor, item));
  const nomes = new Set([...concessoesDoMestre(actor), ...automaticas.map(chaveEspecializacao)]);
  if (!adquiridas(actor).includes("Energia Reversa") && despertarAutomatico(actor)) nomes.add("Energia Reversa");
  return [...nomes];
}

const concessoesDoMestre = actor => actor?.getFlag?.("jujutsu-system", "especializacoesConcedidas") ?? [];
const chaveEspecializacao = item => item.flags?.["jujutsu-system"]?.especializacao?.chave ?? item.name;

const medicoDeCampo = actor => temCaminho(actor, MEDICO);

function despertarAutomatico(actor) {
  if (actor?.type !== "character" || Ruleset.isRestringido(actor) || restricaoDoEstilo(documentoEstilo(actor))) return false;
  return Ruleset.nivel(actor) >= 12 || actor.system?.manipulation?.abilities?.energiaReversa?.unlocked === true
    || medicoDeCampo(actor)
    || peculiaritySpecializationGroups(actor).some(group => group.id === "voto-vinculativo")
    || Array.from(actor.items ?? []).some(item => item.type === "feat"
      && item.flags?.["jujutsu-system"]?.especializacao?.categoria === "Energia Reversa"
      && chaveEspecializacao(item) === "Energia Reversa" && !item.flags?.["jujutsu-system"]?.especializacaoAdquirida
      && !item.flags?.["jujutsu-system"]?.especializacaoDeOrigem);
}

export function reversaDespertada(actor) {
  if (actor?.type === "npc") return true;
  return !Ruleset.isRestringido(actor) && !restricaoDoEstilo(documentoEstilo(actor)) && tem(actor, "Energia Reversa");
}

/** Todas as especializações que o ator possui (normais + concedidas). */
export function possuidas(actor) {
  return [...new Set([...concedidas(actor), ...adquiridas(actor)])];
}

/** O ator possui a especialização? */
export function tem(actor, nome) {
  return possuidas(actor).includes(nome);
}

// O custo fica vinculado à compra. Conceder uma habilidade depois não muda o que já foi pago.
async function salvarEscolhas(actor, chave, nomes, custos) {
  if (actor.update) {
    await actor.update({ [`flags.jujutsu-system.${chave}`]: nomes, "flags.jujutsu-system.custosEspecializacoes": custos });
  } else {
    await actor.setFlag("jujutsu-system", "custosEspecializacoes", custos);
    await actor.setFlag("jujutsu-system", chave, nomes);
  }
}

export async function aprender(actor, nome) {
  const lista = adquiridas(actor);
  if (tem(actor, nome)) return false;
  const no = _porNome?.get(nome);
  if (!no) return false;
  const { grupos, custos } = distribuirEscolhas(actor);
  const slot = slotRestritoPara(actor, no, grupos);
  if (!game.user?.isGM && (avaliarNo(actor, no).estado !== "disponivel"
    || (!slot && !escolhasDisponiveis(actor, grupos)))) return false;
  custos.push({ nome, custo: slot?.id ?? "normal" });
  await salvarEscolhas(actor, "especializacoes", [...lista, nome], custos);
  await criarItemEspecializacao(actor, nome);
  return true;
}

export async function esquecer(actor, nome) {
  const lista = adquiridas(actor);
  if (!lista.includes(nome) || impedimentoRemocao(actor, nome)) return false;
  const custos = distribuirEscolhas(actor).custos.filter(entry => entry.nome !== nome);
  await salvarEscolhas(actor, "especializacoes", lista.filter(n => n !== nome), custos);
  if (!tem(actor, nome)) await removerItemEspecializacao(actor, nome);
  return true;
}

/** Concede uma especialização sem gastar escolha (concessão do Mestre). */
export async function conceder(actor, nome) {
  if ( tem(actor, nome) ) return;
  const lista = concessoesDoMestre(actor);
  if ( lista.includes(nome) ) return;
  await salvarEscolhas(actor, "especializacoesConcedidas", [...lista, nome], distribuirEscolhas(actor).custos);
  await criarItemEspecializacao(actor, nome);
}

/** Retira uma concessão do Mestre (e o feat espelhado na ficha). */
export async function revogarConcessao(actor, nome) {
  const lista = concessoesDoMestre(actor);
  if (!lista.includes(nome) || impedimentoRemocao(actor, nome, true)) return false;
  await salvarEscolhas(actor, "especializacoesConcedidas", lista.filter(n => n !== nome), distribuirEscolhas(actor).custos);
  if (!tem(actor, nome)) await removerItemEspecializacao(actor, nome);
  return true;
}

/**
 * Cria na ficha o feat do compendium referente à especialização aprendida.
 * O item recebe a flag especializacaoAdquirida (identifica o que a árvore
 * concedeu) e featureSection para agrupar na aba Características.
 */
async function criarItemEspecializacao(actor, nome) {
  const no = _porNome?.get(nome);
  if ( !no?.uuid ) return;
  const existente = actor.items.find(i =>
    chaveEspecializacao(i) === nome && i.getFlag("jujutsu-system", "especializacaoAdquirida"));
  if ( existente ) return;
  const doc = await fromUuid(no.uuid);
  if ( !doc ) return;
  const dados = doc.toObject();
  delete dados._id;
  foundry.utils.mergeObject(dados, {
    flags: { "jujutsu-system": {
      especializacaoAdquirida: true,
      especializacao: no,
      featureSection: "jj-combat"
    }}
  }, { overwrite: false });
  // garante as flags mesmo se o doc já as tinha
  dados.flags["jujutsu-system"] = foundry.utils.mergeObject(
    dados.flags["jujutsu-system"] ?? {},
    { especializacaoAdquirida: true, featureSection: "jj-combat" }
  );
  await Item.implementation.create(dados, { parent: actor });
}

/** Remove da ficha o feat concedido pela árvore para a especialização. */
async function removerItemEspecializacao(actor, nome) {
  const itens = actor.items.filter(i =>
    chaveEspecializacao(i) === nome && i.getFlag("jujutsu-system", "especializacaoAdquirida"));
  if ( itens.length ) await actor.deleteEmbeddedDocuments("Item", itens.map(i => i.id));
}

/**
 * Concilia itens ↔ estado da árvore: cria o feat de especializações
 * adquiridas sem item (ex.: aprendidas antes desta sincronização) e
 * remove itens concedidos cuja escolha foi desfeita. Idempotente.
 */
export async function sincronizarEspecializacoes(actor, grafo) {
  if (!actor || !grafo?.porNome || actor.isOwner === false) return;
  const compras = adquiridas(actor);
  const registro = actor.getFlag?.("jujutsu-system", "custosEspecializacoes");
  if (actor.type === "character" && actor.setFlag && compras.length && compras.every(nome => grafo.porNome.has(nome))
    && (!registro || registro.length !== compras.length)) {
    await salvarEscolhas(actor, "especializacoes", compras, distribuirEscolhas(actor).custos);
  }
  const lista = possuidas(actor);
  const concedidos = actor.items.filter(i =>
    i.getFlag("jujutsu-system", "especializacaoAdquirida") || (actor.isOwner && obsoleteVesselGrant(actor, i)));
  const faltando = lista.filter(nome =>
    !actor.items.some(i => chaveEspecializacao(i) === nome));
  for ( const nome of faltando ) await criarItemEspecializacao(actor, nome);
  const remover = concedidos.filter(i => !lista.includes(chaveEspecializacao(i)));
  if ( remover.length ) {
    await actor.deleteEmbeddedDocuments("Item", remover.map(i => i.id));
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
  const caminho = Number(actor?.getFlag?.("jujutsu-system", "caminhoEstilo")?.slotsExtras ?? 0);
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
  return Math.max(0, escolhasOrdinarias(actor) + extrasDeCaminho(groups) - adquiridas(actor).length + gratuitos - reserved);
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

function temCaminho(actor, def) {
  if (actor?.getFlag?.("jujutsu-system", "caminhoEstilo")?.id === def.id) return true;
  const alvo = def.nome.toLocaleLowerCase();
  const idAlvo = def.identificador.toLocaleLowerCase();
  return Array.from(actor?.items ?? []).some(item =>
    (item.type === "feat" || item.type === "subclass")
    && (String(item.system?.identifier ?? item.identifier ?? "").trim().toLocaleLowerCase() === idAlvo
      || String(item.name ?? "").trim().toLocaleLowerCase() === alvo));
}

const PRIMEIRAS_ANTI_DOMINIO = new Set(["Domínio Simples", "Cesta Oca de Vime", "Emoção da Flor Caída"]);
const INTERVALO_ESCOLHAS = 6;
const habilidadeReversa = no => no.categoria === "Energia Reversa" && no.nome !== "Energia Reversa";
const habilidadeExpansao = no => no.caminho === "Técnicas de Expansão de Domínio";

export function progressoDeEscolhas(actor, no, aprendidas = possuidas(actor)) {
  if (!no || actor?.type !== "character" || restricaoDoEstilo(documentoEstilo(actor))) return null;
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
  if (actor?.type !== "character" || restricaoDoEstilo(documentoEstilo(actor))) return [];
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
  const estilo = documentoEstilo(actor);
  const sentinela = estilo?.system?.identifier === "sentinela" || estilo?.name === "Sentinela";
  const caminhos = [MEDICO, BARREIRAS].filter(def => temCaminho(actor, def));
  if (sentinela) caminhos.push(SENTINELA);
  // O criador já inclui estes pontos em slotsExtras. Caminhos adicionados manualmente também os concedem.
  let incluidos = Number(actor.getFlag?.("jujutsu-system", "caminhoEstilo")?.slotsExtras ?? 0);
  const definitions = caminhos.map(def => {
    const cobertos = Math.min(def.quantidade, incluidos);
    incluidos -= cobertos;
    return { ...def, adicionais: def.quantidade - cobertos };
  });
  definitions.push(...slotsDeProgressao(actor, todas), ...peculiaritySpecializationGroups(actor));
  const aprendidas = [...new Set(adquiridas(actor))];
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
    if (custo === "legado") preservadas++;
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
 * @returns {{ok: boolean, texto: string, tipo: string}} tipo: nó|contagem|nivel|atributo|estilo|info
 */
function avaliarRequisito(actor, requisito, nomeNo, aprendidas = possuidas(actor)) {
  const req = normalizarRequisito(requisito);

  // (a) nome de outro nó do grafo (com ou sem >< na fonte original)
  if ( _porNome?.has(req) ) {
    return { ok: aprendidas.includes(req), texto: req, tipo: "no" };
  }
  const vedado = /^não possuir (.+)$/i.exec(req)?.[1];
  if (vedado?.toLocaleLowerCase() === "feitiço inato") {
    const dispensado = /^abençoados? pelas faíscas negras$/i.test(nomeNo?.trim()) && temVarianteReceptaculo(actor);
    return { ok: dispensado || !possuiFeiticoInato(actor), texto: req, tipo: "exclusao", dispensado };
  }
  if (vedado && _porNome?.has(vedado)) {
    return { ok: !aprendidas.includes(vedado), texto: req, tipo: "exclusao" };
  }

  // "A ou B (ou C…)" — requisitos alternativos: basta UMA das partes. Só vale
  // como alternativa se TODAS as partes forem requisitos reconhecíveis; com
  // qualquer parte desconhecida o texto inteiro cai no teste a seguir.
  if ( req.includes(" ou ") ) {
    const partes = req.split(/\s+ou\s+/i).map(p => p.trim());
    if ( partes.length > 1 ) {
      const res = partes.map(p => avaliarRequisito(actor, p, nomeNo, aprendidas));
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
      const res = partes.map(p => avaliarRequisito(actor, p, nomeNo, aprendidas));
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
    const ehCategoria = [...new Set([...(_porNome?.values() ?? [])].map(n => n.categoria))]
      .some(c => norm(c) === norm(alvo));
    const tem = aprendidas.filter(nome => {
      const no = _porNome?.get(nome);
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

const origemMaldicao = actor => actor?.itemTypes?.race?.some(item =>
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

/** Não conte a própria habilidade ao verificar se ela ainda atende aos requisitos. */
export function impedimentoRemocao(actor, nome, concessao = false) {
  const mantida = (concessao ? adquiridas(actor) : concessoesDoMestre(actor)).includes(nome)
    || (nome === "Energia Reversa" && despertarAutomatico(actor))
    || Array.from(actor.items ?? []).some(i => i.flags?.["jujutsu-system"]?.especializacaoDeOrigem
      && chaveEspecializacao(i) === nome && !obsoleteVesselGrant(actor, i));
  if (mantida) return null;
  const todas = possuidas(actor);
  const restantes = todas.filter(n => n !== nome);
  for (const outra of restantes) {
    const no = _porNome?.get(outra);
    if (!no || (outra.toLocaleLowerCase() === "conhecimento da alma" && temVarianteReceptaculo(actor))) continue;
    const antes = todas.filter(n => n !== outra);
    const depois = restantes.filter(n => n !== outra);
    if ((nome === "Energia Reversa" && habilidadeReversa(no)) || requisitosEfetivos(actor, no).some(req =>
      avaliarRequisito(actor, req, outra, antes).ok && !avaliarRequisito(actor, req, outra, depois).ok)) {
      return `Desfaça primeiro a habilidade ${outra}, que depende de ${nome}.`;
    }
  }
  // Uma escolha extra não pode completar o próprio grupo de seis.
  const { custos, grupos } = distribuirEscolhas(actor);
  const extras = custos.filter(entry => entry.nome !== nome && grupos.some(g => g.intervalo && g.id === entry.custo));
  for (let marco = INTERVALO_ESCOLHAS; marco <= todas.length; marco += INTERVALO_ESCOLHAS) {
    const excedentes = grupos.filter(g => g.intervalo).flatMap(g =>
      extras.filter(entry => entry.custo === g.id).slice(marco / INTERVALO_ESCOLHAS - 1));
    if (excedentes.length && restantes.length - excedentes.length < marco) {
      return `Desfaça primeiro uma escolha extra liberada com ${marco} especializações, como ${excedentes.at(-1).nome}.`;
    }
  }
  return null;
}

/** Evaluate a single requirement with its node identity, even after learning it. */
export function avaliarRequisitoDaArvore(actor, no, texto, aprendidas = possuidas(actor)) {
  const indice = no.requisitos?.indexOf(texto) ?? -1;
  const result = avaliarRequisito(actor, indice >= 0 ? requisitosEfetivos(actor, no)[indice] : texto, no.nome, aprendidas);
  return { ok: result.ok, informativo: result.tipo === "info", dispensado: result.dispensado };
}

/** Estado de um nó para o ator: adquirido | disponível | bloqueado. */
export function avaliarNo(actor, no, aprendidas = possuidas(actor)) {
  if (aprendidas.includes(no.nome)) return { estado: "adquirido", pendencias: [], informativos: [] };

  const pendencias = [];
  const informativos = [];
  const bloqueio = bloqueioDeEstilo(documentoEstilo(actor), no);
  if ( bloqueio ) pendencias.push({ texto: bloqueio });
  if (habilidadeReversa(no) && !no.requisitos?.includes("Energia Reversa") && !aprendidas.includes("Energia Reversa")) {
    pendencias.push({ texto: "Despertar a Energia Reversa" });
  }
  if (no.nome === "Energia Reversa") pendencias.push({ texto: "Despertar concedido pelo Mestre ou no nível 12" });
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
