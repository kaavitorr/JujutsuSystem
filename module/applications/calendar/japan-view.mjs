import { canEditJapan } from "../japan-hud.mjs";
import { cities } from "./japan-cities.mjs";
import { mod, pad, keyOf, DAY, dateAt, existingOffset, monthInfo, moonOn, modes, weather, seasons, phases,
  routeDistance, plan, progress, seasonOf, skyAt } from "./japan-time.mjs";
import { icon, moon, landscape, paint } from "./japan-sky.mjs";

const months = "Janeiro Fevereiro Março Abril Maio Junho Julho Agosto Setembro Outubro Novembro Dezembro".split(" ");
const weekdays = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const tabs = {
  calendar: ["Calendário", "fa-calendar-days"], seasons: ["Estações", "fa-leaf"],
  weather: ["Clima", "fa-cloud-sun"], trip: ["Viagem", "fa-route"]
};
const glyphs = {calendar:"暦", seasons:"季", weather:"天", trip:"旅"};
const seal = '<span class="jjc-seal" lang="ja" aria-hidden="true">呪術</span>';
const brush = '<svg class="jjc-brush" viewBox="0 0 220 42" preserveAspectRatio="none" aria-hidden="true">'
  + '<path fill="currentColor" d="M5 7L46 4 19 3 175 1 140 3 215 2 202 6 218 6 209 10 215 9 204 16 212 15 201 22 207 23 195 29 211 28 196 34 212 34 171 38 191 39 54 40 89 38 5 40 14 36 1 36 15 30 6 31 13 26 1 26 11 19 3 18 14 13 0 14 20 8Z"/>'
  + '<path fill="none" stroke="currentColor" d="M6 5L65 2M152 41L211 37M15 10L2 11M197 13L218 10M4 38L52 33"/>'
  + '</svg>';
const option = (id, name, value) => `<option value="${id}" ${id === value ? "selected" : ""}>${name}</option>`;
const duration = seconds => `${Math.floor(Math.ceil(seconds / 60) / 60)}h ${pad(Math.ceil(seconds / 60) % 60)}min`;
const format = d => `${pad(d.hour)}:${pad(d.minute)}`;
const shortDate = d => `${d.day} de ${months[d.month].toLowerCase()}${d.year === 0 ? "" : " de " + d.year}`;
// Calendários de fantasia podem incluir meses intercalares. Use a mesma linha
// do tempo em segundos e exiba essas campanhas no calendário terrestre.
const world = () => game.time.calendar.months.values.length === 12 ? game.time.calendar : game.time.earthCalendar;

export function readClock(state) {
  const now = game.time.worldTime, cal = world();
  const dayOffset = state.dayOffset ?? existingOffset(cal, now);
  const local = now + (state.timeShift ?? 0);
  const current = dateAt(local, dayOffset);
  const serial = Math.floor(local / DAY);
  const season = seasonOf(current.month);
  const sky = skyAt(mod(local, DAY) / DAY, season);
  const phase = moonOn(serial, state.marks[keyOf(current)]);
  const trip = state.trip && { ...state.trip, ...progress(state.trip, now),
    label: cities[state.trip.from].title + " → " + cities[state.trip.to].title };
  return { ...state, dayOffset, now, current, serial, sky, season, phase, trip, time: format(current), label: shortDate(current) };
}

export const panorama = () => landscape() + `<span class="jjc-shade"></span><span class="jjc-ink" aria-hidden="true" lang="ja">時</span>${seal}
  <span class="jjc-caption"><span class="jjc-status"></span><strong class="jjc-hour"></strong>
  <span class="jjc-date"></span><span class="jjc-route"></span></span>`;

function controls(clock) {
  if (!canEditJapan()) return "";
  return `<div class="jjc-tools">
    <div>${[[-60,"−1 h"],[10,"+10 min"],[60,"+1 h"],[360,"+6 h"],[1440,"+1 dia"]].map(([step, label]) =>
      `<button data-step="${step}">${label}</button>`).join("")}</div>
    <div><span class="jjc-pause"></span><select name="rate" aria-label="Velocidade do relógio">
      ${[1, 10, 30, 60, 300, 600].map(r => option(r, r + "×", clock.rate || clock.speed || 60)).join("")}</select>
    <button data-do="timer">${clock.rate ? icon("fa-pause") + "Pausar" : icon("fa-play") + "Iniciar"}</button></div>
  </div>`;
}

