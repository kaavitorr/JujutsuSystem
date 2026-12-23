import { cities } from "./japan-cities.mjs";
import { ensureJapanStyle, japanHud, canEditJapan, japanReadOnly } from "../japan-hud.mjs";
import { createWindow, panorama, readClock } from "./japan-view.mjs";
import { paint } from "./japan-sky.mjs";
import { weather, plan, progress, calendarAdjustment } from "./japan-time.mjs";

const SYSTEM = "jujutsu-system", ENABLED = "japanCalendar", DATA = "japanCalendarState";
const ART = new URL("../../../assets/calendar/horizon.webp",import.meta.url).href;
const initial = { weather: "clear", marks: {}, trip: null, rate: 0, speed: 60 };
let panel, timer, pending = Promise.resolve();
const state = () => game.settings.get(SYSTEM,DATA);
const premium = () => {
  const hub = game.modules.get("legacy-hub");
  return game.system.id === SYSTEM && hub?.active && hub.api?.canUsePremiumFeatures?.() === true;
};
const enabled = () => premium() && game.settings.get(SYSTEM,ENABLED);
const getClock = () => readClock(state());

// O processamento de amanhecer e anoitecer acompanha a hora mostrada no painel.
export function japanTimeShift() {
  return game.ready && enabled() ? state().timeShift ?? 0 : 0;
}

function enqueue(fn) {
  const next = pending.then(fn);
  pending = next.catch(() => {});
  return next;
}

function change(action,value) {
  return enqueue(async () => {
    if (!canEditJapan()) throw new Error(japanReadOnly);
    if (!enabled()) return;
    const data = state();
    const save = patch => game.settings.set(SYSTEM,DATA,{dayOffset:getClock().dayOffset,...data,...patch});
    const now = game.time.worldTime;
    switch (action) {
      case "time": return save(calendarAdjustment(value, now, data.timeShift));
      case "advance": return game.time.advance(value);
      case "speed":
      case "rate": {
        if (action === "rate" && value === 0) return save({rate:0, speed:data.rate || data.speed || 60});
        if (![1,10,30,60,300,600].includes(value)) return;
        return save({speed:value, rate:action === "rate" || data.rate ? value : 0});
      }
      case "weather":
        if (Object.hasOwn(weather,value)) return save({weather:value});
        break;
      case "mark": return save({marks:{...data.marks,[value.key]:value.phase}});
      case "trip":
        if (!data.trip) return save({trip:plan(value,now)});
        break;
      case "end": return save({trip:null});
      case "arrive": {
        if (!data.trip) return;
        const {remaining} = progress(data.trip,now);
        if (remaining) return game.time.advance(remaining);
        break;
      }
    }
  });
}

function open(origin) {
  if (!enabled() || panel?.root.open) return;
  panel = createWindow({getClock,change,origin});
  const current = panel;
  current.root.addEventListener("close", () => {
    current.root.remove();
    if (panel === current) panel = null;
  }, {once:true});
}

function stopTimer() {
  if (timer) clearInterval(timer.id);
  timer = null;
}

// Apenas o GM ativo escreve no relógio. Atualizações da interface não podem
// descartar os milissegundos acumulados nem cancelar um avanço já enfileirado.
function runTimer(rate) {
  if (!rate || !canEditJapan() || !game.user.isActiveGM || game.paused || game.combat?.started) {
    stopTimer();
    return;
  }
  if (timer?.rate === rate) return;
  stopTimer();
  const clock = {rate, last:performance.now(), busy:false};
  timer = clock;
  clock.id = setInterval(() => {
    if (clock !== timer || clock.busy) return;
    if (!enabled() || !canEditJapan() || !game.user.isActiveGM || game.paused || game.combat?.started) return stopTimer();
    const seconds = Math.floor((performance.now() - clock.last) / 1000);
    if (seconds < 1) return;
    clock.busy = true;
    clock.last += seconds * 1000;
    enqueue(async () => {
      if (clock === timer && enabled() && canEditJapan() && game.user.isActiveGM && !game.paused && !game.combat?.started) {
        await game.time.advance(seconds * clock.rate);
      }
    }).catch(error => {
      if (clock === timer) stopTimer();
      console.error("Jujutsu | Relógio",error);
      ui.notifications.error("Não foi possível avançar o relógio da campanha.");
    }).finally(() => { clock.busy = false; });
  },1000);
}

