// Simulation & Tests für world/survival.js – ausführen mit:  node tests/survival.test.mjs
// Zeitbasis wie im Spiel: 1 Spielstunde = 60 s; Nacht (19–5 Uhr) ≈ 600 s.
import assert from 'node:assert/strict';
import {
  SURVIVAL_TUNING as T, newSurvivalState, stepSurvival, coldStage, sprintFactor, migrateSurvival,
  newWeather, stepWeather, setWeather, fireHeatAt, fireRainDrain, describe, feltTemp,
} from '../world/survival.js';

// Lufttemperatur auf der Startinsel wie in main.js (baseT 21, ~5 m Höhe × 0,42 °C/m)
const airAt = hour => 21 - 5 * 0.42 + (-1.5 + 5.5 * Math.cos((hour - 14) / 24 * Math.PI * 2));
const NIGHT_AIR = airAt(2), DAY_AIR = airAt(13);
const base = { air: DAY_AIR, rain: 0, roof: false, water: 'none', sun: 0, night: false, fireHeat: 0, fireNear: 0, cloak: false };
const env = o => ({ ...base, ...o });
const night = o => env({ air: NIGHT_AIR, night: true, ...o });
const fire = d => fireHeatAt(d);

/** Simuliert secs Sekunden mit 60 fps (dt = 1/60), liefert Gesamtschaden und erste Zeitpunkte je Stufe. */
function run(st, e, secs, dt = 1 / 60) {
  let damage = 0, t = 0; const first = {};
  const n = Math.round(secs / dt);
  for (let i = 0; i < n; i++) {
    const r = stepSurvival(st, typeof e === 'function' ? e(t) : e, dt); damage += r.damage; t += dt;
    for (let s = 1; s <= 3; s++) if (r.stage >= s && first[s] === undefined) first[s] = t;
    if (r.damage > 0 && first.dmg === undefined) first.dmg = t;
  }
  return { damage, first, st };
}

const results = [];
function test(name, fn) {
  try { fn(); results.push(['✔', name]); }
  catch (e) { results.push(['✘', name + '\n    ' + e.message]); process.exitCode = 1; }
}
const f1 = v => v.toFixed(1), f2 = v => v.toFixed(2);
const log = (...a) => console.log('   ', ...a);

console.log(`Luft: Nacht ${f1(NIGHT_AIR)} °C, Mittag ${f1(DAY_AIR)} °C\n`);

test('Neue Figur startet trocken mit stabiler Temperatur', () => {
  const st = newSurvivalState();
  assert.equal(st.wet, 0); assert.equal(st.body, T.bodyNormal);
  run(st, env({ air: airAt(8) }), 120); // Morgen, trocken: bleibt stabil
  assert.equal(st.body, T.bodyNormal); assert.equal(st.wet, 0);
});

test('Regen macht nach und nach nass', () => {
  const st = newSurvivalState();
  run(st, env({ rain: 1 }), 30); const w30 = st.wet;
  run(st, env({ rain: 1 }), 120);
  log(`Regen: nach 30 s ${f1(w30)}, nach 150 s ${f1(st.wet)}`);
  assert.ok(w30 > 5 && w30 < 40, 'nach 30 s nur etwas nass');
  assert.ok(st.wet > 80, 'nach 2,5 min fast durchnässt');
});

test('Unter Dach wird man im Regen nicht weiter nass (und trocknet)', () => {
  const st = newSurvivalState(); st.wet = 50;
  run(st, env({ rain: 1, roof: true }), 60);
  log(`Dach im Regen 60 s: 50 → ${f1(st.wet)}`);
  assert.ok(st.wet < 50);
});

test('Umhang lässt Regen langsamer durch, Schwimmen macht trotzdem nass', () => {
  const a = newSurvivalState(), b = newSurvivalState();
  run(a, env({ rain: 1 }), 60); run(b, env({ rain: 1, cloak: true }), 60);
  log(`60 s Regen: ohne Umhang ${f1(a.wet)}, mit ${f1(b.wet)}`);
  assert.ok(b.wet < a.wet * 0.5);
  const c = newSurvivalState(); run(c, env({ water: 'swim', cloak: true }), 5);
  assert.ok(c.wet > 95);
});