function monthGrid(clock, selected) {
  const {year, month, day} = selected;
  const {start, length, weekday:offset} = monthInfo(year, month);
  const serial = start - clock.dayOffset;
  const cells = Array.from({length}, (_, i) => {
    const key = keyOf({year, month, day: i + 1});
    const phase = moonOn(serial + i, clock.marks[key]);
    const marked = Number.isInteger(clock.marks[key]);
    return `<button data-day="${i + 1}" aria-pressed="${i + 1 === day}" class="${marked ? "is-marked" : ""}"
      ${!i ? `style="grid-column:${offset + 1}"` : ""} ${key === keyOf(clock.current) ? 'aria-current="date"' : ""}
      title="${phases[phase]}${marked ? " · Marcada" : ""}">${i + 1}${moon(phase)}</button>`;
  });
  const mark = clock.marks[keyOf(selected)];
  const phase = moonOn(serial + day - 1, mark);
  return `<div class="jjc-month"><div class="jjc-monthbar">
    <button data-month="-1" aria-label="Mês anterior">‹</button>
    <strong>${months[month]} <em>${year || ""}</em></strong>
    <button data-month="1" aria-label="Próximo mês">›</button>
    <button data-do="today">Hoje</button></div>
    <div class="jjc-grid">${weekdays.map(w => `<span>${w}</span>`).join("")}${cells.join("")}</div></div>
    <aside><div class="jjc-lunar"><h3>${shortDate(selected)}</h3>
    <div class="jjc-phase">${moon(phase)}<div>${phases[phase]}<small>${Number.isInteger(mark) ? "Marcada pelo narrador" : "Ciclo automático"}</small></div></div>
    ${canEditJapan() ? `<div class="jjc-phases">${phases.map((name, i) =>
      `<button aria-label="${name}" title="${name}" data-phase="${i}" aria-pressed="${i === mark}">${moon(i)}</button>`).join("")}</div>
    <button data-do="reset" ${Number.isInteger(mark) ? "" : "disabled"}>Restaurar ciclo automático</button></div>
    <form class="jjc-set" data-form="date"><label>Ano<input name="year" type="number" min="-9999" max="9999" value="${year}" required></label>
    <label>Hora<input name="time" type="time" value="${clock.time}" required></label>
    <button class="jjc-primary">Aplicar data e hora</button><small>O ajuste preserva o progresso da viagem.</small></form>` :
    `</div><p>${seasons[seasonOf(month)][0]} · ${weekdays[(offset + day - 1) % 7]}</p><p>Selecione um dia para consultar a fase da lua.</p>`}</aside>`;
}

function climate(clock) {
  return `<div class="jjc-options">${Object.entries(weather).map(([id,[name,symbol]]) =>
    `<button data-weather="${id}" aria-pressed="${id === clock.weather}" ${canEditJapan() ? "" : "disabled"}>
      <span class="jjc-sample" data-weather="${id}"></span>${icon(symbol)}${name}</button>`).join("")}</div>
    <aside><h3>Clima atual</h3><strong>${weather[clock.weather][0]}</strong>
    <p>O clima acompanha a mesa no relógio e no atlas até o narrador escolher outra condição.</p>
    <h3>Estação</h3><strong>${seasons[clock.season][0]}</strong><p>${seasons[clock.season][1]}</p></aside>`;
}

function yearView(clock) {
  return `<div class="jjc-options jjc-seasons">${seasons.map(([title,desc,symbol,id], i) =>
    `<button data-season="${i}" aria-pressed="${i === clock.season}"><span class="jjc-sample ${id}"></span>
      ${icon(symbol)}<span>${title}<small>${desc}</small></span></button>`).join("")}</div>
    <aside><h3>Estações do Japão</h3><strong>${seasons[clock.season][0]}</strong>
    <p>A duração do dia muda com a estação. Selecione uma estação para consultar o mês de início no calendário.</p>
    <h3>Hoje</h3><p>${clock.label}</p></aside>`;
}