function refresh(force = false) {
  const active = enabled();
  document.body.classList.toggle("jjc-active",Boolean(active));
  let hud = document.getElementById("jjc-hud");
  const map = document.querySelector(".jj-atlas .jja-viewport");
  let button = map?.querySelector(".jjc-atlas");
  if (!active) {
    stopTimer();
    hud?.remove();
    button?.remove();
    panel?.root.close();
    return;
  }
  const host = !hud && japanHud();
  if (host) {
    hud = document.createElement("button");
    hud.id = "jjc-hud";
    hud.type = "button";
    hud.setAttribute("aria-haspopup","dialog");
    hud.innerHTML = panorama();
    hud.addEventListener("click",() => open());
    host.prepend(hud);
  }
  if (map && !button) {
    button = document.createElement("button");
    button.className = "jjc-atlas";
    button.type = "button";
    button.addEventListener("click",() => {
      const id = map.dataset.city?.replace(/^escola-/,"");
      open(Object.hasOwn(cities,id) ? id : undefined);
    });
    map.append(button);
  }
  const clock = getClock();
  const label = "Navegação e data · " + clock.label + " · " + weather[clock.weather][0];
  if (hud) {
    paint(hud,clock);
    hud.title = label;
  }
  if (button) {
    button.title = label;
    button.textContent = clock.time + " · " + weather[clock.weather][0] + (clock.trip ? " · " + clock.trip.percent + "%" : "");
  }
  panel?.refresh(force);
}

function sync() {
  if (!game.time?.calendar) return;
  refresh(true);
  runTimer(enabled() ? state().rate : 0);
}

function prepareHub(app, ctx) {
  if (!Array.isArray(ctx.features) || game.system.id !== SYSTEM || ctx.features.some(f => f.id === ENABLED)) return;
  const allowed = Boolean(premium()), active = Boolean(enabled());
  ctx.canOpenHunterCalendar = active;
  ctx.hunterCalendarArt = ART;
  ctx.features = [...ctx.features, {id:ENABLED, name:"Navegação e Data", art:ART, enabled:active,
    description:"Relógio da campanha, fases da lua, clima e viagens pelo Japão.",
    blocked:!allowed, canToggle:allowed && canEditJapan(),
    reason:!allowed ? "Requer Legacy Hub Premium ativo nesta mesa." : game.user.isGM && !canEditJapan() ? japanReadOnly : ""}];
  ctx.featureCount = ctx.features.length;
  if (active) ctx.enabledCount++;
}

function bindHub(app, el) {
  if (game.system.id !== SYSTEM) return;
  for (const button of el.querySelectorAll('[data-action="openHunterCalendar"]')) {
    button.removeAttribute("data-action");
    button.setAttribute("aria-haspopup","dialog");
    button.addEventListener("click",() => open());
  }
  const toggle = el.querySelector('.lh-feature-toggle[data-id="' + ENABLED + '"]');
  if (!toggle) return;
  toggle.removeAttribute("data-action");
  if (enabled()) {
    const launch = document.createElement("button");
    launch.type = "button";
    launch.className = "lh-btn lh-feature-config";
    launch.textContent = "Abrir calendário";
    launch.addEventListener("click", () => open());
    toggle.before(launch);
  }
  if (!game.user.isGM) toggle.hidden = true;
  else toggle.addEventListener("click",async () => {
    if (!canEditJapan()) return ui.notifications.warn(japanReadOnly);
    if (!premium() || toggle.disabled) return;
    toggle.disabled = true;
    try {
      await game.settings.set(SYSTEM,ENABLED,!enabled());
    } catch (error) {
      console.warn("Jujutsu | Não foi possível configurar o calendário.", error);
      ui.notifications.error("Não foi possível alterar o calendário. Confira a permissão e tente novamente.");
    } finally {
      toggle.disabled = !canEditJapan() || !premium();
    }
  });
}

export function registerJapanCalendar() {
  Hooks.once("init",() => {
    ensureJapanStyle("calendar");
    game.settings.register(SYSTEM,ENABLED,{
      name:"Navegação e Data",hint:"Exibe o calendário de Jujutsu com o Legacy Hub Premium ativo.",
      scope:"world",config:true,type:Boolean,default:true,onChange() {
        sync();
        const hub = foundry.applications.instances.get("legacy-hub-panel");
        if (hub?.rendered) void hub.render();
      }
    });
    game.settings.register(SYSTEM,DATA,{scope:"world",config:false,type:Object,default:initial,onChange:sync});
  });
  Hooks.on("preRenderLegacyHubApp",prepareHub);
  Hooks.on("renderLegacyHubApp",bindHub);
  Hooks.once("ready",() => queueMicrotask(sync));
  for (const event of ["canvasReady","legacyHubPremiumChanged","legacyHubPremiumValidityChanged",
    "legacyHubWorldAccessChanged","userConnected"]) Hooks.on(event,sync);
  Hooks.on("updateUser", (user, changes) => {
    if ("role" in changes || "active" in changes) sync();
  });
  for (const event of ["pauseGame","createCombat","updateCombat","deleteCombat","combatStart","combatEnd"]) {
    Hooks.on(event, () => {
      runTimer(enabled() ? state().rate : 0);
      panel?.refresh();
    });
  }
  Hooks.on("jujutsuAtlasOpened",() => refresh());
  Hooks.on("updateWorldTime",() => refresh());
}
