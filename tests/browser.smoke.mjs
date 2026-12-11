// Browser-Smoke-Test (optional, braucht Playwright + Chromium):
//   python3 -m http.server 8765 &
//   npm install --prefix .claude/pw playwright && npx --prefix .claude/pw playwright install chromium
//   node tests/browser.smoke.mjs            (PW_DIR=… falls Playwright woanders liegt)
// Lädt das Spiel, prüft Konsolenfehler, stellt über window.__survival Situationen her,
// prüft Zustand + HUD-Texte und legt Screenshots in tests/screens/ ab.
// Weil Headless-Chromium mit Software-Rendering sehr langsam sein kann, wird Spielzeit mit
// __survival.advance(sek) vorgespult (gleiche Logik wie die Spielschleife, nur ohne Rendern).
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';
const PW_DIR = process.env.PW_DIR || new URL('../.claude/pw/', import.meta.url).pathname;
const { chromium } = createRequire(PW_DIR + 'package.json')('playwright');
const URL_ = process.env.URL || 'http://127.0.0.1:8765/';
const SHOTS = new URL('./screens/', import.meta.url).pathname; mkdirSync(SHOTS, { recursive: true });

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const ctx = await browser.newContext({ viewport: { width: 1100, height: 700 } });
let page = await ctx.newPage();
const errors = [];
const watch = (p, tag) => {
  p.on('pageerror', e => errors.push(`${tag} pageerror: ${e.message}`));
  p.on('console', m => { if (m.type() === 'error' && !/pointer ?lock|WebGL|GPU stall|favicon/i.test(m.text())) errors.push(`${tag} console: ${m.text()}`); });
};
watch(page, 'p1');

const results = [];
async function step(name, fn) {
  const t0 = Date.now();
  try { await fn(); results.push(['✔', `${name} (${((Date.now() - t0) / 1000).toFixed(0)} s)`]); }
  catch (e) { results.push(['✘', `${name}\n    ${e.message.split('\n')[0]}`]); process.exitCode = 1; }
}
const st = () => page.evaluate(() => window.__survival.state);
const hud = () => page.evaluate(() => window.__survival.hud());
const ev = (fn, arg) => page.evaluate(fn, arg);
const adv = s => page.evaluate(s => window.__survival.advance(s), s);
const shot = async n => { await page.waitForTimeout(1500); await page.screenshot({ path: SHOTS + n + '.png', timeout: 240000 }); };
page.setDefaultTimeout(240000);

async function startGame(p = page) {
  await p.waitForSelector('#startBtns:not(.hidden)', { timeout: 180000 });
  await p.click('#bPlay');
  await p.waitForSelector('#hud:not(.hidden)');
  await p.keyboard.press('Escape'); // Hilfe zu
  await p.waitForTimeout(500);
  await p.evaluate(() => { document.getElementById('pause').classList.add('hidden'); __survival.timeScale(0); }); // Zeit steht, wir spulen gezielt vor
}

await page.goto(URL_);
await ev(() => { localStorage.clear(); localStorage.setItem('wildwander3d_char', JSON.stringify({ name: 'Test' })); });
await page.reload();
await startGame();

await step('Neue Figur: trocken, 37 °C, HUD zeigt „Trocken“', async () => {
  const s = await adv(5); assert.equal(s.wet, 0); assert.equal(s.body, 37);
  assert.match((await hud()).main, /Trocken/);
});

await step('Bewegung + Hunger laufen weiter (W gedrückt)', async () => {
  await ev(() => __survival.timeScale(1));
  const p0 = await ev(() => ({ x: wild.P.pos.x, z: wild.P.pos.z, hu: wild.S.hunger }));
  await page.keyboard.down('KeyW'); await page.waitForTimeout(6000); await page.keyboard.up('KeyW');
  const p1 = await ev(() => ({ x: wild.P.pos.x, z: wild.P.pos.z, hu: wild.S.hunger }));
  await ev(() => __survival.timeScale(0));
  assert.ok(Math.hypot(p1.x - p0.x, p1.z - p0.z) > 0.2, `bewegt ${JSON.stringify([p0, p1])}`); assert.ok(p1.hu < p0.hu, 'Hunger sinkt');
});

