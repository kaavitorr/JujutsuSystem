import { cities } from "./japan-cities.mjs";

export const phases = ["Lua nova", "Crescente", "Quarto crescente", "Gibosa crescente",
  "Lua cheia", "Gibosa minguante", "Quarto minguante", "Minguante"];
export const seasons = [
  ["Primavera", "Março a maio", "fa-seedling", "spring"],
  ["Verão", "Junho a agosto", "fa-sun", "summer"],
  ["Outono", "Setembro a novembro", "fa-leaf", "autumn"],
  ["Inverno", "Dezembro a fevereiro", "fa-snowflake", "winter"]
];
export const weather = {
  clear: ["Céu limpo", "fa-sun"], clouds: ["Nublado", "fa-cloud"],
  rain: ["Chuva", "fa-cloud-showers-heavy"], storm: ["Tempestade", "fa-cloud-bolt"],
  mist: ["Neblina", "fa-smog"], snow: ["Neve", "fa-snowflake"]
};
export const modes = {
  train: ["Trem expresso", 180, "fa-train"], car: ["Carro", 70, "fa-car"],
  air: ["Avião", 700, "fa-plane"], sea: ["Barco", 35, "fa-ship"], walk: ["A pé", 5, "fa-person-walking"]
};
export const pad = n => String(Math.floor(n)).padStart(2, "0");
export const mod = (n, d) => ((n % d) + d) % d;
export const seasonOf = month => mod(Math.floor((month - 2) / 3), 4);
export const keyOf = ({year, month, day}) => [year, month + 1, day].join("-");

// O dia civil pode ser acertado sem avançar o contador de efeitos do Foundry.
// UTC evita diferenças entre clientes. setUTCFullYear também aceita os anos 0–99.
export const DAY = 86400;
export function civilDay({year, month, day}) {
  const date = new Date(0);
  date.setUTCFullYear(year, month, day);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month || date.getUTCDate() !== day) {
    throw new RangeError("Data inválida para o ano selecionado.");
  }
  return date.getTime() / (DAY * 1000);
}

export function monthInfo(year, month) {
  const start = civilDay({year, month, day:1});
  const next = civilDay({year:year + Number(month === 11), month:(month + 1) % 12, day:1});
  return { start, length:next - start, weekday:mod(start + 3, 7) };
}

export function dateAt(time, dayOffset) {
  const d = new Date((Math.floor(time) + dayOffset * DAY) * 1000);
  return { year:d.getUTCFullYear(), month:d.getUTCMonth(), day:d.getUTCDate(),
    hour:d.getUTCHours(), minute:d.getUTCMinutes(), second:d.getUTCSeconds() };
}

// Até a primeira configuração, mantenha a data que a campanha já mostrava.
export function existingOffset(cal, now) {
  const c = cal.timeToComponents(now);
  const year = c.year + cal.years.yearZero;
  return civilDay({year, month:c.month, day:1}) + c.dayOfMonth - Math.floor(now / DAY);
}

export function calendarAdjustment(date, now, shift = 0) {
  const {hour, minute} = date;
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 || !Number.isInteger(minute) || minute < 0 || minute > 59) {
    throw new RangeError("Hora inválida.");
  }
  const target = hour * 3600 + minute * 60;
  const sameMinute = Math.floor(mod(now + shift, DAY) / 60) === target / 60;
  const timeShift = sameMinute ? shift : target - mod(Math.floor(now), DAY);
  return {dayOffset:civilDay(date) - Math.floor((now + timeShift) / DAY), timeShift};
}

// Ciclo narrativo aproximado. Uma marcação manual vale apenas na data escolhida.
export function moonOn(serial, mark) {
  return Number.isInteger(mark) && phases[mark] ? mark : mod(Math.round(serial * 8 / 29.53059), 8);
}

export function skyAt(fraction, season) {
  const half = [6.5, 7, 5.75, 5][season];
  const hour = fraction * 24;
  const elevation = half - Math.abs(hour - 12);
  const light = Math.max(0, Math.min(1, (elevation + 1.2) / 2.4));
  const twilight = Math.max(0, 1 - Math.abs(elevation) / 2.4);
  const period = elevation < -1 ? "Noite" : elevation > 1.5 ? "Dia" : hour < 12 ? "Amanhecer" : "Entardecer";
  const angle = 180 * (hour - 12) / (2 * (elevation >= 0 ? half : 12 - half));
  return { light, twilight, period, angle: elevation >= 0 ? angle
    : 180 + (hour < 12 ? hour : hour - 24) * 90 / (12 - half) };
}

export function routeDistance(from, to) {
  if (!Object.hasOwn(cities, from) || !Object.hasOwn(cities, to) || from === to) {
    throw new RangeError("Escolha duas cidades diferentes.");
  }
  const a = cities[from], b = cities[to], rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2
    + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
  return Math.round(12742 * Math.asin(Math.sqrt(h)));
}

export function plan({from, to, mode, distance, speed}, start) {
  const km = routeDistance(from, to);
  distance = Number(distance ?? km);
  speed = Number(speed ?? modes[mode]?.[1]);
  if (!Object.hasOwn(modes, mode) || !(speed >= 1 && speed <= 5000 && distance >= 1 && distance <= 50000)) {
    throw new RangeError("Confira a distância e a velocidade da viagem.");
  }
  return { from, to, mode, distance, speed, start, duration: Math.ceil(distance / speed * 60) * 60 };
}

export function progress(trip, now) {
  const remaining = Math.max(0, trip.start + trip.duration - now);
  return {remaining, percent: Math.max(0, Math.floor(100 * (1 - remaining / trip.duration)))};
}