test('Waten macht deutlich weniger nass als Schwimmen', () => {
  const a = newSurvivalState(), b = newSurvivalState();
  run(a, env({ water: 'wade' }), 30); run(b, env({ water: 'swim' }), 30);
  log(`30 s: Waten ${f1(a.wet)}, Schwimmen ${f1(b.wet)}`);
  assert.ok(a.wet <= T.wadeWetCap + 0.01 && b.wet > 95);
});

test('Nach dem Schwimmen: in der Sonne schneller trocken als im Schatten', () => {
  const sun = newSurvivalState(), shade = newSurvivalState();
  run(sun, env({ water: 'swim' }), 10); run(shade, env({ water: 'swim' }), 10);
  run(sun, env({ sun: 1 }), 120); run(shade, env({ sun: 0 }), 120);
  log(`2 min nach dem Bad: Sonne ${f1(sun.wet)}, Schatten ${f1(shade.wet)}`);
  assert.ok(sun.wet < shade.wet - 30);
  assert.ok(shade.wet > 50, 'im Schatten bleibt man eine Weile nass');
});

test('Nachts: nass ohne Feuer kühlt schneller aus als trocken; Warnung vor Schaden', () => {
  const dry = newSurvivalState(), wet = newSurvivalState(); wet.wet = 100;
  const rd = run(dry, night(), 600), rw = run(wet, night({ rain: 0.8 }), 600);
  log(`Nacht trocken: Körper ${f2(dry.body)} °C, Schaden ${f1(rd.damage)}, Stufe1 bei ${rd.first[1] ? f1(rd.first[1]) + ' s' : '–'}`);
  log(`Nacht nass+Regen: Körper ${f2(wet.body)} °C, Schaden ${f1(rw.damage)}; Stufe1 ${f1(rw.first[1])} s, Stufe2 ${f1(rw.first[2])} s, Schaden ab ${f1(rw.first.dmg)} s`);
  assert.ok(wet.body < dry.body - 1);
  assert.ok(rw.first[1] < rw.first[2] && rw.first[2] < rw.first.dmg, 'Stufen kommen der Reihe nach');
  assert.ok(rw.first.dmg - rw.first[1] >= 90, 'mind. 1,5 min zwischen erster Warnung und Schaden');
  assert.equal(rd.damage, 0, 'trockene Nacht ohne Schaden');
});

test('Lange kalte Nacht durchnässt draußen = deutlicher Schaden', () => {
  const st = newSurvivalState(); st.wet = 100;
  const r = run(st, night({ rain: 0.8 }), 600);
  log(`ganze Nacht im Regen: Schaden ${f1(r.damage)} Leben`);
  assert.ok(r.damage >= 30, 'deutlich spürbar');
  assert.ok(r.damage < 100, 'aber nicht sofort tödlich');
});

test('Nass in der Nacht ohne Regen (einmal ins Wasser, dann draußen) – spürbar, aber milder', () => {
  const st = newSurvivalState();
  run(st, night({ water: 'swim' }), 20);
  const r = run(st, night(), 580);
  log(`Nacht: Sprung ins Wasser, danach draußen: Körper ${f2(st.body)} °C, Nässe ${f1(st.wet)}, Schaden ${f1(r.damage)}`);
  assert.ok(r.first[1] !== undefined, 'man friert');
});

test('Feuer + Dach wärmt und trocknet', () => {
  const st = { body: 34.2, wet: 100 };
  const { heat, near } = fire(1.5);
  run(st, night({ rain: 1, roof: true, fireHeat: heat, fireNear: near }), 90);
  log(`90 s am Feuer unter Dach (Nacht, Regen draußen): Körper ${f2(st.body)}, Nässe ${f1(st.wet)}`);
  assert.ok(st.body > 36.0, 'Kältestufe weg');
  const st2 = { body: 34.2, wet: 100 };
  run(st2, night({ rain: 1, roof: true }), 90);
  assert.ok(st.wet < st2.wet - 50, 'Feuer unter Dach trocknet viel schneller als nur Dach');
  const st3 = { body: 34.2, wet: 100 };
  run(st3, night({ fireHeat: heat, fireNear: near }), 90);
  assert.ok(st.wet < st3.wet, 'Feuer unter Dach trocknet schneller als Feuer im Freien');
});

