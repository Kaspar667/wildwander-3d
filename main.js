import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/* =========================================================
   Wildwander 3D – ein Survival-/Crafting-Sandbox-Spiel
   ========================================================= */

// ---------- Helpers ----------
import { clamp, lerp, smooth, mulberry32, hash2 } from './world/util.js';
import { ProceduralEarth, WORLD_HALF, toLatLon, fromLatLon, fmtLatLon } from './world/terrain.js';
import {
  SURVIVAL_TUNING as ST, newWeather, stepWeather, setWeather, weatherLabel, weatherIcon, stepSurvival, coldStage,
  sprintFactor, fireHeatAt, fireRainDrain, describe, migrateSurvival,
} from './world/survival.js';
const $ = id => document.getElementById(id);
const rnd = (a, b) => a + Math.random() * (b - a);
const rint = (a, b) => Math.floor(rnd(a, b + 1));
function angDiff(a, b) { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; if (d < -Math.PI) d += Math.PI * 2; return d; }

// ---------- Data ----------
const ITEMS = {
  stick: { n: 'Stock', i: '🥢' }, log: { n: 'Holzscheit', i: '🪵' }, stone: { n: 'Stein', i: '🪨' },
  flint: { n: 'Feuerstein', i: '🔷' }, fiber: { n: 'Pflanzenfasern', i: '🌾' }, clay: { n: 'Lehm', i: '🟫' },
  ore: { n: 'Kupfererz', i: '🟤' }, copper: { n: 'Kupferbarren', i: '🟧' },
  berries: { n: 'Beeren', i: '🍒', food: { hu: 7, th: 3 } }, apple: { n: 'Apfel', i: '🍎', food: { hu: 12, th: 5 } },
  mushroom: { n: 'Pilz', i: '🍄', food: { hu: 6 } },
  fish_raw: { n: 'Roher Fisch', i: '🐟', food: { hu: 8, he: -6 } }, fish_cooked: { n: 'Gebratener Fisch', i: '🍢', food: { hu: 35, he: 6 } },
  pot: { n: 'Tonkrug (leer)', i: '🏺', d: 'Am Wasser mit E füllen, später unterwegs trinken.' }, pot_full: { n: 'Tonkrug (Wasser)', i: '🫗', food: { th: 40 }, ret: 'pot' },
  bandage: { n: 'Verband', i: '🩹', d: 'Heilt 30 Leben.', food: { he: 30 } },
  cloak: { n: 'Grasumhang', i: '🧥', d: 'Geflochtener Umhang: lässt Regen viel langsamer durch. Im Gürtel mit 1–5 an- oder ablegen (muss in der Tasche bleiben). Gegen Schwimmen hilft er nicht.', wear: true },
  axe1: { n: 'Steinaxt', i: '🪓', d: 'Fällt Bäume. Dein erstes richtiges Werkzeug.', tool: 'axe', p: 1, dur: 40, tier: 'I' },
  pick1: { n: 'Steinhacke', i: '⛏️', d: 'Baut Felsen ab: Steine, Feuerstein, Kupfererz.', tool: 'pick', p: 1, dur: 40, tier: 'I' },
  rod: { n: 'Angel', i: '🎣', d: 'Am Wasser auswerfen, beim Biss klicken.', tool: 'rod', p: 1, dur: 30, tier: '' },
  axe2: { n: 'Feuersteinaxt', i: '🪓', d: 'Schärfer und hält länger als Stein.', tool: 'axe', p: 2, dur: 90, tier: 'II' },
  pick2: { n: 'Feuersteinhacke', i: '⛏️', d: 'Schneller abbauen, hält länger.', tool: 'pick', p: 2, dur: 90, tier: 'II' },
  axe3: { n: 'Kupferaxt', i: '🪓', d: 'Die beste Axt: fällt fast jeden Baum mit 2 Schlägen.', tool: 'axe', p: 3, dur: 220, tier: 'III' },
  pick3: { n: 'Kupferhacke', i: '⛏️', d: 'Die beste Hacke.', tool: 'pick', p: 3, dur: 220, tier: 'III' },
};
const STACK = 50;
const RECIPES = [
  { out: 'axe1', req: { stick: 3, stone: 2 } },
  { out: 'pick1', req: { stick: 3, stone: 3 } },
  { out: 'rod', req: { stick: 4, fiber: 4 } },
  { out: 'pot', req: { clay: 3 } },
  { out: 'bandage', req: { fiber: 4 } },
  { out: 'cloak', req: { fiber: 12, stick: 2 } },
  { out: 'axe2', req: { stick: 2, flint: 3, fiber: 2 }, bench: true },
  { out: 'pick2', req: { stick: 2, flint: 4, fiber: 2 }, bench: true },
  { out: 'axe3', req: { log: 1, copper: 3 }, bench: true },
  { out: 'pick3', req: { log: 1, copper: 4 }, bench: true },
];
const BUILDS = {
  // Lager
  campfire: { n: 'Lagerfeuer', i: '🔥', cat: 'camp', snap: 'free', req: { stone: 4, log: 2 }, d: 'Wärme, Licht, Kochen & Schmelzen' },
  torch: { n: 'Fackel', i: '🕯️', cat: 'camp', snap: 'free', req: { stick: 2, fiber: 1 }, d: 'Leuchtet Tag und Nacht' },
  workbench: { n: 'Werkbank', i: '🛠️', cat: 'camp', snap: 'free', req: { log: 5, stone: 2 }, d: 'Für bessere Werkzeuge' },
  leanto: { n: 'Unterstand', i: '⛺', cat: 'camp', snap: 'free', req: { log: 6, fiber: 6 }, d: 'Schützt nachts vor Kälte' },
  bedroll: { n: 'Schlafmatte', i: '🛏️', cat: 'camp', snap: 'free', req: { fiber: 8 }, d: 'Hinlegen (E): nachts schlafen & Spawnpunkt' },
  // Haus
  foundation: { n: 'Fundament', i: '🧱', cat: 'house', snap: 'center', req: { stone: 6, log: 1 }, d: 'Steinsockel, reicht 3 m in den Boden. Dockt bündig an andere Fundamente an.' },
  floor: { n: 'Holzboden', i: '🟫', cat: 'house', snap: 'center', req: { log: 2 }, d: '2×2 m Boden – auch als Decke fürs 2. Stockwerk' },
  pwall: { n: 'Holzwand', i: '🪵', cat: 'house', snap: 'edge', req: { log: 3 }, d: '2 m breite Bretterwand, 2,4 m hoch' },
  window: { n: 'Fensterwand', i: '🪟', cat: 'house', snap: 'edge', req: { log: 3 }, d: 'Wand mit Fenster' },
  doorway: { n: 'Türwand', i: '🚪', cat: 'house', snap: 'edge', req: { log: 4, fiber: 2 }, d: 'Wand mit Tür – E öffnet und schließt' },
  halfwall: { n: 'Halbe Wand', i: '🔲', cat: 'house', snap: 'edge', req: { log: 2 }, d: 'Brüstung oder Geländer, 1,1 m' },
  post: { n: 'Pfosten', i: '📏', cat: 'house', snap: 'corner', req: { log: 1 }, d: 'Stab / Stütze für Ecken, 2,4 m' },
  beam: { n: 'Balken', i: '➖', cat: 'house', snap: 'edge', req: { log: 1 }, d: 'Querbalken – mit ↑ in die Höhe setzen' },
  roof: { n: 'Dachschräge', i: '🏠', cat: 'house', snap: 'center', req: { log: 2, fiber: 4 }, d: 'Schindeldach 2×2 m, steigt 1,2 m an' },
  gable: { n: 'Giebelstück', i: '🔺', cat: 'house', snap: 'edge', req: { log: 2 }, d: 'Dreieckswand unter der Dachschräge' },
  stairs: { n: 'Treppe', i: '🪜', cat: 'house', snap: 'center', req: { log: 4 }, d: 'Führt 2,4 m hoch – ein Stockwerk' },
  step: { n: 'Stufe', i: '🧊', cat: 'house', snap: 'edge', req: { stone: 2, log: 1 }, d: 'Eingangsstufe vor Fundamenten am Hang' },
  // Deko
  fence: { n: 'Zaun', i: '🚧', cat: 'deco', snap: 'edge', req: { stick: 4, fiber: 2 }, d: '2 m Holzzaun' },
  wall: { n: 'Palisade', i: '🎋', cat: 'deco', snap: 'edge', req: { log: 2 }, d: 'Spitze Pfahlwand, 2 m' },
  table: { n: 'Tisch', i: '🍽️', cat: 'deco', snap: 'free', req: { log: 3 }, d: 'Holztisch' },
  stool: { n: 'Hocker', i: '🪑', cat: 'deco', snap: 'free', req: { log: 1 }, d: 'Kleiner Hocker – E zum Hinsetzen' },
  chair: { n: 'Stuhl', i: '🪑', cat: 'deco', snap: 'free', req: { log: 2 }, d: 'Stuhl mit Lehne – E zum Hinsetzen' },
  bench: { n: 'Bank', i: '🛋️', cat: 'deco', snap: 'free', req: { log: 3 }, d: 'Holzbank für zwei – E zum Hinsetzen' },
  bed: { n: 'Bett', i: '🛏️', cat: 'deco', snap: 'free', req: { log: 4, fiber: 6 }, d: 'Gemütliches Bett – E zum Hinlegen, nachts schlafen' },
  crate: { n: 'Kiste', i: '📦', cat: 'deco', snap: 'free', req: { log: 4 }, d: 'Holzkiste – man kann draufspringen' },
};
const WH = 2.4, STEP = 0.8;
// Kollisionsboxen [x, z, halbeBreite, halbeTiefe, y0, y1, istTür], begehbare Fläche (surf), Oberkante (top)
const BMETA = {
  campfire: { cr: 0.6 }, workbench: { cr: 0.85 }, torch: { cr: 0.15 }, stool: { cr: 0.22 }, leanto: {}, bedroll: {},
  foundation: { surf: 0.4, top: 0.4, col: [[0, 0, 1, 1, -3.0, 0.4]] },
  floor: { surf: 0.15, top: 0.15 },
  pwall: { top: WH, col: [[0, 0, 1, 0.09, 0, WH]] },
  window: { top: WH, col: [[0, 0, 1, 0.09, 0, WH]] },
  doorway: { top: WH, col: [[-0.725, 0, 0.275, 0.09, 0, WH], [0.725, 0, 0.275, 0.09, 0, WH], [0, 0, 0.45, 0.09, 2.0, WH], [0, 0, 0.45, 0.09, 0, 2.0, 1]] },
  halfwall: { top: 1.15, col: [[0, 0, 1, 0.09, 0, 1.15]] },
  post: { top: WH, col: [[0, 0, 0.11, 0.11, 0, WH]] },
  beam: { top: 0.2 },
  roof: { top: 1.2 }, gable: { top: 1.2 },
  stairs: { surf: 'stairs', top: WH },
  fence: { top: 1.0, col: [[0, 0, 1, 0.06, 0, 1.0]] },
  wall: { top: WH, col: [[0, 0, 1, 0.2, 0, WH]] },
  table: { top: 0.82, col: [[0, 0, 0.7, 0.4, 0, 0.82]] },
  crate: { surf: 0.8, top: 0.8, ex: 0.46, ez: 0.46, col: [[0, 0, 0.45, 0.45, 0, 0.8]] },
  step: { surf: 0.35, top: 0.35, ex: 1, ez: 0.36, oz: 0.35 },
  chair: { cr: 0.26, top: 0.46 }, bench: { surf: 0.45, top: 0.45, ex: 0.8, ez: 0.22 }, bed: { surf: 0.56, top: 0.56, ex: 0.5, ez: 1.05 },
};

// ---------- Welt: Datenquelle (world/terrain.js) ----------
const SEED = 20261208;
const SOURCE = new ProceduralEarth(SEED);
const CHUNK = 128, CELL = 2, CN = CHUNK / CELL, CV = CN + 1;
const VIEW_R = 3, OBJ_R = 2;

const COL = {
  sandWet: new THREE.Color(0xb59f68), sand: new THREE.Color(0xe6d59c), dry: new THREE.Color(0xa7c95c),
  grass: new THREE.Color(0x74b446), forest: new THREE.Color(0x3f8c3c), rock: new THREE.Color(0x8d887e),
  rockD: new THREE.Color(0x6c6862), snow: new THREE.Color(0xf4f6fa), desert: new THREE.Color(0xd8c084),
};
function terrainColor(h, ny, m, wl, snow, out) {
  if (h < wl - 0.25) out.copy(COL.sandWet);
  else if (h < wl + 1.0) out.copy(COL.sand);
  else {
    out.copy(COL.dry).lerp(COL.grass, smooth(0.2, 0.5, m)).lerp(COL.forest, smooth(0.5, 0.85, m));
    if (snow > 100 && m < 0.22) out.lerp(COL.desert, smooth(0.22, 0.08, m));
    const rockAmt = Math.max(smooth(0.82, 0.7, ny), smooth(0.59 * snow, 0.83 * snow, h));
    if (rockAmt > 0) out.lerp(ny < 0.7 ? COL.rockD : COL.rock, rockAmt);
    if (h > snow && ny > 0.65) out.lerp(COL.snow, smooth(snow, snow * 1.14, h));
  }
  return out;
}

// ---------- Renderer / scene ----------
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8ccff5);
scene.fog = new THREE.Fog(0x8ccff5, 110, 320);
const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.1, 1500);
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });

// Floating Origin: alles Welt-Zeug hängt in `world`, das um -ORIGIN verschoben ist.
// Spiel-Logik rechnet in Welt-Metern (JS-Doubles), die GPU sieht nur kleine Zahlen.
const world = new THREE.Group(); scene.add(world);
const ORIGIN = { x: 0, z: 0 };
function rebase(force) {
  if (!force && Math.abs(P.pos.x - ORIGIN.x) < 1500 && Math.abs(P.pos.z - ORIGIN.z) < 1500) return;
  ORIGIN.x = Math.round(P.pos.x / 1024) * 1024; ORIGIN.z = Math.round(P.pos.z / 1024) * 1024;
  world.position.set(-ORIGIN.x, 0, -ORIGIN.z); world.updateMatrixWorld(true);
}

const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x5a6b3a, 1.1); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 300 });
sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.04;
scene.add(sun, sun.target);

const terrainMat = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
const waterMat = new THREE.MeshPhongMaterial({ color: 0x2f8fd0, transparent: true, opacity: 0.74, shininess: 90, specular: 0x9cc8ee, side: THREE.DoubleSide });
const waterGroup = new THREE.Group(); world.add(waterGroup);

// Sky extras: stars, sun, moon, clouds (Szenenraum, folgen der Kamera)
const stars = (() => {
  const n = 1400, p = new Float32Array(n * 3), r = mulberry32(5);
  for (let i = 0; i < n; i++) {
    const th = r() * Math.PI * 2, ph = Math.acos(r() * 0.95);
    p[i * 3] = Math.sin(ph) * Math.cos(th) * 900; p[i * 3 + 1] = Math.cos(ph) * 900; p[i * 3 + 2] = Math.sin(ph) * Math.sin(th) * 900;
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const s = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 2, sizeAttenuation: false, transparent: true, fog: false, depthWrite: false }));
  scene.add(s); return s;
})();
const sunMesh = new THREE.Mesh(new THREE.SphereGeometry(28, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffe9a8, fog: false }));
const moonMesh = new THREE.Mesh(new THREE.SphereGeometry(18, 16, 12), new THREE.MeshBasicMaterial({ color: 0xdfe6ff, fog: false }));
scene.add(sunMesh, moonMesh);
const clouds = [];
const cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true, transparent: true, opacity: 0.92 });
{
  const cg = new THREE.IcosahedronGeometry(1, 0);
  const r = mulberry32(77);
  for (let i = 0; i < 28; i++) {
    const grp = new THREE.Group();
    const parts = 3 + Math.floor(r() * 4);
    for (let k = 0; k < parts; k++) {
      const m = new THREE.Mesh(cg, cloudMat); const s = 5 + r() * 6;
      m.scale.set(s * 1.4, s * 0.7, s); m.position.set((k - parts / 2) * 7 + r() * 3, r() * 3, r() * 6 - 3); grp.add(m);
    }
    grp.userData.wx = r() * 800; grp.userData.wz = r() * 800; grp.position.y = 75 + r() * 25;
    scene.add(grp); clouds.push(grp);
  }
}

// ---------- Regen: Linien in einer Box um die Kamera (eine Draw-Call, CPU-Update) ----------
const RAIN = (() => {
  const N = 1400, R = 22, Y0 = -8, Y1 = 22, LEN = 0.55;
  const pos = new Float32Array(N * 6), spd = new Float32Array(N), r = mulberry32(99);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.LineBasicMaterial({ color: 0xa9c4dc, transparent: true, opacity: 0.55, depthWrite: false });
  const mesh = new THREE.LineSegments(g, mat); mesh.frustumCulled = false; mesh.visible = false; scene.add(mesh);
  const drops = new Float32Array(N * 3); // x, y, z relativ zur Kamera
  for (let i = 0; i < N; i++) { drops[i * 3] = (r() * 2 - 1) * R; drops[i * 3 + 1] = Y0 + r() * (Y1 - Y0); drops[i * 3 + 2] = (r() * 2 - 1) * R; spd[i] = 16 + r() * 6; }
  return { N, R, Y0, Y1, LEN, pos, spd, drops, g, mesh, mat, r };
})();
// clear = { x, z, r, top } (kamerarelativ): unter Dach keine Tropfen über dem Spieler
function updateRain(dt, intensity, clear) {
  const R = RAIN; R.mesh.visible = intensity > 0.02;
  if (!R.mesh.visible) return;
  R.mesh.position.copy(camera.position);
  const n = Math.floor(R.N * Math.min(1, intensity)), wind = 1.5 + intensity * 2;
  for (let i = 0; i < n; i++) {
    const k = i * 3; let y = R.drops[k + 1] - R.spd[i] * dt;
    if (y < R.Y0) { y = R.Y1; R.drops[k] = (R.r() * 2 - 1) * R.R; R.drops[k + 2] = (R.r() * 2 - 1) * R.R; }
    R.drops[k + 1] = y;
    const x = R.drops[k], z = R.drops[k + 2], o = i * 6;
    let hide = false;
    if (clear) { const dx = x - clear.x, dz = z - clear.z; hide = dx * dx + dz * dz < clear.r * clear.r && y < clear.top; }
    const len = hide ? 0 : R.LEN * (0.6 + intensity * 0.6);
    R.pos[o] = x; R.pos[o + 1] = y; R.pos[o + 2] = z;
    R.pos[o + 3] = x - wind * 0.03; R.pos[o + 4] = y + len; R.pos[o + 5] = z;
  }
  R.g.setDrawRange(0, n * 2); R.g.attributes.position.needsUpdate = true;
  R.mat.opacity = 0.35 + 0.3 * intensity;
}
// Regengeräusch: gefiltertes Rauschen (WebAudio, startet erst nach Nutzerklick). Unter Dach dumpf und leiser.
const RAIN_AUDIO = { ctx: null, gain: null, filt: null };
function initRainAudio() {
  if (RAIN_AUDIO.ctx) { if (RAIN_AUDIO.ctx.state === 'suspended') RAIN_AUDIO.ctx.resume(); return; }
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 2500;
    const gain = ctx.createGain(); gain.gain.value = 0;
    src.connect(filt).connect(gain).connect(ctx.destination); src.start();
    Object.assign(RAIN_AUDIO, { ctx, gain, filt });
  } catch (_) { /* kein Audio – egal */ }
}
function updateRainAudio(intensity, roofed, active) {
  const A = RAIN_AUDIO; if (!A.ctx) return;
  const now = A.ctx.currentTime;
  A.gain.gain.setTargetAtTime(active ? intensity * (roofed ? 0.1 : 0.16) : 0, now, 0.4);
  A.filt.frequency.setTargetAtTime(roofed ? 500 : 2600, now, 0.3);
}

// ---------- Spatial grid (Welt-Meter, 8-m-Zellen) ----------
const GC = 8, grid = new Map();
const gkey = (cx, cz) => cx * 8388608 + cz;
function gAdd(o) { const k = gkey(Math.floor(o.x / GC), Math.floor(o.z / GC)); let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(o); }
function gDel(o) { const k = gkey(Math.floor(o.x / GC), Math.floor(o.z / GC)), a = grid.get(k); if (a) { const i = a.indexOf(o); if (i >= 0) a.splice(i, 1); if (!a.length) grid.delete(k); } }
function query(x, z, r) {
  const out = [];
  for (let cx = Math.floor((x - r) / GC); cx <= Math.floor((x + r) / GC); cx++)
    for (let cz = Math.floor((z - r) / GC); cz <= Math.floor((z + r) / GC); cz++) {
      const a = grid.get(gkey(cx, cz)); if (a) for (const o of a) out.push(o);
    }
  return out;
}