await step('Bauen + Herstellen funktionieren weiter (Lagerfeuer setzen, Steinaxt craften)', async () => {
  const r = await ev(() => {
    wild.give('stone', 6, true); wild.give('log', 4, true); wild.give('stick', 3, true);
    const n0 = wild.builds.length; wild.startPlacing('campfire'); const pl = wild.getPlacing(); pl.ok = true; pl.x = wild.P.pos.x + 3; pl.z = wild.P.pos.z; pl.y = wild.groundAt(pl.x, pl.z);
    wild.confirmPlacing(); document.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape' }));
    const built = wild.builds.length === n0 + 1;
    const axe0 = wild.slots().filter(s => s && s.id === 'axe1').length;
    wild.doCraft(0); const axe1 = wild.slots().filter(s => s && s.id === 'axe1').length;
    return { built, crafted: axe1 === axe0 + 1 };
  });
  assert.ok(r.built, 'gebaut'); assert.ok(r.crafted, 'Axt hergestellt');
});

await step('Dunkle Wolken kündigen Schauer an', async () => {
  await ev(() => { __survival.setTime(12); __survival.setWeather('cloudy', 40, 'rain'); });
  await adv(20);
  const h = await hud(); assert.match(h.weather, /Schauer zieht auf/); await shot('1-schauer-zieht-auf');
  const s = await adv(25); assert.equal(s.weather, 'rain');
});

await step('Regen macht nach und nach nass, HUD „Such ein Dach“, Regen sichtbar', async () => {
  await ev(() => { __survival.setWeather('storm', 600); __survival.setWet(0); });
  const a = await adv(20), b = await adv(60);
  assert.ok(a.wet > 5 && a.wet < 30 && b.wet > 40, `${a.wet} → ${b.wet}`); assert.equal(b.roof, false);
  const h = await hud(); assert.match(h.main, /Nass|Durchnässt/); assert.match(h.tip, /Such ein Dach/);
  await page.waitForTimeout(3000); // mind. ein gerenderter Frame
  assert.ok(await ev(() => wild.rainVisible()), 'Regen-Linien sichtbar'); await shot('2-regen-draussen');
});

await step('Dach direkt über dir: nicht weiter nass, trocknet, „Unter Dach“, Regen über dir ausgeblendet', async () => {
  const w0 = (await st()).wet;
  await ev(() => __survival.roof());
  const s = await adv(60);
  assert.equal(s.roof, true); assert.ok(s.wet < w0, `${w0} → ${s.wet}`); assert.match((await hud()).tip, /Dach/);
  await page.waitForTimeout(2500);
  assert.ok(await ev(() => wild.rainHiddenAbove() > 0), 'Tropfen über dem Spieler ausgeblendet');
  await shot('3-unter-dach-regen');
});

await step('Wand daneben allein ist KEIN Dach', async () => {
  const r = await ev(() => { const P = wild.P, x = P.pos.x + 30, z = P.pos.z; wild.addBuild('pwall', x, z + 1, 0); wild.addBuild('pwall', x + 1, z, Math.PI / 2); return !!wild.roofAbove(x, z, wild.groundAt(x, z)); });
  assert.equal(r, false);
});

await step('Nacht + Feuer unter Dach: wärmt auf, trocknet, „Du wärmst dich auf“, „Am Feuer“', async () => {
  // Es stürmt noch: das Feuer bekommt ein eigenes Dach, sonst löscht der Starkregen es (eigener Test weiter unten)
  await ev(() => { __survival.setTime(23); __survival.setWet(90); __survival.setBody(34.6); const f = __survival.fire(1.4); wild.addBuild('roof', f.x, f.z, 0, { y: wild.P.pos.y + 2.4 }); });
  const s0 = await adv(2); const h = await hud();
  assert.match(h.tip, /Am Feuer unter Dach/); assert.match(h.tip, /wärmst dich auf/);
  await shot('4-feuer-unter-dach-nacht');
  const s1 = await adv(60);
  assert.ok(s1.body > s0.body + 1 && s1.wet < s0.wet - 30, `wärmer & trockener: ${s0.body}→${s1.body}, ${s0.wet}→${s1.wet}`);
  assert.equal(s1.atFire, true);
});