test('Unter Dach erholt man sich auch wenn es draußen regnet', () => {
  const st = { body: 35.5, wet: 60 };
  run(st, env({ air: airAt(10), rain: 1, roof: true }), 120);
  log(`Tag, Regen, unter Dach 2 min: Körper ${f2(st.body)}, Nässe ${f1(st.wet)}`);
  assert.ok(st.body > 35.5 && st.wet < 60);
});

test('Kurzer Schauer / kurzer Sprung ins Wasser = kein Gesundheitsschaden', () => {
  const a = newSurvivalState();
  const ra = run(a, env({ air: airAt(9), rain: 1 }), 120);
  run(a, env({ air: airAt(11) }), 300);
  const b = newSurvivalState();
  const rb = run(b, env({ water: 'swim' }), 30); run(b, env({ sun: 1 }), 300);
  const c = newSurvivalState(); // Abends kurz ins Wasser
  const rc = run(c, env({ air: airAt(20), night: true, water: 'swim' }), 30); const rc2 = run(c, env({ air: airAt(20.5), night: true }), 240);
  log(`Schauer 2 min: min. Stufe ${ra.first[1] ? 1 : 0}; Sprung (Tag): Körper ${f2(b.body)}; Sprung abends: Stufe1 ${rc2.first[1] ? 'ja' : 'nein'}, Schaden ${f1(rc.damage + rc2.damage)}`);
  assert.equal(ra.damage, 0); assert.equal(rb.damage, 0); assert.equal(rc.damage + rc2.damage, 0);
  assert.ok(!ra.first[2] && !rb.first[1], 'Tagsüber nicht einmal Stufe 2/1');
});

test('Kältestufen: Sprint schlechter ab Stufe 2, Schaden erst ab Stufe 3, Erholung beim Aufwärmen', () => {
  assert.equal(sprintFactor(36.5), 1); assert.equal(sprintFactor(35.5), 1);
  assert.ok(sprintFactor(34.5) < 1); assert.ok(sprintFactor(33.5) < sprintFactor(34.5));
  const st = { body: 34.5, wet: 0 };
  assert.equal(stepSurvival(st, night(), 1).damage, 0);
  st.body = 33.5; assert.ok(stepSurvival(st, night(), 1).damage > 0);
  const { heat, near } = fire(2); run(st, env({ air: airAt(22), night: true, fireHeat: heat, fireNear: near }), 120);
  assert.equal(coldStage(st.body), 0);
});

test('Nachts kühler als tagsüber', () => {
  assert.ok(feltTemp({ wet: 0 }, night()) < feltTemp({ wet: 0 }, env({})) - 5);
});

test('Lagerfeuer: Wärme innerhalb des Radius, außerhalb nicht', () => {
  assert.ok(fireHeatAt(0.5).heat > fireHeatAt(4).heat);
  assert.equal(fireHeatAt(T.fireRadius + 0.1).heat, 0);
  assert.ok(fireRainDrain(1, false) > 0); assert.equal(fireRainDrain(1, true), 0); assert.equal(fireRainDrain(0.4, false), 0);
  // Brennstoff 150 s: bei Dauer-Starkregen (Spitze 1) brennt es ~1/3 so lange
  let fuel = 150, t = 0; while (fuel > 0) { fuel -= (1 + fireRainDrain(1, false)) * 0.1; t += 0.1; }
  log(`Feuer (150 s Brennstoff) im Starkregen ohne Dach: aus nach ${f1(t)} s`);
  assert.ok(t > 40 && t < 100);
});

test('dt-Klemmung: großer Sprung (Tab-Rückkehr) wird zerlegt bzw. begrenzt', () => {
  // Spielschleife klemmt pro Frame:
  const frameDt = Math.min(30 /* s im Hintergrund */, T.maxFrameDt);
  assert.equal(frameDt, T.maxFrameDt);
  const a = { body: 37, wet: 100 }, b = { body: 37, wet: 100 };
  stepSurvival(a, night({ rain: 1 }), frameDt);
  assert.ok(37 - a.body < 0.01 && 100 - a.wet < 1, 'ein geklemmter Frame ändert fast nichts');
  // Selbst ein ungeklemmtes großes dt wird in Teilschritte zerlegt und bleibt stabil (Zeitraffer)
  stepSurvival(b, night({ rain: 1 }), 60); const c = { body: 37, wet: 100 }; run(c, night({ rain: 1 }), 60);
  assert.ok(Math.abs(b.body - c.body) < 0.01, 'Teilschritte ≈ Einzelframes');
  assert.ok(Number.isFinite(b.body) && b.body >= T.bodyMin);
});

