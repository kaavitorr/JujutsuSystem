import { mod, phases, weather, seasons } from "./japan-time.mjs";

export const icon = name => `<i aria-hidden="true" class="fa-solid ${name}"></i>`;

const skyArt = new URL("../../../assets/calendar/astros/", import.meta.url);
const moonArt = ["nova", "crescente", "quarto-crescente", "gibosa-crescente",
  "cheia", "gibosa-minguante", "quarto-minguante", "minguante"];

export function moon(index) {
  return `<img class="jjc-moon" src="${skyArt}lua-${moonArt[index]}.webp" alt="${phases[index]}" draggable="false">`;
}

const bolt = `<svg class="jjc-bolt" viewBox="0 0 120 160" fill="none" aria-hidden="true">
  <path stroke="white" stroke-width="2" d="M79 -2L59 40 68 35 45 71 57 67 39 95 47 92 15 160"/>
  <path stroke="#ebeaff" stroke-width=".9" d="M60 40L39 49 32 62 8 75M46 71L63 83 63 96 91 113 97 134M64 96L81 98 88 106M30 128L18 130 5 148"/>
</svg>`;

// Distribuição fixa para não reposicionar as partículas a cada atualização do relógio.
const particles = Array.from({length: 62}, (_, i) =>
  `<span style="left:${(i * 43) % 109}%;--delay:-${(i * 137 % 397) / 100}s;--speed:${.71 + (i * 19 % 37) / 50}"></span>`
).join("");

export function landscape() {
  return `<span class="jjc-sky" aria-hidden="true">
    <span class="jjc-stars"></span><span class="jjc-day"></span><span class="jjc-twilight"></span>
    <span class="jjc-sun"><img src="${skyArt}sol.webp" alt="" draggable="false"></span><span class="jjc-luna"></span>
    <span class="jjc-clouds"></span><span class="jjc-haze"></span>
    ${bolt}${bolt}<span class="jjc-city"></span><span class="jjc-mist"></span>
    <span class="jjc-rail"></span><span class="jjc-train"></span>
    <span class="jjc-fall">${particles}</span><span class="jjc-flash"></span></span>`;
}

const history = new WeakMap();
export function paint(root, clock) {
  const sky = root.querySelector(".jjc-sky");
  const { angle, light, twilight, period } = clock.sky;
  const previous = history.get(sky);
  const days = clock.serial - (previous?.serial ?? clock.serial);
  const absolute = mod(angle + 180, 360) - 180;
  let delta = absolute - (previous?.absolute ?? absolute) + days * 360;
  if (Math.abs(delta) > 360) delta = mod(delta + 180, 360) - 180;
  const orbit = (previous?.orbit ?? absolute) + delta;
  history.set(sky, { orbit, absolute, serial: clock.serial });
  sky.style.setProperty("--jjc-orbit", orbit + "deg");
  sky.style.setProperty("--light", light);
  sky.style.setProperty("--twilight", twilight);
  sky.dataset.weather = clock.weather;
  sky.dataset.season = seasons[clock.season][3];
  sky.dataset.travel = clock.trip?.remaining ? clock.trip.mode : "";
  if (sky.dataset.phase !== String(clock.phase)) {
    sky.querySelector(".jjc-luna").innerHTML = moon(clock.phase);
    sky.dataset.phase = clock.phase;
  }
  root.querySelector(".jjc-hour").textContent = clock.time;
  root.querySelector(".jjc-date").textContent = clock.label;
  const [label, symbol] = weather[clock.weather];
  const statusIcon = clock.weather === "clear" && period === "Noite" ? "fa-moon" : symbol;
  root.querySelector(".jjc-status").innerHTML = icon(statusIcon) + label + " · " + period;
  const route = root.querySelector(".jjc-route");
  route.textContent = clock.trip ? clock.trip.label + " · " + clock.trip.percent + "%" : "";
}
