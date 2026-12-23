/**
 * jj/energy-consumption.mjs
 * Registra os caminhos de consumo de PA e injeta labels nas atividades.
 */
import { paintLegacy2DocumentIcons } from "../../shared/legacy2-document-theme.mjs";

(function _registerCursedEnergyConsumption() {
  const PATH_GERADA = "energy.generated";
  const PATH_TOTAL  = "energy.total";
  function _addPaths() {
    const res = CONFIG.DND5E?.consumableResources;
    if ( !Array.isArray(res) ) return;
    for ( const path of [PATH_GERADA, PATH_TOTAL] ) {
      if ( !res.includes(path) ) res.push(path);
    }
    const attrType = CONFIG.DND5E?.activityConsumptionTypes?.attribute;
    if ( attrType ) {
      attrType.scalingModes ??= [];
      if ( !attrType.scalingModes.some(m => m.value === "pa") ) {
        attrType.scalingModes.push({ value: "pa", label: "PA Extra (+1 por step)" });
      }
    }
  }
  Hooks.on("setup", _addPaths);
  Hooks.once("ready", _addPaths);
  function _injectLabels(app, html) {
    const name = app.constructor?.name ?? "";
    if ( !name.toLowerCase().includes("activity") ) return;
    const root = html instanceof HTMLElement ? html : html?.[0];
    if ( !root ) return;
    root.querySelectorAll("option").forEach(opt => {
      if ( opt.value === PATH_GERADA ) opt.textContent = "⚡ Energia Gerada (PA)";
      if ( opt.value === PATH_TOTAL  ) opt.textContent = "🔮 Energia Total (PA)";
    });
  }
  Hooks.on("renderApplication",   _injectLabels);
  Hooks.on("renderDocumentSheet", _injectLabels);
  Hooks.on("dnd5e.preUseActivity", (activity, usageConfig) => {
    const actor = activity.item?.actor ?? activity.actor;
    if ( !actor ) return;
    // Não bloqueamos mais aqui — o chat card customizado já trata isso
  });
})();

/* ============================================================

/* ============================================================
 * CAMPO DE CUSTO DE PA NA ABA DE ATIVIDADES
 * Injeta campo de custo (PA Gerada/Total) na listagem de
 * atividades do item sheet. Ao salvar, configura o Consumption
 * da atividade automaticamente — apenas se vazio.
 * ============================================================ */