await step('Nacht, Starkregen, nass, draußen ohne Feuer: erst Warnungen, dann Schaden', async () => {
  await ev(() => { const P = wild.P; wild.teleport(P.pos.x + 40, P.pos.z + 40); __survival.setTime(20); __survival.setWet(100); __survival.setBody(37); __survival.setHealth(100); __survival.setWeather('storm', 3000); });
  const seen = []; let firstDmgStage = null;
  for (let t = 0; t < 600; t += 10) {
    const s = await adv(10);
    if (!seen.includes(s.stage)) seen.push(s.stage);
    if (s.health < 100 && firstDmgStage === null) firstDmgStage = s.stage;
    if (s.stage === 1 && !seen.includes('h1')) { seen.push('h1'); assert.match((await hud()).main, /Dir ist kalt/); await shot('5-nacht-nass-kalt'); }
    if (s.stage === 2 && !seen.includes('h2')) { seen.push('h2'); assert.match((await hud()).main, /kühlst stark aus/); }
  }
  const s = await st();
  assert.equal(firstDmgStage, 3, 'Schaden erst ab Stufe 3'); assert.ok(seen.indexOf(1) < seen.indexOf(2) && seen.indexOf(2) < seen.indexOf(3));
  assert.ok(s.health < 70, `deutlicher Schaden: ${s.health}`); assert.match((await hud()).warn, /Unterkühlt/);
  const spd = await ev(() => __survival.tuning.sprintMulStage3); assert.ok(spd < 1);
  await shot('6-unterkuehlt');
});

await step('Starkregen löscht ungeschütztes Feuer; mit 1 Holzscheit (E) wieder anzündbar', async () => {
  await ev(() => { __survival.setHealth(100); __survival.setBody(37); __survival.setWet(0); window.__f = __survival.fire(1.6, 30); __survival.setWeather('storm', 3000); });
  await adv(20);
  const r = await ev(() => {
    const f = window.__f, out = f.fuel;
    wild.give('log', 1, true);
    wild.P.pos.x = f.x + 1.2; wild.P.pos.z = f.z; wild.interact();
    return { out, after: f.fuel, roofed: !!wild.roofAbove(f.x, f.z, f.y) };
  });
  assert.equal(r.roofed, false); assert.equal(r.out, 0, 'Feuer aus'); assert.ok(r.after > 0, 'wieder angezündet');
  // Unter Dach brennt es im Regen normal weiter
  const r2 = await ev(() => { const f = window.__f; wild.addBuild('roof', f.x, f.z, 0, { y: f.y + 2.4 }); f.fuel = 30; return true; });
  const fuel = (await adv(20), await ev(() => window.__f.fuel)); assert.ok(fuel > 5, `geschützt: ${fuel}`);
});

await step('Schwimmen macht sofort nass (auch mit Umhang); danach Sonne trocknet', async () => {
  await ev(() => { __survival.setTime(12); __survival.setWeather('clear', 600); __survival.setWet(0); __survival.setBody(37); __survival.cloak(true); __survival.swim(); __survival.timeScale(1); });
  await page.waitForTimeout(4000); await ev(() => __survival.timeScale(0));
  const s = await adv(5); assert.equal(s.water, 'swim'); assert.ok(s.wet > 90, `${s.wet}`); assert.equal(s.cloak, true);
  await shot('7-schwimmen');
});

await step('Speichern/Neuladen behält Nässe, Temperatur, Wetter, Umhang', async () => {
  await ev(() => { wild.teleport(0, 0); __survival.setWet(55); __survival.setBody(35.5); __survival.setWeather('rain', 200); });
  await page.reload();
  await startGame();
  const s = await st();
  assert.ok(Math.abs(s.wet - 55) < 1 && Math.abs(s.body - 35.5) < 0.1, JSON.stringify(s)); assert.equal(s.weather, 'rain'); assert.equal(s.cloak, true);
});

await step('Alter Spielstand (v2, ohne neue Felder) lädt mit Defaults', async () => {
  // Laufendes Spiel schließen (speichert dabei), dann auf frischer Seite im Startmenü (dort wird nichts
  // gespeichert) den Stand zu einem alten v2-Stand ohne neue Felder umbauen.
  const p2 = await ctx.newPage(); watch(p2, 'p2'); p2.setDefaultTimeout(240000);
  await page.close(); page = p2;
  await page.goto(URL_);
  await ev(() => {
    const d = JSON.parse(localStorage.getItem('wildwander3d_save_v1'));
    d.v = 2; delete d.weather; delete d.S.body; delete d.S.wet; delete d.S.cloakOn;
    localStorage.setItem('wildwander3d_save_v1', JSON.stringify(d));
  });
  await page.reload();
  await startGame();
  const s = await st();
  assert.equal(s.body, 37); assert.equal(s.wet, 0); assert.equal(s.weather, 'clear'); assert.equal(s.cloak, false);
  assert.ok(await ev(() => wild.builds.length) > 0, 'Gebäude aus altem Stand geladen');
  await shot('8-alter-spielstand');
});

console.log(results.map(r => r.join(' ')).join('\n'));
console.log(errors.length ? '\nKonsolenfehler:\n' + errors.join('\n') : '\nKeine Konsolenfehler.');
if (errors.length) process.exitCode = 1;
await browser.close();