// ---------- Chunks: Höhendaten, Gelände-Mesh (LOD), Wasser, Natur ----------
const chunks = new Map();
const ckey = (cx, cz) => cx * 1048576 + cz;
const smp = { h: 0, wl: 0, salt: false, m: 0 };
function chunkData(cx, cz) {
  const k = ckey(cx, cz); let c = chunks.get(k);
  if (!c) { c = { cx, cz, k, x0: cx * CHUNK, z0: cz * CHUNK, lod: -1, mesh: null, water: null, objs: null, group: null, IM: null }; chunks.set(k, c); }
  if (!c.h) {
    if (SOURCE.prepare && !c.ready) { // spätere Kachel-Quellen laden asynchron nach
      if (!c.prep) c.prep = Promise.resolve(SOURCE.prepare(c.x0, c.z0, c.x0 + CHUNK, c.z0 + CHUNK)).then(() => { c.ready = true; });
      return null;
    }
    const n = CV * CV; c.h = new Float32Array(n); c.wl = new Float32Array(n); c.salt = new Uint8Array(n); c.m = new Float32Array(n);
    for (let j = 0; j < CV; j++) for (let i = 0; i < CV; i++) {
      SOURCE.sample(c.x0 + i * CELL, c.z0 + j * CELL, smp);
      const q = j * CV + i; c.h[q] = smp.h; c.wl[q] = smp.wl; c.salt[q] = smp.salt ? 1 : 0; c.m[q] = smp.m;
    }
    c.cl = SOURCE.climate(c.x0 + CHUNK / 2, c.z0 + CHUNK / 2);
  }
  return c;
}
const chunkAt = (x, z) => { const c = chunks.get(ckey(Math.floor(x / CHUNK), Math.floor(z / CHUNK))); return c && c.h ? c : null; };
function triInterp(a, b, c, d, u, v) { return (u + v <= 1) ? a + u * (b - a) + v * (c - a) : d + (1 - u) * (c - d) + (1 - v) * (b - d); }
function field(arr, c, x, z) {
  const fx = (x - c.x0) / CELL, fz = (z - c.z0) / CELL;
  const i = Math.min(CN - 1, Math.max(0, Math.floor(fx))), j = Math.min(CN - 1, Math.max(0, Math.floor(fz)));
  const q = j * CV + i;
  return triInterp(arr[q], arr[q + 1], arr[q + CV], arr[q + CV + 1], fx - i, fz - j);
}
function sourceField(key, x, z) {
  const fx = x / CELL, fz = z / CELL, i = Math.floor(fx), j = Math.floor(fz);
  const a = SOURCE.sample(i * CELL, j * CELL, smp)[key], b = SOURCE.sample((i + 1) * CELL, j * CELL, smp)[key];
  const cc = SOURCE.sample(i * CELL, (j + 1) * CELL, smp)[key], d = SOURCE.sample((i + 1) * CELL, (j + 1) * CELL, smp)[key];
  return triInterp(a, b, cc, d, fx - i, fz - j);
}
function terrainH(x, z) { const c = chunkAt(x, z); return c ? field(c.h, c, x, z) : sourceField('h', x, z); }
function waterAt(x, z) { const c = chunkAt(x, z); return c ? field(c.wl, c, x, z) : sourceField('wl', x, z); }
const waterDepth = (x, z) => waterAt(x, z) - terrainH(x, z);
function nodeInfo(x, z) {
  const c = chunkAt(x, z);
  if (!c) return SOURCE.sample(Math.round(x / CELL) * CELL, Math.round(z / CELL) * CELL, { ...smp });
  const q = Math.round((z - c.z0) / CELL) * CV + Math.round((x - c.x0) / CELL);
  return { h: c.h[q], wl: c.wl[q], salt: !!c.salt[q], m: c.m[q] };
}
const isSalt = (x, z) => nodeInfo(x, z).salt;
const moist = (x, z) => nodeInfo(x, z).m;
const climate = (x, z) => SOURCE.climate(x, z);
function slopeNy(x, z) {
  const gx = (terrainH(x + 1, z) - terrainH(x - 1, z)) / 2, gz = (terrainH(x, z + 1) - terrainH(x, z - 1)) / 2;
  return 1 / Math.sqrt(1 + gx * gx + gz * gz);
}
function biomeName(x, z) {
  const h = terrainH(x, z), wl = waterAt(x, z), cl = climate(x, z);
  if (h < wl - 0.3) return isSalt(x, z) ? 'Meer' : (wl > 0.2 ? 'Fluss' : 'Wasser');
  if (h < wl + 1.0) return wl > 0.2 ? 'Ufer' : 'Strand';
  if (h > cl.snow) return cl.snow < 200 ? 'Eis' : 'Gipfel';
  if (h > cl.snow * 0.59) return 'Gebirge';
  const m = moist(x, z);
  if (cl.snow > 100 && m < 0.2) return 'Wüste';
  return m > 0.6 ? 'Wald' : m > 0.35 ? 'Wiese' : 'Steppe';
}

function buildTerrain(c, lod) {
  const st = 1 << lod, n = CN / st, cs = CELL * st, SK = 8;
  const nt = n * n * 2 + n * 8;
  const pos = new Float32Array(nt * 9), col = new Float32Array(nt * 9);
  const jr = mulberry32(hash2(c.cx, c.cz, SEED + 9)), cc = new THREE.Color(), snow = c.cl.snow;
  let k = 0;
  const put = (x, y, z) => { pos[k] = x; pos[k + 1] = y; pos[k + 2] = z; col[k] = cc.r; col[k + 1] = cc.g; col[k + 2] = cc.b; k += 3; };
  const tri = (ax, ay, az, bx, by, bz, cx, cy, cz, q) => {
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    terrainColor((ay + by + cy) / 3, Math.abs(ny) / Math.hypot(nx, ny, nz), c.m[q], c.wl[q], snow, cc);
    cc.multiplyScalar(0.94 + jr() * 0.1);
    put(ax, ay, az); put(bx, by, bz); put(cx, cy, cz);
  };
  const H = (i, j) => c.h[j * st * CV + i * st];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const x0 = i * cs, z0 = j * cs, x1 = x0 + cs, z1 = z0 + cs, q = j * st * CV + i * st;
    const a = H(i, j), b = H(i + 1, j), c2 = H(i, j + 1), d = H(i + 1, j + 1);
    tri(x0, a, z0, x0, c2, z1, x1, b, z0, q);
    tri(x1, b, z0, x0, c2, z1, x1, d, z1, q);
  }
  // Schürzen gegen Ritzen zwischen verschiedenen LOD-Stufen
  cc.copy(COL.rockD);
  const skirt = (x0, z0, y0, x1, z1, y1) => { put(x0, y0, z0); put(x1, y1, z1); put(x0, y0 - SK, z0); put(x1, y1, z1); put(x1, y1 - SK, z1); put(x0, y0 - SK, z0); };
  for (let i = 0; i < n; i++) {
    skirt(i * cs, 0, H(i, 0), (i + 1) * cs, 0, H(i + 1, 0));
    skirt(i * cs, CHUNK, H(i, n), (i + 1) * cs, CHUNK, H(i + 1, n));
    skirt(0, i * cs, H(0, i), 0, (i + 1) * cs, H(0, i + 1));
    skirt(CHUNK, i * cs, H(n, i), CHUNK, (i + 1) * cs, H(n, i + 1));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, terrainMat); m.receiveShadow = true;
  m.position.set(c.x0, 0, c.z0);
  return m;
}
function buildWater(c) {
  const WS = 4, n = CN / WS, ps = [];
  for (let wj = 0; wj < n; wj++) for (let wi = 0; wi < n; wi++) {
    const i0 = wi * WS, j0 = wj * WS;
    const w = (i, j) => c.wl[(j0 + j) * CV + i0 + i];
    const wmax = Math.max(w(0, 0), w(WS, 0), w(0, WS), w(WS, WS));
    let hmin = Infinity;
    for (let j = 0; j <= WS; j++) for (let i = 0; i <= WS; i++) hmin = Math.min(hmin, c.h[(j0 + j) * CV + i0 + i]);
    if (hmin > wmax - 0.02) continue;
    const x0 = i0 * CELL, z0 = j0 * CELL, x1 = x0 + WS * CELL, z1 = z0 + WS * CELL;
    ps.push(x0, w(0, 0), z0, x0, w(0, WS), z1, x1, w(WS, 0), z0, x1, w(WS, 0), z0, x0, w(0, WS), z1, x1, w(WS, WS), z1);
  }
  if (!ps.length) return null;
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(ps), 3)); g.computeVertexNormals();
  const m = new THREE.Mesh(g, waterMat); m.position.set(c.x0, 0, c.z0); m.receiveShadow = true;
  return m;
}

// ---------- Natur-Objekte (pro Chunk instanziert) ----------
const objById = new Map();          // geladene Objekte
const deadMap = new Map();          // id -> Sekunden bis Respawn (auch für entladene Chunks)
const berryMap = new Map();         // id -> Sekunden bis Beeren nachwachsen
const MAT = {
  bark: new THREE.MeshLambertMaterial({ color: 0x7a5232, flatShading: true }),
  leaf: new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
  rock: new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
  berry: new THREE.MeshLambertMaterial({ color: 0xd8283a, flatShading: true }),
};
function tr(g, x, y, z, sx = 1, sy = 1, sz = 1) { g.scale(sx, sy, sz); g.translate(x, y, z); return g; }
const GEO = {
  oakTrunk: tr(new THREE.CylinderGeometry(0.17, 0.26, 2.0, 6), 0, 1.0, 0),
  oakCrown: mergeGeometries([
    tr(new THREE.IcosahedronGeometry(1.25, 0), 0, 2.7, 0),
    tr(new THREE.IcosahedronGeometry(0.9, 0), 0.75, 2.3, 0.35),
    tr(new THREE.IcosahedronGeometry(0.85, 0), -0.6, 2.4, -0.45),
  ]),
  pineTrunk: tr(new THREE.CylinderGeometry(0.15, 0.24, 1.6, 6), 0, 0.8, 0),
  pineCrown: mergeGeometries([
    tr(new THREE.ConeGeometry(1.35, 2.0, 7), 0, 2.0, 0),
    tr(new THREE.ConeGeometry(1.05, 1.7, 7), 0, 3.1, 0),
    tr(new THREE.ConeGeometry(0.7, 1.4, 7), 0, 4.1, 0),
  ]),
  rock: new THREE.DodecahedronGeometry(1, 0),
  bush: tr(new THREE.IcosahedronGeometry(0.7, 0), 0, 0.45, 0, 1, 0.78, 1),
  berry: new THREE.IcosahedronGeometry(0.11, 0),
};
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
function genObjs(c) {
  const r = mulberry32(hash2(c.cx, c.cz, SEED + 21)), snow = c.cl.snow, list = [];
  let n = 0;
  for (let gz = 1.5; gz < CHUNK; gz += 3) for (let gx = 1.5; gx < CHUNK; gx += 3) {
    const id = c.k * 8192 + n++;
    const px = c.x0 + gx + (r() - 0.5) * 2.6, pz = c.z0 + gz + (r() - 0.5) * 2.6;
    const roll = r(), roll2 = r(), sc = r(), rot = r() * Math.PI * 2;
    const h = field(c.h, c, px, pz), wl = field(c.wl, c, px, pz);
    if (h < wl + 1.3) continue;
    const ny = slopeNy(px, pz), m = moist(px, pz), a = h / snow;
    const forest = smooth(0.4, 0.8, m);
    let o = null;
    if (a < 0.86 && ny > 0.72 && roll < 0.025 + forest * 0.3) {
      const pine = a > 0.45 || roll2 < 0.15 || (snow > 100 && Math.abs(c.cl.lat) > 48);
      const s = 0.8 + sc * 0.6;
      o = { kind: 'tree', sub: pine ? 'pine' : 'oak', x: px, z: pz, y: h - 0.1, s, rot, cr: 0.33 * s, maxHp: pine ? 8 : 6 };
    } else if (roll < 0.045 + forest * 0.3 + (a > 0.52 ? 0.05 : 0) + (ny < 0.8 ? 0.04 : 0) && roll2 < 0.35) {
      const s = 0.55 + sc * 0.9;
      o = { kind: 'rock', x: px, z: pz, y: h - 0.15 * s, s, rot, sy: 0.55 + roll2, cr: 0.85 * s, maxHp: 8 };
    } else if (a < 0.55 && roll > 0.97 && m > 0.25) {
      const s = 0.8 + sc * 0.5;
      o = { kind: 'bush', x: px, z: pz, y: h, s, rot, cr: 0, berries: true, maxHp: 1 };
    }
    if (!o) continue;
    if (query(px, pz, 2.5).some(b => b.kind === 'build' && Math.hypot(b.x - px, b.z - pz) < 1.6 + (o.cr || 0))) continue; // nicht in Gebäude wachsen
    o.id = id; o.ch = c; o.hp = o.maxHp;
    o.alive = !deadMap.has(id);
    if (o.kind === 'bush' && berryMap.has(id)) o.berries = false;
    list.push(o);
  }
  return list;
}
function mkIM(geo, mat, n, parent, shadow = true) {
  if (!n) return null;
  const m = new THREE.InstancedMesh(geo, mat, n); m.castShadow = shadow; m.receiveShadow = true; parent.add(m); return m;
}
function loadObjs(c) {
  const objs = c.objs = genObjs(c);
  let oakN = 0, pineN = 0, rockN = 0, bushN = 0;
  for (const o of objs) {
    if (o.kind === 'tree') o.ii = o.sub === 'oak' ? oakN++ : pineN++;
    else if (o.kind === 'rock') o.ii = rockN++;
    else o.ii = bushN++;
    gAdd(o); objById.set(o.id, o);
  }
  const g = c.group = new THREE.Group(); g.position.set(c.x0, 0, c.z0); world.add(g);
  const IM = c.IM = {
    oakTrunk: mkIM(GEO.oakTrunk, MAT.bark, oakN, g), oakCrown: mkIM(GEO.oakCrown, MAT.leaf, oakN, g),
    pineTrunk: mkIM(GEO.pineTrunk, MAT.bark, pineN, g), pineCrown: mkIM(GEO.pineCrown, MAT.leaf, pineN, g),
    rock: mkIM(GEO.rock, MAT.rock, rockN, g), bush: mkIM(GEO.bush, MAT.leaf, bushN, g), berry: mkIM(GEO.berry, MAT.berry, bushN * 4, g, false),
  };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), s = new THREE.Vector3(), col = new THREE.Color();
  const r = mulberry32(hash2(c.cx, c.cz, SEED + 33));
  for (const o of objs) {
    const lx = o.x - c.x0, lz = o.z - c.z0;
    q.setFromEuler(e.set(0, o.rot, 0));
    if (o.kind === 'tree') {
      m4.compose(p.set(lx, o.y, lz), q, s.set(o.s, o.s * (0.9 + r() * 0.25), o.s));
      const t = o.sub === 'oak' ? IM.oakTrunk : IM.pineTrunk, cr = o.sub === 'oak' ? IM.oakCrown : IM.pineCrown;
      t.setMatrixAt(o.ii, m4); cr.setMatrixAt(o.ii, m4);
      if (o.sub === 'oak') col.setHSL(0.24 + r() * 0.07, 0.5 + r() * 0.15, 0.3 + r() * 0.1, THREE.SRGBColorSpace);
      else col.setHSL(0.36 + r() * 0.04, 0.4 + r() * 0.1, 0.22 + r() * 0.06, THREE.SRGBColorSpace);
      cr.setColorAt(o.ii, col); o.color = col.getHex();
    } else if (o.kind === 'rock') {
      q.setFromEuler(e.set(r() * 0.5, o.rot, r() * 0.5));
      m4.compose(p.set(lx, o.y, lz), q, s.set(o.s * (0.9 + r() * 0.5), o.s * o.sy, o.s));
      IM.rock.setMatrixAt(o.ii, m4);
      const gg = 0.45 + r() * 0.15; col.setRGB(gg, gg * 0.98, gg * 0.93, THREE.SRGBColorSpace); IM.rock.setColorAt(o.ii, col);
    } else {
      m4.compose(p.set(lx, o.y, lz), q, s.set(o.s, o.s, o.s));
      IM.bush.setMatrixAt(o.ii, m4);
      col.setHSL(0.28 + r() * 0.05, 0.55, 0.28 + r() * 0.06, THREE.SRGBColorSpace); IM.bush.setColorAt(o.ii, col);
      for (let k = 0; k < 4; k++) {
        const a = o.rot + k * 1.6 + r() * 0.5;
        m4.compose(p.set(lx + Math.cos(a) * 0.55 * o.s, o.y + (0.4 + r() * 0.35) * o.s, lz + Math.sin(a) * 0.55 * o.s), q, s.set(1, 1, 1));
        IM.berry.setMatrixAt(o.ii * 4 + k, m4);
      }
    }
  }
  for (const k in IM) {
    const im = IM[k]; if (!im) continue;
    im.userData.base = im.instanceMatrix.array.slice(); im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere(); if (im.boundingSphere) im.boundingSphere.radius += 6;
  }
  for (const o of objs) { if (!o.alive) setVisible(o, false); if (o.kind === 'bush' && !o.berries) setBerries(o, false); }
}
function dropObjs(c) {
  if (!c.objs) return;
  for (const o of c.objs) { gDel(o); objById.delete(o.id); o.gone = true; }
  world.remove(c.group);
  for (const k in c.IM) if (c.IM[k]) c.IM[k].dispose();
  c.objs = null; c.group = null; c.IM = null;
}
function setLod(c, lod) {
  if (c.mesh) { world.remove(c.mesh); c.mesh.geometry.dispose(); }
  c.mesh = buildTerrain(c, lod); world.add(c.mesh); c.lod = lod;
  if (!c.waterDone) { c.water = buildWater(c); if (c.water) waterGroup.add(c.water); c.waterDone = true; }
}
function unloadChunk(c) {
  dropObjs(c);
  if (c.mesh) { world.remove(c.mesh); c.mesh.geometry.dispose(); }
  if (c.water) { waterGroup.remove(c.water); c.water.geometry.dispose(); }
  chunks.delete(c.k);
}
function ensureChunk(cx, cz, lod, objs) {
  const c = chunkData(cx, cz); if (!c) return false;
  let did = false;
  if (c.lod !== lod) { setLod(c, lod); did = true; }
  if (objs && !c.objs) { loadObjs(c); did = true; }
  return did;
}
// Streamt Chunks rund um den Spieler; budget = ms pro Frame (Infinity = alles sofort)
function updateChunks(budget = 6, radius = VIEW_R) {
  const pcx = Math.floor(P.pos.x / CHUNK), pcz = Math.floor(P.pos.z / CHUNK), t0 = performance.now();
  for (const c of [...chunks.values()]) {
    const d = Math.max(Math.abs(c.cx - pcx), Math.abs(c.cz - pcz));
    if (d > VIEW_R + 1) unloadChunk(c); else if (d > OBJ_R + 1) dropObjs(c);
  }
  for (let r = 0; r <= radius; r++) for (let dz = -r; dz <= r; dz++) for (let dx = -r; dx <= r; dx++) {
    if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
    if (ensureChunk(pcx + dx, pcz + dz, r <= 2 ? 0 : 1, r <= OBJ_R) && performance.now() - t0 > budget) return;
  }
}
function imsOf(o) {
  const IM = o.ch.IM; if (!IM) return [];
  if (o.kind === 'tree') return o.sub === 'oak' ? [IM.oakTrunk, IM.oakCrown] : [IM.pineTrunk, IM.pineCrown];
  if (o.kind === 'rock') return [IM.rock];
  return [IM.bush];
}
function setVisible(o, vis) {
  for (const im of imsOf(o)) {
    if (vis) im.instanceMatrix.array.set(im.userData.base.subarray(o.ii * 16, o.ii * 16 + 16), o.ii * 16);
    else im.setMatrixAt(o.ii, ZERO);
    im.instanceMatrix.needsUpdate = true;
  }
}
function setBerries(o, vis) {
  const im = o.ch.IM && o.ch.IM.berry; if (!im) return;
  for (let k = 0; k < 4; k++) {
    const i = o.ii * 4 + k;
    if (vis) im.instanceMatrix.array.set(im.userData.base.subarray(i * 16, i * 16 + 16), i * 16);
    else im.setMatrixAt(i, ZERO);
  }
  im.instanceMatrix.needsUpdate = true;
}
const shakes = [];
function shake(o) { shakes.push({ o, t: 0.35 }); }
function updateShakes(dt) {
  for (let i = shakes.length - 1; i >= 0; i--) {
    const sh = shakes[i]; sh.t -= dt;
    const o = sh.o;
    if (!o.gone) for (const im of imsOf(o)) {
      const a = im.instanceMatrix.array, b = im.userData.base, j = o.ii * 16;
      if (!o.alive) continue;
      a.set(b.subarray(j, j + 16), j);
      if (sh.t > 0) { const amp = Math.sin(sh.t * 50) * 0.07 * (sh.t / 0.35); a[j + 12] += amp; a[j + 14] += amp * 0.6; }
      im.instanceMatrix.needsUpdate = true;
    }
    if (sh.t <= 0) shakes.splice(i, 1);
  }
}

// Falling trees & particles
const fallers = [];
function fellTree(o, fromX, fromZ) {
  const crownMat = new THREE.MeshLambertMaterial({ color: o.color, flatShading: true, transparent: true });
  const pivot = new THREE.Group(), inner = new THREE.Group();
  pivot.position.set(o.x, o.y, o.z);
  pivot.rotation.y = Math.atan2(o.x - fromX, o.z - fromZ);
  inner.add(new THREE.Mesh(o.sub === 'oak' ? GEO.oakTrunk : GEO.pineTrunk, MAT.bark), new THREE.Mesh(o.sub === 'oak' ? GEO.oakCrown : GEO.pineCrown, crownMat));
  inner.scale.setScalar(o.s); inner.children.forEach(m => m.castShadow = true);
  pivot.add(inner); world.add(pivot);
  fallers.push({ pivot, inner, t: 0, mat: crownMat });
}
function updateFallers(dt) {
  for (let i = fallers.length - 1; i >= 0; i--) {
    const f = fallers[i]; f.t += dt;
    const p = Math.min(1, f.t / 1.1);
    f.inner.rotation.x = (p * p) * Math.PI / 2 * 0.97;
    if (f.t > 1.6) { const k = (f.t - 1.6) / 0.9; f.inner.position.y = -k * 1.5; f.mat.opacity = 1 - k; }
    if (f.t > 2.5) { world.remove(f.pivot); f.mat.dispose(); fallers.splice(i, 1); }
  }
}
const partGeo = new THREE.BoxGeometry(0.12, 0.12, 0.12);
const partMats = { wood: new THREE.MeshLambertMaterial({ color: 0xd2a76a }), stone: new THREE.MeshLambertMaterial({ color: 0xa09a90 }), leaf: new THREE.MeshLambertMaterial({ color: 0x4f9a3a }), water: new THREE.MeshLambertMaterial({ color: 0x9fd6ff }) };
const parts = [];
for (let i = 0; i < 70; i++) { const m = new THREE.Mesh(partGeo, partMats.wood); m.visible = false; world.add(m); parts.push({ m, v: new THREE.Vector3(), t: 0 }); }
let partIdx = 0;
function burst(x, y, z, type, n = 10) {
  for (let i = 0; i < n; i++) {
    const p = parts[partIdx++ % parts.length];
    p.m.material = partMats[type]; p.m.visible = true; p.m.position.set(x + rnd(-.2, .2), y + rnd(-.2, .2), z + rnd(-.2, .2));
    p.v.set(rnd(-2.5, 2.5), rnd(2, 5), rnd(-2.5, 2.5)); p.t = rnd(0.5, 0.9);
  }
}
function updateParts(dt) {
  for (const p of parts) {
    if (!p.m.visible) continue;
    p.t -= dt; if (p.t <= 0) { p.m.visible = false; continue; }
    p.v.y -= 14 * dt; p.m.position.addScaledVector(p.v, dt); p.m.rotation.x += dt * 8; p.m.rotation.z += dt * 6;
  }
}