(function _registerActivityCostField() {

  // Lê o consumption atual de PA de uma atividade
  function _getExistingPaCost(activity) {
    const targets = activity.consumption?.targets ?? [];
    const paTarget = targets.find(t =>
      t.type === "attribute" &&
      (t.target === "energy.generated" || t.target === "energy.total")
    );
    if ( !paTarget ) return { amount: "", pool: "generated" };
    return {
      amount: paTarget.value ?? "",
      pool: paTarget.target === "energy.total" ? "total" : "generated"
    };
  }

  // Injeta os campos de custo em todas as atividades visíveis
  function _injectCostFields(html, item) {
    // Seletor correto: li.item.activity[data-activity-id]
    const rows = html.querySelectorAll("li.activity[data-activity-id], li.item.activity[data-activity-id]");
    if ( !rows.length ) return;

    // Mesmo ator para todas as linhas deste item — calcular uma vez só, não por linha.
    const hasActor = !!item.actor;
    const actorRes = item.actor?.getFlag?.("jujutsu-system", "customResources") ?? [];
    const noResOptionLabel = hasActor ? "Sem recursos" : "Sem personagem";

    rows.forEach(row => {
      // Evitar duplicação
      if ( row.querySelector(".jj-pa-cost-field") ) return;

      const activityId = row.dataset.activityId;
      if ( !activityId ) return;

      const activity = item.system.activities?.get(activityId);
      if ( !activity ) return;

      const { amount, pool } = _getExistingPaCost(activity);

      // Recurso customizado já configurado (flag na activity)
      const rc    = activity.flags?.["jujutsu-system"]?.resourceCost ?? {};
      const rcId  = rc.id ?? "";
      const rcAmt = Number(rc.amount) > 0 ? rc.amount : "";
      const poolAbbr = pool === "total" ? "T" : "G";
      const resOptions = actorRes.length
        ? `<option value="">Nenhum</option>` + actorRes.map(r =>
            `<option value="${foundry.utils.escapeHTML(String(r.id))}" ${r.id === rcId ? "selected" : ""}>${foundry.utils.escapeHTML(String(r.name ?? ""))}</option>`
          ).join("")
        : `<option value="">${noResOptionLabel}</option>`;

      // A ficha clássica usa a abreviação da reserva.
      const wrapper = document.createElement("div");
      wrapper.className = "jj-pa-cost-field";
      wrapper.innerHTML = `
        <input type="number" class="jj-pa-amount" value="${foundry.utils.escapeHTML(String(amount))}" placeholder="${html.classList.contains("jj2-document") ? "0" : "PA"}" min="0"
               aria-label="Custo em PA" title="Custo em PA" ${amount ? 'disabled' : ''}>
        <span class="jj-pool-wrap">
          <select class="jj-pa-pool" aria-label="Reserva de PA" title="Reserva de PA" ${amount ? 'disabled' : ''}>
            <option value="generated" ${pool === "generated" ? "selected" : ""}>Gerada</option>
            <option value="total"     ${pool === "total"     ? "selected" : ""}>Total</option>
          </select>
          <span class="jj-pool-abbr">${poolAbbr}</span>
        </span>
        ${amount ? `<button type="button" class="jj-pa-clear" aria-label="Remover custo de PA" title="Remover custo de PA">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"
               stroke-linecap="round" aria-hidden="true"><path d="M6 6 18 18M6 18 18 6"/></svg>
        </button>` : ""}
      `;

      // Campo de Recurso customizado (consumido ao usar a atividade)
      const resWrapper = document.createElement("div");
      resWrapper.className = "jj-resource-cost-field";
      resWrapper.innerHTML = `
        <span class="jj-resource-choice">
          <select class="jj-res-select" aria-label="Recurso consumido" title="Recurso consumido ao usar" ${actorRes.length ? "" : "disabled"}>
            ${resOptions}
          </select>
          <span class="jj-resource-name" aria-hidden="true"></span>
        </span>
        <input type="number" class="jj-res-amount" value="${foundry.utils.escapeHTML(String(rcAmt))}" placeholder="Qtd" min="0"
               aria-label="Quantidade consumida" title="Quantidade consumida" ${actorRes.length ? "" : "disabled"}>
      `;

      const input      = wrapper.querySelector(".jj-pa-amount");
      const select     = wrapper.querySelector(".jj-pa-pool");
      const poolAbbrEl = wrapper.querySelector(".jj-pool-abbr");
      const clearBtn   = wrapper.querySelector(".jj-pa-clear");
      const resSelect  = resWrapper.querySelector(".jj-res-select");
      const resAmount  = resWrapper.querySelector(".jj-res-amount");
      const resourceName = resWrapper.querySelector(".jj-resource-name");
      function showResourceName() {
        resourceName.textContent = resSelect.selectedOptions[0]?.textContent ?? "";
      }
      showResourceName();

      // Atualiza a abreviação G/T conforme a reserva escolhida
      select.addEventListener("change", () => {
        if ( poolAbbrEl ) poolAbbrEl.textContent = select.value === "total" ? "T" : "G";
      });

      async function _saveCost() {
        const val = parseInt(input.value);
        if ( !val || val <= 0 ) return;
        const target = select.value === "total" ? "energy.total" : "energy.generated";
        const existing = activity.consumption?.targets ?? [];
        const hasPa = existing.some(t =>
          t.type === "attribute" &&
          (t.target === "energy.generated" || t.target === "energy.total")
        );
        if ( hasPa ) return;
        const updated = await activity.update({
          "consumption.targets": [
            ...existing,
            { type: "attribute", target, value: val, scaling: { mode: "", formula: "" } }
          ]
        });
        // Foundry may veto an edit without throwing, e.g. when the shared reversal limit is exceeded.
        const saved = item.system.activities.get(activityId);
        const cost = saved && _getExistingPaCost(saved);
        if ( !updated || Number(cost?.amount) !== val || cost.pool !== select.value ) {
          input.value = cost?.amount ?? "";
          return;
        }
        ui.notifications.info(`Custo de ${val} PA (${select.value === "total" ? "Total" : "Gerada"}) salvo em "${activity.name}".`);
      }

      // Upsert/remoção do Recurso customizado consumido pela atividade (flag na activity)
      async function _saveResource() {
        const id  = resSelect.value;
        const amt = parseInt(resAmount.value) || 0;
        if ( !id || amt <= 0 ) {
          if ( activity.flags?.["jujutsu-system"]?.resourceCost ) {
            await activity.update({ "flags.jujutsu-system.-=resourceCost": null });
          }
          return;
        }
        const res = (item.actor?.getFlag?.("jujutsu-system", "customResources") ?? []).find(r => r.id === id);
        if (!res) return;
        const updated = await activity.update({ "flags.jujutsu-system.resourceCost": { id, name: res.name, amount: amt } });
        const saved = item.system.activities.get(activityId)?.flags?.["jujutsu-system"]?.resourceCost;
        if (!updated || saved?.id !== id || Number(saved.amount) !== amt) {
          resSelect.value = saved?.id ?? "";
          resAmount.value = saved?.amount ?? "";
          showResourceName();
          return;
        }
        ui.notifications.info(`Recurso "${res?.name ?? id}" (${amt}) configurado em "${activity.name}".`);
      }

      input.addEventListener("keydown", e => { if ( e.key === "Enter" ) { e.preventDefault(); _saveCost(); } });
      input.addEventListener("blur", _saveCost);
      resSelect.addEventListener("change", () => {
        showResourceName();
        _saveResource();
      });
      resAmount.addEventListener("keydown", e => { if ( e.key === "Enter" ) { e.preventDefault(); _saveResource(); } });
      resAmount.addEventListener("blur", _saveResource);

      if ( clearBtn ) {
        clearBtn.addEventListener("click", async e => {
          e.stopPropagation();
          const existing = activity.consumption?.targets ?? [];
          const filtered = existing.filter(t =>
            !(t.type === "attribute" &&
              (t.target === "energy.generated" || t.target === "energy.total"))
          );
          const updated = await activity.update({ "consumption.targets": filtered });
          if ( !updated ) return;
          ui.notifications.info(`Custo de PA removido de "${activity.name}".`);
        });
      }

      // Inserir dentro de .item-row, antes dos controles (Custo + Recursos)
      const itemRow = row.querySelector(".item-row") ?? row;
      const controls = itemRow.querySelector(".item-controls, .activity-controls, .controls");
      const costs = document.createElement("div");
      costs.className = "jj-activity-costs";
      costs.append(wrapper, resWrapper);
      itemRow.insertBefore(costs, controls);
    });
    if ( html.classList.contains("jj2-document") ) paintLegacy2DocumentIcons(html);
  }

  // Mapa de observers por form ID para evitar duplicação
  const _formObservers = new Map();

  // Configura observer dentro de um form de item sheet
  function _watchForm(form, item) {
    if ( _formObservers.has(form.id) ) return;

    // _injectCostFields insere nós no próprio form observado — sem desconectar
    // durante a injeção, essas inserções disparam o observer de novo, causando
    // um passe redundante extra a cada mudança real.
    let obs;
    function runInject() {
      obs.disconnect();
      _injectCostFields(form, item);
      obs.observe(form, { childList: true, subtree: true });
    }

    obs = new MutationObserver(() => runInject());

    // Injetar imediatamente
    runInject();
    _formObservers.set(form.id, obs);

    // Limpar quando o form for removido do DOM
    const cleanup = new MutationObserver((muts) => {
      for ( const m of muts ) {
        for ( const n of m.removedNodes ) {
          if ( n === form || n.contains?.(form) ) {
            obs.disconnect();
            cleanup.disconnect();
            _formObservers.delete(form.id);
          }
        }
      }
    });
    cleanup.observe(document.body, { childList: true, subtree: true });
  }

  // Observer no body para detectar novos item sheets
  Hooks.once("ready", () => {
    const _bodyObserver = new MutationObserver((mutations) => {
      for ( const mutation of mutations ) {
        for ( const node of mutation.addedNodes ) {
          if ( !(node instanceof HTMLElement) ) continue;
          let form = node.id?.startsWith("ItemSheet5e") ? node
            : node.querySelector?.('form[id^="ItemSheet5e"]');
          if ( !form ) continue;
          const app = foundry.applications.instances.get(form.id);
          if ( !app ) return;
          const item = app.document;
          if ( !item?.system?.activities ) continue;
          setTimeout(() => _watchForm(form, item), 100);
        }
      }
    });
    _bodyObserver.observe(document.body, { childList: true, subtree: true });
  });

  // Fallback: clique na aba de atividades
  document.addEventListener("click", (e) => {
    const btn = e.target?.closest("[data-tab='activities']");
    if ( !btn ) return;
    const form = btn.closest('form[id^="ItemSheet5e"]');
    if ( !form ) return;
    const app = foundry.applications.instances.get(form.id);
    if ( !app ) return;
    const item = app.document;
    if ( !item?.system?.activities ) return;
    setTimeout(() => _watchForm(form, item), 150);
  }, true);

})();