function routeForm(clock, origin) {
  const trip = clock.trip;
  const select = value => Object.entries(cities).map(([id,c]) => option(id,c.title,value)).join("");
  const to = origin === "kyoto" ? "tokyo" : "kyoto";
  if (!trip && !canEditJapan()) return `<aside class="jjc-wide"><h3>Viagem</h3><p>Nenhuma viagem em andamento.</p></aside>`;
  const details = trip ? `<div class="jjc-progress"><h3>${icon(modes[trip.mode][2])} ${modes[trip.mode][0]}</h3>
      <strong>${trip.label}</strong><progress max="100" value="${trip.percent}"></progress>
      <p data-left></p><p>${trip.distance} km · ${trip.speed} km/h</p>
      ${canEditJapan() ? `<div><button data-do="end">Encerrar viagem</button>
        <button class="jjc-primary" data-do="arrive">Avançar até a chegada</button></div>` : ""}</div>` :
    `<form data-form="trip" class="jjc-plan">
      <label>Origem<select name="from">${select(origin)}</select></label>
      <label>Destino<select name="to">${select(to)}</select></label>
      <label class="jjc-wide">Transporte<select name="mode">${Object.entries(modes).map(([id,[name]]) => option(id,name,"train")).join("")}</select></label>
      <label>Distância (km)<input name="distance" type="number" min="1" max="50000" required value="${routeDistance(origin,to)}"></label>
      <label>Velocidade (km/h)<input name="speed" type="number" min="1" max="5000" required value="180"></label>
      <button class="jjc-primary jjc-wide">Iniciar viagem</button></form>`;
  return details + `<aside><h3>Duração</h3><strong data-duration></strong><h3>Chegada prevista</h3><p data-arrival></p>
    ${trip ? "" : "<p>A estimativa usa a distância em linha reta. Ajuste a quilometragem para o trajeto da missão.</p>"}</aside>`;
}

function updateTrip(root, clock) {
  const form = root.querySelector(".jjc-plan");
  if (!form && !clock.trip) return;
  let trip = clock.trip;
  if (form) {
    try { trip = plan(Object.fromEntries(new FormData(form)), clock.now); }
    catch {
      root.querySelector("[data-duration]").textContent = "—";
      root.querySelector("[data-arrival]").textContent = "Confira os dados da rota.";
      return;
    }
  } else {
    root.querySelector("[data-left]").textContent = trip.remaining
      ? trip.percent + "% · Restam " + duration(trip.remaining) : "Destino alcançado";
    const jump = root.querySelector('[data-do="arrive"]');
    if (jump) jump.hidden = !trip.remaining;
  }
  root.querySelector("[data-duration]").textContent = duration(trip.duration);
  const arrival = dateAt(trip.start + trip.duration + (clock.timeShift ?? 0), clock.dayOffset);
  root.querySelector("[data-arrival]").textContent = shortDate(arrival) + " às " + format(arrival);
}

