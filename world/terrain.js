/* =========================================================
   Welt-Datenquellen (TerrainSource)

   Koordinaten im Spiel = Web-Mercator-Meter (EPSG:3857):
     x = Osten, z = Süden (= -Nordwert). (0,0) = 0° N / 0° O.
   Die ganze Erde: x, z ∈ [-WORLD_HALF, +WORLD_HALF] ≈ ±20 037 km.

   Jede Quelle liefert pro Punkt:
     h     Geländehöhe in m
     wl    Wasserspiegel in m (Meer = 0, Seen/Flüsse höher; Wasser, wo wl > h)
     salt  true = Salzwasser (Meer)
     m     Feuchte 0..1 (Vegetation / Wald / Wüste)
   und climate(x, z) → { snow, lapse, baseT, lat } (Schneegrenze, °C pro m, Grundtemperatur).

   Eine Quelle darf optional async prepare(x0, z0, x1, z1) haben (z. B. Kacheln
   aus DEM-/OSM-Daten nachladen). Der Chunk-Streamer wartet darauf.
   Siehe docs/WORLD.md für den späteren OpenStreetMap-/Höhendaten-Import.
   ========================================================= */
import { clamp, lerp, smooth, makeNoise, fbm } from './util.js';

export const R_EARTH = 6378137;
export const WORLD_HALF = Math.PI * R_EARTH; // 20 037 508 m

export function toLatLon(x, z) {
  return { lat: (2 * Math.atan(Math.exp(-z / R_EARTH)) - Math.PI / 2) * 180 / Math.PI, lon: x / R_EARTH * 180 / Math.PI };
}
export function fromLatLon(lat, lon) {
  const la = clamp(lat, -85.05, 85.05) * Math.PI / 180;
  return { x: lon * Math.PI / 180 * R_EARTH, z: -R_EARTH * Math.log(Math.tan(Math.PI / 4 + la / 2)) };
}
// Wie viele echte Meter ein Mercator-Meter am Breitengrad hat (cos φ)
export const mercScale = z => 1 / Math.cosh(z / R_EARTH);
export function fmtLatLon(x, z) {
  const { lat, lon } = toLatLon(x, z);
  return `${Math.abs(lat).toFixed(4)}° ${lat >= 0 ? 'N' : 'S'}  ${Math.abs(lon).toFixed(4)}° ${lon >= 0 ? 'O' : 'W'}`;
}

/* ---------------------------------------------------------
   Prozedurale Erde: Kontinente, Ozeane, Gebirge, Flüsse.
   Rund um (0,0) liegt die handgemachte Startinsel (wie bisher).
   --------------------------------------------------------- */
