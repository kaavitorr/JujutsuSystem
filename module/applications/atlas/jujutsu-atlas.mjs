import { enterAtlasScene, saveLocation, worldLocations } from "./atlas-world.mjs";
import { canEditJapan } from "../japan-hud.mjs";

let viewer, pending;
const modes = { country: "Mapa do Japão", city: "Mapa da cidade", school: "Mapa da escola" };
const pointKinds = { city: "Cidade", landmark: "Marco", school: "Escola de Jujutsu", location: "Local da escola" };
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const fold = value => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");

function node(tag, className, contents) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (contents != null) element.textContent = contents;
  return element;
}

function button(contents, label, onclick, className) {
  const element = node("button", className, contents);
  element.type = "button";
  if (label) element.setAttribute("aria-label", label);
  element.addEventListener("click", onclick);
  return element;
}

function makeAtlas(catalog, base, canOpen) {
  const { maps, root } = catalog;
  const size = catalog.tileSize || 512;
  if (!maps?.[root] || !Number.isInteger(size) || size <= 0) throw new Error("O catálogo do atlas está incompleto.");
  const shell = node("dialog", "jj-atlas");
  const close = button("×", "Fechar o atlas", () => shell.close(), "jja-icon jja-close");
  const title = node("h1", "jja-title", "Atlas do Japão");
  title.id = "jja-title";
  shell.setAttribute("aria-labelledby", title.id);
  const header = node("header", "jja-header");
  const brand = node("div", "jja-brand");
  brand.append(node("span", "", "JUJUTSU LEGACY"), title);
  const breadcrumb = node("nav", "jja-trail");
  breadcrumb.setAttribute("aria-label", "Níveis do atlas");
  header.append(brand, breadcrumb, close);

  const main = node("div", "jja-main");
  const viewport = node("section", "jja-viewport");
  viewport.tabIndex = 0;
  const terrain = node("div", "jja-terrain");
  const tiles = node("div", "jja-tiles");
  tiles.setAttribute("aria-hidden", "true");
  const pins = node("div", "jja-pins");
  terrain.append(tiles, pins);
  const zoomLabel = node("output", "jja-zoom");
  zoomLabel.setAttribute("aria-label", "Escala do mapa");
  const dec = button("−", "Afastar", () => zoomBy(1 / 1.5), "jja-icon");
  const inc = button("+", "Aproximar", () => zoomBy(1.5), "jja-icon");
  const fitButton = button("⌂", "Enquadrar o mapa inteiro", fitMap, "jja-icon");
  const controls = node("div", "jja-controls");
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Controles do mapa");
  controls.append(dec, zoomLabel, inc, fitButton);
  const orientation = node("div", "jja-compass");
  orientation.setAttribute("aria-hidden", "true");
  orientation.append(node("span", "", "N"), node("b", "", "◆"));
  const help = node("span", "jja-help", "Arraste para explorar · Role para aproximar");
  const credits = node("footer", "jja-attribution");
  credits.setAttribute("aria-label", "Créditos cartográficos");
  viewport.append(terrain, orientation, controls, help, credits);

  const sidebar = node("aside", "jja-sidebar");
  sidebar.setAttribute("aria-label", "Informações e busca");
  const label = node("label", "jja-search", "Buscar no atlas");
  label.htmlFor = "jja-search";
  const input = node("input", "jja-search-input");
  input.type = "search";
  input.id = "jja-search";
  input.placeholder = "Cidade, escola ou local";
  input.autocomplete = "off";
  const heading = node("h2", "jja-panel-title");
  heading.tabIndex = -1;
  const sidebarBody = node("div", "jja-discovery");
  const sidebarTop = node("div", "jja-discovery-top");
  sidebarTop.append(label, input);
  sidebar.append(sidebarTop, sidebarBody);
  const places = button("Locais", "Mostrar locais e busca", () => {
    const opened = shell.classList.toggle("jja-panel-open");
    places.setAttribute("aria-expanded", String(opened));
    (opened ? input : viewport).focus({ preventScroll: true });
  }, "jja-places");
  places.setAttribute("aria-expanded", "false");
  places.setAttribute("aria-controls", "jja-sidebar");
  sidebar.id = "jja-sidebar";
  header.insertBefore(places, close);
  main.append(viewport, sidebar);
  shell.append(header, main);

  const cameras = new Map();
  const navigation = new Map([[root, [root]]]);
  const placesIndex = [];
  const originals = new Map(Object.entries(maps).map(([id, data]) => [id, data.markers ?? []]));
  const isGM = () => globalThis.game?.user?.isGM === true;
  const parents = [root];
  for (let i = 0; i < parents.length; i++) {
    const parent = parents[i];
    for (const marker of maps[parent].markers ?? []) {
      if (!marker.target || !maps[marker.target] || navigation.has(marker.target)) continue;
      navigation.set(marker.target, [...navigation.get(parent), marker.target]);
      parents.push(marker.target);
    }
  }

  let map, mapId, camera, selected, levels, placement, frame = 0, disposed = false;
  const visibleTiles = new Map(), visiblePins = new Map(), touches = new Map();
  const previousFocus = document.activeElement;
  const lifecycle = new AbortController();
  const listen = (element, event, fn, options) => element.addEventListener(event, fn, { ...options, signal: lifecycle.signal });
  const addPlace = button("+ Novo local", null, () => startPlacement({}), "jja-add-place");
  const cancelPlace = button("Cancelar", null, () => stopPlacement(true), "jja-cancel-place");
  const prompt = node("div", "jja-placement");
  prompt.append(node("span", "", "Clique no mapa para marcar a posição"), cancelPlace);
  prompt.hidden = true;
  viewport.append(prompt);
  if (canEditJapan()) sidebarTop.append(addPlace);

  function refreshLocations() {
    const custom = worldLocations();
    placesIndex.length = 0;
    for (const [id, current] of Object.entries(maps)) {
      const local = custom.filter(p => p.mapId === id);
      current.markers = [
        ...originals.get(id).map(p => ({ ...p, link: local.find(row => row.builtin && row.id === p.id)?.link })),
        ...local.filter(p => !p.builtin).map(p => ({ ...p, custom: true, kind: "location" }))
      ];
      for (const point of current.markers) placesIndex.push({ mapId: id, point,
        text: fold([point.title, point.category, point.summary, current.title, ...(point.aliases ?? []),
          ...(point.scenes ?? []).map(scene => scene.title)].filter(Boolean).join(" ")) });
    }
    if (!map) return;
    pins.replaceChildren();
    visiblePins.clear();
    selected = map.markers.find(p => p.id === selected?.id);
    if (selected) showDetails(selected);
    else showList();
    invalidate();
  }
  refreshLocations();
  globalThis.Hooks?.on("jujutsuAtlasLocationsChanged", refreshLocations);
  const resize = new ResizeObserver(invalidate);
  resize.observe(viewport);

  function invalidate() {
    if (!disposed && !frame) frame = requestAnimationFrame(() => { frame = 0; draw(); });
  }

  function metrics() {
    const width = viewport.clientWidth, height = viewport.clientHeight;
    const fit = Math.min(width / map.width, height / map.height);
    const density = Math.min(2.5, window.devicePixelRatio || 1);
    // A densidade antecipa os detalhes, sem reduzir o alcance do gesto em telas móveis.
    const max = Math.max(1, levels.at(-1).width / (map.width * fit));
    camera.zoom = Math.min(camera.zoom, max);
    return { width, height, fit, scale: fit * camera.zoom, max, density };
  }

  function draw() {
    const { width, height, scale, max, density } = metrics();
    if (!scale) return;
    const left = camera.x - width / (2 * scale), top = camera.y - height / (2 * scale);
    const right = left + width / scale, bottom = top + height / scale;
    terrain.style.transform = "translate(" + (-left * scale) + "px," + (-top * scale) + "px) scale(" + scale + ")";
    // Terreno e nomes compartilham a câmera. Só o tamanho dos marcadores é compensado.
    pins.style.setProperty("--pin-scale", 1 / scale);
    const requiredWidth = map.width * scale * density;
    const level = levels.find(item => item.width >= requiredWidth - .01) ?? levels.at(-1);
    const fallback = levels[0];
    const needed = new Set();
    let waiting = false;
    for (const [lod, baseLayer] of level === fallback ? [[fallback, true]] : [[fallback, true], [level, false]]) {
      const tileW = size * map.width / lod.width, tileH = size * map.height / lod.height;
      const x0 = Math.max(0, Math.floor(left / tileW) - 1), y0 = Math.max(0, Math.floor(top / tileH) - 1);
      const x1 = Math.min(Math.ceil(lod.width / size) - 1, Math.floor(right / tileW) + 1);
      const y1 = Math.min(Math.ceil(lod.height / size) - 1, Math.floor(bottom / tileH) + 1);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const key = [lod.id, x, y].join("/");
        needed.add(key);
        const current = visibleTiles.get(key);
        if (current) {
          if (!baseLayer && !current.img.complete) waiting = true;
          continue;
        }
        const img = node("img", "jja-tile");
        img.alt = "";
        img.decoding = "async";
        img.draggable = false;
        const rect = { left: x * tileW, top: y * tileH,
          right: Math.min(map.width, (x + 1) * tileW), bottom: Math.min(map.height, (y + 1) * tileH) };
        Object.assign(img.style, {
          left: rect.left + "px", top: rect.top + "px",
          width: (rect.right - rect.left) + "px", height: (rect.bottom - rect.top) + "px"
        });
        if (!baseLayer) {
          waiting = true;
          img.addEventListener("load", invalidate, { once: true });
        }
        img.addEventListener("error", () => { img.style.visibility = "hidden"; invalidate(); }, { once: true });
        const url = new URL("tiles/" + mapId + "/" + lod.id + "/" + x + "/" + y + ".webp", base);
        if (map.tileVersion) url.searchParams.set("v", map.tileVersion);
        img.src = url;
        visibleTiles.set(key, { img, rect, baseLayer });
        tiles.append(img);
      }
    }
    // Durante a troca de resolução, mantenha os recortes já carregados atrás dos novos.
    for (const [key, { img, rect, baseLayer }] of visibleTiles) {
      if (needed.has(key)) {
        img.style.zIndex = baseLayer ? "0" : "2";
        continue;
      }
      if (waiting && img.naturalWidth && rect.right > left && rect.left < right
        && rect.bottom > top && rect.top < bottom) {
        img.style.zIndex = "1";
        continue;
      }
      img.remove();
      visibleTiles.delete(key);
    }
    drawPins(left, top, scale, width, height);
    zoomLabel.value = Math.round(camera.zoom * 100) + "%";
    dec.disabled = camera.zoom <= 1.00001;
    inc.disabled = camera.zoom >= max - .001;
  }

  function drawPins(left, top, scale, width, height) {
    const keep = new Set(), occupied = [];
    const points = [...(map.markers ?? [])].sort((a, b) => Number(b === selected) - Number(a === selected)
      || (a.minZoom ?? 1) - (b.minZoom ?? 1));
    for (const point of points) {
      if (point !== selected && camera.zoom < (point.minZoom ?? 1)) continue;
      const x = (point.x - left) * scale, y = (point.y - top) * scale;
      if (x < -190 || y < -30 || x > width + 18 || y > height + 30) continue;
      const nameWidth = Math.min(180, point.title.length * 7 + 22);
      const overlaps = occupied.some(([px, py, pw]) => Math.abs(py - y) < 25 && x < px + pw && x + nameWidth > px);
      const closePin = occupied.some(([px, py]) => Math.abs(px - x) < 17 && Math.abs(py - y) < 17);
      if (closePin && point !== selected) continue;
      keep.add(point.id);
      let pin = visiblePins.get(point.id);
      if (!pin) {
        pin = button(null, point.title, () => activate(mapId, point, false), "jja-pin");
        pin.title = point.title;
        pin.dataset.kind = point.kind;
        if (point.custom) pin.classList.add("jja-custom-pin");
        pin.style.left = point.x + "px";
        pin.style.top = point.y + "px";
        pin.append(node("i", "jja-pin-symbol"), node("span", "jja-pin-label", point.title));
        pins.append(pin);
        visiblePins.set(point.id, pin);
      }
      pin.classList.toggle("jja-hide-label", overlaps && point !== selected);
      pin.classList.toggle("jja-selected", point === selected);
      occupied.push([x, y, overlaps ? 17 : nameWidth]);
    }
    for (const [id, pin] of visiblePins) {
      if (keep.has(id)) continue;
      pin.remove();
      visiblePins.delete(id);
    }
  }

  function updateCamera(x, y) {
    camera.x = clamp(x, 0, map.width);
    camera.y = clamp(y, 0, map.height);
    invalidate();
  }

  function fitMap() {
    camera.zoom = 1;
    updateCamera(map.width / 2, map.height / 2);
  }

  function zoomBy(factor, origin, destination = origin) {
    const { width, height, scale, fit, max } = metrics();
    if (!scale) return;
    const center = { x: width / 2, y: height / 2 };
    origin ??= center;
    destination ??= origin;
    const x = camera.x + (origin.x - center.x) / scale;
    const y = camera.y + (origin.y - center.y) / scale;
    camera.zoom = clamp(camera.zoom * factor, 1, max);
    updateCamera(x - (destination.x - center.x) / (fit * camera.zoom),
      y - (destination.y - center.y) / (fit * camera.zoom));
  }

  function cameraPoint(event) {
    const rect = viewport.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function go(id, focus = true) {
    if (!canOpen()) { shell.close(); return; }
    if (!maps[id]) return;
    stopPlacement(false);
    mapId = id;
    viewport.dataset.city = id;
    map = maps[id];
    levels = [...map.levels].sort((a, b) => a.width - b.width);
    if (!cameras.has(id)) cameras.set(id, { x: map.width / 2, y: map.height / 2, zoom: 1 });
    camera = cameras.get(id);
    selected = null;
    input.value = "";
    tiles.replaceChildren();
    pins.replaceChildren();
    visibleTiles.clear();
    visiblePins.clear();
    viewport.setAttribute("aria-label", map.title + " · " + modes[map.kind]);
    breadcrumb.replaceChildren();
    for (const crumb of navigation.get(id) ?? (id === root ? [root] : [root, id])) {
      if (crumb === id) {
        const current = node("span", "jja-crumb-current", maps[crumb].title);
        current.setAttribute("aria-current", "location");
        breadcrumb.append(current);
      } else breadcrumb.append(button(maps[crumb].title, "Voltar a " + maps[crumb].title, () => go(crumb)));
    }
    credits.textContent = (map.attribution ?? [])
      .map(item => item.label)
      .filter(label => typeof label === "string" && label.trim())
      .join(" · ");
    credits.hidden = !credits.textContent;
    showList();
    if (focus) viewport.focus({ preventScroll: true });
    invalidate();
  }

  function activate(owner, point, fromList) {
    if (point.target && maps[point.target]) {
      if (fromList) togglePanel(false);
      go(point.target);
      return;
    }
    if (placement) stopPlacement(false);
    if (owner !== mapId) go(owner, false);
    selected = point;
    if (fromList) {
      camera.zoom = Math.max(camera.zoom, point.minZoom ?? 1);
      updateCamera(point.x, point.y);
    }
    showDetails(point);
    togglePanel(true);
    heading.focus({ preventScroll: true });
    invalidate();
  }

  function togglePanel(open) {
    shell.classList.toggle("jja-panel-open", open);
    places.setAttribute("aria-expanded", String(open));
  }

  function scenePath(scene) {
    return new URL("cenarios/" + mapId + "/" + scene.id + ".webp", base);
  }

  async function enterScene(destination, control) {
    if (!isGM() || !canOpen()) return;
    control.disabled = true;
    try {
      if (await enterAtlasScene(destination, () => shell.open && canOpen())) closeJujutsuAtlas();
    } catch (error) {
      console.error("Jujutsu Legacy | Falha ao abrir a cena", error);
      ui.notifications.error("Não foi possível abrir a cena. " + error.message);
    } finally {
      control.disabled = false;
    }
  }

  function presentScene(scenes, index) {
    if (!canOpen()) return;
    const stage = node("dialog", "jja-stage");
    const art = node("img", "jja-stage-art");
    art.draggable = false;
    const bar = node("div", "jja-stage-bar");
    const title = node("strong", "jja-stage-title");
    title.setAttribute("aria-live", "polite");
    const exit = button("×", "Fechar cenário", () => stage.close(), "jja-icon");
    const share = button("Levar todos à cena", null, () => enterScene({ mapId, room: scenes[index] }, share), "jja-stage-share");
    function display(next) {
      index = (next + scenes.length) % scenes.length;
      const scene = scenes[index];
      stage.setAttribute("aria-label", scene.title);
      title.textContent = scene.title;
      share.disabled = true;
      art.alt = scene.title;
      art.src = scenePath(scene);
    }
    art.addEventListener("load", () => { share.disabled = false; });
    art.addEventListener("error", () => { title.textContent = "Não foi possível carregar o cenário."; });
    art.addEventListener("click", () => stage.classList.toggle("jja-clean"));
    bar.append(title);
    if (scenes.length > 1) bar.append(
      button("‹", "Cenário anterior", () => display(index - 1), "jja-icon"),
      button("›", "Próximo cenário", () => display(index + 1), "jja-icon")
    );
    if (isGM()) bar.append(share);
    bar.append(exit);
    stage.append(art, bar);
    stage.addEventListener("keydown", event => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        display(index + (event.key === "ArrowRight" ? 1 : -1));
      } else if (event.key === "Tab") stage.classList.remove("jja-clean");
    });
    stage.addEventListener("close", () => stage.remove(), { once: true });
    shell.append(stage);
    display(index);
    stage.showModal();
    exit.focus({ preventScroll: true });
  }

  function startPlacement(point) {
    if (!canEditJapan()) return;
    placement = point;
    addPlace.disabled = true;
    prompt.hidden = false;
    viewport.classList.add("jja-placing");
    togglePanel(false);
    viewport.focus({ preventScroll: true });
  }

  function stopPlacement(restorePanel) {
    if (!placement) return;
    placement = null;
    addPlace.disabled = false;
    prompt.hidden = true;
    viewport.classList.remove("jja-placing");
    if (restorePanel) togglePanel(true);
  }

  function editLocation(point) {
    if (!canEditJapan() || !canOpen()) return;
    const builtin = !!point.id && !point.custom;
    const dialog = node("dialog", "jja-editor");
    const form = node("form");
    const title = builtin ? "Vincular local" : point.id ? "Editar local" : "Novo local";
    dialog.setAttribute("aria-label", title);
    form.append(node("span", "jja-kind", map.title), node("h2", "jja-panel-title", title));
    function field(text, tag, value) {
      const label = node("label", "", text);
      const control = node(tag);
      control.value = value ?? "";
      label.append(control);
      form.append(label);
      return control;
    }
    const name = field("Nome do local", "input", point.title);
    name.maxLength = 70;
    name.readOnly = builtin;
    name.required = true;
    const description = builtin ? null : field("Descrição", "textarea", point.summary);
    if (description) description.maxLength = 1500;
    const target = field("Destino", "select");
    target.append(new Option("Sem vínculo", ""));
    function options(label, items, type) {
      const group = node("optgroup");
      group.label = label;
      for (const item of items) group.append(new Option(item.title ?? item.name, type + ":" + item.id));
      if (group.children.length) target.append(group);
    }
    const byTitle = (a, b) => a.title.localeCompare(b.title, "pt-BR");
    options("Mapas do atlas", Object.values(maps).filter(m => m.id !== mapId).sort(byTitle), "map");
    options("Cenas do Foundry", [...game.scenes].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")), "scene");
    if (point.link) {
      if (![...target.options].some(option => option.value === point.link)) {
        target.append(new Option("Destino indisponível", point.link));
      }
      target.value = point.link;
    }
    form.append(node("small", "", "Mapas abrem no atlas. Só o narrador pode levar a mesa a uma cena do Foundry."));
    const footer = node("div", "jja-edit-actions");
    const cancel = button("Cancelar", null, () => dialog.close());
    const submit = node("button", "jja-primary", "Salvar");
    submit.type = "submit";
    footer.append(cancel, submit);
    form.append(footer);
    async function commit(remove) {
      if (!isGM() || !canOpen() || submit.disabled) return;
      const row = { id: point.id ?? foundry.utils.randomID(), mapId, builtin, link: target.value };
      if (!builtin) Object.assign(row, { x: point.x, y: point.y, title: name.value.trim(), summary: description.value.trim() });
      submit.disabled = true;
      try {
        await saveLocation(row, remove || (builtin && !row.link));
        dialog.close();
        if (!shell.open) return;
        input.value = "";
        const saved = map.markers.find(p => p.id === row.id);
        if (saved) activate(mapId, saved, false);
        else showList();
      } catch (error) {
        console.error("Jujutsu Legacy | Falha ao salvar local", error);
        ui.notifications.error("Não foi possível salvar o local.");
        submit.disabled = false;
      }
    }
    if (point.custom) {
      const remove = button("Excluir local", null, () => {
        if (remove.dataset.confirm) return commit(true);
        remove.dataset.confirm = "true";
        remove.textContent = "Confirmar exclusão do marcador";
      }, "jja-remove");
      form.append(remove);
    }
    form.addEventListener("submit", event => {
      event.preventDefault();
      if (!name.value.trim()) return name.focus();
      void commit(false);
    });
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.append(form);
    shell.append(dialog);
    dialog.showModal();
    (builtin ? target : name).focus();
  }

  function showDetails(point) {
    heading.textContent = point.title;
    const details = node("article", "jja-detail");
    const kind = node("span", "jja-kind", point.category || pointKinds[point.kind] || "");
    const back = button("‹ Locais", "Voltar à lista de locais", () => {
      selected = null;
      showList();
      input.focus({ preventScroll: true });
      invalidate();
    }, "jja-return");
    details.append(back, kind, heading);
    if (point.summary) details.append(node("p", "jja-summary", point.summary));
    if (point.description) details.append(node("p", "jja-description", point.description));
    if (point.link) {
      const [type, id] = point.link.split(":");
      if (type === "map" && Object.hasOwn(maps, id)) {
        details.append(button("Abrir mapa · " + maps[id].title, null, () => {
          togglePanel(false);
          go(id);
        }, "jja-destination"));
      } else if (type === "scene" && isGM()) {
        const scene = game.scenes.get(id);
        const open = button(scene ? "Levar todos · " + scene.name : "Cena indisponível", null,
          () => enterScene({ sceneId: id }, open), "jja-destination");
        open.disabled = !scene;
        details.append(open);
      }
    }
    if (canEditJapan()) {
      const tools = node("div", "jja-edit-actions");
      tools.append(button(point.custom ? "Editar local" : "Vincular local", null, () => editLocation(point)));
      if (point.custom) tools.append(button("Mover", null, () => startPlacement(point)));
      details.append(tools);
    }
    if (point.scenes?.length) {
      const gallery = node("div", "jja-scenes");
      gallery.append(node("span", "jja-kind", isGM() ? "Abrir cena para todos" : "Cenários"));
      point.scenes.forEach((scene, index) => {
        const row = node("div", "jja-scene-row");
        const card = button(null, (isGM() ? "Levar todos à cena " : "Ver cenário ") + scene.title,
          () => isGM() ? enterScene({ mapId, room: scene }, card) : presentScene(point.scenes, index), "jja-scene");
        const image = node("img");
        image.alt = "";
        image.loading = "lazy";
        image.src = scenePath(scene);
        card.append(image, node("span", "", scene.title));
        row.append(card);
        if (isGM()) {
          const preview = button("Prévia", "Prévia de " + scene.title, () => presentScene(point.scenes, index), "jja-preview");
          preview.title = "Prévia apenas para você";
          row.append(preview);
        }
        gallery.append(row);
      });
      details.append(gallery);
    }
    sidebarBody.replaceChildren(details);
    sidebarBody.scrollTop = 0;
  }

  function showList() {
    const query = fold(input.value).trim().split(/\s+/).filter(Boolean);
    const results = placesIndex.filter(item => query.length
      ? query.every(word => item.text.includes(word)) : item.mapId === mapId);
    const list = node("ul", "jja-results");
    heading.textContent = query.length ? "Resultados da busca" : map.kind === "country" ? "Cidades do Japão" : "Locais em " + map.title;
    for (const { mapId: owner, point } of results) {
      const entry = node("li", "");
      const control = button(null, null, () => activate(owner, point, true), "jja-result");
      const text = node("span", "jja-result-text");
      text.append(node("strong", "", point.title),
        node("small", "", (point.category || pointKinds[point.kind] || "") + (query.length ? " · " + maps[owner].title : "")));
      control.append(text, node("span", "jja-result-arrow", point.target ? "↗" : "›"));
      entry.append(control);
      list.append(entry);
    }
    sidebarBody.replaceChildren(heading);
    if (!query.length && map.summary) sidebarBody.append(node("p", "jja-map-summary", map.summary));
    sidebarBody.append(results.length ? list : node("p", "jja-empty", "Nenhum local encontrado."));
    sidebarBody.scrollTop = 0;
  }

  listen(input, "input", () => { selected = null; showList(); invalidate(); });
  listen(viewport, "click", event => {
    if (!placement || event.target.closest("button, input, a")) return;
    const { width, height, scale } = metrics();
    const pos = cameraPoint(event);
    const x = camera.x + (pos.x - width / 2) / scale;
    const y = camera.y + (pos.y - height / 2) / scale;
    if (x < 0 || y < 0 || x > map.width || y > map.height) return;
    const draft = { ...placement, x, y };
    stopPlacement(true);
    editLocation(draft);
  });
  listen(viewport, "wheel", event => { event.preventDefault(); zoomBy(event.deltaY < 0 ? 1.2 : 1 / 1.2, cameraPoint(event)); }, { passive: false });
  listen(viewport, "pointerdown", event => {
    if (placement || event.button !== 0 || event.target.closest("button,input,a") || touches.size >= 2) return;
    viewport.setPointerCapture(event.pointerId);
    touches.set(event.pointerId, cameraPoint(event));
    viewport.classList.add("jja-panning");
  });
  listen(viewport, "pointermove", event => {
    if (!touches.has(event.pointerId)) return;
    const before = [...touches.values()];
    const old = touches.get(event.pointerId);
    const next = cameraPoint(event);
    touches.set(event.pointerId, next);
    if (touches.size === 1) {
      const { scale } = metrics();
      if (scale) updateCamera(camera.x - (next.x - old.x) / scale, camera.y - (next.y - old.y) / scale);
    } else {
      const after = [...touches.values()];
      const separation = pair => Math.hypot(pair[0].x - pair[1].x, pair[0].y - pair[1].y);
      const center = pair => ({ x: (pair[0].x + pair[1].x) / 2, y: (pair[0].y + pair[1].y) / 2 });
      if (separation(before) > 0) zoomBy(separation(after) / separation(before), center(before), center(after));
    }
  });
  for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) listen(viewport, name, event => {
    touches.delete(event.pointerId);
    if (!touches.size) viewport.classList.remove("jja-panning");
  });
  listen(viewport, "keydown", event => {
    if (event.target !== viewport) return;
    const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = directions[event.key];
    if (direction) {
      const { scale } = metrics(), step = (event.shiftKey ? 160 : 60) / scale;
      updateCamera(camera.x + direction[0] * step, camera.y + direction[1] * step);
    } else if (event.key === "+" || event.key === "=") zoomBy(1.5);
    else if (event.key === "-") zoomBy(1 / 1.5);
    else if (event.key === "Home") fitMap();
    else return;
    event.preventDefault();
  });
  listen(shell, "cancel", event => {
    if (event.target !== shell) return;
    event.preventDefault();
    if (placement) stopPlacement(true);
    else shell.close();
  });
  shell.addEventListener("close", () => {
    disposed = true;
    globalThis.Hooks?.off?.("jujutsuAtlasLocationsChanged", refreshLocations);
    lifecycle.abort();
    resize.disconnect();
    cancelAnimationFrame(frame);
    shell.remove();
    if (viewer?.element === shell) viewer = null;
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  }, { once: true });
  document.body.append(shell);
  shell.showModal();
  go(root);
  globalThis.Hooks?.callAll?.("jujutsuAtlasOpened");
  return { element: shell, close: () => {
    shell.querySelectorAll("dialog[open]").forEach(dialog => dialog.close());
    shell.close();
  }, focus: () => viewport.focus({ preventScroll: true }) };
}

export async function openJujutsuAtlas({ baseUrl, canOpen = () => true } = {}) {
  if (!canOpen()) return null;
  if (viewer?.element.open) { viewer.focus(); return viewer; }
  if (pending) return pending.request;
  if (!baseUrl) throw new Error("Caminho do atlas ausente.");
  const base = new URL(String(baseUrl).replace(/\/?$/, "/"), document.baseURI);
  const controller = new AbortController();
  const entry = { controller };
  pending = entry;
  entry.request = (async () => {
    try {
      const response = await fetch(new URL("catalog.json", base), { signal: controller.signal, cache: "no-cache" });
      if (!response.ok) throw new Error("Não foi possível carregar o catálogo do Atlas do Japão.");
      const catalog = await response.json();
      if (controller.signal.aborted || !canOpen()) return null;
      viewer = makeAtlas(catalog, base, canOpen);
      return viewer;
    } catch (error) {
      if (controller.signal.aborted) return null;
      throw error;
    } finally {
      if (pending === entry) pending = null;
    }
  })();
  return entry.request;
}

export function closeJujutsuAtlas() {
  pending?.controller.abort();
  pending = null;
  viewer?.close();
}