// ---------- Buildings ----------
const BM = {
  wood: new THREE.MeshLambertMaterial({ color: 0x9a6b3f, flatShading: true }),
  woodD: new THREE.MeshLambertMaterial({ color: 0x6e4a2a, flatShading: true }),
  stone: new THREE.MeshLambertMaterial({ color: 0x8f8b84, flatShading: true }),
  cloth: new THREE.MeshLambertMaterial({ color: 0x3f7a6a, flatShading: true }),
  cloth2: new THREE.MeshLambertMaterial({ color: 0xe8dcc0, flatShading: true }),
  leaf: new THREE.MeshLambertMaterial({ color: 0x4d8a3a, flatShading: true }),
  flame: new THREE.MeshBasicMaterial({ color: 0xff7a22 }),
  flame2: new THREE.MeshBasicMaterial({ color: 0xffd34a }),
  ember: new THREE.MeshBasicMaterial({ color: 0x3a2a20 }),
  plank: new THREE.MeshLambertMaterial({ color: 0x8b5e36, flatShading: true }),
  plank2: new THREE.MeshLambertMaterial({ color: 0xa06d40, flatShading: true }),
  stoneBlk: new THREE.MeshLambertMaterial({ color: 0x7d7a74, flatShading: true }),
  shingle: new THREE.MeshLambertMaterial({ color: 0x6b4630, flatShading: true }),
  shingle2: new THREE.MeshLambertMaterial({ color: 0x7d5438, flatShading: true }),
  iron: new THREE.MeshLambertMaterial({ color: 0x3a3a3e, flatShading: true }),
};
function plankWall(g, w, h, y0 = 0, x0 = 0) {
  const n = Math.max(1, Math.round(h / 0.4)), ph = h / n;
  for (let i = 0; i < n; i++) g.add(box(w, ph - 0.025, 0.12, i % 2 ? BM.plank2 : BM.plank, x0, y0 + ph * (i + 0.5), 0));
}
function framePosts(g, h = WH) { for (const x of [-0.95, 0.95]) g.add(box(0.13, h, 0.18, BM.woodD, x, h / 2, 0)); }
function box(w, h, d, mat, x = 0, y = 0, z = 0) { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); return m; }
function cyl(r, len, mat) { return new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 7), mat); }
function makeBuild(type) {
  const g = new THREE.Group();
  if (type === 'campfire') {
    for (let i = 0; i < 9; i++) { const a = i / 9 * Math.PI * 2; const s = new THREE.Mesh(new THREE.DodecahedronGeometry(0.17, 0), BM.stone); s.position.set(Math.cos(a) * 0.55, 0.1, Math.sin(a) * 0.55); s.scale.y = 0.75; g.add(s); }
    for (let i = 0; i < 3; i++) { const l = cyl(0.08, 0.9, BM.woodD); l.rotation.z = Math.PI / 2 - 0.35; l.rotation.y = i * 2.1; l.position.y = 0.2; g.add(l); }
    const fl = new THREE.Group(); fl.name = 'flame';
    const f1 = new THREE.Mesh(new THREE.ConeGeometry(0.3, 0.8, 6), BM.flame); f1.position.y = 0.55;
    const f2 = new THREE.Mesh(new THREE.ConeGeometry(0.17, 0.55, 6), BM.flame2); f2.position.y = 0.5;
    fl.add(f1, f2); g.add(fl);
  } else if (type === 'workbench') {
    g.add(box(1.7, 0.14, 0.85, BM.wood, 0, 0.9, 0));
    for (const [x, z] of [[-0.72, -0.32], [0.72, -0.32], [-0.72, 0.32], [0.72, 0.32]]) g.add(box(0.12, 0.88, 0.12, BM.woodD, x, 0.44, z));
    g.add(box(1.5, 0.08, 0.7, BM.woodD, 0, 0.3, 0));
    g.add(box(0.3, 0.18, 0.2, BM.stone, 0.45, 1.06, 0.1));
    const h = cyl(0.03, 0.5, BM.woodD); h.rotation.z = Math.PI / 2; h.position.set(-0.3, 1.0, -0.1); g.add(h);
  } else if (type === 'leanto') {
    for (const x of [-1.15, 1.15]) { const p = cyl(0.08, 2.1, BM.woodD); p.position.set(x, 1.05, 0.9); g.add(p); }
    for (let i = 0; i < 8; i++) {
      const t = i / 7, l = cyl(0.11, 2.6, i % 2 ? BM.wood : BM.woodD);
      l.rotation.z = Math.PI / 2; l.position.set(0, lerp(2.05, 0.15, t), lerp(0.95, -1.05, t)); g.add(l);
    }
    const lf = box(2.5, 0.08, 2.8, BM.leaf); lf.position.set(0, 1.18, -0.05); lf.rotation.x = -Math.atan2(1.9, 2.0); g.add(lf);
  } else if (type === 'bedroll') {
    g.add(box(0.95, 0.12, 2.0, BM.cloth, 0, 0.06, 0));
    g.add(box(0.7, 0.16, 0.35, BM.cloth2, 0, 0.15, -0.75));
  } else if (type === 'wall') {
    for (let i = 0; i < 5; i++) { const l = cyl(0.19, 2.3 + (i % 2) * 0.2, i % 2 ? BM.wood : BM.woodD); l.position.set(-0.8 + i * 0.4, 1.15, 0); g.add(l); }
    g.add(box(2.0, 0.1, 0.1, BM.woodD, 0, 1.7, 0.2), box(2.0, 0.1, 0.1, BM.woodD, 0, 0.6, 0.2));
  } else if (type === 'floor') {
    for (let i = 0; i < 5; i++) g.add(box(0.39, 0.15, 2.0, i % 2 ? BM.plank2 : BM.plank, -0.8 + i * 0.4, 0.075, 0));
    g.add(box(2.0, 0.06, 0.1, BM.woodD, 0, 0.03, 0.95), box(2.0, 0.06, 0.1, BM.woodD, 0, 0.03, -0.95));
  } else if (type === 'foundation') {
    g.add(box(2.02, 3.4, 2.02, BM.stoneBlk, 0, -1.3, 0));
    g.add(box(2.06, 0.1, 2.06, BM.stone, 0, 0.35, 0));
    for (const y of [-0.1, -0.6, -1.1, -1.6, -2.1, -2.6]) g.add(box(2.05, 0.08, 2.05, BM.stone, 0, y, 0));
  } else if (type === 'pwall') {
    plankWall(g, 1.9, WH); framePosts(g);
  } else if (type === 'window') {
    plankWall(g, 1.9, 0.9); plankWall(g, 1.9, 0.8, 1.6);
    plankWall(g, 0.5, 0.7, 0.9, -0.7); plankWall(g, 0.5, 0.7, 0.9, 0.7);
    g.add(box(1.0, 0.07, 0.24, BM.woodD, 0, 0.92, 0), box(1.0, 0.07, 0.2, BM.woodD, 0, 1.58, 0));
    g.add(box(0.05, 0.66, 0.06, BM.woodD, 0, 1.25, 0), box(0.9, 0.05, 0.06, BM.woodD, 0, 1.25, 0));
    framePosts(g);
  } else if (type === 'doorway') {
    plankWall(g, 0.5, WH, 0, -0.725); plankWall(g, 0.5, WH, 0, 0.725); plankWall(g, 0.9, 0.4, 2.0, 0);
    g.add(box(0.08, 2.02, 0.16, BM.woodD, -0.47, 1.0, 0), box(0.08, 2.02, 0.16, BM.woodD, 0.47, 1.0, 0), box(1.0, 0.08, 0.16, BM.woodD, 0, 2.02, 0));
    const door = new THREE.Group(); door.name = 'door'; door.position.set(-0.43, 0, 0);
    for (let i = 0; i < 4; i++) door.add(box(0.21, 1.96, 0.07, i % 2 ? BM.plank2 : BM.plank, 0.11 + i * 0.215, 0.99, 0));
    door.add(box(0.84, 0.1, 0.09, BM.woodD, 0.43, 0.45, 0), box(0.84, 0.1, 0.09, BM.woodD, 0.43, 1.55, 0));
    door.add(box(0.05, 0.12, 0.12, BM.iron, 0.75, 1.0, 0));
    g.add(door);
    framePosts(g);
  } else if (type === 'halfwall') {
    plankWall(g, 1.9, 1.1); g.add(box(2.1, 0.08, 0.22, BM.woodD, 0, 1.12, 0)); framePosts(g, 1.1);
  } else if (type === 'post') {
    g.add(box(0.2, WH, 0.2, BM.woodD, 0, WH / 2, 0), box(0.26, 0.08, 0.26, BM.wood, 0, WH - 0.04, 0), box(0.26, 0.1, 0.26, BM.stone, 0, 0.05, 0));
  } else if (type === 'beam') {
    g.add(box(2.1, 0.2, 0.2, BM.woodD, 0, 0.1, 0));
  } else if (type === 'roof') {
    const sl = new THREE.Group(), L = Math.hypot(2, 1.2);
    sl.position.set(0, 0.6, 0); sl.rotation.x = Math.atan2(1.2, 2);
    sl.add(box(2.2, 0.06, L + 0.1, BM.woodD, 0, -0.04, 0));
    for (let i = 0; i < 6; i++) sl.add(box(2.24, 0.07, L / 6 + 0.06, i % 2 ? BM.shingle2 : BM.shingle, 0, 0.03, -L / 2 + (i + 0.5) * L / 6));
    g.add(sl);
  } else if (type === 'gable') {
    const sh = new THREE.Shape(); sh.moveTo(-1, 0); sh.lineTo(1, 0); sh.lineTo(-1, 1.2); sh.closePath();
    const ge = new THREE.ExtrudeGeometry(sh, { depth: 0.12, bevelEnabled: false }); ge.translate(0, 0, -0.06);
    g.add(new THREE.Mesh(ge, BM.plank));
    g.add(box(2.0, 0.08, 0.16, BM.woodD, 0, 0.04, 0));
  } else if (type === 'stairs') {
    for (let i = 0; i < 6; i++) { const h = (i + 1) * 0.4; g.add(box(1.8, h, 1 / 3, i % 2 ? BM.plank2 : BM.plank, 0, h / 2, 1 - (i + 0.5) / 3)); }
    for (const x of [-0.95, 0.95]) { const s = box(0.1, 0.3, Math.hypot(2, 2.4), BM.woodD, x, 1.2, 0); s.rotation.x = Math.atan2(2.4, 2); g.add(s); }
  } else if (type === 'step') {
    g.add(box(1.9, 0.35, 0.7, BM.stoneBlk, 0, -0.2 + 0.375, 0.35), box(1.9, 0.6, 0.7, BM.stoneBlk, 0, -0.3, 0.35));
    g.add(box(1.96, 0.06, 0.74, BM.plank2, 0, 0.33, 0.35));
  } else if (type === 'fence') {
    for (const x of [-0.95, 0, 0.95]) g.add(box(0.1, 1.0, 0.1, BM.woodD, x, 0.5, 0));
    g.add(box(2.0, 0.07, 0.05, BM.wood, 0, 0.42, 0), box(2.0, 0.07, 0.05, BM.wood, 0, 0.82, 0));
  } else if (type === 'table') {
    g.add(box(1.4, 0.08, 0.8, BM.plank2, 0, 0.78, 0));
    for (const [x, z] of [[-0.62, -0.32], [0.62, -0.32], [-0.62, 0.32], [0.62, 0.32]]) g.add(box(0.08, 0.76, 0.08, BM.woodD, x, 0.38, z));
  } else if (type === 'stool') {
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.07, 8), BM.plank2); top.position.y = 0.46; g.add(top);
    for (let i = 0; i < 3; i++) { const a = i / 3 * Math.PI * 2; g.add(box(0.05, 0.44, 0.05, BM.woodD, Math.cos(a) * 0.14, 0.22, Math.sin(a) * 0.14)); }
  } else if (type === 'chair') {
    g.add(box(0.5, 0.06, 0.48, BM.plank2, 0, 0.43, 0.02));
    for (const [x, z] of [[-0.21, -0.19], [0.21, -0.19], [-0.21, 0.22], [0.21, 0.22]]) g.add(box(0.05, 0.43, 0.05, BM.woodD, x, 0.215, z));
    for (const x of [-0.21, 0.21]) g.add(box(0.05, 0.6, 0.05, BM.woodD, x, 0.75, -0.21));
    for (const y of [0.68, 0.84, 1.0]) g.add(box(0.46, 0.08, 0.035, BM.plank, 0, y, -0.21));
  } else if (type === 'bench') {
    g.add(box(1.6, 0.07, 0.42, BM.plank2, 0, 0.415, 0));
    for (const x of [-0.68, 0.68]) { g.add(box(0.08, 0.38, 0.36, BM.woodD, x, 0.19, 0)); }
    g.add(box(1.4, 0.06, 0.06, BM.woodD, 0, 0.15, 0));
    for (const x of [-0.68, 0.68]) g.add(box(0.06, 0.5, 0.06, BM.woodD, x, 0.68, -0.19));
    g.add(box(1.6, 0.14, 0.04, BM.plank, 0, 0.82, -0.2));
  } else if (type === 'bed') {
    g.add(box(1.04, 0.3, 2.1, BM.woodD, 0, 0.25, 0));
    for (const [x, z] of [[-0.48, -1.0], [0.48, -1.0], [-0.48, 1.0], [0.48, 1.0]]) g.add(box(0.09, 0.12, 0.09, BM.woodD, x, 0.06, z));
    g.add(box(0.94, 0.16, 1.96, BM.cloth2, 0, 0.48, 0));
    g.add(box(0.7, 0.12, 0.36, BM.cloth2, 0, 0.6, -0.74));
    g.add(box(0.98, 0.06, 1.3, BM.cloth, 0, 0.58, 0.32));
    g.add(box(1.08, 0.75, 0.1, BM.plank, 0, 0.62, -1.06), box(1.12, 0.08, 0.14, BM.woodD, 0, 1.02, -1.06));
    g.add(box(1.08, 0.3, 0.08, BM.plank, 0, 0.5, 1.06));
  } else if (type === 'crate') {
    g.add(box(0.88, 0.78, 0.88, BM.plank, 0, 0.39, 0));
    for (const y of [0.04, 0.76]) g.add(box(0.92, 0.07, 0.92, BM.woodD, 0, y, 0));
    for (const [x, z] of [[-0.43, -0.43], [0.43, -0.43], [-0.43, 0.43], [0.43, 0.43]]) g.add(box(0.07, 0.8, 0.07, BM.woodD, x, 0.4, z));
  } else if (type === 'torch') {
    const st = cyl(0.035, 1.3, BM.woodD); st.position.y = 0.65; g.add(st);
    g.add(box(0.1, 0.14, 0.1, BM.cloth2, 0, 1.32, 0));
    const fl = new THREE.Group(); fl.name = 'flame';
    const f1 = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.3, 6), BM.flame); f1.position.y = 1.52;
    const f2 = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.2, 6), BM.flame2); f2.position.y = 1.48;
    fl.add(f1, f2); g.add(fl);
  }
  g.traverse(m => { if (m.isMesh) { m.castShadow = m.material !== BM.flame && m.material !== BM.flame2; m.receiveShadow = true; } });
  return g;
}
const builds = [], buildMeshes = [];
function addBuild(type, x, z, rot, extra = {}) {
  const y = extra.y ?? groundAt(x, z);
  const mesh = makeBuild(type); mesh.position.set(x, y, z); mesh.rotation.y = rot; world.add(mesh);
  const b = { kind: 'build', type, x, z, rot, mesh, alive: true, cr: (BMETA[type] || {}).cr || 0, hp: 3, fuel: type === 'campfire' ? 150 : 0, open: false, ...extra, y };
  mesh.userData.build = b;
  const door = mesh.getObjectByName('door'); if (door && b.open) door.rotation.y = -1.55;
  builds.push(b); buildMeshes.push(mesh); gAdd(b); return b;
}
function removeBuild(b) { if (P.seat && P.seat.b === b) standUp(true); b.alive = false; world.remove(b.mesh); gDel(b); builds.splice(builds.indexOf(b), 1); buildMeshes.splice(buildMeshes.indexOf(b.mesh), 1); }
function toLocal(b, x, z) { const c = Math.cos(b.rot), s = Math.sin(b.rot), dx = x - b.x, dz = z - b.z; return [c * dx - s * dz, s * dx + c * dz]; }
// Höchste begehbare Fläche, die man von fromY aus erreichen kann (Stufenhöhe 0,6 m)
function groundAt(x, z, fromY = Infinity) {
  let h = terrainH(x, z);
  for (const b of query(x, z, 2.5)) {
    if (b.kind !== 'build') continue;
    const m = BMETA[b.type]; if (!m || m.surf === undefined) continue;
    const [lx, lz] = toLocal(b, x, z);
    let top;
    if (m.surf === 'stairs') { if (Math.abs(lx) < 1 && Math.abs(lz) < 1) top = b.y + clamp((1 - lz) / 2, 0, 1) * WH + 0.02; else continue; }
    else { const ex = m.ex ?? 1, ez = m.ez ?? 1, oz = m.oz ?? 0; if (Math.abs(lx) < ex && Math.abs(lz - oz) < ez) top = b.y + m.surf; else continue; }
    if (top <= fromY + STEP && top > h) h = top;
  }
  return h;
}
// Dach-Prüfung: Liegt DIREKT ÜBER dem Punkt (x, y, z) ein schützendes Bauteil?
// Zählt nur Teile, deren Fläche senkrecht über dem Punkt liegt (Dachschräge, Boden/Fundament als Decke,
// Unterstand). Wände daneben zählen nicht.
const ROOF_PARTS = {
  roof: { minH: 1.6, ex: 1.1, ez: 1.1 }, floor: { minH: 1.6, ex: 1.05, ez: 1.05 }, foundation: { minH: 1.6, ex: 1.05, ez: 1.05 },
  leanto: { minH: -0.5, ex: 1.25, ez: 1.0, z0: -0.9, z1: 1.0 }, // Unterstand: Dachfläche von lz −1,05 bis +0,95
};
function roofAbove(x, z, y, maxH = 14) {
  for (const b of query(x, z, 2.5)) {
    if (b.kind !== 'build' || !b.alive) continue;
    const r = ROOF_PARTS[b.type]; if (!r) continue;
    if (b.y < y + r.minH || b.y > y + maxH) continue;
    const [lx, lz] = toLocal(b, x, z);
    if (Math.abs(lx) >= r.ex) continue;
    if (r.z0 !== undefined ? (lz < r.z0 || lz > r.z1) : Math.abs(lz) >= r.ez) continue;
    return b;
  }
  return null;
}
function sheltered() { return !!roofAbove(P.pos.x, P.pos.z, P.pos.y); }

// ---------- Statik: was liegt worauf? ----------
function footprint(b) {
  const sn = BUILDS[b.type].snap, m = BMETA[b.type] || {};
  if (m.ex !== undefined) return [m.ex, m.ez, m.oz || 0];
  if (sn === 'center') return [1, 1, 0];
  if (sn === 'edge') return [1, 0.15, 0];
  if (sn === 'corner') return [0.15, 0.15, 0];
  const r = m.cr || 0.45; return [r, r, 0];
}
function inFoot(b, x, z, pad) { const [lx, lz] = toLocal(b, x, z), [fx, fz, oz] = footprint(b); return Math.abs(lx) <= fx + pad && Math.abs(lz - oz) <= fz + pad; }
function restsOn(o, b) {
  if (o === b || !o.alive) return false;
  const m = BMETA[b.type] || {}, levels = [b.y + (m.top ?? 0.3)];
  if (typeof m.surf === 'number') levels.push(b.y + m.surf);
  if (!levels.some(l => Math.abs(o.y - l) < 0.3)) return false;
  return inFoot(b, o.x, o.z, 0.12) || inFoot(o, b.x, b.z, 0.12);
}
function supported(o, without) {
  if (terrainH(o.x, o.z) >= o.y - 0.3) return true;
  for (const b of query(o.x, o.z, 3.5)) if (b.kind === 'build' && b !== without && b !== o && restsOn(o, b)) return true;
  return false;
}
// Teile, die ohne b in der Luft hängen würden
function blockers(b) { return query(b.x, b.z, 3.5).filter(o => o.kind === 'build' && restsOn(o, b) && !supported(o, b)); }
function blockedMsg(bl) {
  const names = [...new Set(bl.map(o => BUILDS[o.type].n))].slice(0, 3).join(', ');
  toast(`Darauf steht noch etwas (${names}) – erst das abbauen oder verschieben.`);
}

// ---------- Sitzen & Liegen ----------
const SEAT = { stool: { sit: 0.5, any: true }, chair: { sit: 0.46, dz: 0.03 }, bench: { sit: 0.45, spots: [-0.42, 0.42], dz: 0.02 }, bed: { lie: 0.56 }, bedroll: { lie: 0.13 } };
function seatTarget() {
  let b = aimBuild(3.2); if (b && !SEAT[b.type]) b = null;
  if (b && Math.hypot(b.x - P.pos.x, b.z - P.pos.z) > 2.2) b = null;
  if (!b) { let bd = 1.8; for (const o of query(P.pos.x, P.pos.z, 2.5)) if (o.kind === 'build' && SEAT[o.type]) { const d = Math.hypot(o.x - P.pos.x, o.z - P.pos.z); if (d < bd) { bd = d; b = o; } } }
  return b;
}
function sitOn(b) {
  const sd = SEAT[b.type]; if (!sd) return;
  let lx = 0;
  if (sd.spots) { const [px] = toLocal(b, P.pos.x, P.pos.z); lx = sd.spots.reduce((best, v) => Math.abs(v - px) < Math.abs(best - px) ? v : best, sd.spots[0]); }
  const lz = sd.dz || 0, c = Math.cos(b.rot), si = Math.sin(b.rot);
  const yaw = sd.any ? P.camYaw + Math.PI : b.rot;
  cancelAction(); cancelFishing(); cancelPlacing();
  P.seat = { b, lie: !!sd.lie, x: b.x + c * lx + si * lz, z: b.z - si * lx + c * lz, y: b.y + (sd.lie ? sd.lie : sd.sit - 0.46), yaw, from: [P.pos.x, P.pos.z] };
  P.vy = 0; P.yaw = yaw;
  if (sd.lie) {
    spawn = { x: b.x, z: b.z };
    if (S.time > 19 || S.time < 5) {
      fade(); feed('💤 Du schläfst bis zum Morgen…');
      if (S.time > 19) S.day++; S.time = 6.5; S.hunger = Math.max(0, S.hunger - 15); S.thirst = Math.max(0, S.thirst - 20); S.health = Math.min(100, S.health + 30);
      // Nacht übersprungen: unter Dach oder am Feuer wacht man warm und trocken auf, draußen nass nicht
      const cozy = roofAbove(P.seat.x, P.seat.z, P.seat.y) || builds.some(f => f.type === 'campfire' && f.fuel > 0 && Math.hypot(f.x - b.x, f.z - b.z) < ST.fireRadius);
      if (cozy) { S.wet = 0; S.body = ST.bodyNormal; }
      else if (S.wet > ST.wetWet) { S.wet *= 0.5; S.body = Math.min(S.body, ST.stage1 - 0.3); S.health = Math.max(5, S.health - 30); feed('🥶 Du hast nass und ohne Dach geschlafen…'); }
      else { S.wet *= 0.3; S.body = Math.max(S.body, ST.stage1 + 0.2); }
    } else feed('🛏️ Hingelegt · ⭐ Spawnpunkt gesetzt');
  } else feed('🪑 Hingesetzt');
}
function standUp(silent) {
  if (!P.seat) return;
  const st = P.seat; P.seat = null;
  const c = Math.cos(st.yaw), si = Math.sin(st.yaw);
  // vor den Sitz bzw. neben das Bett treten
  let x = st.lie ? st.x + c * 0.85 : st.x + si * 0.7, z = st.lie ? st.z - si * 0.85 : st.z + c * 0.7;
  if (st.lie && st.from) { const [fx, fz] = st.from, x2 = st.x - c * 0.85, z2 = st.z + si * 0.85; if (Math.hypot(x2 - fx, z2 - fz) < Math.hypot(x - fx, z - fz)) { x = x2; z = z2; } }
  P.pos.x = x; P.pos.z = z; P.pos.y = groundAt(x, z, st.y + 0.6); P.vy = 0;
  if (!silent) feed('🚶 Aufgestanden');
}

