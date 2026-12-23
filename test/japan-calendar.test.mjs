import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cities } from "../module/applications/calendar/japan-cities.mjs";
import { ensureJapanStyle } from "../module/applications/japan-hud.mjs";
import { registerJapanCalendar } from "../module/applications/calendar/japan-calendar.mjs";
import { landscape, moon } from "../module/applications/calendar/japan-sky.mjs";
import { calendarAdjustment, civilDay, dateAt, monthInfo, existingOffset, DAY, moonOn, phases, seasonOf, skyAt, plan, progress, routeDistance, keyOf }
  from "../module/applications/calendar/japan-time.mjs";

function mockGlobals(t, mocks) {
  for (const [key, value] of Object.entries(mocks)) {
    const prior = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (prior) Object.defineProperty(globalThis, key, prior);
      else delete globalThis[key];
    });
    globalThis[key] = value;
  }
}

test("O calendário carrega o CSS ausente e respeita a folha versionada do Foundry", t => {
  const loaded = [];
  let init;
  const mocks = {
    document: {
      styleSheets: [{href:null}],
      createElement: tag => ({tag, addEventListener() {}}),
      head: {append: link => loaded.push(link)}
    },
    Hooks: {once(event, fn) { if (event === "init") init = fn; }, on() {}},
    game: {settings: {register() {}}}
  };
  mockGlobals(t, mocks);
  registerJapanCalendar();
  init();
  assert.equal(loaded.length, 1);
  assert.equal(loaded[0].rel, "stylesheet");
  assert.equal(loaded[0].href, new URL("../less/jujutsu-calendar.css", import.meta.url).href);
  document.styleSheets.push({href: loaded[0].href + "?v=1"});
  init();
  assert.equal(loaded.length, 1);
  ensureJapanStyle("atlas");
  assert.equal(loaded[1].href, new URL("../less/jujutsu-atlas.css", import.meta.url).href);
  document.styleSheets.push({href: loaded[1].href});
  ensureJapanStyle("atlas");
  assert.equal(loaded.length, 2);
});

test("Grade gregoriana começa na segunda e respeita os séculos bissextos", () => {
  assert.equal(monthInfo(2018,0).weekday,0);
  assert.equal(monthInfo(2023,0).weekday,6);
  assert.equal(monthInfo(1900,1).length,28);
  assert.equal(monthInfo(2000,1).length,29);
  assert.equal(monthInfo(2100,1).length,28);
  for (const day of [0,29,NaN]) assert.throws(() => civilDay({year:2019,month:1,day}));
  assert.throws(() => calendarAdjustment({year:2019,month:0,day:1,hour:24,minute:0},0));
  assert.equal(dateAt(DAY, civilDay({year:9999,month:11,day:31})).year,10000);
});

test("Acertar a campanha no ano zero preserva a viagem e não avança o mundo", () => {
  const now = 960;
  const old = existingOffset({years:{yearZero:0},timeToComponents:()=>({year:0,month:0,dayOfMonth:0})},now);
  assert.equal(dateAt(now,old).year,0);
  const target = {year:2018,month:11,day:31,hour:23,minute:30};
  const {dayOffset, timeShift} = calendarAdjustment(target,now);
  assert.deepEqual(dateAt(now + timeShift, dayOffset), {...target,second:0});
  const trip = plan({from:"tokyo",to:"kyoto",mode:"train"},now);
  assert.equal(progress(trip,now).percent,0);
  assert.deepEqual(dateAt(trip.start + trip.duration + timeShift, dayOffset),
    {year:2019,month:0,day:1,hour:1,minute:32,second:0});
  assert.equal(calendarAdjustment({...target, year:2021}, now + 16, timeShift).timeShift,timeShift);
});

