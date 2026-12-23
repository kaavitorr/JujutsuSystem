import ApplicationV2Mixin from "../../api/application-v2-mixin.mjs";
import {
  obterGrafo, invalidarGrafo, adquiridas, concedidas, comprasPagas, possuidas, aprender, esquecer,
  conceder, revogarConcessao, sincronizarEspecializacoes, podeDespertarReversa, opcoesDeCompraReversa, opcoesDeCompra,
  avaliarNo, escolhasTotais, escolhasDisponiveis, escolhasRestritas, slotRestritoPara, ORDEM_CATEGORIAS, CORES_CATEGORIA,
  documentoEstilo, avaliarRequisitoDaArvore, progressoDeEscolhas, requisitosEfetivos, descricaoEfetiva,
  planejarDevolucao
} from "../../../systems/especializacoes-2.mjs";
import { watchMangaTheme } from "./character-sheet-appearance.mjs";
import { ICONES_CATEGORIA, origensRequisito, contagensRequisito, construirMapaCategoria } from "./skill-tree-map-2.mjs";
import { clampSkillTreeZoom, skillTreeFitZoom } from "./skill-tree-viewport-2.mjs";

/** Mapa de caminhos: one category at a time, real artwork, persistent details. */
export default class SkillTreeApp extends ApplicationV2Mixin(foundry.applications.api.ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "jj2-skill-tree", tag: "form", classes: ["jj2-skill-tree", "standard-form"],
    position: { width: "100%", height: "100%" }, window: { frame: false, positioned: false },
    actions: {
      selecionar: SkillTreeApp.#onSelecionar, categoria: SkillTreeApp.#onCategoria,
      aprender: SkillTreeApp.#onAprender, esquecer: SkillTreeApp.#onEsquecer,
      conceder: SkillTreeApp.#onConceder, revogar: SkillTreeApp.#onRevogar,
      despertarReversa: SkillTreeApp.#onDespertarReversa,
      fechar: SkillTreeApp.#onFechar, adm: SkillTreeApp.#onToggleAdm,
      ampliar: SkillTreeApp.#onAmpliar, reduzir: SkillTreeApp.#onReduzir,
      ajustar: SkillTreeApp.#onAjustar, centralizar: SkillTreeApp.#onCentralizar,
      abrir: SkillTreeApp.#onAbrir, requisito: SkillTreeApp.#onRequisito
    }
  };

  static PARTS = { main: {
    template: "systems/jujutsu-system/templates/actors/apps/skill-tree-2.hbs",
    scrollable: [".jj2m-detail", ".jj2m-categories"]
  } };

  #actor;

  #grafo;

  #categoria = null;

  #selecionado = null;

  #admMode = false;

  #zoom = 1;

  #panX = 0;

  #panY = 0;

  #mapa = null;

  #centrar = true;

  #montado = false;

  #listeners = [];

  #atualizacaoAtor;
  #atualizacoesBeneficios = [];

  #despertando = false;

  #stopMangaTheme = null;

  constructor(actor, options = {}) { super(options); this.#actor = actor; }

  get actor() { return this.#actor; }

  get title() { return `${this.#actor.name} — Árvore de Especialização`; }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const abrindo = !this.#grafo;
    this.#grafo = await obterGrafo();
    const actor = this.#actor;
    // Corrija fichas antigas na abertura. Navegar não deve recriar um item ainda em trânsito.
    if (abrindo && !options?.atualizacaoRemota) await sincronizarEspecializacoes(actor, this.#grafo);
    const concedidasLista = concedidas(actor);
    const possuidasLista = possuidas(actor);
    this.#categoria ??= this.#grafo.categorias[0]?.nome ?? ORDEM_CATEGORIAS[0];
    const categoria = this.#grafo.categorias.find(c => c.nome === this.#categoria)
      ?? { nome: this.#categoria, caminhos: [] };
    const ocultas = game.settings.get("jujutsu-system", "especializacoesOcultas") ?? {};
    const mapa = construirMapaCategoria(categoria, this.#grafo.porNome, { ocultas });
    const selecaoValida = mapa.nos.some(n => n.nome === this.#selecionado);
    if ( !selecaoValida ) {
      this.#selecionado = mapa.nos.find(n => avaliarNo(actor, n, possuidasLista).estado === "disponivel")?.nome
        ?? mapa.nos[0]?.nome ?? null;
    }
    const selecionado = this.#grafo.porNome.get(this.#selecionado);
    const exigidos = new Set((selecionado?.requisitos ?? []).flatMap(r => origensRequisito(r, this.#grafo.porNome)));
    const labels = { adquirido: "Aprendida", disponivel: "Disponível", bloqueado: "Bloqueada" };
    const nos = mapa.nos.map(no => {
      const av = avaliarNo(actor, no, possuidasLista);
      const concedida = concedidasLista.includes(no.nome);
      const contagem = requisitosEfetivos(actor, no).flatMap(r => contagensRequisito(r, possuidasLista, this.#grafo.porNome))[0];
      const concessaoDoMestre = actor.getFlag("jujutsu-system", "especializacoesConcedidas")?.includes(no.nome);
      const despertada = no.nome === "Energia Reversa" && av.estado === "adquirido";
      return { ...no, ...av, estadoLabel: av.suspensa ? "Suspensa" : despertada ? "Despertada" : concedida ? "Concedida" : labels[av.estado],
        concedida, concessaoDoMestre,
        selecionado: no.nome === this.#selecionado,
        exigido: exigidos.has(no.nome), contagem,
        livre: !(no.requisitos?.length) && no.nome !== "Energia Reversa",
        dica: av.estado === "adquirido" ? (concedida ? "Concedida sem gastar escolha" : "Habilidade aprendida")
          : [...av.pendencias.map(p => p.texto), ...av.informativos].join("; ") || "Disponível" };
    });
    const porNome = new Map(nos.map(n => [n.nome, n]));
    context.mapa = { ...mapa, nos, linhas: mapa.linhas.map(l => ({ ...l,
      estado: porNome.get(l.para)?.estado,
      destaque: l.para === this.#selecionado || l.de === this.#selecionado })) };
    this.#mapa = context.mapa;
    context.actor = actor;
    context.ehGM = game.user.isGM;
    context.podeEditar = !!actor.isOwner;
    context.admMode = this.#admMode;
    context.categorias = ORDEM_CATEGORIAS.map(nome => {
      const cat = this.#grafo.categorias.find(c => c.nome === nome);
      const habilidades = [...new Set((cat?.caminhos ?? []).flatMap(c => c.nos.map(n => n.nome)))];
      return { nome, icone: ICONES_CATEGORIA[nome], cor: CORES_CATEGORIA[nome], ativa: nome === this.#categoria,
        total: habilidades.length, aprendidas: habilidades.filter(n => possuidasLista.includes(n)).length };
    });
    context.categoria = context.categorias.find(c => c.ativa);
    context.quantidadeCaminhos = categoria.caminhos.length;
    context.escolhasRestritas = escolhasRestritas(actor);
    context.escolhas = { totais: escolhasTotais(actor, context.escolhasRestritas),
      disponiveis: escolhasDisponiveis(actor, context.escolhasRestritas), usadas: comprasPagas(actor).length,
      concedidas: concedidasLista.length };
    context.progresso = progressoDeEscolhas(actor, selecionado, possuidasLista);
    context.escolhaRestrita = selecionado && slotRestritoPara(actor, selecionado, context.escolhasRestritas);
    context.temEscolhas = context.escolhas.disponiveis > 0 || !!context.escolhaRestrita;
    context.custoCompra = context.escolhaRestrita?.id ?? (context.temEscolhas ? "normal" : "forcada");
    context.selecionado = porNome.get(this.#selecionado) ?? null;
    context.podeDespertar = context.progresso?.requerDespertar && podeDespertarReversa(actor);
    if (context.selecionado?.estado === "disponivel") {
      context.comprasReversa = opcoesDeCompraReversa(actor, selecionado, context.escolhasRestritas);
    }
    context.requisitos = requisitosEfetivos(actor, selecionado).map(texto => {
      // Use the actual rules engine even for an already acquired skill.
      const origens = origensRequisito(texto, this.#grafo.porNome);
      return { texto, ...avaliarRequisitoDaArvore(actor, selecionado, texto, possuidasLista),
        contagens: contagensRequisito(texto, possuidasLista, this.#grafo.porNome),
        links: origens.map(nome => ({ nome, categoria: this.#grafo.porNome.get(nome)?.categoria })) };
    });
    if (selecionado?.nome === "Energia Reversa" && context.progresso) {
      context.requisitos.push({ texto: "Despertar pelo Narrador, por um benefício ou no nível 12.",
        ok: !context.progresso.requerDespertar });
    }
    for (const { texto } of context.selecionado?.pendencias ?? []) {
      if (texto && !context.requisitos.some(r => r.texto === texto)) context.requisitos.push({ texto, ok: false });
    }
    const html = descricaoEfetiva(actor, selecionado);
    context.selecionadoHtml = html ? await foundry.applications.ux.TextEditor.implementation.enrichHTML(html, {
      secrets: actor.isOwner, relativeTo: actor, rollData: actor.getRollData()
    }) : "";
    return context;
  }

  _onRender(context, options) {
    super._onRender(context, options);
    this.#stopMangaTheme?.();
    this.#stopMangaTheme = this.#watchMangaTheme(this.element);
    this.#montarInteracoes();
    if ( this.#centrar ) { this.#panX = 0; this.#panY = 0; this.#zoom = 1; this.#centrar = false; }
    this.#aplicarTransform();
  }

  #watchMangaTheme(element) {
    return watchMangaTheme(element, () => documentoEstilo(this.#actor));
  }

  #aplicarTransform() {
    const stage = this.element?.querySelector(".jj2m-stage");
    if ( stage ) stage.style.transform = `translate(${this.#panX}px, ${this.#panY}px) scale(${this.#zoom})`;
    const label = this.element?.querySelector(".jj2m-zoom-value");
    if ( label ) label.textContent = `${Math.round(this.#zoom * 100)}%`;
  }

  #zoomEm(zoom, x, y, viewport) {
    const novo = clampSkillTreeZoom(zoom, viewport, this.#mapa);
    const fator = novo / this.#zoom;
    this.#panX = x - (x - this.#panX) * fator;
    this.#panY = y - (y - this.#panY) * fator;
    this.#zoom = novo;
    this.#aplicarTransform();
  }

  #montarInteracoes() {
    const app = this.element;
    if ( !app || this.#montado ) return;
    this.#montado = true;
    const atualizar = () => this.render({ atualizacaoRemota: true });
    this.#atualizacaoAtor = Hooks.on("updateActor", (actor, changes, _options, userId) => {
      if (actor !== this.#actor) return;
      const flags = changes.flags?.["jujutsu-system"];
      if (changes.system?.details?.level != null || changes["system.details.level"] != null
        || flags?.caminhoEstilo !== undefined || changes["flags.jujutsu-system.caminhoEstilo"] !== undefined) return atualizar();
      if (userId === game.user.id) return;
      if (flags?.especializacoesConcedidas || flags?.especializacoes
        || changes["flags.jujutsu-system.especializacoesConcedidas"] || changes["flags.jujutsu-system.especializacoes"]) {
        return atualizar();
      }
    });
    // A desativação do Voto altera um efeito do item, sem editar as flags do ator.
    for (const acao of ["create", "update", "delete"]) for (const tipo of ["Item", "ActiveEffect"]) {
      const evento = acao + tipo;
      const id = Hooks.on(evento, doc => {
        const item = tipo === "Item" ? doc : doc.parent;
        if (item?.parent !== this.#actor) return;
        const flags = item.flags?.["jujutsu-system"];
        if (flags?.peculiaridade === "voto-vinculativo" || flags?.featureSection === "jj-peculiarities"
          || ["medico-de-campo", "mestre-de-barreiras"].includes(item.system?.identifier)
          || ["class", "race"].includes(item.type)) return atualizar();
      });
      if (id != null) this.#atualizacoesBeneficios.push([evento, id]);
    }
    let drag = null;
    const wheel = event => {
      const viewport = event.target.closest(".jj2m-viewport");
      if ( !viewport ) return;
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      this.#zoomEm(this.#zoom * (event.deltaY < 0 ? 1.1 : 1 / 1.1),
        event.clientX - rect.left, event.clientY - rect.top, viewport);
    };
    const down = event => {
      const viewport = event.target.closest(".jj2m-viewport");
      if ( !viewport || event.button !== 0 || event.target.closest("button, a, input, select") ) return;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, panX: this.#panX, panY: this.#panY };
      app.setPointerCapture?.(event.pointerId);
      viewport.classList.add("arrastando");
      event.preventDefault();
    };
    const move = event => {
      if ( !drag || drag.id !== event.pointerId ) return;
      this.#panX = drag.panX + event.clientX - drag.x;
      this.#panY = drag.panY + event.clientY - drag.y;
      this.#aplicarTransform();
    };
    const up = event => {
      if ( !drag || drag.id !== event.pointerId ) return;
      if ( app.hasPointerCapture?.(event.pointerId) ) app.releasePointerCapture(event.pointerId);
      drag = null;
      app.querySelector(".jj2m-viewport")?.classList.remove("arrastando");
    };
    const contextmenu = event => {
      const node = event.target.closest(".jj2m-node.adquirido");
      if ( !node || !this.#actor.isOwner ) return;
      event.preventDefault();
      this.#confirmarEsquecer(node.dataset.nome);
    };
    const dblclick = event => {
      if ( event.target.closest(".jj2m-viewport") && !event.target.closest("button") ) SkillTreeApp.#onCentralizar.call(this);
    };
    for ( const [name, fn] of [["wheel", wheel], ["pointerdown", down], ["pointermove", move],
      ["pointerup", up], ["pointercancel", up], ["contextmenu", contextmenu], ["dblclick", dblclick]] ) {
      app.addEventListener(name, fn, name === "wheel" ? { passive: false } : undefined);
      this.#listeners.push([app, name, fn]);
    }
  }

  static async #onCategoria(event, target) {
    const nome = target.closest("[data-categoria]")?.dataset.categoria;
    if ( !ORDEM_CATEGORIAS.includes(nome) || nome === this.#categoria ) return;
    this.#categoria = nome;
    this.#selecionado = null;
    this.#centrar = true;
    await this.render({ force: true });
  }

  static async #onRequisito(event, target) {
    const nome = target.closest("[data-nome]")?.dataset.nome;
    const no = this.#grafo?.porNome.get(nome);
    if ( !no ) return;
    this.#categoria = no.categoria;
    this.#selecionado = nome;
    this.#centrar = true;
    await this.render({ force: true });
    this.#focarSelecionado();
  }

  #focarSelecionado() {
    const no = this.#mapa?.nos.find(n => n.nome === this.#selecionado);
    const viewport = this.element?.querySelector(".jj2m-viewport");
    if ( !no || !viewport ) return;
    this.#panX = (viewport.clientWidth - this.#mapa.noLargura) / 2 - no.x;
    this.#panY = (viewport.clientHeight - this.#mapa.noAltura) / 2 - no.y;
    this.#zoom = 1;
    this.#aplicarTransform();
  }

  static #onAmpliar() { const v = this.element?.querySelector(".jj2m-viewport"); if ( v ) this.#zoomEm(this.#zoom * 1.2, v.clientWidth / 2, v.clientHeight / 2, v); }

  static #onReduzir() { const v = this.element?.querySelector(".jj2m-viewport"); if ( v ) this.#zoomEm(this.#zoom / 1.2, v.clientWidth / 2, v.clientHeight / 2, v); }

  static #onCentralizar() { this.#zoom = 1; this.#panX = 0; this.#panY = 0; this.#aplicarTransform(); }

  static #onAjustar() {
    const v = this.element?.querySelector(".jj2m-viewport");
    const zoom = skillTreeFitZoom(v, this.#mapa);
    if ( !zoom ) return;
    this.#zoom = zoom;
    this.#panX = (v.clientWidth - this.#mapa.largura * this.#zoom) / 2;
    this.#panY = (v.clientHeight - this.#mapa.altura * this.#zoom) / 2;
    this.#aplicarTransform();
  }

  static async #onAbrir() {
    const no = this.#grafo?.porNome.get(this.#selecionado);
    const doc = no?.uuid ? await fromUuid(no.uuid) : null;
    if ( doc?.sheet ) doc.sheet.render({ force: true });
  }

  /* ── Existing learning, refund, and GM requirement management ── */
  /** [temporário] Liga/desliga o modo ADM (GM). */
  static async #onToggleAdm() {
    if ( !game.user.isGM ) return;
    this.#admMode = !this.#admMode;
    ui.notifications.info(this.#admMode
      ? "Modo ADM ON — clique numa habilidade para gerenciar seus requisitos."
      : "Modo ADM OFF");
    await this.render({ force: true });
  }

  /**
   * [temporário] Gerenciador de requisitos de um nó (GM): lista os requisitos
   * efetivos (removíveis) e um seletor para adicionar. Cada linha pode ser
   * marcada como "OU" — linhas marcadas viram UMA cadeia alternativa
   * ("A ou B"), que o motor avalia como "basta um".
   * Persiste na camada world (settings "especializacoesReq").
   * @param nome
   */
  async #abrirGerenciadorReq(nome) {
    const grafo = await obterGrafo();
    const no = grafo.porNome?.get(nome);
    if ( !no ) return;
    const overrides = foundry.utils.deepClone(game.settings.get("jujutsu-system", "especializacoesReq") ?? {});
    const brutas = Array.isArray(overrides[nome]) ? [...overrides[nome]] : [...no.requisitos];

    // Linhas editáveis: cadeias "A ou B" entram como UMA linha marcada OU
    const rows = brutas.map(texto => ({ texto, ou: texto.includes(" ou ") && grafo.porNome.has(texto.split(" ou ")[0]) }));

    const listaHTML = () => rows.length
      ? rows.map((r, i) => `<div style="display:flex;align-items:center;gap:6px;padding:3px 0;" data-i="${i}">
          <label style="display:flex;align-items:center;gap:3px;font-size:10px;color:#a67bda;" title="Basta um dos marcados com OU">
            <input type="checkbox" data-ou="${i}" ${r.ou ? "checked" : ""}> OU
          </label>
          <span style="flex:1;font-size:13px;">${foundry.utils.escapeHTML(r.texto)}</span>
          <button type="button" data-remover="${i}" style="padding:2px 8px;">remover</button>
        </div>`).join("")
      : "<p style=\"color:#999; font-size:12px;\">Nenhum requisito.</p>";

    const opcoes = [...grafo.porNome.keys()].filter(n => n !== nome)
      .map(n => `<option value="${foundry.utils.escapeHTML(n)}">${foundry.utils.escapeHTML(n)}</option>`).join("");

    const conexoes = [];
    await new Promise(resolve => {
      let stopMangaTheme;
      const dlg = new foundry.applications.api.DialogV2({
        classes: ["jj2t-dialog"],
        window: { title: `Requisitos — ${nome}` },
        content: `
          <fieldset style="border:1px solid #555; padding:8px;">
            <legend>Requisitos efetivos</legend>
            <div id="jj2t-req-lista">${listaHTML()}</div>
            <p style="font-size:11px; color:#999; margin:6px 0 0;">Marque <strong>OU</strong> nas linhas alternativas: basta UMA delas. Sem marca = obrigatório.</p>
          </fieldset>
          <fieldset style="border:1px solid #555; padding:8px; margin-top:10px;">
            <legend>Conexões (linhas)</legend>
            <div id="jj2t-conex-lista"></div>
            <p style="font-size:11px; color:#999; margin:6px 0 0;">Esconder: a linha deixa de ser desenhada (útil para requisitos de outros caminhos que poluem a árvore).</p>
          </fieldset>
          <fieldset style="border:1px solid #555; padding:8px; margin-top:10px;">
            <legend>Adicionar requisito</legend>
            <div style="display:flex; gap:6px;">
              <select id="jj2t-req-novo" style="flex:1;">${opcoes}</select>
              <button type="button" id="jj2t-req-add" style="padding:4px 10px;">Adicionar</button>
            </div>
            <p style="font-size:11px; color:#999; margin:6px 0 0;">Requisitos de nível/atributo/estilo são configurados no compendium — aqui gerencie apenas os nós da árvore.</p>
          </fieldset>`,
        buttons: [{ label: "Salvar", action: "salvar", default: true }, { label: "Cancelar", action: "cancelar" }],
        /**
         * Grava ao clicar SALVAR: requisitos (OU agrupados em cadeia) e as
         * conexões escondidas do nó.
         */
        submit: async () => {
          const ouRows = rows.filter(r => r.ou).map(r => r.texto);
          const fixas = rows.filter(r => !r.ou).map(r => r.texto);
          const finais = [...fixas, ...(ouRows.length > 1 ? [ouRows.join(" ou ")] : ouRows)];
          const atuais = game.settings.get("jujutsu-system", "especializacoesReq") ?? {};
          const originais = no.requisitos ?? [];
          const mudou = (finais.length !== originais.length) || finais.some((r2, i) => r2 !== originais[i]);
          if ( mudou ) {
            atuais[nome] = finais;
            await game.settings.set("jujutsu-system", "especializacoesReq", atuais);
          }
          const ocultasAtuais = game.settings.get("jujutsu-system", "especializacoesOcultas") ?? {};
          let ocultou = false;
          for ( const c2 of conexoes ) {
            const parReal = c2.parReal ?? c2.par;
            if ( c2.oculto && !ocultasAtuais[parReal] ) { ocultasAtuais[parReal] = true; ocultou = true; }
            if ( !c2.oculto && ocultasAtuais[parReal] ) { delete ocultasAtuais[parReal]; ocultou = true; }
          }
          if ( ocultou ) await game.settings.set("jujutsu-system", "especializacoesOcultas", ocultasAtuais);
          if ( mudou ) {
            ui.notifications.info(`Requisitos de "${nome}" atualizados.`);
            invalidarGrafo({ catalogo: false });
          }
          if ( mudou || ocultou ) await this.render({ force: true });
        },
        render: (event, dialog) => {
          const el = dialog.element;
          stopMangaTheme?.();
          stopMangaTheme = this.#watchMangaTheme(el);

          // ── Conexões do nó (esconder/mostrar linhas) ──
          const ocultas = foundry.utils.deepClone(game.settings.get("jujutsu-system", "especializacoesOcultas") ?? {});
          conexoes.length = 0;
          for ( const origem of new Set((no.requisitos ?? []).flatMap(r => origensRequisito(r, grafo.porNome))) ) {
            const par = `${origem}|${nome}`;
            conexoes.push({ par, origem, oculto: !!ocultas[par] });
          }
          if ( !conexoes.length ) {
            const par = `${no.categoria}|${nome}`;
            conexoes.push({ par, origem: `${no.categoria} (hub)`, parReal: par, oculto: !!ocultas[par] });
          }
          const conexContainer = el.querySelector("#jj2t-conex-lista");
          const renderConex = () => {
            if ( !conexContainer ) return;
            conexContainer.innerHTML = conexoes.length
              ? conexoes.map((c2, i) => `<div style="display:flex;align-items:center;gap:6px;padding:3px 0;">
                  <label style="display:flex;align-items:center;gap:4px;font-size:11px;flex:1;">
                    <input type="checkbox" data-conex="${i}" ${c2.oculto ? "checked" : ""}> Esconder
                  </label>
                  <span style="flex:2;font-size:12px;">${foundry.utils.escapeHTML(c2.origem)} → ${foundry.utils.escapeHTML(nome)}</span>
                </div>`).join("")
              : "<p style=\"font-size:11px;color:#999;\">Sem conexões.</p>";
            conexContainer.querySelectorAll("[data-conex]").forEach(cb => {
              cb.addEventListener("change", () => {
                const c3 = conexoes[Number(cb.dataset.conex)];
                const parReal = c3.parReal ?? c3.par;
                c3.oculto = cb.checked;
                if ( cb.checked ) ocultas[parReal] = true; else delete ocultas[parReal];
              });
            });
          };
          renderConex();

          const bindRemover = base => {
            base.querySelectorAll("[data-remover]").forEach(btn => {
              btn.addEventListener("click", () => {
                rows.splice(Number(btn.dataset.remover), 1);
                base.querySelector("#jj2t-req-lista").innerHTML = listaHTML();
                bindRemover(base);
              });
            });
          };
          bindRemover(el);
          el.addEventListener("change", ev => {
            const cb = ev.target.closest("[data-ou]");
            if ( cb ) rows[Number(cb.dataset.ou)].ou = cb.checked;
          });
          el.querySelector("#jj2t-req-add")?.addEventListener("click", () => {
            const valor = el.querySelector("#jj2t-req-novo")?.value;
            if ( !valor || rows.some(r2 => r2.texto === valor) ) return;
            rows.push({ texto: valor, ou: false });
            el.querySelector("#jj2t-req-lista").innerHTML = listaHTML();
            bindRemover(el);
          });
        },
        close: () => {
          stopMangaTheme?.();
          resolve();
        }
      });
      dlg.render({ force: true });
    });
  }

  /**
   * Select the skill in the fixed detail panel, or edit its requirements in GM mode.
   * @param event
   * @param target
   */
  static async #onSelecionar(event, target) {
    const nome = target.closest("[data-nome]")?.dataset.nome;
    if ( !nome ) return;
    if ( this.#admMode && game.user.isGM ) return this.#abrirGerenciadorReq(nome);
    this.#selecionado = nome;
    await this.render({ force: true });
  }

  static async #onAprender(event, target) {
    const { nome, custo: custoEscolhido } = target.closest("[data-nome]")?.dataset ?? {};
    if ( !nome || nome === "Energia Reversa" || !this.#actor.isOwner ) return;
    const no = this.#grafo?.porNome?.get(nome);
    if ( !no ) return;
    const av = avaliarNo(this.#actor, no);
    if (av.estado === "adquirido") return;
    const ehGM = game.user.isGM;

    // Bloqueado: só o Mestre pode conceder (requisitos informativos ficam a
    // critério dele — "Forçar (Mestre)" no card)
    if ( av.estado === "bloqueado" && !ehGM ) {
      const falta = av.pendencias.map(p => p.texto).join("; ")
        || av.informativos.join("; ") || "requisitos não cumpridos";
      ui.notifications.warn(`${nome} está bloqueado. Falta: ${falta}`);
      return;
    }
    // Sem escolhas: só o Mestre pode forçar (o botão dele anuncia a concessão
    // fora do orçamento — conceder — ou o gasto forçado de uma bloqueada).
    const grupos = escolhasRestritas(this.#actor);
    const slotRestrito = slotRestritoPara(this.#actor, no, grupos);
    const normal = escolhasDisponiveis(this.#actor, grupos) > 0;
    const pagamento = custoEscolhido ?? slotRestrito?.id ?? (normal ? "normal" : "forcada");
    const opcao = opcoesDeCompra(this.#actor, no, grupos).find(o => o.id === pagamento);
    if (!opcao && (pagamento !== "forcada" || normal || slotRestrito)) {
      ui.notifications.warn("O saldo mudou. Confira as escolhas disponíveis antes de confirmar.");
      return this.render({ force: true });
    }
    if ( !normal && !slotRestrito && !ehGM ) {
      ui.notifications.warn("Você não tem escolhas de especialização disponíveis!");
      return;
    }
    const pendentes = av.estado === "bloqueado"
      ? `<p class="jj2t-md-sub">Concessão do Mestre — pendências: ${[
        ...av.pendencias.map(p => p.texto), ...av.informativos
      ].map(t => foundry.utils.escapeHTML(t)).join("; ")}</p>`
      : "";
    const custo = opcao ? `Usa 1 escolha ${foundry.utils.escapeHTML(opcao.rotulo)}.` : "Sem escolhas disponíveis.";
    const requisitos = requisitosEfetivos(this.#actor, no);
    const ok = await this.#confirmarManga("Aprender Especialização",
      `<p class="jj2t-md-titulo">Aprender <strong>${foundry.utils.escapeHTML(nome)}</strong>?</p>${pendentes
      }<p class="jj2t-md-sub">${requisitos.length ? `Requisitos: ${requisitos.map(t => foundry.utils.escapeHTML(t)).join(", ")}` : "Sem requisitos."}</p>
      <p class="jj2t-md-sub">${custo}</p>`);
    if ( !ok ) return;
    if (!await aprender(this.#actor, nome, pagamento)) {
      ui.notifications.warn("Confira o saldo e os requisitos da habilidade. Nenhuma escolha foi gasta.");
      return this.render({ force: true });
    }
    ui.notifications.info(`Especialização aprendida: ${nome}`);
    this.#selecionado = nome;
    await this.render({ force: true });
  }

  static async #onEsquecer(event, target) {
    const nome = target.closest("[data-nome]")?.dataset.nome;
    if ( !nome ) return;
    await this.#confirmarEsquecer(nome);
  }

  static async #onDespertarReversa() {
    const actor = this.#actor;
    if (this.#despertando || this.#categoria !== "Energia Reversa" || !podeDespertarReversa(actor)) return;
    this.#despertando = true;
    try {
      const ok = await this.#confirmarManga("Despertar Energia Reversa",
        `<p class="jj2t-md-titulo">Despertar a Energia Reversa de <strong>${foundry.utils.escapeHTML(actor.name)}</strong>?</p>`
        + '<p class="jj2t-md-sub">O despertar é gratuito. O jogador poderá usar escolhas normais e extras nas habilidades deste caminho.</p>');
      if (!ok) return;
      if (await conceder(actor, "Energia Reversa")) {
        ui.notifications.info(`${foundry.utils.escapeHTML(actor.name)} despertou a Energia Reversa.`);
      } else if (podeDespertarReversa(actor)) ui.notifications.warn("Não foi possível registrar o despertar. Confira o compêndio Geral 2.0 e a permissão da ficha.");
      await this.render({ force: true });
    } finally {
      this.#despertando = false;
    }
  }

  /** Concessão do Mestre: desbloqueia a habilidade sem gastar escolha. */
  static async #onConceder(event, target) {
    const nome = target.closest("[data-nome]")?.dataset.nome;
    if ( !nome || !game.user.isGM ) return;
    if (nome === "Energia Reversa") return SkillTreeApp.#onDespertarReversa.call(this);
    const no = this.#grafo?.porNome?.get(nome);
    if ( !no ) return;
    const ok = await this.#confirmarManga("Conceder Especialização",
      `<p class="jj2t-md-titulo">Conceder <strong>${foundry.utils.escapeHTML(nome)}</strong> para ${foundry.utils.escapeHTML(this.#actor.name)}?</p>`
      + '<p class="jj2t-md-sub">A habilidade é desbloqueada no lugar do jogador e NÃO consome ponto de especialização.</p>');
    if ( !ok ) return;
    if (await conceder(this.#actor, nome)) ui.notifications.info(`Especialização concedida: ${nome}`);
    else ui.notifications.warn("Não foi possível registrar a concessão. Confira a ficha e o compêndio Geral 2.0.");
    this.#selecionado = nome;
    await this.render({ force: true });
  }

  /** Retira uma concessão do Mestre (o ponto regular não é reembolsado). */
  static async #onRevogar(event, target) {
    const nome = target.closest("[data-nome]")?.dataset.nome;
    if ( !nome || !game.user.isGM ) return;
    await obterGrafo();
    const { motivo, nomes, concessoes } = planejarDevolucao(this.#actor, nome, true);
    if (motivo) return ui.notifications.warn(motivo);
    if (nomes.length > 1) return this.#confirmarVinculadas(nome, nomes, concessoes, true);
    const ok = await this.#confirmarManga("Revogar Concessão",
      `<p class="jj2t-md-titulo">Revogar a concessão de <strong>${foundry.utils.escapeHTML(nome)}</strong>?</p>`
      + '<p class="jj2t-md-sub">A habilidade sai da ficha. Escolhas regulares não são afetadas.</p>');
    if ( !ok ) return;
    if (!await revogarConcessao(this.#actor, nome)) return this.render({ force: true });
    ui.notifications.info(`Concessão revogada: ${nome}`);
    if ( this.#selecionado === nome ) this.#selecionado = null;
    await this.render({ force: true });
  }

  /**
   * Modal de confirmação para desfazer a escolha.
   * @param nome
   */
  async #confirmarEsquecer(nome) {
    if (!this.#actor.isOwner || !adquiridas(this.#actor).includes(nome)) return;
    await obterGrafo();
    const { motivo, nomes, concessoes } = planejarDevolucao(this.#actor, nome);
    if (motivo) return ui.notifications.warn(motivo);
    if (concessoes?.length) return this.#confirmarVinculadas(nome, nomes, concessoes, false);
    const conjunto = nomes.length > 1;
    const lista = nomes.map(n => foundry.utils.escapeHTML(n)).join(", ");
    const pergunta = conjunto ? "Desfazer juntas as escolhas de" : "Desfazer a escolha de";
    const aviso = conjunto
      ? "Essas habilidades dependem da mesma escolha extra e só podem ser removidas juntas."
      : "O saldo será recalculado conforme a origem da escolha e as habilidades restantes.";
    const ok = await this.#confirmarManga(conjunto ? "Desfazer Escolhas Vinculadas" : "Desfazer Escolha",
      `<p class="jj2t-md-titulo">${pergunta} <strong>${lista}</strong>?</p><p class="jj2t-md-sub">${aviso}</p>`);
    if ( !ok ) return;
    if (!await esquecer(this.#actor, nome, nomes)) return this.render({ force: true });
    ui.notifications.info(`${conjunto ? "Escolhas desfeitas" : "Escolha desfeita"}: ${lista}`);
    if (nomes.includes(this.#selecionado)) this.#selecionado = null;
    await this.render({ force: true });
  }

  async #confirmarVinculadas(nome, nomes, concessoes, revogar) {
    const listar = lista => lista.map(n => foundry.utils.escapeHTML(n)).join(", ");
    const compras = nomes.filter(n => !concessoes.includes(n));
    const ok = await this.#confirmarManga("Desfazer Escolhas Vinculadas",
      `<p class="jj2t-md-titulo">Revogar a concessão de <strong>${listar(concessoes)}</strong>
      e devolver a compra de <strong>${listar(compras)}</strong>?</p>
      <p class="jj2t-md-sub">As habilidades dependem uma da outra. A ficha perderá ambas e o saldo será recalculado.</p>`);
    if (!ok || !game.user.isGM) return;
    const salvo = await (revogar ? revogarConcessao : esquecer)(this.#actor, nome, nomes);
    if (salvo && nomes.includes(this.#selecionado)) this.#selecionado = null;
    if (!salvo) ui.notifications.warn("A ficha mudou. Confira as escolhas antes de tentar novamente.");
    await this.render({ force: true });
  }

  static #onFechar() {
    this.close();
  }

  /**
   * Modal de confirmação no estilo mangá (Sim/Não).
   * @param titulo
   * @param html
   */
  async #confirmarManga(titulo, html) {
    let stopMangaTheme;
    try {
      return await foundry.applications.api.DialogV2.wait({
        classes: ["jj2t-dialog"],
        window: { title: titulo },
        content: html,
        buttons: [
          { action: "sim", label: "Sim", icon: "fa-solid fa-check", default: true },
          { action: "nao", label: "Não", icon: "fa-solid fa-xmark" }
        ],
        render: (_event, dialog) => {
          stopMangaTheme?.();
          stopMangaTheme = this.#watchMangaTheme(dialog.element);
        },
        rejectClose: false,
        close: () => null
      }) === "sim";
    } finally {
      stopMangaTheme?.();
    }
  }

  /* ── Lifecycle ─────────────────────────────────────────────────────────── */

  #limparInteracoes() {
    if (this.#atualizacaoAtor != null) Hooks.off("updateActor", this.#atualizacaoAtor);
    this.#atualizacaoAtor = undefined;
    for (const [evento, id] of this.#atualizacoesBeneficios) Hooks.off(evento, id);
    this.#atualizacoesBeneficios = [];
    for ( const [alvo, ev, fn] of this.#listeners ) alvo.removeEventListener(ev, fn);
    this.#listeners = [];
    this.#montado = false;
  }

  async close(options = {}) {
    this.#limparInteracoes();
    return super.close(options);
  }

  _onClose(options) {
    this.#grafo = null;
    this.#stopMangaTheme?.();
    this.#stopMangaTheme = null;
    this.#limparInteracoes();
    super._onClose(options);
  }
}