// Fire light pool
const fireLights = [];
for (let i = 0; i < 6; i++) { const l = new THREE.PointLight(0xff9a40, 0, 16, 1.4); world.add(l); fireLights.push(l); }

// ---------- Player ----------
const P = {
  pos: new THREE.Vector3(), vy: 0, yaw: 0, onGround: true, swimming: false,
  camYaw: 0.6, camPitch: 0.35, camDist: 7, fp: false, swing: 0, walkPh: 0, wave: 0, moving: false, seat: null,
};
// temp = gefühlte Umgebungstemperatur (Anzeige oben), body = Körpertemperatur, wet = Nässe 0..100, cloakOn = Umhang angelegt
const S = { health: 100, hunger: 100, thirst: 100, time: 8, day: 1, temp: 20, body: ST.bodyNormal, wet: 0, cloakOn: false };
let W = newWeather();          // Wetterzustand (world/survival.js), wird mitgespeichert
// Laufende Survival-Infos fürs HUD (nicht gespeichert)
const SV = { env: null, trendBody: 0, trendWet: 0, roof: null, atFire: false, shadeT: 0, shade: false, hudT: 0, lastStage: 0, timeScale: 1 };
const cloakWorn = () => S.cloakOn && count('cloak') > 0;
let spawn = { x: 0, z: 0 };
function findSpawn() {
  for (let r = 0; r < 200; r += 3) for (let a = 0; a < 12; a++) {
    const x = Math.cos(a / 12 * Math.PI * 2) * r, z = Math.sin(a / 12 * Math.PI * 2) * r;
    const h = terrainH(x, z);
    if (h > 2 && h < 9 && slopeNy(x, z) > 0.9 && !query(x, z, 3).some(o => o.alive && o.cr && Math.hypot(o.x - x, o.z - z) < o.cr + 1.5)) return { x, z };
  }
  return { x: 0, z: 0 };
}
spawn = findSpawn();

const player = new THREE.Group();
world.add(player);

// ---------- Figur (aus Blender: assets/character.glb) ----------
const CHAR_DEFAULT = { name: 'Wanderer', skin: '#e8b48a', hair: 'short', hairColor: '#4a2f1b', beard: false, hat: 'none', shirt: '#c8642f', pants: '#3d4f6b', pack: true, height: 1.0 };
let CHAR = { ...CHAR_DEFAULT };
try { Object.assign(CHAR, JSON.parse(localStorage.getItem('wildwander3d_char') || '{}')); } catch (_) {}
const hasChar = !!localStorage.getItem('wildwander3d_char');
const CH = { model: null, mixer: null, actions: {}, mats: {}, parts: {}, base: null, once: null, tip: null };
const ONE_SHOT = ['Chop', 'Cast', 'Eat'];
const TOOL_NODE = { axe1: 'tool_axe1', axe2: 'tool_axe2', axe3: 'tool_axe3', pick1: 'tool_pick1', pick2: 'tool_pick2', pick3: 'tool_pick3', rod: 'tool_rod' };
const charReady = new GLTFLoader().loadAsync('assets/character.glb').then(gltf => {
  const m = gltf.scene;
  const matCache = {};
  m.traverse(o => {
    if (o.name && (o.name.startsWith('hair_') || o.name.startsWith('hat_') || o.name.startsWith('tool_') || o.name === 'beard' || o.name === 'pack')) CH.parts[o.name] = o;
    if (o.name === 'rod_tip') CH.tip = o;
    if (!o.isMesh) return;
    o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
    const conv = (mt) => {
      if (!matCache[mt.name]) {
        const lm = new THREE.MeshLambertMaterial({ color: mt.color, flatShading: true, name: mt.name });
        if (mt.name === 'Copper') lm.emissive = new THREE.Color(0x3a1a08);
        matCache[mt.name] = lm;
      }
      return matCache[mt.name];
    };
    o.material = Array.isArray(o.material) ? o.material.map(conv) : conv(o.material);
  });
  CH.mats = matCache;
  CH.model = m; player.add(m);
  CH.mixer = new THREE.AnimationMixer(m);
  for (const clip of gltf.animations) {
    const a = CH.mixer.clipAction(clip);
    if (ONE_SHOT.includes(clip.name)) { a.setLoop(THREE.LoopOnce, 1); a.clampWhenFinished = true; }
    CH.actions[clip.name] = a;
  }
  CH.mixer.addEventListener('finished', e => { if (CH.once && e.action === CH.actions[CH.once]) { e.action.fadeOut(0.25); CH.once = null; if (CH.base) CH.actions[CH.base].reset().fadeIn(0.25).play(); } });
  setBase('Idle');
  applyChar();
});
function setBase(name) {
  if (!CH.mixer || CH.base === name) return;
  const prev = CH.base ? CH.actions[CH.base] : null;
  CH.base = name;
  if (CH.once) return; // läuft nach der Einmal-Animation weiter
  const a = CH.actions[name]; a.reset().setEffectiveWeight(1).fadeIn(0.22).play();
  if (prev) prev.fadeOut(0.22);
}
function playOnce(name, speed = 1) {
  if (!CH.mixer) return;
  const a = CH.actions[name];
  if (CH.once && CH.once !== name) CH.actions[CH.once].fadeOut(0.1);
  if (CH.base && !CH.once) CH.actions[CH.base].fadeOut(0.12);
  CH.once = name;
  a.reset().setEffectiveTimeScale(speed).setEffectiveWeight(1).fadeIn(0.08).play();
}
function applyChar() {
  if (!CH.model) return;
  const c = CHAR, P_ = CH.parts;
  for (const k of ['hair_short', 'hair_long', 'hair_spiky', 'hair_bun']) if (P_[k]) P_[k].visible = c.hair === k.slice(5);
  if (P_.beard) P_.beard.visible = !!c.beard;
  if (P_.hat_straw) P_.hat_straw.visible = c.hat === 'straw';
  if (P_.hat_beanie) P_.hat_beanie.visible = c.hat === 'beanie';
  if (c.hat === 'beanie' && P_.hair_spiky) P_.hair_spiky.visible = false;
  if (P_.pack) P_.pack.visible = !!c.pack;
  const set = (n, col) => { if (CH.mats[n]) CH.mats[n].color.set(col); };
  set('Skin', c.skin); set('Hair', c.hairColor); set('Shirt', c.shirt); set('Pants', c.pants);
  CH.model.scale.setScalar(c.height || 1);
  updateHeldTool(true);
}
function updateHeldTool(force) {
  const eq = equippedItem(), id = eq && !P.seat ? eq.id : null;
  if (CH.parts.pack) { const pv = !!CHAR.pack && !(P.seat && P.seat.lie); if (CH.parts.pack.visible !== pv) CH.parts.pack.visible = pv; }
  if (!force && id === heldId) return;
  heldId = id;
  for (const k in TOOL_NODE) { const n = CH.parts[TOOL_NODE[k]]; if (n) n.visible = id === k; }
}
let heldId = null;

// Fishing bobber & line
const bobber = new THREE.Group();
bobber.add(new THREE.Mesh(new THREE.SphereGeometry(0.09, 8, 6), new THREE.MeshLambertMaterial({ color: 0xff3b30 })));
const bTop = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 6), new THREE.MeshLambertMaterial({ color: 0xffffff })); bTop.position.y = 0.08; bobber.add(bTop);
bobber.visible = false; world.add(bobber);
const lineGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
const fishLine = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0xeeeeee })); fishLine.visible = false; fishLine.frustumCulled = false; scene.add(fishLine);
let fishing = null;

// Ghost for building
let placing = null; // {type, ghost, rot, ok}
const ghostOk = new THREE.MeshBasicMaterial({ color: 0x6fe0a0, transparent: true, opacity: 0.45, depthWrite: false });
const ghostBad = new THREE.MeshBasicMaterial({ color: 0xff6b5e, transparent: true, opacity: 0.45, depthWrite: false });

// ---------- Inventory ----------
let slots = new Array(25).fill(null);
let equipped = -1;
let cursor = null;
let uiDirty = true;
const isTool = id => !!(ITEMS[id] && ITEMS[id].tool);
function count(id) { let n = 0; for (const s of slots) if (s && s.id === id) n += s.n; return n; }
function has(req) { for (const k in req) if (count(k) < req[k]) return false; return true; }
function take(id, n) {
  for (let pass = 0; pass < 2 && n > 0; pass++) for (let i = pass ? 0 : 5; i < (pass ? 5 : 25) && n > 0; i++) {
    const s = slots[i]; if (!s || s.id !== id) continue;
    const t = Math.min(n, s.n); s.n -= t; n -= t; if (!s.n) slots[i] = null;
  }
  uiDirty = true;
}
function takeReq(req) { for (const k in req) take(k, req[k]); }
function give(id, n = 1, quiet = false) {
  const it = ITEMS[id]; let left = n;
  if (it.tool) {
    for (let k = 0; k < n; k++) {
      let i = slots.findIndex((s, i) => !s && i < 5); if (i < 0) i = slots.findIndex(s => !s);
      if (i < 0) break; slots[i] = { id, n: 1, dur: it.dur }; left--;
    }
  } else {
    for (const s of slots) if (left && s && s.id === id && s.n < STACK) { const t = Math.min(STACK - s.n, left); s.n += t; left -= t; }
    const order = [...Array(20).keys()].map(i => i + 5).concat([0, 1, 2, 3, 4]);
    for (const i of order) if (left && !slots[i]) { const t = Math.min(STACK, left); slots[i] = { id, n: t }; left -= t; }
  }
  if (!quiet && n - left > 0) feed(`+${n - left} ${it.i} ${it.n}`);
  if (left > 0) toast('Deine Tasche ist voll!');
  uiDirty = true;
  return left;
}
function giveObj(obj) { if (!obj) return; if (isTool(obj.id)) { const i = slots.findIndex(s => !s); if (i >= 0) slots[i] = obj; } else give(obj.id, obj.n, true); uiDirty = true; }
function equippedItem() { const s = equipped >= 0 ? slots[equipped] : null; return s && isTool(s.id) ? s : null; }
function wearTool(s) {
  s.dur--; uiDirty = true;
  if (s.dur <= 0) { const i = slots.indexOf(s); slots[i] = null; toast(`${ITEMS[s.id].n} ist zerbrochen!`); }
}
function useSlot(i) {
  const s = slots[i]; if (!s) return;
  const it = ITEMS[s.id];
  if (it.tool) { equipped = equipped === i ? -1 : i; uiDirty = true; return; }
  if (it.wear) { S.cloakOn = !S.cloakOn; feed(S.cloakOn ? `${it.i} ${it.n} angelegt – Regen dringt langsamer durch` : `${it.i} ${it.n} abgelegt`); uiDirty = true; return; }
  if (it.food) {
    const f = it.food;
    if (f.hu) S.hunger = clamp(S.hunger + f.hu, 0, 100);
    if (f.th) S.thirst = clamp(S.thirst + f.th, 0, 100);
    if (f.he) S.health = clamp(S.health + f.he, 0, 100);
    s.n--; if (!s.n) slots[i] = null;
    if (it.ret) give(it.ret, 1, true);
    playOnce('Eat');
    feed(`${it.i} ${it.n} ${f.th && !f.hu ? 'getrunken' : f.he > 0 && !f.hu ? 'benutzt' : 'gegessen'}`);
    if (f.he < 0) toast('Bäh, roh… Das bekommt dir nicht.');
    uiDirty = true; return;
  }
  toast(`${it.n} kann man nicht direkt benutzen.`);
}
function cycleTool() {
  const tools = [-1, ...[0, 1, 2, 3, 4].filter(i => slots[i] && isTool(slots[i].id))];
  const cur = tools.indexOf(equipped);
  equipped = tools[(cur + 1) % tools.length]; uiDirty = true;
  const e = equippedItem(); feed(e ? `${ITEMS[e.id].i} ${ITEMS[e.id].n} in der Hand` : '✋ Hände frei');
}

// ---------- UI helpers ----------
function slotHTML(s, i, keyLabel) {
  let h = `<div class="slot${i === equipped && s && isTool(s.id) ? ' eq' : ''}" data-i="${i}">`;
  if (keyLabel) h += `<span class="k">${keyLabel}</span>`;
  if (s) {
    const it = ITEMS[s.id];
    h += it.i;
    if (it.tool) { if (it.tier) h += `<span class="t">${it.tier}</span>`; h += `<span class="d"><i style="width:${s.dur / it.dur * 100}%"></i></span>`; }
    else if (it.wear && S.cloakOn) h += `<span class="t">AN</span>`;
    else if (s.n > 1) h += `<span class="n">${s.n}</span>`;
  }
  return h + '</div>';
}
function renderBelt() {
  $('belt').innerHTML = [0, 1, 2, 3, 4].map(i => slotHTML(slots[i], i, i + 1)).join('');
}
function feed(text) {
  const d = document.createElement('div'); d.textContent = text; $('feed').appendChild(d);
  setTimeout(() => d.style.opacity = '0', 2600); setTimeout(() => d.remove(), 3200);
  while ($('feed').children.length > 7) $('feed').firstChild.remove();
}
let toastT = 0;
function toast(text) { $('toast').textContent = text; $('toast').classList.add('show'); toastT = 2.6; }

let panel = null;
function openPanel(name) {
  if (panel === name) { closePanel(); return; }
  closePanel(false); cancelPlacing();
  $('pause').classList.add('hidden');
  panel = name; $('p-' + name).classList.remove('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  renderPanel();
}
function closePanel(relock = true) {
  if (!panel) return;
  $('p-' + panel).classList.add('hidden');
  if (panel === 'inv' && cursor) { giveObj(cursor); cursor = null; $('cursorItem').classList.add('hidden'); }
  panel = null; uiDirty = true;
  if (relock && started && !dead && !creator) requestLock();
}
function nearType(type, r) { return builds.some(b => b.type === type && Math.hypot(b.x - P.pos.x, b.z - P.pos.z) < r); }
function reqChips(req) {
  return Object.entries(req).map(([k, n]) => { const c = count(k); return `<span class="chip ${c >= n ? 'ok' : 'no'}">${ITEMS[k].i} ${c}/${n} ${ITEMS[k].n}</span>`; }).join('');
}
function renderPanel() {
  if (!panel) return;
  const el = $('p-' + panel);
  const close = `<button class="btn" data-close>Esc</button>`;
  if (panel === 'inv') {
    el.innerHTML = `<h2>Tasche ${close}</h2><div class="sub">Klick nimmt einen Stapel, Rechtsklick nimmt/legt die Hälfte bzw. eins. Gürtel = Tasten 1–5.</div>
      <div class="sub" style="margin:0 0 4px">Gürtel</div><div class="grid" style="margin-bottom:12px">${[0, 1, 2, 3, 4].map(i => slotHTML(slots[i], i, i + 1)).join('')}</div>
      <div class="sub" style="margin:0 0 4px">Tasche</div><div class="grid">${slots.slice(5).map((s, k) => slotHTML(s, k + 5)).join('')}</div>`;
  } else if (panel === 'craft') {
    const bench = nearType('workbench', 4);
    const r = RECIPES[craftSel], it = ITEMS[r.out], mx = maxCraft(r, bench);
    const recSlots = RECIPES.map((rc, k) => {
      const o = ITEMS[rc.out], m = maxCraft(rc, bench), locked = rc.bench && !bench;
      return `<div class="slot rslot ${m ? 'can' : 'cant'} ${k === craftSel ? 'sel' : ''}" data-sel="${k}" title="${o.n}">${o.i}
        ${o.tier ? `<span class="t">${o.tier}</span>` : ''}${m ? `<span class="n">${m > 99 ? '99+' : m}</span>` : ''}${locked ? '<span class="lock">🛠️</span>' : ''}</div>`;
    }).join('');
    const bag = slots.map(s => s ? `<div class="mslot" title="${ITEMS[s.id].n}">${ITEMS[s.id].i}${s.n > 1 ? `<span>${s.n}</span>` : ''}</div>` : '<div class="mslot"></div>').join('');
    const ing = Object.entries(r.req).map(([k, n]) => { const c = count(k); return `<div class="ing ${c >= n ? 'ok' : 'no'}"><div class="slot">${ITEMS[k].i}<span class="n">${n}</span></div><div><div class="nm">${ITEMS[k].n}</div><div class="have">${c} / ${n}</div></div></div>`; }).join('');
    el.innerHTML = `<h2>Herstellen ${close}</h2><div class="sub">Wähle ein Rezept aus. Doppelklick stellt es direkt her. Grün = genug Material.</div>
      <div class="craft">
        <div>
          <div class="grid rgrid">${recSlots}</div>
          <div class="sub" style="margin:14px 0 4px">Deine Sachen</div>
          <div class="mgrid">${bag}</div>
        </div>
        <div class="detail">
          <div class="big">${it.i}</div>
          <div class="dn">${it.n} ${it.tier ? `<span class="tier">${it.tier}</span>` : ''}</div>
          <div class="dd">${it.d || ''}</div>
          <div class="sub" style="margin:10px 0 6px">Zutaten</div>
          ${ing}
          ${r.bench ? `<div class="ing ${bench ? 'ok' : 'no'}"><div class="slot">🛠️</div><div><div class="nm">Werkbank</div><div class="have">${bench ? 'in der Nähe' : 'nicht in der Nähe'}</div></div></div>` : ''}
          <div class="cbtns">
            <button class="btn primary" data-craft="${craftSel}" ${mx ? '' : 'disabled'}>Herstellen</button>
            <button class="btn" data-craftall="${craftSel}" ${mx > 1 ? '' : 'disabled'}>Alle (${mx})</button>
          </div>
        </div>
      </div>`;
  } else if (panel === 'build') {
    const b = BUILDS[buildSel], mb = maxBuild(buildSel);
    const tabs = BCATS.map(([k, l]) => `<button class="choice${buildCat === k ? ' on' : ''}" data-cat="${k}">${l}</button>`).join('');
    const tiles = Object.entries(BUILDS).filter(([, v]) => v.cat === buildCat).map(([k, v]) => {
      const m = maxBuild(k);
      return `<div class="slot rslot ${m ? 'can' : 'cant'} ${k === buildSel ? 'sel' : ''}" data-bsel="${k}" title="${v.n}">${v.i}${m ? `<span class="n">${m > 99 ? '99+' : m}</span>` : ''}</div>`;
    }).join('');
    const ing = Object.entries(b.req).map(([k, n]) => { const c = count(k); return `<div class="ing ${c >= n ? 'ok' : 'no'}"><div class="slot">${ITEMS[k].i}<span class="n">${n}</span></div><div><div class="nm">${ITEMS[k].n}</div><div class="have">${c} / ${n}</div></div></div>`; }).join('');
    el.innerHTML = `<h2>Bauen ${close}</h2><div class="sub">Wähle ein Bauteil. Doppelklick legt direkt los.</div>
      <div class="choices" style="margin-bottom:10px">${tabs}</div>
      <div class="craft">
        <div>
          <div class="grid rgrid">${tiles}</div>
          <div class="keys">
            <div><kbd>Klick</kbd> setzen</div><div><kbd>←</kbd><kbd>→</kbd> / <kbd>Q</kbd><kbd>R</kbd> drehen</div>
            <div><kbd>↑</kbd><kbd>↓</kbd> Höhe (in den Boden)</div><div><kbd>Shift</kbd> schneller</div>
            <div><kbd>G</kbd> Raster an/aus</div><div><kbd>X</kbd> Gebautes verschieben</div>
            <div><kbd>Esc</kbd> abbrechen</div><div>🪓 Axt baut ab</div>
          </div>
        </div>
        <div class="detail">
          <div class="big">${b.i}</div>
          <div class="dn">${b.n}</div>
          <div class="dd">${b.d}</div>
          <div class="sub" style="margin:10px 0 6px">Material</div>
          ${ing}
          <div class="cbtns"><button class="btn primary" data-build="${buildSel}" ${mb ? '' : 'disabled'}>Bauen</button></div>
        </div>
      </div>`;
  } else if (panel === 'help') {
    el.innerHTML = `<h2>So spielst du ${close}</h2><div class="sub">Eine wilde Insel. Sammle, stelle Werkzeug her und überlebe Hunger, Durst und kalte Nächte.</div>
      <div class="help-grid">
        <div class="h">Erste Schritte</div>
        <kbd>F</kbd><div>Neben Bäumen, Steinen und Büschen stehen bleiben und suchen → Stöcke, Steine, Beeren, Fasern</div>
        <kbd>C</kbd><div>Herstellen: 3 🥢 Stöcke + 2 🪨 Steine → 🪓 Steinaxt</div>
        <kbd>Tab</kbd><div>Werkzeug in die Hand nehmen (goldener Rahmen am Gürtel)</div>
        <kbd>Klick</kbd><div>Baum fällen, Stein abbauen, Angel auswerfen</div>
        <div class="h">Bewegen &amp; Kamera</div>
        <div><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></div><div>Laufen – <kbd>Shift</kbd> sprinten, <kbd>Leertaste</kbd> springen</div>
        <div>Maus</div><div>Umschauen – die Maus ist im Spiel gefangen (Fadenkreuz). <kbd>Esc</kbd> gibt sie frei (Pause)</div>
        <div>Mausrad</div><div>Zoomen &nbsp;·&nbsp; <kbd>V</kbd> Ego-Perspektive</div>
        <div class="h">Überleben</div>
        <kbd>E</kbd><div>Trinken am Wasser (Meer ist salzig!), Krüge füllen, am Feuer braten/schmelzen/Holz nachlegen, schlafen</div>
        <div><kbd>1</kbd>–<kbd>5</kbd></div><div>Gürtelplatz benutzen: essen, trinken, Werkzeug nehmen</div>
        <kbd>I</kbd><div>Tasche – Gegenstände umsortieren</div>
        <kbd>B</kbd><div>Bauen: Lager, ganze Häuser (Fundament, Wände, Fenster, Türen, Dach, Treppen…) und Deko. Beim Bauen: <kbd>←</kbd><kbd>→</kbd> drehen, <kbd>↑</kbd><kbd>↓</kbd> Höhe, <kbd>G</kbd> Raster</div>
        <kbd>X</kbd><div>Gebautes mit dem Fadenkreuz anvisieren und verschieben</div>
        <kbd>M</kbd><div>Weltkarte – Mausrad zoomt bis zur ganzen Erde, Ziehen verschiebt, Klick teleportiert</div>
        <kbd>E</kbd><div>Auf Hocker, Stühle und Bänke setzen, in Betten/Schlafmatten legen (nachts: schlafen). <kbd>E</kbd> oder <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> zum Aufstehen</div>
        <div>🧱</div><div>Fundamente docken bündig an: einfach auf ein vorhandenes Fundament zielen. Abbauen/Verschieben geht nur, wenn nichts mehr darauf steht.</div>
        <kbd>T</kbd><div>Winken 👋</div>
        <div class="h">Tipps</div>
        <div>🌙</div><div>Nachts und in den Bergen wird es kalt. Ein Feuer oder Unterstand wärmt.</div>
        <div>🌧️</div><div>Regen und Schwimmen machen nass, und nass kühlst du viel schneller aus (🌡️ Wärme, 💦 Nässe unten links). Dunkle Wolken kündigen einen Schauer an. Unter einem Dach (Dachschräge, Decke oder ⛺ Unterstand direkt über dir) bleibst du trocken. In der Sonne und am 🔥 Feuer trocknest du schneller, am besten am Feuer unter Dach.</div>
        <div>🔥</div><div>Ein Lagerfeuer wärmt im Umkreis von ${ST.fireRadius} m („Am Feuer“). Starkregen löscht ein Feuer ohne Dach nach und nach. Mit einem 🪵 Holzscheit (E) zündest du es wieder an.</div>
        <div>🧥</div><div>Grasumhang (12 Fasern + 2 Stöcke): Regen dringt langsamer durch. Im Gürtel mit 1–5 anlegen.</div>
        <div>🟤</div><div>Kupfererz aus Felsen am Feuer schmelzen (E) → Kupferwerkzeug an der Werkbank.</div>
        <div>💾</div><div>Das Spiel speichert automatisch in deinem Browser.</div>
      </div>
      <div style="text-align:right;margin-top:14px"><button class="btn primary" data-close>Los geht's</button></div>`;
  } else if (panel === 'map') {
    el.innerHTML = `<h2>Weltkarte ${close}</h2><div class="sub">Mausrad zoomt · Ziehen verschiebt · Klick auf Land teleportiert. 🟠 du · 🔥 Feuer · ⭐ Spawnpunkt</div>
      <div class="choices" style="margin-bottom:8px"><button class="choice" data-mapgo="me">📍 Zu mir</button><button class="choice" data-mapgo="home">⭐ Startinsel</button><button class="choice" data-mapgo="world">🌍 Ganze Welt</button><button class="choice" data-mapgo="in">＋</button><button class="choice" data-mapgo="out">－</button></div>
      <canvas id="mapC" width="600" height="600"></canvas><div class="sub" id="mapInfo" style="margin-top:6px">${fmtLatLon(P.pos.x, P.pos.z)}</div>`;
    if (!MAPV.opened) { MAPV.x = P.pos.x; MAPV.z = P.pos.z; MAPV.mpp = 2.5; }
    MAPV.opened = true;
    bindMap(); drawMap();
  }
}
$('panels').addEventListener('click', e => {
  const t = e.target.closest('[data-close],[data-craft],[data-craftall],[data-build],[data-sel],[data-cat],[data-bsel],[data-mapgo]');
  if (!t) return;
  if (t.dataset.mapgo) { const g = t.dataset.mapgo; if (g === 'me') Object.assign(MAPV, { x: P.pos.x, z: P.pos.z, mpp: 2.5 }); else if (g === 'home') Object.assign(MAPV, { x: 0, z: 0, mpp: 1 }); else if (g === 'world') Object.assign(MAPV, { x: 0, z: 0, mpp: 70000 }); else MAPV.mpp = clamp(MAPV.mpp * (g === 'in' ? 0.5 : 2), 0.4, 80000); drawMap(); return; }
  if (t.hasAttribute('data-close')) closePanel();
  else if (t.dataset.cat) { buildCat = t.dataset.cat; buildSel = Object.keys(BUILDS).find(k => BUILDS[k].cat === buildCat); renderPanel(); }
  else if (t.dataset.bsel) { buildSel = t.dataset.bsel; renderPanel(); }
  else if (t.dataset.sel) { craftSel = +t.dataset.sel; renderPanel(); }
  else if (t.dataset.craft || t.dataset.craftall) doCraft(+(t.dataset.craft || t.dataset.craftall), !!t.dataset.craftall || e.shiftKey); else if (t.dataset.build) { const k = t.dataset.build; closePanel(); startPlacing(k); }
});
$('panels').addEventListener('dblclick', e => {
  const t = e.target.closest('[data-sel]'); if (t) doCraft(+t.dataset.sel, e.shiftKey);
  const b = e.target.closest('[data-bsel]'); if (b && maxBuild(b.dataset.bsel)) { closePanel(); startPlacing(b.dataset.bsel); }
});
const BCATS = [['camp', '🏕️ Lager'], ['house', '🏠 Haus'], ['deco', '🪑 Deko']];
let buildCat = 'camp', buildSel = 'campfire';
function maxBuild(k) { let m = Infinity; for (const [r, n] of Object.entries(BUILDS[k].req)) m = Math.min(m, Math.floor(count(r) / n)); return m; }
let craftSel = 0;
function maxCraft(r, bench) {
  if (r.bench && !bench) return 0;
  let m = Infinity; for (const k in r.req) m = Math.min(m, Math.floor(count(k) / r.req[k]));
  return isTool(r.out) ? Math.min(m, slots.filter(s => !s).length) : m;
}
function doCraft(k, all) {
  const r = RECIPES[k]; let n = 0;
  do { if (!maxCraft(r, nearType('workbench', 4))) break; takeReq(r.req); give(r.out, 1, true); n++; } while (all && n < 50);
  if (n) { feed(`🔨 ${n > 1 ? n + '× ' : ''}${ITEMS[r.out].i} ${ITEMS[r.out].n} hergestellt`); const sl = $('p-craft').querySelector('.detail .big'); }
  else toast(r.bench && !nearType('workbench', 4) ? 'Dafür brauchst du eine 🛠️ Werkbank in der Nähe.' : 'Dir fehlen Materialien.');
  renderPanel();
  if (n) { const b = $('p-craft').querySelector('.detail .big'); if (b) { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); } }
}
document.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => openPanel(b.dataset.open)));
// inventory clicks
$('p-inv').addEventListener('mousedown', e => {
  const sl = e.target.closest('.slot'); if (!sl) return;
  e.preventDefault();
  const i = +sl.dataset.i, right = e.button === 2, s = slots[i];
  if (!cursor) {
    if (!s) return;
    if (right && s.n > 1) { const h = Math.ceil(s.n / 2); cursor = { ...s, n: h }; s.n -= h; } else { cursor = s; slots[i] = null; }
  } else {
    if (!s) { if (right && cursor.n > 1) { slots[i] = { ...cursor, n: 1 }; cursor.n--; } else { slots[i] = cursor; cursor = null; } }
    else if (s.id === cursor.id && !isTool(s.id)) {
      if (right) { if (s.n < STACK) { s.n++; cursor.n--; } } else { const mv = Math.min(STACK - s.n, cursor.n); s.n += mv; cursor.n -= mv; }
      if (cursor.n <= 0) cursor = null;
    } else { slots[i] = cursor; cursor = s; }
  }
  updateCursor(e); renderPanel(); uiDirty = true;
});
$('p-inv').addEventListener('contextmenu', e => e.preventDefault());
function updateCursor(e) {
  const c = $('cursorItem');
  if (!cursor) { c.classList.add('hidden'); return; }
  c.classList.remove('hidden'); c.innerHTML = ITEMS[cursor.id].i + (cursor.n > 1 ? `<span>${cursor.n}</span>` : '');
  if (e) { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; }
}
addEventListener('mousemove', e => { if (cursor) updateCursor(e); });