test("O relógio da campanha conta cada evento na chegada à hora exata, inclusive após ajuste", async t => {
  const timeToComponents = s => ({year:2018, day:Math.floor(s/DAY), hour:(s % DAY)/3600, minute:0, second:0});
  const calendar = {
    days:{hoursPerDay:24, minutesPerHour:60, secondsPerMinute:60},
    sunrise:()=>6, sunset:()=>18, timeToComponents
  };
  mockGlobals(t, {
    game:{time:{calendar}},
    foundry:{
      helpers:{interaction:{KeyboardManager:{MODIFIER_CODES:{Control:[]}, MODIFIER_KEYS:{}}}},
      data:{CalendarData:class {}, fields:new Proxy({}, {get:()=>class {}})},
      utils:{setProperty(obj,key,value) { obj[key] = value; }}
    }
  });
  const {default:Calendar} = await import("../module/data/calendar/calendar-data.mjs");
  function passage(from, to, shift = 0) {
    const options = {};
    game.time.components = timeToComponents(to * 3600);
    Calendar.onUpdateWorldTime(to * 3600, (to-from)*3600, options, "gm", shift*3600);
    return options["dnd5e.deltas"];
  }
  for (const [hour, event] of [[6,"sunrises"],[12,"middays"],[18,"sunsets"],[24,"midnights"]]) {
    assert.equal(passage(hour-1,hour)[event],1);
    assert.equal(passage(hour,hour+1)[event],0);
    assert.equal(passage(hour-3,hour-2,2)[event],1);
    assert.equal(passage(hour+1,hour+2,-2)[event],1);
    assert.equal(passage(hour,hour+48)[event],2);
  }
});

test("Estações do Japão, amanhecer, anoitecer e passagem da meia-noite", () => {
  assert.deepEqual(Array.from({length:12},(_,m)=>seasonOf(m)),[3,3,0,0,0,1,1,1,2,2,2,3]);
  for (const season of [0,1,2,3]) {
    assert.equal(skyAt(0,season).angle,180);
    assert.equal(skyAt(.5,season).angle,0);
    assert.equal(skyAt(1,season).angle,180);
    assert.equal(skyAt(.5,season).light,1);
    assert.equal(skyAt(0,season).light,0);
  }
  assert.equal(skyAt(5/24,1).period,"Amanhecer");
  assert.equal(skyAt(17/24,3).period,"Entardecer");
  assert.ok(skyAt(18/24,1).light > skyAt(18/24,3).light);
});

test("As oito fases aparecem e marcações aceitam lua nova e restauração", () => {
  assert.equal(new Set(Array.from({length:30},(_,d)=>moonOn(d))).size,8);
  assert.equal(moonOn(14,0),0);
  assert.equal(moonOn(0,4),4);
  assert.equal(moonOn(14,null),moonOn(14));
  assert.notEqual(keyOf({year:2018,month:9,day:1}),keyOf({year:2019,month:9,day:1}));
});

test("As 47 cidades do planejador correspondem ao atlas instalado", () => {
  const atlas=JSON.parse(readFileSync(new URL("../assets/atlas-japao/catalog.json",import.meta.url)));
  assert.equal(Object.keys(cities).length,47);
  for (const [id,c] of Object.entries(cities)) assert.equal(c.title,atlas.maps[id].title);
  assert.equal(routeDistance("tokyo","kyoto"),365);
  assert.equal(routeDistance("kyoto","tokyo"),365);
  assert.throws(()=>routeDistance("tokyo","tokyo"));
  assert.throws(()=>routeDistance("osaka","missing"));
});

test("Viagem acompanha o tempo compartilhado, inclusive avanço e recuo", () => {
  const base = {from:"kyoto",to:"tokyo",mode:"train",distance:450,speed:180};
  const trip = plan(base,100);
  assert.equal(trip.duration,9000);
  assert.deepEqual(progress(trip,4600),{remaining:4500,percent:50});
  assert.deepEqual(progress(trip,9200),{remaining:0,percent:100});
  assert.deepEqual(progress(trip,0),{remaining:9100,percent:0});
  for (const patch of [{mode:"invalid"},{distance:-10},{speed:0},{speed:NaN}]) {
    assert.throws(()=>plan({...base,...patch},0));
  }
});

test("As camadas do cenário local são WebP", () => {
  for (const id of ["train","clouds","horizon","seasons"]) {
    const data=readFileSync(new URL("../assets/calendar/"+id+".webp",import.meta.url));
    assert.equal(data.toString("ascii",8,12),"WEBP");
  }
});

test("O sol e as oito fases apontam para ilustrações WebP distintas e locais", () => {
  const sources = [landscape(), ...phases.map((label, index) => {
    const html = moon(index);
    assert.ok(html.includes(`alt="${label}"`));
    return html;
  })].map(html => html.match(/src="([^"]+)"/)[1]);
  assert.equal(new Set(sources).size, 9);
  for (const source of sources) {
    assert.ok(source.startsWith(new URL("../assets/calendar/astros/", import.meta.url).href));
    assert.equal(readFileSync(new URL(source)).toString("ascii", 8, 12), "WEBP");
  }
});