export class ProceduralEarth {
  constructor(seed) {
    this.name = 'Prozedurale Erde';
    // Inselnoises: gleiche Seeds wie früher → die Startinsel bleibt exakt gleich
    this.nA = makeNoise(seed); this.nB = makeNoise(seed + 1); this.nC = makeNoise(seed + 2);
    this.nM = makeNoise(seed + 3); this.nR = makeNoise(seed + 4);
    // Globale Noises
    this.nCont = makeNoise(seed + 101); this.nCont2 = makeNoise(seed + 102); this.nHill = makeNoise(seed + 103);
    this.nMask = makeNoise(seed + 104); this.nRidge = makeNoise(seed + 105); this.nRiv = makeNoise(seed + 106);
    this.nMoist = makeNoise(seed + 107); this.nDet = makeNoise(seed + 108);
    this.ISL = 256;
  }
  islandHeight(x, z) {
    const { nA, nB, nC, nR } = this;
    let h = 4 + fbm(nA, x * 0.0055, z * 0.0055, 5) * 7;
    const mask = smooth(0.0, 0.55, fbm(nC, x * 0.003 + 7, z * 0.003 - 3, 3));
    const ridge = 1 - Math.abs(fbm(nB, x * 0.007, z * 0.007, 4));
    h += Math.pow(clamp(ridge, 0, 1), 2.6) * 40 * mask;
    const rv = Math.abs(fbm(nR, x * 0.0032 + 11, z * 0.0032 + 5, 3));
    const t = smooth(0.02, 0.09, rv);
    const w = 1 - smooth(0.25, 0.65, mask);
    h = lerp(h, lerp(-2.4, h, t), w);
    const d = Math.hypot(x, z) / this.ISL;
    return lerp(h, -14, smooth(0.72, 0.98, d));
  }
  global(x, z, o) {
    const d = Math.hypot(x, z);
    let c = fbm(this.nCont, x / 7.5e6 + 3.1, z / 7.5e6 - 1.7, 4) + 0.22 * fbm(this.nCont2, x / 9e5, z / 9e5, 4) - 0.12;
    c -= 1.4 * smooth(14000, 2500, d); // offenes Meer rund um die Startinsel
    const COAST = 0.06;
    const detail = fbm(this.nDet, x * 0.0055, z * 0.0055, 4) * 5;
    o.wl = 0; o.salt = false;
    if (c < COAST) { // Ozean
      o.h = lerp(-1.6, -30, smooth(COAST, COAST - 0.2, c)) + detail * 0.25;
      o.salt = true;
      return;
    }
    const inland = smooth(COAST, COAST + 0.06, c);
    const e = smooth(COAST, 0.8, c);
    const hills = fbm(this.nHill, x / 2600, z / 2600, 4);
    const base = 1.6 + e * e * 700 + (hills * 0.5 + 0.5) * 45 * inland;
    const mmask = smooth(0.12, 0.55, fbm(this.nMask, x / 6e5 + 9, z / 6e5 - 4, 3)) * smooth(COAST + 0.02, COAST + 0.3, c);
    const ridge = 1 - Math.abs(fbm(this.nRidge, x / 8e4, z / 8e4, 6));
    const mtn = Math.pow(clamp(ridge, 0, 1), 3) * 3900 * mmask;
    let h = base + mtn + detail * (0.7 + Math.min(4, mtn / 300));
    // Flüsse: flaches Bett, Wasserspiegel folgt dem großräumigen Gelände
    const rv = Math.abs(fbm(this.nRiv, x / 15000 + 2, z / 15000 - 7, 3));
    const ch = (1 - smooth(0.012, 0.032, rv)) * smooth(COAST + 0.008, COAST + 0.03, c) * (1 - smooth(40, 220, mtn));
    if (ch > 0.001) {
      const lvl = Math.max(0.25, base - 1.4);
      h = lerp(h, lvl - 2.3, ch);
      if (ch > 0.02) o.wl = lvl;
    }
    o.h = h;
  }
  sample(x, z, o) {
    const d = Math.hypot(x, z);
    const wI = 1 - smooth(250, 620, d);
    const isl = wI > 0 ? this.islandHeight(x, z) : -14;
    const mLocal = clamp(fbm(this.nM, x * 0.006, z * 0.006, 3) * 0.5 + 0.5, 0, 1);
    if (wI >= 1) { o.h = isl; o.wl = 0; o.salt = d > 0.78 * this.ISL; o.m = mLocal; return o; }
    this.global(x, z, o);
    const { lat } = toLatLon(x, z);
    // großräumiges Klima: feucht am Äquator, trocken um 25°, gemäßigt um 50°
    const belt = 0.55 + 0.35 * Math.cos(Math.abs(lat) / 90 * Math.PI * 3.2);
    const mBig = clamp(belt + fbm(this.nMoist, x / 9e5, z / 9e5, 3) * 0.35, 0, 1);
    o.m = clamp(lerp(mBig, mLocal, 0.35), 0, 1);
    if (wI > 0) {
      o.h = lerp(o.h, isl, wI); o.wl = lerp(o.wl, 0, wI);
      o.salt = wI > 0.5 ? d > 0.78 * this.ISL : o.salt;
      o.m = lerp(o.m, mLocal, wI);
    }
    return o;
  }
  climate(x, z) {
    const { lat } = toLatLon(x, z);
    const wI = 1 - smooth(250, 620, Math.hypot(x, z));
    const cl = Math.cos(lat * Math.PI / 180);
    return {
      lat,
      snow: lerp(Math.max(60, 5300 * Math.pow(cl, 1.5) - 700), 29, wI),
      lapse: lerp(0.0065, 0.42, wI),
      baseT: 21 - 34 * smooth(12, 80, Math.abs(lat)),
    };
  }
}