// ---------- Karten: Kachel-Renderer im Web-Mercator-Schema (z/x/y) ----------
const TILE = 96, MERC = WORLD_HALF * 2;
const tileCache = new Map();
let tileWant = [];
const tileSizeM = z => MERC / 2 ** z;
const zoomFor = mpp => clamp(Math.round(Math.log2(MERC / (TILE * mpp))), 0, 20);
function sampleAt(x, z, o) {
  const c = chunkAt(x, z);
  if (!c) return SOURCE.sample(x, z, o);
  o.h = field(c.h, c, x, z); o.wl = field(c.wl, c, x, z);
  const q = Math.round((z - c.z0) / CELL) * CV + Math.round((x - c.x0) / CELL);
  o.salt = !!c.salt[q]; o.m = c.m[q]; return o;
}
function renderTile(z, tx, ty) {
  const size = tileSizeM(z), px = size / TILE, x0 = -WORLD_HALF + tx * size, z0 = -WORLD_HALF + ty * size;
  const cv = document.createElement('canvas'); cv.width = cv.height = TILE;
  const ctx = cv.getContext('2d'), img = ctx.createImageData(TILE, TILE), c = new THREE.Color(), o = { ...smp };
  const hs = new Float32Array(TILE + 1);
  for (let j = 0; j < TILE; j++) {
    const wz = z0 + (j + 0.5) * px, cl = SOURCE.climate(x0 + size / 2, wz);
    let left = null;
    for (let i = 0; i < TILE; i++) {
      const wx = x0 + (i + 0.5) * px;
      sampleAt(wx, wz, o);
      const up = j ? hs[i] : o.h, lf = left ?? o.h;
      const slope = Math.hypot(o.h - up, o.h - lf) / px;
      if (o.h < o.wl - 0.1) {
        const d = smooth(0, 25, o.wl - o.h);
        c.setRGB(lerp(0.45, 0.1, d), lerp(0.72, 0.33, d), lerp(0.92, 0.66, d));
      } else {
        terrainColor(o.h, 1 / Math.sqrt(1 + slope * slope), o.m, o.wl, cl.snow, c); c.convertLinearToSRGB();
        c.multiplyScalar(clamp(0.92 + ((up - o.h) + (lf - o.h)) / px * 0.6, 0.65, 1.15));
      }
      hs[i] = o.h; left = o.h;
      const k = (j * TILE + i) * 4; img.data[k] = c.r * 255; img.data[k + 1] = c.g * 255; img.data[k + 2] = c.b * 255; img.data[k + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return cv;
}
function getTile(z, tx, ty) {
  const k = z + '/' + tx + '/' + ty, t = tileCache.get(k);
  if (t) { tileCache.delete(k); tileCache.set(k, t); }
  return t;
}
function processTiles(budget) {
  const t0 = performance.now();
  while (tileWant.length && performance.now() - t0 < budget) {
    const [z, tx, ty] = tileWant.shift(), k = z + '/' + tx + '/' + ty;
    if (tileCache.has(k)) continue;
    tileCache.set(k, renderTile(z, tx, ty));
    if (tileCache.size > 700) tileCache.delete(tileCache.keys().next().value);
  }
}
function invalidateTiles() { tileCache.clear(); }
// Zeichnet die Welt um (cx, cz) mit mpp Metern pro Pixel
function drawWorld(ctx, W, Hh, cx, cz, mpp) {
  const z = zoomFor(mpp), ts = tileSizeM(z), n = 2 ** z;
  const x0 = cx - W / 2 * mpp, z0 = cz - Hh / 2 * mpp;
  ctx.fillStyle = '#0d1b2a'; ctx.fillRect(0, 0, W, Hh);
  ctx.imageSmoothingEnabled = false;
  const want = [];
  const tx0 = Math.max(0, Math.floor((x0 + WORLD_HALF) / ts)), tx1 = Math.min(n - 1, Math.floor((x0 + W * mpp + WORLD_HALF) / ts));
  const ty0 = Math.max(0, Math.floor((z0 + WORLD_HALF) / ts)), ty1 = Math.min(n - 1, Math.floor((z0 + Hh * mpp + WORLD_HALF) / ts));
  for (let ty = ty0; ty <= ty1; ty++) for (let tx = tx0; tx <= tx1; tx++) {
    const sx = (-WORLD_HALF + tx * ts - x0) / mpp, sy = (-WORLD_HALF + ty * ts - z0) / mpp, sz = ts / mpp;
    let t = getTile(z, tx, ty);
    if (t) { ctx.drawImage(t, sx, sy, sz + 0.6, sz + 0.6); continue; }
    want.push([z, tx, ty, Math.hypot(sx + sz / 2 - W / 2, sy + sz / 2 - Hh / 2)]);
    // gröbere Kachel als Platzhalter
    for (let pz = z - 1, f = 2; pz >= Math.max(0, z - 6); pz--, f *= 2) {
      const p = getTile(pz, Math.floor(tx / f), Math.floor(ty / f));
      if (p) { const s = TILE / f; ctx.drawImage(p, (tx % f) * s, (ty % f) * s, s, s, sx, sy, sz + 0.6, sz + 0.6); break; }
    }
  }
  want.sort((a, b) => a[3] - b[3]);
  return want.map(w => w.slice(0, 3));
}
const MAPV = { x: 0, z: 0, mpp: 2.5, drag: null };
const w2s = (x, z, cx, cz, mpp, W, Hh) => [(x - cx) / mpp + W / 2, (z - cz) / mpp + Hh / 2];
function drawGraticule(ctx, W, Hh) {
  const { x: cx, z: cz, mpp } = MAPV;
  if (mpp < 300) return;
  const step = mpp > 30000 ? 30 : mpp > 6000 ? 10 : mpp > 1500 ? 5 : 1;
  ctx.strokeStyle = 'rgba(255,255,255,.22)'; ctx.lineWidth = 1; ctx.fillStyle = 'rgba(255,255,255,.7)'; ctx.font = '11px sans-serif';
  for (let lon = -180; lon <= 180; lon += step) {
    const [sx] = w2s(fromLatLon(0, lon).x, 0, cx, cz, mpp, W, Hh); if (sx < 0 || sx > W) continue;
    ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx, Hh); ctx.stroke(); ctx.fillText(`${Math.abs(lon)}°${lon < 0 ? 'W' : lon > 0 ? 'O' : ''}`, sx + 3, Hh - 6);
  }
  for (let lat = -80; lat <= 80; lat += step) {
    const [, sy] = w2s(0, fromLatLon(lat, 0).z, cx, cz, mpp, W, Hh); if (sy < 0 || sy > Hh) continue;
    ctx.beginPath(); ctx.moveTo(0, sy); ctx.lineTo(W, sy); ctx.stroke(); ctx.fillText(`${Math.abs(lat)}°${lat < 0 ? 'S' : lat > 0 ? 'N' : ''}`, 4, sy - 3);
  }
}
function drawMarkers(ctx, cx, cz, mpp, W, Hh, arrow = 7) {
  ctx.font = '16px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  if (mpp < 40) for (const b of builds) if (b.type === 'campfire') { const [x, y] = w2s(b.x, b.z, cx, cz, mpp, W, Hh); ctx.fillText('🔥', x, y); }
  if (mpp >= 40 && builds.length) { const b = builds[0], [x, y] = w2s(b.x, b.z, cx, cz, mpp, W, Hh); ctx.fillText('🏠', x, y); }
  const [sx, sy] = w2s(spawn.x, spawn.z, cx, cz, mpp, W, Hh); ctx.fillText('⭐', sx, sy);
  const [px, py] = w2s(P.pos.x, P.pos.z, cx, cz, mpp, W, Hh);
  ctx.save(); ctx.translate(px, py); ctx.rotate(-P.yaw + Math.PI);
  ctx.fillStyle = '#ff8c2a'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(0, -arrow); ctx.lineTo(arrow * 0.7, arrow * 0.7); ctx.lineTo(0, arrow * 0.3); ctx.lineTo(-arrow * 0.7, arrow * 0.7); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
}
function drawMap() {
  const cv = $('mapC'); if (!cv) return;
  const ctx = cv.getContext('2d'), W = cv.width, Hh = cv.height;
  tileWant = drawWorld(ctx, W, Hh, MAPV.x, MAPV.z, MAPV.mpp);
  drawGraticule(ctx, W, Hh);
  drawMarkers(ctx, MAPV.x, MAPV.z, MAPV.mpp, W, Hh, 9);
  const km = MAPV.mpp * 100, nice = [1, 2, 5].flatMap(a => [1, 10, 100, 1e3, 1e4, 1e5, 1e6, 1e7].map(b => a * b)).filter(v => v <= km).pop() || 1;
  ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(8, 8, nice / MAPV.mpp + 16, 24);
  ctx.fillStyle = '#fff'; ctx.fillRect(16, 22, nice / MAPV.mpp, 3);
  ctx.font = '11px sans-serif'; ctx.textAlign = 'left'; ctx.fillText(nice >= 1000 ? `${nice / 1000} km` : `${nice} m`, 16, 15);
}
const miniCtx = $('miniC').getContext('2d');
let miniLblT = 0;
function drawMini(dt) {
  const want = drawWorld(miniCtx, 150, 150, P.pos.x, P.pos.z, 0.8);
  if (!panel || panel !== 'map') tileWant = want;
  drawMarkers(miniCtx, P.pos.x, P.pos.z, 0.8, 150, 150);
  miniLblT -= dt; if (miniLblT <= 0) { miniLblT = 0.5; $('miniLbl').textContent = fmtLatLon(P.pos.x, P.pos.z); }
}
function mapInfo(x, z) {
  const o = SOURCE.sample(x, z, { ...smp });
  return `${fmtLatLon(x, z)} · ${o.h < o.wl - 0.3 ? (o.salt ? 'Meer' : 'Wasser') : Math.round(o.h) + ' m'}`;
}
function bindMap() {
  const cv = $('mapC'), info = $('mapInfo');
  const toWorld = e => { const r = cv.getBoundingClientRect(); return [MAPV.x + ((e.clientX - r.left) / r.width * cv.width - cv.width / 2) * MAPV.mpp, MAPV.z + ((e.clientY - r.top) / r.height * cv.height - cv.height / 2) * MAPV.mpp, r]; };
  cv.addEventListener('wheel', e => {
    e.preventDefault();
    const [wx, wz] = toWorld(e), f = e.deltaY > 0 ? 1.25 : 0.8;
    const nm = clamp(MAPV.mpp * f, 0.4, 80000);
    MAPV.x = wx + (MAPV.x - wx) * nm / MAPV.mpp; MAPV.z = wz + (MAPV.z - wz) * nm / MAPV.mpp; MAPV.mpp = nm;
    drawMap();
  }, { passive: false });
  cv.addEventListener('mousedown', e => { MAPV.drag = { x: e.clientX, y: e.clientY, mx: MAPV.x, mz: MAPV.z, moved: 0 }; });
  cv.addEventListener('mouseup', e => {
    const d = MAPV.drag; MAPV.drag = null;
    if (!d || d.moved > 5) return;
    const [x, z] = toWorld(e);
    const o = SOURCE.sample(x, z, { ...smp });
    if (o.h < o.wl + 0.4) { toast('Dort ist Wasser.'); return; }
    teleport(x, z); closePanel();
  });
  if (MAPV.bound) return; MAPV.bound = true;
  addEventListener('mousemove', e => {
    if (panel !== 'map') return;
    const cv = $('mapC'), info = $('mapInfo'); if (!cv) return;
    const d = MAPV.drag;
    if (d) {
      const r = cv.getBoundingClientRect(), k = cv.width / r.width * MAPV.mpp;
      d.moved = Math.max(d.moved, Math.hypot(e.clientX - d.x, e.clientY - d.y));
      MAPV.x = d.mx - (e.clientX - d.x) * k; MAPV.z = clamp(d.mz - (e.clientY - d.y) * k, -WORLD_HALF, WORLD_HALF);
      drawMap();
    }
    if (e.target === cv && info) { const r = cv.getBoundingClientRect(); info.textContent = mapInfo(MAPV.x + ((e.clientX - r.left) / r.width * cv.width - cv.width / 2) * MAPV.mpp, MAPV.z + ((e.clientY - r.top) / r.height * cv.height - cv.height / 2) * MAPV.mpp); }
  });
  addEventListener('mouseup', () => { setTimeout(() => { MAPV.drag = null; }, 0); });
}
function teleport(x, z) {
  placePlayer(x, z); cancelAction(); cancelFishing(); standUp(true);
  fade(); feed(`✨ Teleportiert · ${fmtLatLon(x, z)}`);
}
// Spieler an Welt-Position setzen und die Umgebung sofort laden
function placePlayer(x, z, y) {
  P.pos.x = x; P.pos.z = z; rebase(true);
  updateChunks(Infinity, 1);
  P.pos.y = y ?? groundAt(x, z) + 0.3; P.vy = 0;
}
function fade() { const f = $('fade'); f.style.opacity = 1; setTimeout(() => f.style.opacity = 0, 350); }

// ---------- Input ----------
const keys = {};
let started = false, dead = false;
const locked = () => document.pointerLockElement === canvas;
let lockFailed = false;
function requestLock() {
  if (lockFailed || locked()) return;
  try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => { lockFailed = true; $('pause').classList.add('hidden'); }); }
  catch (_) { lockFailed = true; }
}
const showPause = () => !locked() && started && !panel && !dead && !creator && !lockFailed;
document.addEventListener('pointerlockchange', () => { $('pause').classList.toggle('hidden', !showPause()); });
document.addEventListener('pointerlockerror', () => { lockFailed = true; $('pause').classList.add('hidden'); });
$('pause').addEventListener('click', () => { $('pause').classList.add('hidden'); requestLock(); initRainAudio(); clock.getDelta(); });
addEventListener('keydown', e => {
  if (e.code === 'Tab') e.preventDefault();
  if (!started || dead) return;
  const arrows = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown', 'KeyQ', 'KeyR'];
  if (placing && !panel && arrows.includes(e.code)) { e.preventDefault(); placeKey(e.code, e.shiftKey); return; }
  if (e.repeat && !['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) { keys[e.code] = true; return; }
  keys[e.code] = true;
  const map = { KeyI: 'inv', KeyC: 'craft', KeyB: 'build', KeyH: 'help', KeyM: 'map' };
  if (map[e.code]) { openPanel(map[e.code]); return; }
  if (e.code === 'Escape') { if (placing) cancelPlacing(); else closePanel(); return; }
  if (panel) return;
  if (e.code === 'Tab') cycleTool();
  else if (e.code.startsWith('Digit')) { const n = +e.code.slice(5); if (n >= 1 && n <= 5) useSlot(n - 1); }
  else if (e.code === 'KeyF') startForage();
  else if (e.code === 'KeyE') interact();
  else if (e.code === 'KeyV') { P.fp = !P.fp; }
  else if (e.code === 'KeyT') { P.wave = 2.2; }
  else if (e.code === 'KeyG') { gridSnap = !gridSnap; feed(gridSnap ? '📐 Raster an' : '📐 Raster aus – frei bauen'); }
  else if (e.code === 'KeyX' && !placing) startMove();
});
addEventListener('keyup', e => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
canvas.addEventListener('contextmenu', e => e.preventDefault());
let rDrag = false;
canvas.addEventListener('mousedown', e => {
  if (!started || dead) return;
  if (panel) { closePanel(); return; }
  if (e.button === 2) { rDrag = true; if (placing) cancelPlacing(); return; }
  if (e.button !== 0) return;
  if (!locked()) requestLock();
  if (placing) { confirmPlacing(); return; }
  useTool();
});
addEventListener('mouseup', e => { if (e.button === 2) rDrag = false; });
addEventListener('mousemove', e => {
  if (!started || panel) return;
  if (locked() || rDrag) {
    P.camYaw -= e.movementX * 0.0024;
    P.camPitch = clamp(P.camPitch + e.movementY * 0.0024, -0.6, 1.35);
  }
});
canvas.addEventListener('wheel', e => { P.camDist = clamp(P.camDist * (e.deltaY > 0 ? 1.1 : 0.9), 2.5, 22); e.preventDefault(); }, { passive: false });

// ---------- Actions ----------
let action = null; // {label, t, dur, done}
function startAction(label, dur, done) { action = { label, t: 0, dur, done }; $('progress').classList.remove('hidden'); $('progText').textContent = label; }
function cancelAction(msg) { if (!action) return; action = null; $('progress').classList.add('hidden'); if (msg) feed(msg); }

function camFwd() { return new THREE.Vector3(-Math.sin(P.camYaw), 0, -Math.cos(P.camYaw)); }
function aimBuild(maxD = 3.8) {
  const a = aimPoint();
  if (a && a.b && Math.hypot(a.p.x - P.pos.x, a.p.z - P.pos.z) < maxD && Math.abs(a.p.y - P.pos.y - 1) < 2.6) return a.b;
  return null;
}
function getTarget() {
  const ab = aimBuild(); if (ab) return ab;
  const f = camFwd(); let best = null, bs = 1e9;
  for (const o of query(P.pos.x, P.pos.z, 4)) {
    if (!o.alive) continue;
    if (o.kind === 'bush') continue;
    const dx = o.x - P.pos.x, dz = o.z - P.pos.z, d = Math.hypot(dx, dz);
    const reach = d - (o.kind === 'build' ? (BUILDS[o.type].snap !== 'free' || o.type === 'leanto' ? 1.1 : 0.6) : o.cr);
    if (reach > 1.7) continue;
    const ang = d > 0.01 ? Math.acos(clamp((dx * f.x + dz * f.z) / d, -1, 1)) : 0;
    if (ang > 1.3 && reach > 0.4) continue;
    const score = reach + ang * 0.9;
    if (score < bs) { bs = score; best = o; }
  }
  return best;
}
function waterAhead() {
  const f = camFwd();
  for (let k = 1.5; k <= 6; k += 0.5) {
    const x = P.pos.x + f.x * k, z = P.pos.z + f.z * k;
    if (waterDepth(x, z) > 0.3) return { x, z };
  }
  return null;
}
function nearWater() {
  for (let a = 0; a < 8; a++) for (const r of [1, 2.2]) {
    const x = P.pos.x + Math.cos(a / 8 * Math.PI * 2) * r, z = P.pos.z + Math.sin(a / 8 * Math.PI * 2) * r;
    if (waterDepth(x, z) > 0.15) return { x, z };
  }
  return P.swimming ? { x: P.pos.x, z: P.pos.z } : null;
}
function nearestBuild(type, r) {
  let best = null, bd = r;
  for (const b of builds) { if (b.type !== type) continue; const d = Math.hypot(b.x - P.pos.x, b.z - P.pos.z); if (d < bd) { bd = d; best = b; } }
  return best;
}
function faceTo(x, z) { P.yaw = Math.atan2(x - P.pos.x, z - P.pos.z); }

function useTool() {
  if (P.swing > 0 || action) return;
  if (P.seat) { standUp(); return; }
  const eq = equippedItem(), tool = eq && ITEMS[eq.id];
  if (fishing) {
    if (fishing.state === 'bite') {
      const big = Math.random() < 0.3;
      give('fish_raw', big ? 2 : 1); burst(fishing.x, fishing.wl + 0.1, fishing.z, 'water', 12);
      if (eq) wearTool(eq);
    } else feed('Angel eingeholt');
    cancelFishing(); P.swing = 0.5; playOnce('Cast', 1.6); return;
  }
  if (tool && tool.tool === 'rod') {
    const w = waterAhead();
    if (!w) { toast('Kein Wasser vor dir – schau aufs Wasser.'); return; }
    faceTo(w.x, w.z); P.swing = 0.8; playOnce('Cast');
    later(0.45, () => {
      const wl = waterAt(w.x, w.z);
      fishing = { state: 'wait', t: rnd(2.5, 7), x: w.x, z: w.z, wl };
      bobber.position.set(w.x, wl + 0.03, w.z); bobber.visible = true; fishLine.visible = true;
      burst(w.x, wl + 0.1, w.z, 'water', 6);
    });
    return;
  }
  const t = getTarget();
  if (!tool) { if (t) toast(t.kind === 'rock' ? 'Für Felsen brauchst du eine Hacke ⛏️ (C)' : t.kind === 'tree' ? 'Zum Fällen brauchst du eine Axt 🪓 (C)' : 'Nimm ein Werkzeug in die Hand (Tab).'); return; }
  P.swing = 0.72; playOnce('Chop');
  if (!t) return;
  faceTo(t.x, t.z);
  later(0.38, () => { if (t.alive) hitTarget(t, tool, eq); });
}
const pending = [];
function later(sec, fn) { pending.push({ t: sec, fn }); }
function hitTarget(t, tool, eq) {
  if (t.kind === 'tree') {
    if (!tool || tool.tool !== 'axe') { toast('Zum Fällen brauchst du eine Axt 🪓 (C)'); return; }
    t.hp -= tool.p * 2 + (Math.random() < 0.3 ? 1 : 0);
    shake(t); burst(t.x, t.y + 1.0, t.z, 'wood', 7); burst(t.x, t.y + 2.6 * t.s, t.z, 'leaf', 4);
    wearTool(eq);
    if (t.hp <= 0) {
      killObj(t, 240);
      fellTree(t, P.pos.x, P.pos.z);
      give('log', rint(3, 4) + (t.sub === 'pine' ? 1 : 0)); give('stick', rint(1, 3));
      if (t.sub === 'oak' && Math.random() < 0.35) give('apple', 1);
    }
  } else if (t.kind === 'rock') {
    if (!tool || tool.tool !== 'pick') { toast('Für Felsen brauchst du eine Hacke ⛏️ (C)'); return; }
    t.hp -= tool.p * 2 + (Math.random() < 0.3 ? 1 : 0);
    shake(t); burst(t.x, t.y + 0.6 * t.s, t.z, 'stone', 9);
    wearTool(eq);
    give('stone', 1);
    if (t.hp <= 0) {
      killObj(t, 300);
      burst(t.x, t.y + 0.5, t.z, 'stone', 18);
      give('stone', rint(2, 3)); if (Math.random() < 0.55) give('flint', rint(1, 2));
      if (Math.random() < (t.y > climate(t.x, t.z).snow * 0.41 ? 0.6 : 0.3)) give('ore', rint(1, 2));
    }
  } else if (t.kind === 'build') {
    if (!tool || tool.tool !== 'axe') { toast('Mit einer Axt kannst du Gebautes abbauen.'); return; }
    const bl = blockers(t); if (bl.length) { blockedMsg(bl); return; }
    t.hp--; burst(t.x, t.y + 0.6, t.z, 'wood', 8);
    if (t.hp <= 0) {
      removeBuild(t);
      for (const [k, n] of Object.entries(BUILDS[t.type].req)) { const g = Math.floor(n * 0.6); if (g) give(k, g); }
      feed(`${BUILDS[t.type].i} ${BUILDS[t.type].n} abgebaut`);
    }
  }
}
function killObj(o, respawn) { o.alive = false; deadMap.set(o.id, respawn); setVisible(o, false); if (o.kind === 'bush') setBerries(o, false); }
function cancelFishing() { fishing = null; bobber.visible = false; fishLine.visible = false; }

function startForage() {
  if (action || P.swimming || P.seat) return;
  startAction('Suche den Boden ab…', 1.5, () => {
    const near = query(P.pos.x, P.pos.z, 3).filter(o => o.alive && o.kind !== 'build' && Math.hypot(o.x - P.pos.x, o.z - P.pos.z) < o.cr + 2.2 + (o.kind === 'bush' ? 0.5 : 0));
    const opts = [];
    const tree = near.find(o => o.kind === 'tree'), rock = near.find(o => o.kind === 'rock'), bush = near.find(o => o.kind === 'bush');
    if (bush && bush.berries) { give('berries', rint(2, 4)); bush.berries = false; berryMap.set(bush.id, 150); setBerries(bush, false); return; }
    if (tree) { opts.push(['stick', rint(1, 2), 3]); if (tree.sub === 'oak') opts.push(['apple', 1, 0.6]); else opts.push(['stick', 1, 1]); }
    if (rock) { opts.push(['stone', rint(1, 2), 3]); opts.push(['flint', 1, 1]); }
    if (bush) opts.push(['fiber', rint(1, 2), 3]);
    const h = terrainH(P.pos.x, P.pos.z), wl0 = waterAt(P.pos.x, P.pos.z), sn = climate(P.pos.x, P.pos.z).snow;
    if (h > wl0 + 1.0 && h < sn * 0.69) opts.push(['fiber', 1, 1.2]);
    if (nearWater() && !isSalt(P.pos.x, P.pos.z)) opts.push(['clay', rint(1, 2), 2.2]);
    if (moist(P.pos.x, P.pos.z) > 0.6 && h > wl0 + 1) opts.push(['mushroom', 1, 0.5]);
    if (!opts.length) { feed('Nichts gefunden…'); return; }
    const total = opts.reduce((a, o) => a + o[2], 0);
    const picks = Math.random() < 0.35 ? 2 : 1;
    for (let k = 0; k < picks; k++) {
      let r = Math.random() * total;
      for (const o of opts) { r -= o[2]; if (r <= 0) { give(o[0], o[1]); break; } }
    }
  });
}

function interact() {
  if (action) return;
  if (P.seat) { standUp(); return; }
  let door = aimBuild(3.2); if (door && door.type !== 'doorway') door = null;
  if (!door) door = nearestBuild('doorway', 1.8);
  if (door) { door.open = !door.open; feed(door.open ? '🚪 Tür geöffnet' : '🚪 Tür geschlossen'); return; }
  const fire = nearestBuild('campfire', 2.4);
  if (fire) {
    const lit = fire.fuel > 0;
    if (lit && count('fish_raw')) { faceTo(fire.x, fire.z); startAction('Fisch brät…', 3, () => { if (count('fish_raw')) { take('fish_raw', 1); give('fish_cooked', 1); } }); return; }
    if (lit && count('ore')) { faceTo(fire.x, fire.z); startAction('Erz schmilzt…', 4, () => { if (count('ore')) { take('ore', 1); give('copper', 1); } }); return; }
    if (count('log') && fire.fuel < 240) { take('log', 1); fire.fuel = Math.min(300, fire.fuel + 90); feed(lit ? '🪵 Holz nachgelegt' : '🔥 Feuer angezündet'); return; }
    if (!lit) { toast('Du brauchst ein 🪵 Holzscheit, um das Feuer anzuzünden.'); return; }
  }
  const seat = seatTarget();
  if (seat) { sitOn(seat); return; }
  const w = nearWater();
  if (w) {
    if (isSalt(w.x, w.z)) { S.thirst = Math.max(0, S.thirst - 8); toast('Salzwasser! Bäh – das macht nur noch durstiger.'); return; }
    S.thirst = Math.min(100, S.thirst + 25); burst(w.x, waterAt(w.x, w.z) + 0.1, w.z, 'water', 6); playOnce('Eat'); faceTo(w.x, w.z);
    let filled = 0; for (const s of slots) if (s && s.id === 'pot') { s.id = 'pot_full'; filled += s.n; }
    feed(filled ? `💧 Getrunken & ${filled} Krug gefüllt` : '💧 Getrunken'); uiDirty = true;
    return;
  }
}

// Placement
let gridSnap = true;
const raycaster = new THREE.Raycaster();
function aimPoint() {
  const d = new THREE.Vector3(); camera.getWorldDirection(d);
  raycaster.set(camera.position, d); raycaster.far = 18;
  const o = camera.position.clone(); o.x += ORIGIN.x; o.z += ORIGIN.z; // Welt-Koordinaten
  let bh = null;
  for (const h of raycaster.intersectObjects(buildMeshes, true)) {
    let n = h.object; while (n && !n.userData.build) n = n.parent;
    if (n) { h.point.x += ORIGIN.x; h.point.z += ORIGIN.z; bh = { p: h.point, b: n.userData.build, d: h.distance }; break; }
  }
  let th = null;
  for (let t = 0.3; t < 18; t += 0.15) {
    const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t, g = terrainH(x, z);
    if (y <= g) { th = { p: new THREE.Vector3(x, g, z), b: null, d: t }; break; }
  }
  if (bh && (!th || bh.d < th.d)) return bh;
  return th;
}
function startPlacing(type, opts = {}) {
  cancelPlacing();
  if (!opts.moving && !has(BUILDS[type].req)) return;
  const ghost = makeBuild(type);
  ghost.traverse(m => { if (m.isMesh) { m.material = ghostOk; m.castShadow = false; } });
  world.add(ghost);
  const free = BUILDS[type].snap === 'free';
  const rot = opts.rot ?? (free ? P.camYaw + Math.PI : Math.round(P.camYaw / (Math.PI / 2)) * (Math.PI / 2));
  placing = { type, ghost, rot, dy: opts.dy || 0, ok: false, x: 0, y: 0, z: 0, moving: opts.moving || null };
  if (!locked()) requestLock();
}
function cancelPlacing() {
  if (!placing) return;
  world.remove(placing.ghost);
  const m = placing.moving; placing = null;
  if (m) addBuild(m.type, m.x, m.z, m.rot, { ...m.data, y: m.y });
}
function placeKey(code, fast) {
  const free = BUILDS[placing.type].snap === 'free' || !gridSnap;
  const rs = free ? Math.PI / 12 : Math.PI / 2;
  if (code === 'ArrowLeft' || code === 'KeyQ') placing.rot += rs;
  else if (code === 'ArrowRight' || code === 'KeyR') placing.rot -= rs;
  else if (code === 'ArrowUp' || code === 'PageUp') placing.dy = Math.round((placing.dy + (fast ? 0.5 : 0.1)) * 100) / 100;
  else if (code === 'ArrowDown' || code === 'PageDown') placing.dy = Math.round((placing.dy - (fast ? 0.5 : 0.1)) * 100) / 100;
}
function startMove() {
  let b = aimBuild(6);
  if (!b) { const t = getTarget(); if (t && t.kind === 'build') b = t; }
  if (!b) { toast('Ziele mit dem Fadenkreuz auf etwas Gebautes, um es zu verschieben.'); return; }
  const bl = blockers(b); if (bl.length) { blockedMsg(bl); return; }
  if (P.seat && P.seat.b === b) standUp(true);
  const orig = { type: b.type, x: b.x, z: b.z, rot: b.rot, y: b.y, data: { fuel: b.fuel, hp: b.hp } };
  removeBuild(b);
  startPlacing(b.type, { rot: b.rot, moving: orig });
  feed(`✋ ${BUILDS[b.type].n} wird verschoben`);
}
function latticeOf(b) {
  const sn = BUILDS[b.type].snap, c = Math.cos(b.rot), si = Math.sin(b.rot);
  let lx = 0, lz = 0; if (sn === 'edge') lz = 1; else if (sn === 'corner') { lx = 1; lz = 1; }
  return { ox: b.x + c * lx + si * lz, oz: b.z - si * lx + c * lz, rot: b.rot };
}
function nearestSnapped(x, z, r) {
  let best = null, bd = r;
  for (const o of query(x, z, r)) { if (o.kind !== 'build' || BUILDS[o.type].snap === 'free') continue; const d = Math.hypot(o.x - x, o.z - z); if (d < bd) { bd = d; best = o; } }
  return best;
}
function updatePlacing() {
  if (!placing) return;
  const spec = BUILDS[placing.type], snap = gridSnap ? spec.snap : 'free';
  const a = aimPoint();
  let x, z, baseY;
  if (a && Math.hypot(a.p.x - P.pos.x, a.p.z - P.pos.z) < 10) {
    x = a.p.x; z = a.p.z;
    if (a.b) {
      const m = BMETA[a.b.type] || {};
      if (m.surf === 'stairs') baseY = a.p.y;
      else if (m.surf !== undefined) baseY = a.b.y + m.surf;
      else if (m.top !== undefined) baseY = a.p.y > a.b.y + m.top * 0.5 ? a.b.y + m.top : a.b.y;
      else baseY = a.p.y;
    }
  } else {
    const f = camFwd(); x = P.pos.x + f.x * 3; z = P.pos.z + f.z * 3;
  }
  // Raster: am angezielten bzw. nächsten Bauteil ausrichten (auch gedrehte Häuser), sonst Weltraster
  let lat = { ox: 0, oz: 0, rot: 0 }, anchor = null;
  if (snap !== 'free') {
    anchor = a && a.b && BUILDS[a.b.type].snap !== 'free' ? a.b : nearestSnapped(x, z, 5);
    if (anchor) lat = latticeOf(anchor);
  }
  const lc = Math.cos(lat.rot), ls = Math.sin(lat.rot);
  if (snap !== 'free') placing.rot = lat.rot + Math.round((placing.rot - lat.rot) / (Math.PI / 2)) * (Math.PI / 2);
  const quarter = Math.abs(Math.round((placing.rot - lat.rot) / (Math.PI / 2))) % 2 === 1;
  const g2 = v => Math.round(v / 2) * 2, g2o = v => Math.round((v - 1) / 2) * 2 + 1;
  let lx = lc * (x - lat.ox) - ls * (z - lat.oz), lz = ls * (x - lat.ox) + lc * (z - lat.oz);
  if (snap === 'center') { lx = g2(lx); lz = g2(lz); }
  else if (snap === 'edge') { if (!quarter) { lx = g2(lx); lz = g2o(lz); } else { lx = g2o(lx); lz = g2(lz); } }
  else if (snap === 'corner') { lx = g2o(lx); lz = g2o(lz); }
  // Fundament/Boden auf ein gleiches Teil gezielt → bündig daneben (in Blickrichtung)
  const flushType = placing.type === 'foundation' || placing.type === 'floor';
  if (snap === 'center' && flushType && a && a.b && a.b.type === placing.type) {
    const ax = lc * (a.b.x - lat.ox) - ls * (a.b.z - lat.oz), az = ls * (a.b.x - lat.ox) + lc * (a.b.z - lat.oz);
    if (Math.abs(lx - ax) < 0.5 && Math.abs(lz - az) < 0.5) {
      const [ux, uz] = toLocal(a.b, a.p.x, a.p.z);
      if (Math.abs(ux) > Math.abs(uz)) lx = ax + 2 * Math.sign(ux || 1); else lz = az + 2 * Math.sign(uz || 1);
    }
    baseY = undefined;
  }
  if (snap !== 'free') { x = lat.ox + lc * lx + ls * lz; z = lat.oz - ls * lx + lc * lz; }
  if (snap === 'center' && flushType) {
    const ref = baseY ?? groundAt(x, z, P.pos.y + 1);
    let best = null, bd = 9;
    for (const o of query(x, z, 3)) {
      if (o.kind !== 'build' || o.type !== placing.type) continue;
      const dd = Math.hypot(o.x - x, o.z - z);
      if (dd > 0.5 && dd < 2.9 && Math.abs(o.y - ref) < (placing.type === 'foundation' ? 3 : 1.2) && Math.abs(o.y - ref) < bd) { bd = Math.abs(o.y - ref); best = o; }
    }
    if (best) baseY = best.y; // gleiche Höhe wie der Nachbar → bündig
  }
  if (baseY === undefined) baseY = groundAt(x, z, P.pos.y + 1);
  const y = baseY + placing.dy;
  placing.x = x; placing.y = y; placing.z = z;
  placing.ghost.position.set(x, y, z); placing.ghost.rotation.y = placing.rot;
  let ok = waterDepth(x, z) < 1.2 || y > waterAt(x, z) + 0.1;
  if (ok) for (const o of query(x, z, 3)) {
    if (!o.alive) continue;
    const dd = Math.hypot(o.x - x, o.z - z);
    if (o.kind === 'tree' || o.kind === 'rock') { if (dd < o.cr + (spec.snap === 'free' ? 0.6 : 0.35)) ok = false; }
    else if (o.kind === 'build' && o.type === placing.type && dd < 0.3 && Math.abs(o.y - y) < 0.3) ok = false;
  }
  if (ok !== placing.ok) { placing.ok = ok; placing.ghost.traverse(m => { if (m.isMesh) m.material = ok ? ghostOk : ghostBad; }); }
}
function confirmPlacing() {
  if (!placing) return;
  const b = BUILDS[placing.type], pl = placing;
  if (!pl.ok) { toast('Hier kann nicht gebaut werden.'); return; }
  if (pl.moving) {
    world.remove(pl.ghost); placing = null;
    addBuild(pl.type, pl.x, pl.z, pl.rot, { ...pl.moving.data, y: pl.y });
    burst(pl.x, pl.y + 0.3, pl.z, 'wood', 8); feed(`${b.i} ${b.n} verschoben`);
    return;
  }
  if (!has(b.req)) { toast('Dir fehlen Materialien.'); cancelPlacing(); return; }
  takeReq(b.req);
  addBuild(pl.type, pl.x, pl.z, pl.rot, { y: pl.y });
  burst(pl.x, pl.y + 0.3, pl.z, 'wood', 10);
  feed(`${b.i} ${b.n} gebaut`);
  cancelPlacing();
  if (has(b.req)) startPlacing(pl.type, { rot: pl.rot, dy: pl.dy });
  else toast(`Kein Material mehr für ${b.n}.`);
}

// ---------- Collision ----------
function collide(px, pz, py) {
  const R = 0.35;
  for (const o of query(px, pz, 3.2)) {
    if (!o.alive) continue;
    const m = o.kind === 'build' ? BMETA[o.type] : null;
    if (m && m.col) {
      const c = Math.cos(o.rot), s = Math.sin(o.rot);
      for (const [cx0, cz0, hx, hz, y0, y1, isDoor] of m.col) {
        if (isDoor && o.open) continue;
        if (py + 1.7 < o.y + y0 || o.y + y1 - py <= STEP - 0.05) continue;
        const wx = o.x + c * cx0 + s * cz0, wz = o.z - s * cx0 + c * cz0;
        const dx = px - wx, dz = pz - wz;
        let lx = c * dx - s * dz, lz = s * dx + c * dz;
        const qx = clamp(lx, -hx, hx), qz = clamp(lz, -hz, hz);
        const ox = lx - qx, oz = lz - qz, d = Math.hypot(ox, oz);
        if (d < R) {
          if (d > 1e-4) { lx += ox / d * (R - d); lz += oz / d * (R - d); }
          else if (hx - Math.abs(lx) < hz - Math.abs(lz)) lx = (lx >= 0 ? 1 : -1) * (hx + R);
          else lz = (lz >= 0 ? 1 : -1) * (hz + R);
          px = wx + c * lx + s * lz; pz = wz - s * lx + c * lz;
        }
      }
    } else if (o.cr) {
      if (o.kind === 'rock' && py > o.y + o.s * o.sy * 0.9) continue;
      if (o.kind === 'build' && (py > o.y + 1.0 || py + 1.7 < o.y)) continue;
      const dx = px - o.x, dz = pz - o.z, d = Math.hypot(dx, dz), mm = o.cr + R;
      if (d < mm && d > 1e-4) { px = o.x + dx / d * mm; pz = o.z + dz / d * mm; }
    }
  }
  return [clamp(px, -WORLD_HALF + 50, WORLD_HALF - 50), clamp(pz, -WORLD_HALF + 50, WORLD_HALF - 50)];
}

// ---------- Umgebung für das Survival-System ----------
const sunRay = new THREE.Raycaster(), sunDirW = new THREE.Vector3();
function sunHeight() { return Math.sin((S.time - 6) / 24 * Math.PI * 2); }
// Schatten: Dach über dir, Baumkrone über dir oder ein Gebäude zwischen dir und der Sonne (Raycast, alle 0,4 s)
function inShade() {
  if (SV.roof) return true;
  for (const o of query(P.pos.x, P.pos.z, 4)) if (o.kind === 'tree' && o.alive && Math.hypot(o.x - P.pos.x, o.z - P.pos.z) < 1.5 * o.s) return true;
  if (!buildMeshes.length) return false;
  const a = (S.time - 6) / 24 * Math.PI * 2;
  sunDirW.set(Math.cos(a) * 0.85, Math.sin(a), 0.45).normalize();
  sunRay.set(new THREE.Vector3(P.pos.x - ORIGIN.x, P.pos.y + 1.4, P.pos.z - ORIGIN.z), sunDirW); sunRay.far = 40;
  return sunRay.intersectObjects(buildMeshes, true).length > 0;
}
function survivalEnv() {
  const tc = -1.5 + 5.5 * Math.cos((S.time - 14) / 24 * Math.PI * 2);
  const cl = climate(P.pos.x, P.pos.z);
  const sh = sunHeight(), night = sh < -0.05;
  let air = cl.baseT - Math.max(0, P.pos.y) * cl.lapse + tc;
  if (!night) air -= ST.cloudAirDrop * W.cloud;
  SV.roof = roofAbove(P.pos.x, P.pos.z, P.pos.y);
  const now = performance.now(); if (now >= SV.shadeT) { SV.shadeT = now + 400; SV.shade = inShade(); } // alle 0,4 s
  // Wasser: Waten (Beine nass) vs. Schwimmen (ganz unter Wasser)
  const depth = P.seat ? 0 : waterDepth(P.pos.x, P.pos.z), feetInWater = P.pos.y < waterAt(P.pos.x, P.pos.z) + 0.05;
  const water = P.swimming ? 'swim' : depth > 0.15 && feetInWater ? 'wade' : 'none';
  // Wärmstes Feuer in Reichweite; Fackeln wärmen ein bisschen
  let fireHeat = 0, fireNear = 0;
  for (const b of query(P.pos.x, P.pos.z, ST.fireRadius + 1)) {
    if (b.kind !== 'build') continue;
    const d = Math.hypot(b.x - P.pos.x, b.z - P.pos.z);
    if (b.type === 'campfire' && b.fuel > 0 && Math.abs(b.y - P.pos.y) < 3) { const f = fireHeatAt(d); if (f.heat > fireHeat) { fireHeat = f.heat; fireNear = f.near; } }
    else if (b.type === 'torch' && d < ST.torchRadius) fireHeat = Math.max(fireHeat, ST.torchHeat);
  }
  SV.atFire = fireNear > 0;
  const sun = night ? 0 : smooth(-0.05, 0.3, sh) * (1 - W.cloud) * (SV.shade ? 0 : 1) * (W.rain > 0.05 ? 0 : 1);
  return SV.env = { air, rain: W.rain, roof: !!SV.roof, water, sun, night, fireHeat, fireNear, cloak: cloakWorn() };
}

// Wetter, Körpertemperatur, Nässe, Feuer-Brennstoff – sdt = vergangene Spielzeit in s (Logik in world/survival.js)
function tickSurvival(sdt) {
  stepWeather(W, sdt);
  const env = survivalEnv();
  const b0 = S.body, w0 = S.wet;
  const res = stepSurvival(S, env, sdt);
  S.health -= res.damage;
  // Trend (geglättet, pro Spielsekunde) für "Du wärmst dich auf" / "Du trocknest"
  if (sdt > 0) { const k = Math.min(1, sdt * 1.5); SV.trendBody = lerp(SV.trendBody, (S.body - b0) / sdt, k); SV.trendWet = lerp(SV.trendWet, (S.wet - w0) / sdt, k); }
  S.temp = lerp(S.temp, res.felt, Math.min(1, sdt * 0.8));
  if (res.stage > SV.lastStage) { // Stufe verschlechtert sich → einmal deutlich melden
    feed(['', '🥶 Dir ist kalt', '🥶 Du kühlst stark aus – Sprinten fällt schwer', '❄️ Unterkühlung! Du verlierst Leben'][res.stage]);
  } else if (res.stage < SV.lastStage && res.stage === 0) feed('♨️ Dir ist wieder warm');
  SV.lastStage = res.stage;

  let warn = '';
  if (S.hunger <= 0) { S.health -= sdt * 0.6; warn = '🍖 Du verhungerst!'; }
  if (S.thirst <= 0) { S.health -= sdt * 0.8; warn = '💧 Du verdurstest!'; }
  if (res.stage >= 3) warn = warn || '❄️ Unterkühlt – sofort ans Feuer!';
  if (S.hunger > 45 && S.thirst > 45 && res.stage < ST.noRegenFromStage) S.health = Math.min(100, S.health + sdt * 0.25);
  $('warn').textContent = warn; $('warn').classList.toggle('hidden', !warn);
  if (S.health <= 0 && !dead) die();

  // Fires: Brennstoff; ungeschützte Feuer verlieren bei Starkregen zusätzlich Brennstoff
  for (const b of builds) if (b.type === 'campfire' && b.fuel > 0) {
    const rd = W.rain >= ST.heavyRain ? fireRainDrain(W.rain, !!roofAbove(b.x, b.z, b.y)) : 0;
    b.fuel -= sdt * (1 + rd);
    if (b.fuel <= 0) {
      b.fuel = 0;
      if (rd > 0 && Math.hypot(b.x - P.pos.x, b.z - P.pos.z) < 25) toast('🌧️ Der Regen hat dein Feuer gelöscht – mit einem 🪵 Holzscheit (E) neu anzünden. Ein Dach darüber schützt es.');
    }
  }
}

// ---------- Update ----------
const camTarget = new THREE.Vector3();
function update(dt) {
  // Spielzeit für Überleben/Wetter/Tageszeit (Zeitraffer nur per Debug: __survival.timeScale(n))
  const sdt = dt * SV.timeScale;
  // Time
  S.time += sdt / 60; if (S.time >= 24) { S.time -= 24; S.day++; }

  // Movement
  const inUI = !!panel;
  let fx = 0, fz = 0;
  if (!inUI) {
    if (keys.KeyW) fz += 1; if (keys.KeyS) fz -= 1; if (keys.KeyA) fx -= 1; if (keys.KeyD) fx += 1;
    if (!placing) {
      if (keys.ArrowLeft) P.camYaw += dt * 2.2; if (keys.ArrowRight) P.camYaw -= dt * 2.2;
      if (keys.ArrowUp) P.camPitch = clamp(P.camPitch - dt * 1.2, -0.6, 1.35); if (keys.ArrowDown) P.camPitch = clamp(P.camPitch + dt * 1.2, -0.6, 1.35);
    }
  }
  const f = camFwd(), rgt = new THREE.Vector3(Math.cos(P.camYaw), 0, -Math.sin(P.camYaw));
  const mv = new THREE.Vector3().addScaledVector(f, fz).addScaledVector(rgt, fx);
  const moving = mv.lengthSq() > 0;
  const sprint = keys.ShiftLeft || keys.ShiftRight;
  if (P.seat && !inUI && (moving || keys.Space)) standUp();
  if (P.seat) {
    P.pos.set(P.seat.x, P.seat.y, P.seat.z); P.yaw = P.seat.yaw; P.vy = 0; P.onGround = true; P.swimming = false; P.moving = false;
    if (P.seat.lie) { S.health = Math.min(100, S.health + dt * 0.4); }
  } else {
    const wDepth = waterDepth(P.pos.x, P.pos.z), wLevel = waterAt(P.pos.x, P.pos.z);
    P.swimming = wDepth > 1.15;
    let speed = sprint && S.hunger > 5 ? Math.max(4.2, 7.2 * sprintFactor(S.body)) : 4.2; // Kälte: schlechter sprinten
    if (P.swimming) speed = 2.6; else if (wDepth > 0.3) speed *= 0.7;
    if (moving) {
      mv.normalize();
      const [nx, nz] = collide(P.pos.x + mv.x * speed * dt, P.pos.z + mv.z * speed * dt, P.pos.y);
      P.pos.x = nx; P.pos.z = nz;
      const ty = Math.atan2(mv.x, mv.z);
      P.yaw += angDiff(P.yaw, ty) * Math.min(1, dt * 12);
      if (action && action.label.startsWith('Suche')) cancelAction('Suche abgebrochen – bleib stehen');
    } else {
      const [nx, nz] = collide(P.pos.x, P.pos.z, P.pos.y); P.pos.x = nx; P.pos.z = nz;
    }
    if (P.fp && !moving && !fishing) P.yaw += angDiff(P.yaw, P.camYaw + Math.PI) * Math.min(1, dt * 12);
    P.moving = moving;
    // Vertical
    const gnd = groundAt(P.pos.x, P.pos.z, P.pos.y);
    const floorY = P.swimming ? Math.max(gnd, wLevel - 1.15) : gnd;
    if (keys.Space && P.onGround && !inUI && !P.swimming) { P.vy = 7; P.onGround = false; }
    P.vy -= 20 * dt; P.pos.y += P.vy * dt;
    if (P.pos.y <= floorY) {
      if (P.pos.y < floorY - 0.6 && P.vy <= 0) P.pos.y = lerp(P.pos.y, floorY, Math.min(1, dt * 15)); else P.pos.y = floorY;
      P.vy = 0; P.onGround = true;
    } else if (P.pos.y - floorY > 0.15) P.onGround = false;
    if (P.pos.y < floorY) P.pos.y = floorY;
  }

  // Action progress
  if (action) {
    action.t += dt; $('progFill').style.width = (action.t / action.dur * 100) + '%';
    if (action.t >= action.dur) { const a = action; action = null; $('progress').classList.add('hidden'); a.done(); }
  }

  for (let i = pending.length - 1; i >= 0; i--) { pending[i].t -= dt; if (pending[i].t <= 0) { const f = pending[i].fn; pending.splice(i, 1); f(); } }

  // Fishing
  if (fishing) {
    fishing.t -= dt;
    if (Math.hypot(fishing.x - P.pos.x, fishing.z - P.pos.z) > 9 || !equippedItem() || ITEMS[equippedItem().id].tool !== 'rod') { cancelFishing(); }
    else if (fishing.state === 'wait' && fishing.t <= 0) { fishing.state = 'bite'; fishing.t = 1.4; toast('🎣 Biss! Schnell klicken!'); burst(fishing.x, fishing.wl + 0.1, fishing.z, 'water', 5); }
    else if (fishing.state === 'bite' && fishing.t <= 0) { fishing.state = 'wait'; fishing.t = rnd(3, 7); feed('Der Fisch ist entwischt…'); }
    if (fishing) {
      const t = performance.now() / 1000;
      bobber.position.y = fishing.wl + (fishing.state === 'bite' ? -0.12 + Math.sin(t * 25) * 0.05 : 0.03 + Math.sin(t * 2.5) * 0.025);
      const hp = new THREE.Vector3();
      if (CH.tip) CH.tip.getWorldPosition(hp); else hp.set(P.pos.x - ORIGIN.x, P.pos.y + 2, P.pos.z - ORIGIN.z);
      const arr = lineGeo.attributes.position.array; arr[0] = hp.x; arr[1] = hp.y; arr[2] = hp.z; arr[3] = bobber.position.x - ORIGIN.x; arr[4] = bobber.position.y + 0.08; arr[5] = bobber.position.z - ORIGIN.z;
      lineGeo.attributes.position.needsUpdate = true;
    }
  }

  // Survival stats
  const drain = (sprint && moving ? 1.8 : 1);
  S.hunger = Math.max(0, S.hunger - sdt * 0.075 * drain);
  S.thirst = Math.max(0, S.thirst - sdt * 0.11 * drain);
  tickSurvival(sdt);

  // Respawns
  respawnTick -= dt;
  if (respawnTick <= 0) {
    respawnTick = 1;
    for (const [id, r] of deadMap) {
      const o = objById.get(id);
      if (r > 1) { deadMap.set(id, r - 1); continue; }
      if (!o) { deadMap.delete(id); continue; }
      if (Math.hypot(o.x - P.pos.x, o.z - P.pos.z) > 15) { deadMap.delete(id); o.alive = true; o.hp = o.maxHp; setVisible(o, true); }
    }
    for (const [id, r] of berryMap) {
      if (r > 1) { berryMap.set(id, r - 1); continue; }
      berryMap.delete(id); const o = objById.get(id); if (o) { o.berries = true; setBerries(o, true); }
    }
  }

  updatePlacing();

  // Hint
  let hint = [];
  if (placing) hint.push(`${placing.moving ? 'Verschieben' : BUILDS[placing.type].n}: Klick setzen · ←/→ drehen · ↑/↓ Höhe ${placing.dy >= 0 ? '+' : ''}${placing.dy.toFixed(1)} m · G Raster ${gridSnap ? 'an' : 'aus'} · Esc`);
  else if (fishing) hint.push(fishing.state === 'bite' ? '🎣 Klick! Fisch einholen' : 'Warte auf einen Biss… (Klick holt ein)');
  else if (P.seat) hint.push(P.seat.lie ? (S.time > 19 || S.time < 5 ? '💤 Aufstehen (E / WASD)' : 'Ausruhen… Aufstehen (E / WASD)') : 'Aufstehen (E / WASD)');
  else {
    const fire = nearestBuild('campfire', 2.4), bed = seatTarget(), eq = equippedItem(), tool = eq && ITEMS[eq.id].tool;
    if (fire) {
      const lit = fire.fuel > 0;
      if (lit && count('fish_raw')) hint.push('Fisch braten (E)');
      else if (lit && count('ore')) hint.push('Erz schmelzen (E)');
      else if (count('log') && fire.fuel < 240) hint.push(lit ? `Holz nachlegen (E) · 🔥 ${Math.ceil(fire.fuel)}s` : 'Feuer anzünden (E)');
      else hint.push(lit ? `🔥 brennt noch ${Math.ceil(fire.fuel)}s` : 'Feuer aus – Holz nötig');
      if (lit && W.rain >= ST.heavyRain && !roofAbove(fire.x, fire.z, fire.y)) hint.push('🌧️ Starkregen frisst das Feuer – Dach darüber schützt');
    } else if (bed) hint.push(SEAT[bed.type].lie ? (S.time > 19 || S.time < 5 ? 'Hinlegen & schlafen (E)' : 'Hinlegen (E)') : 'Hinsetzen (E)');
    else if (nearWater()) hint.push('Wasser trinken (E)');
    const t = getTarget();
    if (tool === 'rod' && waterAhead()) hint.push('Angel auswerfen (Klick)');
    else if (t && t.kind === 'tree') hint.push(tool === 'axe' ? 'Baum fällen (Klick)' : 'Sammeln (F) · Axt zum Fällen');
    else if (t && t.kind === 'rock') hint.push(tool === 'pick' ? 'Stein abbauen (Klick)' : 'Sammeln (F) · Hacke zum Abbauen');
    else if (t && t.kind === 'build' && !(bed && t === bed)) { if (t.type === 'doorway') hint.push(t.open ? 'Tür schließen (E)' : 'Tür öffnen (E)'); hint.push(`${BUILDS[t.type].n} verschieben (X)`); if (tool === 'axe') hint.push('abbauen (Klick)'); }
    else if (query(P.pos.x, P.pos.z, 3).some(o => o.alive && o.kind === 'bush' && Math.hypot(o.x - P.pos.x, o.z - P.pos.z) < 2.2)) hint.push('Busch absuchen (F)');
  }
  const hs = hint.join(' · '); if ($('hint').textContent !== hs) $('hint').textContent = hs;

  // Toast
  if (toastT > 0) { toastT -= dt; if (toastT <= 0) $('toast').classList.remove('show'); }

  // Autosave
  saveTick -= dt; if (saveTick <= 0) { saveTick = 10; save(); }
}
let respawnTick = 1, saveTick = 10;

function die() {
  dead = true; S.health = 0;
  if (document.pointerLockElement) document.exitPointerLock();
  closePanel(); cancelPlacing(); cancelFishing(); cancelAction();
  $('dead').classList.remove('hidden');
}
$('bRespawn').addEventListener('click', () => {
  for (let i = 5; i < 25; i++) slots[i] = null;
  S.health = 70; S.hunger = 60; S.thirst = 60; S.temp = 18; S.body = 36.5; S.wet = 0; SV.lastStage = 0;
  placePlayer(spawn.x, spawn.z, groundAt(spawn.x, spawn.z)); standUp(true);
  dead = false; $('dead').classList.add('hidden'); uiDirty = true; save();
});

// ---------- Visual update (every frame) ----------
const skyDay = new THREE.Color(0x8ccff5), skyNight = new THREE.Color(0x0b1230), skySet = new THREE.Color(0xf09a62);
const hemiDay = new THREE.Color(0xcfe8ff), hemiNight = new THREE.Color(0x3c4f8a);
const sunWarm = new THREE.Color(0xfff1d6), moonCol = new THREE.Color(0x9fb4ff);
const tmpC = new THREE.Color(), tmpV = new THREE.Vector3();
const skyGrey = new THREE.Color(0x8a939c), skyStorm = new THREE.Color();
function updateVisuals(dt) {
  const t = performance.now() / 1000;
  // Sky
  const a = (S.time - 6) / 24 * Math.PI * 2, sy = Math.sin(a), sx = Math.cos(a);
  const day = smooth(-0.18, 0.25, sy);
  const dusk = (1 - smooth(0.0, 0.4, Math.abs(sy))) * 0.8;
  tmpC.copy(skyNight).lerp(skyDay, day).lerp(skySet, dusk * clamp(day * 2, 0, 1));
  // Wetter: Bewölkung macht den Himmel grauer, Regenwolken dunkel, Regen bringt Nebel
  const overcast = W.cloud * 0.55 + W.dark * 0.35;
  tmpC.lerp(skyStorm.copy(skyGrey).multiplyScalar(0.25 + 0.75 * day * (1 - W.dark * 0.55)), clamp(overcast, 0, 0.9));
  scene.background.copy(tmpC); scene.fog.color.copy(tmpC);
  scene.fog.near = lerp(110, 35, W.rain); scene.fog.far = lerp(320, 150, W.rain);
  const sunDir = tmpV.set(sx * 0.85, sy, 0.45).normalize();
  const useSun = sy > -0.05;
  sun.target.position.set(P.pos.x - ORIGIN.x, P.pos.y, P.pos.z - ORIGIN.z);
  sun.position.copy(sun.target.position).addScaledVector(sunDir, useSun ? 150 : -150);
  sun.intensity = (useSun ? 2.6 * smooth(-0.05, 0.3, sy) : 0.45 * smooth(0.05, 0.3, -sy)) * (1 - 0.6 * W.cloud - 0.25 * W.dark);
  sun.color.copy(useSun ? sunWarm : moonCol);
  if (useSun && dusk > 0) sun.color.lerp(skySet, dusk * 0.6);
  hemi.intensity = (0.35 + 0.85 * day) * (1 - 0.3 * W.dark);
  hemi.color.copy(hemiNight).lerp(hemiDay, day);
  stars.material.opacity = 1 - smooth(0, 0.45, day);
  stars.position.copy(camera.position);
  sunMesh.position.copy(camera.position).addScaledVector(sunDir, 800);
  moonMesh.position.copy(camera.position).addScaledVector(sunDir, -800);
  waterMat.color.setHex(0x2f8fd0).multiplyScalar(0.35 + 0.65 * day);
  waterGroup.position.y = Math.sin(t * 0.8) * 0.03;
  const cwx = camera.position.x + ORIGIN.x, cwz = camera.position.z + ORIGIN.z;
  const wrap = v => ((v % 800) + 800) % 800 - 400;
  for (const c of clouds) {
    c.userData.wx += dt * 2.5;
    c.position.x = camera.position.x + wrap(c.userData.wx - cwx); c.position.z = camera.position.z + wrap(c.userData.wz - cwz);
  }
  // Wolken: mehr und dunkler, wenn ein Schauer kommt (Ankündigung)
  cloudMat.color.setScalar((0.35 + 0.65 * day) * (1 - 0.62 * W.dark));
  const nClouds = Math.round(clouds.length * (0.35 + 0.65 * W.cloud));
  clouds.forEach((c, i) => { c.visible = i < nClouds; });

  // Fires
  const lit = builds.filter(b => (b.type === 'campfire' && b.fuel > 0) || b.type === 'torch').sort((p, q) => Math.hypot(p.x - P.pos.x, p.z - P.pos.z) - Math.hypot(q.x - P.pos.x, q.z - P.pos.z));
  for (const b of builds) if (b.type === 'doorway') {
    const dr = b.mesh.getObjectByName('door'), tgt = b.open ? -1.55 : 0;
    dr.rotation.y += (tgt - dr.rotation.y) * Math.min(1, dt * 7);
  }
  for (const b of builds) if (b.type === 'torch') {
    const fl = b.mesh.getObjectByName('flame'); fl.scale.set(1 + Math.sin(t * 14 + b.x) * 0.12, 1 + Math.sin(t * 19 + b.z) * 0.2, 1); fl.rotation.y = t * 3;
  }
  for (const b of builds) if (b.type === 'campfire') {
    const fl = b.mesh.getObjectByName('flame'); fl.visible = b.fuel > 0;
    if (fl.visible) { const k = Math.min(1, b.fuel / 60) * 0.5 + 0.5; fl.scale.set(k * (1 + Math.sin(t * 13 + b.x) * 0.08), k * (1 + Math.sin(t * 17 + b.z) * 0.15), k); fl.rotation.y = t * 2; }
  }
  fireLights.forEach((l, i) => {
    const b = lit[i];
    if (b && b.type === 'torch') { l.position.set(b.x, b.y + 1.7, b.z); l.intensity = 3.5 + Math.sin(t * 17 + i) * 0.6; }
    else if (b) { l.position.set(b.x, b.y + 1.1, b.z); l.intensity = (6 + Math.sin(t * 15 + i) * 1.2) * Math.min(1, b.fuel / 30 + 0.3); }
    else l.intensity = 0;
  });

  updateShakes(dt); updateFallers(dt); updateParts(dt);

  // Player model
  player.position.copy(P.pos);
  player.rotation.y = P.yaw;
  // Zittern bei Kälte: nur die Figur bebt leicht – die Kamera folgt P.pos und bleibt ruhig
  const stg = started ? coldStage(S.body) : 0;
  if (stg > 0 && !creator) { const a = 0.006 * stg; player.position.x += Math.sin(t * 61) * a; player.position.z += Math.cos(t * 53) * a; player.rotation.y += Math.sin(t * 47) * 0.01 * stg; }
  if (P.swing > 0) P.swing -= dt;
  if (CH.mixer) {
    let base = 'Idle', ts = 1;
    if (P.seat) base = P.seat.lie ? 'Lie' : 'Sit';
    else if (P.swimming) base = 'Swim';
    else if (!P.onGround && P.vy > -8) base = 'Jump';
    else if (action && action.label.startsWith('Suche')) base = 'Forage';
    else if (P.moving) { const run = keys.ShiftLeft || keys.ShiftRight; base = run ? 'Run' : 'Walk'; ts = run ? 1.15 : 1.35; }
    else if (P.wave > 0) base = 'Wave';
    else if (fishing) base = 'Fish';
    if (P.wave > 0) P.wave -= dt;
    setBase(base);
    if (CH.actions[base]) CH.actions[base].setEffectiveTimeScale(ts);
    CH.mixer.update(dt);
  }
  updateHeldTool();

  // Camera
  camTarget.set(P.pos.x, P.pos.y + (P.seat ? (P.seat.lie ? 0.5 : 1.05) : 1.55), P.pos.z);
  if (creator) {
    player.visible = true;
    const fx = Math.sin(creatorYaw), fz = Math.cos(creatorYaw), h = CHAR.height || 1;
    const narrow = innerWidth < 820;
    camera.position.set(P.pos.x + fx * (narrow ? 4.4 : 3.3), P.pos.y + 1.25 * h, P.pos.z + fz * (narrow ? 4.4 : 3.3));
    const rx = -fz, rz = fx, off = narrow ? 0 : 0.75;
    camera.lookAt(P.pos.x + rx * off, P.pos.y + (narrow ? 0.55 : 1.0) * h, P.pos.z + rz * off);
    if (!cDrag) P.yaw += dt * 0.25;
  } else if (P.fp) {
    camera.position.set(P.pos.x, P.pos.y + (P.seat ? (P.seat.lie ? 0.75 : 1.3) : 1.8), P.pos.z);
    camera.lookAt(camera.position.x - Math.sin(P.camYaw) * Math.cos(P.camPitch), camera.position.y - Math.sin(P.camPitch), camera.position.z - Math.cos(P.camYaw) * Math.cos(P.camPitch));
    player.visible = false;
  } else {
    player.visible = true;
    const d = P.camDist, cp = Math.cos(P.camPitch), spp = Math.sin(P.camPitch);
    let cx = camTarget.x + Math.sin(P.camYaw) * cp * d, cy = camTarget.y + spp * d, cz = camTarget.z + Math.cos(P.camYaw) * cp * d;
    const gh = Math.max(terrainH(cx, cz), waterAt(cx, cz) - 0.6) + 0.5; if (cy < gh) cy = gh;
    camera.position.set(cx, cy, cz);
    camera.lookAt(camTarget);
  }
  camera.position.x -= ORIGIN.x; camera.position.z -= ORIGIN.z; // in den Szenenraum
  $('cross').classList.toggle('hidden', !locked() && !P.fp);

  // Regen um die Kamera; unter Dach bleibt der Bereich über dir frei (Dach-Prüfung), Geräusch wird dumpf
  const roofB = started ? SV.roof : null;
  const camWX = camera.position.x + ORIGIN.x, camWZ = camera.position.z + ORIGIN.z;
  const active = started && !dead && !document.hidden && $('pause').classList.contains('hidden');
  updateRain(active ? dt : 0, W.rain, roofB ? { x: P.pos.x - camWX, z: P.pos.z - camWZ, r: 2.8, top: roofB.y + 1.6 - camera.position.y } : null);
  updateRainAudio(W.rain, !!roofB, active);

  // HUD
  if (started) {
    $('bHealth').style.width = S.health + '%'; $('bHunger').style.width = S.hunger + '%'; $('bThirst').style.width = S.thirst + '%';
    const hh = Math.floor(S.time), mm = Math.floor((S.time - hh) * 60);
    $('tTime').textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
    $('tIcon').textContent = sy > 0.05 ? (dusk > 0.45 ? '🌅' : '☀️') : '🌙';
    $('tTemp').textContent = `${Math.round(S.temp)} °C`;
    updateSurvivalHud(dt, sy < -0.05);
    $('tDay').textContent = `Tag ${S.day}`;
    $('tBiome').textContent = biomeName(P.pos.x, P.pos.z);
    processTiles(panel === 'map' ? 14 : 4);
    drawMini(dt);
    if (panel === 'map') drawMap();
  }
  if (uiDirty) { uiDirty = false; renderBelt(); if (panel && panel !== 'map' && panel !== 'help') renderPanel(); }
  if (equipped >= 0 && !(slots[equipped] && isTool(slots[equipped].id))) { equipped = -1; uiDirty = true; }
}

// ---------- Survival-HUD (kompakt in #bars) ----------
const COND_COL = ['#9fe3b0', '#bfe3ff', '#7fb8ff', '#ff8f84'];
function updateSurvivalHud(dt, night) {
  SV.hudT -= dt; if (SV.hudT > 0) return; SV.hudT = 0.25;
  const env = SV.env || survivalEnv();
  // Wetter oben in der Leiste
  $('tWeather').textContent = `${weatherIcon(W, night)} ${weatherLabel(W)}`;
  // Balken: Wärme (Körpertemperatur 33–37 °C) und Nässe
  const warmPct = clamp((S.body - 33) / (ST.bodyNormal - 33), 0, 1) * 100;
  $('bBody').style.width = warmPct + '%';
  $('bWet').style.width = S.wet + '%';
  $('bodyVal').textContent = S.body.toFixed(1) + '°';
  $('bBody').style.background = ['linear-gradient(90deg,#e0a040,#ffd27a)', 'linear-gradient(90deg,#7fb0d8,#c4e4ff)', 'linear-gradient(90deg,#3f7fd0,#8cc4ff)', 'linear-gradient(90deg,#5a6fd8,#a9b8ff)'][coldStage(S.body)];
  const d = describe(S, env, { body: SV.trendBody, wet: SV.trendWet });
  const parts = [d.wet === 'Trocken' ? '👕 Trocken' : `💦 ${d.wet}`];
  if (d.cold) parts.push(`🥶 ${d.cold}`); else parts.push('🙂 Warm');
  if (cloakWorn()) parts.push('🧥');
  const line1 = parts.join(' · ');
  const line2 = [d.trend, d.tip].filter(Boolean).join(' · ');
  const el = $('cond');
  if (el.dataset.l1 !== line1 || el.dataset.l2 !== line2) {
    el.dataset.l1 = line1; el.dataset.l2 = line2;
    $('condMain').textContent = line1; $('condTip').textContent = line2;
  }
  el.style.color = d.trend.startsWith('↑') ? '#ffcf7a' : COND_COL[d.level];
  el.classList.toggle('shiver', d.level > 0);
  $('coldVig').style.opacity = [0, 0.25, 0.5, 0.8][d.level];
}

// ---------- Save / load ----------
const SAVE = 'wildwander3d_save_v1';
let wiping = false;
function save() {
  if (!started || wiping) return;
  const data = {
    pos: [P.pos.x, P.pos.y, P.pos.z], cam: [P.camYaw, P.camPitch, P.camDist], S, slots: slots.concat(cursor ? [] : []), equipped, spawn,
    builds: builds.map(b => ({ type: b.type, x: b.x, z: b.z, y: b.y, rot: b.rot, fuel: b.fuel, open: b.open })).concat(placing && placing.moving ? [{ ...placing.moving, ...placing.moving.data }] : []), char: CHAR,
    v: 3, weather: W, dead: [...deadMap].map(([id, r]) => [id, Math.round(r)]), berries: [...berryMap].map(([id, r]) => [id, Math.round(r)]),
  };
  try { localStorage.setItem(SAVE, JSON.stringify(data)); } catch (_) {}
}
function load() {
  let d; try { d = JSON.parse(localStorage.getItem(SAVE)); } catch (_) {}
  if (!d) return false;
  P.pos.set(...d.pos); [P.camYaw, P.camPitch, P.camDist] = d.cam; Object.assign(S, d.S);
  // v1/v2 kannten weder Körpertemperatur, Nässe noch Wetter → sinnvolle Startwerte; kaputte Werte werden repariert
  const sv = migrateSurvival(d); S.body = sv.body; S.wet = sv.wet; S.cloakOn = sv.cloakOn; W = sv.weather;
  SV.lastStage = coldStage(S.body);
  slots = d.slots.slice(0, 25); while (slots.length < 25) slots.push(null);
  equipped = d.equipped; spawn = d.spawn || spawn;
  for (const b of d.builds) if (BUILDS[b.type]) addBuild(b.type, b.x, b.z, b.rot, { fuel: b.fuel, open: !!b.open, ...(b.y !== undefined ? { y: b.y } : {}) });
  if (d.v >= 2) { // ältere Spielstände hatten globale Objekt-Nummern → die Natur wächst dort einfach neu
    for (const [id, r] of d.dead || []) deadMap.set(id, r);
    for (const [id, r] of d.berries || []) berryMap.set(id, r);
  }
  for (const c of chunks.values()) dropObjs(c); // Natur neu verteilen (nicht in Gebäuden wachsen lassen)
  uiDirty = true; return true;
}
addEventListener('beforeunload', save);
// Tab im Hintergrund: speichern; bei Rückkehr die Uhr zurücksetzen, damit kein riesiges dt entsteht
addEventListener('visibilitychange', () => { if (document.hidden) save(); else clock.getDelta(); });
addEventListener('focus', () => clock.getDelta());

// ---------- Start ----------
P.pos.set(spawn.x, terrainH(spawn.x, spawn.z), spawn.z);
updateChunks(Infinity, 1);
const hasSave = !!localStorage.getItem(SAVE);
charReady.then(() => {
  $('loading').classList.add('hidden'); $('startBtns').classList.remove('hidden');
}).catch(err => { $('loading').textContent = 'Figur konnte nicht geladen werden: ' + err.message; });
$('bPlay').textContent = hasSave ? 'Weiterspielen' : 'Spielen';
function begin(fresh) {
  if (fresh) localStorage.removeItem(SAVE);
  const loaded = !fresh && load();
  placePlayer(P.pos.x, P.pos.z, loaded ? Math.max(P.pos.y, terrainH(P.pos.x, P.pos.z)) : undefined);
  started = true; initRainAudio(); clock.getDelta();
  $('start').classList.add('hidden'); $('hud').classList.remove('hidden');
  $('tName').textContent = CHAR.name;
  uiDirty = true;
  if (!loaded) openPanel('help'); else requestLock();
}
$('bPlay').addEventListener('click', () => { if (!hasChar && !hasSave) openCreator(); else begin(false); });
$('bChar').addEventListener('click', () => openCreator());
$('bNew').addEventListener('click', () => { if (!hasSave || confirm('Wirklich eine neue Welt beginnen? Dein Fortschritt geht verloren.')) { if (hasSave) { wiping = true; localStorage.removeItem(SAVE); location.reload(); } else openCreator(); } });

// ---------- Charakter-Editor ----------
let creator = false, creatorYaw = 0, cDrag = false;
const OPTS = {
  skin: ['#f6d7bb', '#e8b48a', '#cf9668', '#a8693f', '#7a4a2a', '#4f2f1c'],
  hairColor: ['#1e1611', '#4a2f1b', '#8a5a2b', '#c9a25a', '#eadbb0', '#b8462e', '#8b939c'],
  shirt: ['#c8642f', '#3f7a6a', '#2f5f9a', '#8a3b3b', '#d9c9a3', '#55585c', '#6e4a8a', '#c9a13b'],
  pants: ['#3d4f6b', '#4a3a2a', '#5a6a3a', '#2a2a2e', '#8a7a5a', '#6b3b30'],
};
const CHOICES = {
  hair: [['short', 'Kurz'], ['long', 'Lang'], ['spiky', 'Stachelig'], ['bun', 'Dutt'], ['none', 'Glatze']],
  beard: [[false, 'Ohne'], [true, 'Mit Bart']],
  hat: [['none', 'Keine'], ['straw', 'Strohhut'], ['beanie', 'Mütze']],
  pack: [[true, 'Mit Rucksack'], [false, 'Ohne']],
};
function openCreator() {
  creator = true;
  $('start').classList.add('hidden'); $('hud').classList.add('hidden');
  closePanel();
  if (document.pointerLockElement) document.exitPointerLock();
  creatorYaw = P.yaw; P.yaw = creatorYaw + 0.5;
  renderCreator(); $('creator').classList.remove('hidden');
}
function closeCreator() {
  CHAR.name = ($('cName').value || 'Wanderer').trim().slice(0, 16) || 'Wanderer';
  localStorage.setItem('wildwander3d_char', JSON.stringify(CHAR));
  creator = false; $('creator').classList.add('hidden');
  if (started) { $('hud').classList.remove('hidden'); $('tName').textContent = CHAR.name; requestLock(); } else begin(false);
}
function renderCreator() {
  const sw = (k) => `<div class="sw">${OPTS[k].map(c => `<button class="swatch${CHAR[k] === c ? ' on' : ''}" style="background:${c}" data-k="${k}" data-v="${c}"></button>`).join('')}</div>`;
  const ch = (k) => `<div class="choices">${CHOICES[k].map(([v, l]) => `<button class="choice${CHAR[k] === v ? ' on' : ''}" data-k="${k}" data-j='${JSON.stringify(v)}'>${l}</button>`).join('')}</div>`;
  $('cBody').innerHTML = `
    <label class="lbl">Name</label><input id="cName" maxlength="16" value="${CHAR.name.replace(/"/g, '')}">
    <label class="lbl">Hautton</label>${sw('skin')}
    <label class="lbl">Frisur</label>${ch('hair')}
    <label class="lbl">Haarfarbe</label>${sw('hairColor')}
    <label class="lbl">Bart</label>${ch('beard')}
    <label class="lbl">Kopfbedeckung</label>${ch('hat')}
    <label class="lbl">Oberteil</label>${sw('shirt')}
    <label class="lbl">Hose</label>${sw('pants')}
    <label class="lbl">Ausrüstung</label>${ch('pack')}
    <label class="lbl">Größe <span id="cHv">${Math.round(CHAR.height * 180)} cm</span></label>
    <input type="range" id="cH" min="0.9" max="1.1" step="0.01" value="${CHAR.height}">`;
  $('cH').addEventListener('input', e => { CHAR.height = +e.target.value; $('cHv').textContent = Math.round(CHAR.height * 180) + ' cm'; applyChar(); });
  $('cName').addEventListener('input', e => { CHAR.name = e.target.value; });
  $('cName').addEventListener('keydown', e => e.stopPropagation());
}
$('cBody').addEventListener('click', e => {
  const b = e.target.closest('[data-k]'); if (!b) return;
  CHAR[b.dataset.k] = b.dataset.v !== undefined ? b.dataset.v : JSON.parse(b.dataset.j);
  applyChar(); renderCreator();
  if (b.dataset.k === 'hat' || b.dataset.k === 'pack') playOnce('Eat'); else if (Math.random() < 0.3) P.wave = 1.2;
});
$('cRandom').addEventListener('click', () => {
  const pick = a => a[Math.floor(Math.random() * a.length)];
  for (const k in OPTS) CHAR[k] = pick(OPTS[k]);
  for (const k in CHOICES) CHAR[k] = pick(CHOICES[k])[0];
  CHAR.height = +(0.92 + Math.random() * 0.16).toFixed(2);
  applyChar(); renderCreator(); P.wave = 1.6;
});
$('cDone').addEventListener('click', closeCreator);
canvas.addEventListener('pointerdown', () => { if (creator) cDrag = true; });
addEventListener('pointerup', () => { cDrag = false; });
addEventListener('pointermove', e => { if (creator && cDrag) P.yaw += e.movementX * 0.012; });

// Debug handle (Konsole): wild.give('log', 10)
window.wild = { CHAR, applyChar, openCreator, CH, addBuild, startPlacing, confirmPlacing, placeKey, getPlacing: () => placing, groundAt, collide, query, give, S, P, teleport, slots: () => slots, chunks, builds, useTool, interact, terrainH, waterAt, ORIGIN, SOURCE, updateChunks, fromLatLon, toLatLon, MAPV, seat: () => P.seat, sitOn, standUp, blockers, startMove,
  roofAbove, doCraft, rainVisible: () => RAIN.mesh.visible, rainHiddenAbove: () => { let n = 0; for (let i = 0, m = Math.min(RAIN.g.drawRange.count, RAIN.N * 2) / 2; i < m; i++) if (RAIN.pos[i * 6 + 4] === RAIN.pos[i * 6 + 1]) n++; return n; } };

// Survival-Debug (Konsole), siehe README „Testen/Debug“
window.__survival = {
  tuning: ST,
  get state() {
    const e = SV.env || {};
    return { body: +S.body.toFixed(2), wet: +S.wet.toFixed(1), stage: coldStage(S.body), health: +S.health.toFixed(1), felt: +S.temp.toFixed(1), time: +S.time.toFixed(2),
      weather: W.state, rain: +W.rain.toFixed(2), next: W.next, weatherLeft: Math.round(W.t), roof: !!SV.roof, atFire: SV.atFire, shade: SV.shade,
      water: e.water, sun: e.sun !== undefined ? +e.sun.toFixed(2) : null, cloak: cloakWorn(), timeScale: SV.timeScale };
  },
  hud: () => ({ main: $('condMain').textContent, tip: $('condTip').textContent, weather: $('tWeather').textContent, warn: $('warn').textContent, hint: $('hint').textContent }),
  /** 'clear' | 'cloudy' | 'rain' | 'storm' (= Starkregen sofort); secs = Dauer; next = Folgewetter (bei 'cloudy': 'rain' kündigt Schauer an) */
  setWeather(state, secs, next) {
    if (state === 'storm') { setWeather(W, 'rain', secs ?? 120, ST, () => 0); W.peak = 1; W.rain = 1; W.cloud = 1; W.dark = 1; }
    else { setWeather(W, state, secs); if (next) W.next = next; if (state !== 'rain') W.rain = 0; else W.rain = Math.max(W.rain, 0.6); }
    return this.state;
  },
  setWet(v) { S.wet = clamp(v, 0, 100); return this.state; },
  setBody(v) { S.body = clamp(v, ST.bodyMin, ST.bodyNormal); return this.state; },
  setTime(h) { S.time = ((h % 24) + 24) % 24; return this.state; },
  setHealth(v) { S.health = clamp(v, 1, 100); return this.state; },
  timeScale(n = 1) { SV.timeScale = clamp(n, 0, 120); return SV.timeScale; },
  /** Spielt secs Sekunden Spielzeit für Tageszeit, Wetter, Körper, Nässe und Feuer sofort durch (Spieler steht still). */
  advance(secs, step = 0.5) {
    for (let t = 0; t < secs && !dead; t += step) {
      const h = Math.min(step, secs - t);
      S.time += h / 60; if (S.time >= 24) { S.time -= 24; S.day++; }
      SV.shadeT = 0; tickSurvival(h);
    }
    SV.hudT = 0; updateSurvivalHud(0, sunHeight() < -0.05);
    return this.state;
  },
  /** Dachschräge direkt über dem Spieler (auf 2,4 m) – zum schnellen Testen */
  roof() { return addBuild('roof', P.pos.x, P.pos.z, 0, { y: P.pos.y + WH }); },
  /** brennendes Lagerfeuer d Meter vor dem Spieler */
  fire(d = 1.6, fuel = 150) { const f = camFwd(); return addBuild('campfire', P.pos.x + f.x * d, P.pos.z + f.z * d, 0, { fuel }); },
  cloak(on = true) { if (!count('cloak')) give('cloak', 1, true); S.cloakOn = on; uiDirty = true; return this.state; },
  /** zum nächsten Wasser teleportieren (sucht Startinsel-Ufer) */
  swim() { for (let r = 10; r < 600; r += 6) for (let a = 0; a < 24; a++) { const x = P.pos.x + Math.cos(a / 24 * 6.283) * r, z = P.pos.z + Math.sin(a / 24 * 6.283) * r; if (waterDepth(x, z) > 2) { placePlayer(x, z, waterAt(x, z) - 1.15); return { x, z }; } } return null; },
};

const clock = new THREE.Clock();
P.camYaw = 0.6;
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), ST.maxFrameDt); // nie mehr als 50 ms pro Frame (Tab-Rückkehr, Ruckler)
  if (started && !dead && !document.hidden && $('pause').classList.contains('hidden')) update(dt);
  rebase(); updateChunks(started ? 6 : 12);
  updateVisuals(dt);
  renderer.render(scene, camera);
}
frame();