test('Alter Spielstand (ohne neue Felder) lädt mit Defaults', () => {
  const old = { v: 2, S: { health: 80, hunger: 50, thirst: 40, time: 22, day: 3, temp: 15 } };
  const m = migrateSurvival(old);
  assert.equal(m.body, T.bodyNormal); assert.equal(m.wet, 0); assert.equal(m.cloakOn, false); assert.equal(m.weather.state, 'clear');
  const broken = migrateSurvival({ S: { body: NaN, wet: 999 }, weather: { state: 'tornado' } });
  assert.equal(broken.body, T.bodyNormal); assert.equal(broken.wet, 100); assert.equal(broken.weather.state, 'clear');
  const neu = migrateSurvival({ v: 3, S: { body: 35.2, wet: 64, cloakOn: true }, weather: { state: 'rain', t: 50, next: 'cloudy', peak: 1, cloud: 1, dark: 1, rain: 0.9 } });
  assert.equal(neu.body, 35.2); assert.equal(neu.wet, 64); assert.equal(neu.cloakOn, true); assert.equal(neu.weather.state, 'rain'); assert.equal(neu.weather.rain, 0.9);
  assert.equal(migrateSurvival(null).body, T.bodyNormal);
});

test('Wetter: Wechsel Sonne → Bewölkung → (dunkle Wolken) → Regen → Bewölkung', () => {
  let seed = 7; const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const w = newWeather(); const seen = new Set(); let darkBeforeRain = true, prevState = w.state, maxDark = 0;
  for (let t = 0; t < 4 * 3600; t += 0.5) {
    stepWeather(w, 0.5, T, rng); seen.add(w.state);
    if (w.state === 'cloudy') maxDark = Math.max(maxDark, w.dark);
    if (prevState === 'cloudy' && w.state === 'rain') { if (maxDark < 0.5) darkBeforeRain = false; maxDark = 0; }
    if (w.state === 'clear') maxDark = 0;
    prevState = w.state;
  }
  assert.ok(seen.has('clear') && seen.has('cloudy') && seen.has('rain'));
  assert.ok(darkBeforeRain, 'Wolken werden vor jedem Schauer dunkel');
  const w2 = setWeather(newWeather(), 'rain', 100, T, () => 0); for (let i = 0; i < 30; i++) stepWeather(w2, 0.5, T, rng);
  assert.ok(w2.rain > 0.9, 'Regen schwillt an');
});

test('HUD-Texte', () => {
  const d1 = describe({ body: 35.6, wet: 80 }, night({ rain: 1 }), { body: -0.002, wet: 0.5 });
  assert.equal(d1.cold, 'Dir ist kalt'); assert.equal(d1.wet, 'Durchnässt'); assert.equal(d1.tip, 'Such ein Dach');
  const d2 = describe({ body: 34.6, wet: 30 }, night({ roof: true, fireHeat: 15, fireNear: 0.7 }), { body: 0.01, wet: -0.5 });
  assert.equal(d2.cold, 'Du kühlst stark aus'); assert.match(d2.trend, /wärmst dich auf/); assert.match(d2.tip, /Feuer/);
  const d3 = describe({ body: 35.5, wet: 10 }, night(), { body: -0.001, wet: 0 });
  assert.equal(d3.tip, 'Wärm dich am Feuer');
  // Unter Dach im Starkregen, nass: Ort bleibt sichtbar, kein Sonnen-Tipp
  const d4 = describe({ body: 37, wet: 50 }, env({ rain: 1, roof: true }), { body: 0, wet: -0.1 });
  assert.match(d4.tip, /Unter Dach/); assert.doesNotMatch(d4.tip, /Sonne/); assert.match(d4.tip, /Feuer/);
  const d5 = describe({ body: 35.5, wet: 20 }, night({ roof: true }), { body: -0.001, wet: 0 });
  assert.equal(d5.tip, '🏠 Unter Dach · Wärm dich am Feuer');
  assert.equal(describe({ body: 37, wet: 0 }, env({}), { body: 0, wet: 0 }).wet, 'Trocken');
});

for (const [s, n] of results) console.log(`${s} ${n}`);
console.log(`\n${results.filter(r => r[0] === '✔').length}/${results.length} Tests bestanden`);