export function createWindow({getClock, change, origin = "tokyo"}) {
  const root = document.createElement("dialog");
  root.className = "jjc";
  root.setAttribute("aria-label","Navegação e data");
  const view = { tab: "calendar", date: null };
  let lastDay, lastRate, lastEditable, lastSpeed;
  const draftDate = {};
  function clearDraft() {
    delete draftDate.year;
    delete draftDate.time;
    view.date = null;
  }
  function selectedDate(clock) {
    const date = view.date ?? clock.current;
    const year = Number(draftDate.year);
    if (!draftDate.year || !Number.isInteger(year) || Math.abs(year) > 9999) return date;
    return { ...date, year, day:Math.min(date.day, monthInfo(year,date.month).length) };
  }
  root.innerHTML = `<header>${panorama()}<button data-do="close" aria-label="Fechar">×</button>
    <span class="jjc-tag"></span></header><section class="jjc-bar"></section>
    <nav>${Object.entries(tabs).map(([id,[name,symbol]]) =>
      `<button data-tab="${id}">${brush}<span class="jjc-tab-glyph" aria-hidden="true" lang="ja">${glyphs[id]}</span>${icon(symbol)}${name}</button>`).join("")}</nav>
    <section class="jjc-body"></section><output role="alert"></output>`;
  const body = root.querySelector(".jjc-body");
  const notify = msg => { root.querySelector("output").textContent = msg; };
  function refresh(force = false) {
    const clock = getClock();
    paint(root, clock);
    const [name] = seasons[clock.season];
    root.querySelector(".jjc-tag").innerHTML = '<span aria-hidden="true" lang="ja">' + "春夏秋冬"[clock.season] + '</span>' + name;
    if (lastRate !== clock.rate || lastSpeed !== clock.speed || lastEditable !== canEditJapan()) root.querySelector(".jjc-bar").innerHTML = controls(clock);
    const pause = root.querySelector(".jjc-pause");
    if (pause) pause.textContent = !clock.rate ? "" : game.paused ? "Mesa pausada" : game.combat?.started ? "Em combate" : "";
    if (lastEditable && !canEditJapan()) clearDraft();
    lastSpeed = clock.speed;
    lastEditable = canEditJapan();
    lastRate = clock.rate;
    if (force || (lastDay !== clock.serial && view.tab !== "trip")) {
      for (const b of root.querySelectorAll("[data-tab]")) b.setAttribute("aria-pressed", b.dataset.tab === view.tab);
      const focused = body.contains(document.activeElement) ? document.activeElement.name : "";
      const draft = body.querySelector(".jjc-plan");
      if (view.tab !== "trip" || !draft || clock.trip || !canEditJapan()) body.innerHTML = ({calendar: c => monthGrid(c, selectedDate(c)), weather: climate, seasons: yearView,
        trip: c => routeForm(c, origin)})[view.tab](clock);
      const aside = body.querySelector("aside");
      if (aside) {
        const motif = { calendar:"月", seasons:"春夏秋冬"[clock.season], trip:"旅",
          weather:({clear:"晴",clouds:"雲",rain:"雨",storm:"雷",mist:"霧",snow:"雪"})[clock.weather] };
        if (!aside.querySelector(".jjc-watermark")) {
          const ink = document.createElement("span");
          ink.className = "jjc-watermark";
          ink.lang = "ja";
          ink.setAttribute("aria-hidden","true");
          ink.textContent = motif[view.tab];
          aside.prepend(ink);
        }
      }
      const form = body.querySelector(".jjc-set");
      if (form) {
        for (const [key,value] of Object.entries(draftDate)) form.elements[key].value = value;
        if (focused === "year" || focused === "time") form.elements[focused].focus({preventScroll:true});
      }
    }
    lastDay = clock.serial;
    if (view.tab === "trip") updateTrip(root, clock);
    const input = body.querySelector('[name="time"]');
    if (input && draftDate.time === undefined && input !== document.activeElement) input.value = clock.time;
  }
  root.addEventListener("input", e => {
    const field = e.target;
    const form = field.form;
    if (form?.matches(".jjc-set")) {
      const clock = getClock();
      view.date ??= {...clock.current};
      draftDate[field.name] = field.value;
      // Atualize a data das marcações sem interromper a digitação no formulário.
      if (field.name === "year") {
        const preview = document.createElement("template");
        preview.innerHTML = monthGrid(clock, selectedDate(clock));
        for (const selector of [".jjc-month", ".jjc-lunar"]) {
          body.querySelector(selector).replaceWith(preview.content.querySelector(selector));
        }
      }
    }
    if (!form?.matches(".jjc-plan")) return;
    const {from,to,mode,speed,distance} = form.elements;
    if (["from","to"].includes(field.name)) {
      distance.value = from.value === to.value ? "" : routeDistance(from.value,to.value);
      to.setCustomValidity(from.value === to.value ? "Escolha outro destino." : "");
    }
    if (field === mode) speed.value = modes[mode.value][1];
    updateTrip(root, getClock());
  });
  const apply = (action, value) => change(action,value).catch(e => notify(e.message));
  root.addEventListener("change", e => {
    if (e.target.name === "rate") void apply("speed", Number(e.target.value));
  });
  root.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b || b.form) return;
    notify("");
    const d = b.dataset, clock = getClock();
    const date = selectedDate(clock);
    if (d.do === "close") return root.close();
    if (d.tab) view.tab = d.tab;
    else if (d.do === "today") clearDraft();
    else if (d.day) view.date = {...date,day:Number(d.day)};
    else if (d.month) {
      const m = date.month + Number(d.month);
      const year = date.year + Math.floor(m / 12);
      if (Math.abs(year) > 9999) return;
      delete draftDate.year;
      view.date = {year,month:mod(m,12),day:1};
    } else if (d.season) {
      delete draftDate.year;
      view.date = {year:clock.current.year,month:2 + Number(d.season)*3,day:1};
      view.tab = "calendar";
    } else if (d.phase || d.do === "reset") return apply("mark",{key:keyOf(date),phase:d.phase ? Number(d.phase) : null});
    else if (d.weather) return apply("weather",d.weather);
    else if (d.do === "timer") return apply("rate",clock.rate ? 0 : Number(root.querySelector('[name="rate"]').value));
    else if (d.step) { if (!Object.keys(draftDate).length) view.date = null; return apply("advance",Number(d.step) * 60).then(() => refresh(true)); }
    else if (d.do === "arrive" || d.do === "end") return apply(d.do);
    refresh(true);
  });
  root.addEventListener("submit", async e => {
    e.preventDefault();
    notify("");
    const values = Object.fromEntries(new FormData(e.target));
    try {
      if (e.target.dataset.form === "trip") await change("trip",values);
      else {
        const [hour,minute] = values.time.split(":").map(Number);
        await change("time",{...selectedDate(getClock()), year:Number(values.year),hour,minute});
        clearDraft();
        refresh(true);
      }
    } catch (err) { notify(err.message); }
  });
  refresh(true);
  document.body.append(root);
  root.showModal();
  return {root,refresh};
}
