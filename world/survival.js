/* =========================================================
   Überleben: Körpertemperatur, Nässe und Wetter

   Reine Funktionen ohne Three.js/DOM. So lassen sie sich in Node testen
   (tests/survival.test.mjs) und im Spiel (main.js) gleich verwenden.

   Zeitbasis: Alle Raten gelten pro SEKUNDE aktiver Spielzeit.
   Im Spiel ist 1 Spielstunde = 60 s, ein ganzer Tag = 24 min,
   eine Nacht (19–5 Uhr) ≈ 10 min.
   ========================================================= */

// ---------------------------------------------------------------------------
// ALLE Balance-Werte an einer Stelle. Zum Nachjustieren nur hier drehen.
// Im Browser live änderbar über window.__survival.tuning.
// ---------------------------------------------------------------------------
export const SURVIVAL_TUNING = {
  // --- Zeit / Sicherheit ---
  maxStepDt: 0.1,          // s – größter Zeitschritt pro Berechnung (längere dt werden in Teilschritte zerlegt)
  maxFrameDt: 0.05,        // s – größtes dt pro Frame aus der Spielschleife (Tab-Rückkehr, Ruckler)

  // --- Körpertemperatur (°C) ---
  bodyNormal: 37.0,        // Startwert und Obergrenze beim Aufwärmen
  bodyMin: 31.0,           // tiefer fällt sie nicht
  comfortTemp: 16,         // gefühlte Temperatur, ab der man NICHT mehr auskühlt
  coolRate: 0.0005,        // °C Körperverlust pro s und pro °C unter comfortTemp
  warmBase: 0.004,         // °C/s Grund-Erholung, wenn es angenehm ist
  warmRate: 0.0025,      // °C/s zusätzlich pro °C über comfortTemp (Feuer wärmt schnell)

  // Kältestufen (Körpertemperatur unter diesem Wert)
  stage1: 36.0,            // 1: Frieren/Zittern (nur Hinweis)
  stage2: 35.0,            // 2: starke Kälte – schlechter sprinten
  stage3: 34.0,            // 3: Unterkühlung – langsamer Gesundheitsverlust
  sprintMulStage2: 0.75,   // Sprinttempo-Faktor ab Stufe 2
  sprintMulStage3: 0.55,   // Sprinttempo-Faktor ab Stufe 3
  healthLossStage3: 0.12,  // Leben/s bei Stufe 3 …
  healthLossPerDeg: 0.1,   // … plus so viel pro °C unter stage3
  noRegenFromStage: 2,     // ab dieser Stufe heilt man nicht mehr von selbst

  // --- Gefühlte Temperatur (Zuschläge in °C) ---
  wetChill: 10,            // ganz durchnässt (100) fühlt sich so viel kälter an
  rainChill: 3,            // Regen direkt auf dir (bei voller Stärke)
  waterChill: 6,           // beim Schwimmen (Wasser kühlt)
  wadeChill: 2,            // beim Waten
  sunWarmth: 3,            // direkte Sonne
  shelterWarmth: 4,        // unter Dach / Unterstand (kein Wind, kein Regen)
  rainAirDrop: 2,          // Regen senkt die Lufttemperatur
  cloudAirDrop: 1,         // Bewölkung senkt die Lufttemperatur am Tag

  // --- Nässe (0 = trocken … 100 = durchnässt) ---
  rainWetRate: 0.7,        // pro s bei vollem Regen ohne Schutz (≈ 2,5 min bis durchnässt)
  cloakRainFactor: 0.4,    // Umhang: nur 40 % des Regens kommen durch
  wadeWetRate: 4,          // pro s beim Waten …
  wadeWetCap: 35,          // … aber Waten macht höchstens so nass
  swimWetRate: 40,         // pro s beim Schwimmen (sofort durchnässt; Umhang hilft nicht)
  dryNight: 0.09,          // pro s Trocknen nachts / im Schatten bei Nacht
  dryShade: 0.14,          // pro s Trocknen am Tag im Schatten oder bei Wolken
  drySun: 0.45,            // pro s zusätzlich in direkter Sonne
  dryFire: 0.7,            // pro s zusätzlich direkt am Feuer (nimmt mit Abstand ab)
  dryShelterFireMul: 1.6,  // Feuer UNTER Dach: Feuer-Trocknung × diesen Faktor
  dryFireInRain: 0.4,      // Feuer im Regen (ohne Dach) trocknet nur zu diesem Anteil

  // Schwellen für die Anzeige
  wetDamp: 10, wetWet: 40, wetSoaked: 75,

  // --- Lagerfeuer ---
  fireRadius: 6,           // m – innerhalb wärmt das Feuer („Am Feuer“)
  fireHeatMax: 20,         // °C Wärme direkt am Feuer
  fireHeatEdge: 5,         // °C Wärme am Rand des Radius
  torchRadius: 2.5, torchHeat: 4,
  fireRainDrain: 2.0,      // ungeschütztes Feuer verbrennt bei Starkregen so viel Brennstoff/s ZUSÄTZLICH
  heavyRain: 0.7,          // ab dieser Regenstärke gilt es als Starkregen

  // --- Wetter (Dauern in s aktiver Spielzeit) ---
  weather: {
    clear:  { min: 180, max: 420 },   // Sonne
    cloudy: { min: 90,  max: 200 },   // Bewölkung
    rain:   { min: 60,  max: 160 },   // Regen
    rainChanceFromCloudy: 0.55,       // Bewölkung → Regen (sonst wieder Sonne)
    announce: 45,                      // s vor dem Regen werden die Wolken dunkel
    rampIn: 12, rampOut: 15,           // s zum An-/Abschwellen des Regens
    heavyChance: 0.5,                  // Anteil der Schauer, die Starkregen sind
  },
};

export const clamp01 = v => Math.max(0, Math.min(1, v));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------------------------------------------------------------------------
// Zustand / Spielstand
// ---------------------------------------------------------------------------
export function newSurvivalState(T = SURVIVAL_TUNING) {
  return { body: T.bodyNormal, wet: 0 };
}

export function newWeather() {
  // state: 'clear' | 'cloudy' | 'rain'; t: verbleibende s; next: Folgezustand
  // cloud: 0..1 Bewölkung (Optik), dark: 0..1 Regenwolken-Dunkelheit, rain: 0..1 aktuelle Regenstärke
  return { state: 'clear', t: 240, next: 'cloudy', peak: 0.8, cloud: 0.1, dark: 0, rain: 0 };
}

/** Macht aus einem (evtl. alten oder kaputten) Spielstand gültige Survival-Werte. */
export function migrateSurvival(d, T = SURVIVAL_TUNING) {
  const S = (d && d.S) || {};
  const num = (v, def, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : def);
  const out = {
    body: num(S.body, T.bodyNormal, T.bodyMin, T.bodyNormal),
    wet: num(S.wet, 0, 0, 100),
    cloakOn: typeof S.cloakOn === 'boolean' ? S.cloakOn : false,
    weather: newWeather(),
  };
  const w = d && d.weather;
  if (w && ['clear', 'cloudy', 'rain'].includes(w.state)) {
    out.weather = {
      state: w.state, t: num(w.t, 120, 0, 3600), next: ['clear', 'cloudy', 'rain'].includes(w.next) ? w.next : 'cloudy',
      peak: num(w.peak, 0.8, 0.3, 1), cloud: num(w.cloud, 0.1, 0, 1), dark: num(w.dark, 0, 0, 1), rain: num(w.rain, 0, 0, 1),
    };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Wetter
// ---------------------------------------------------------------------------
function pickDur(r, rng) { return r.min + rng() * (r.max - r.min); }

/** Setzt das Wetter hart (Debug / Tests). */
export function setWeather(w, state, secs, T = SURVIVAL_TUNING, rng = Math.random) {
  const W = T.weather;
  w.state = state; w.t = secs ?? pickDur(W[state], rng);
  if (state === 'rain') { w.next = 'cloudy'; w.peak = rng() < W.heavyChance ? 1 : 0.55; w.rain = Math.max(w.rain, 0.01); }
  else if (state === 'cloudy') { w.next = rng() < W.rainChanceFromCloudy ? 'rain' : 'clear'; }
  else { w.next = 'cloudy'; }
  return w;
}

/** Ein Wetterschritt. rng ersetzt Math.random (Tests). */
export function stepWeather(w, dt, T = SURVIVAL_TUNING, rng = Math.random) {
  const W = T.weather;
  w.t -= dt;
  if (w.t <= 0) {
    if (w.state === 'clear') setWeather(w, 'cloudy', undefined, T, rng);
    else if (w.state === 'cloudy') setWeather(w, w.next, undefined, T, rng);
    else setWeather(w, 'cloudy', undefined, T, rng);
    if (w.state === 'cloudy' && w.next === 'rain') w.t = Math.max(w.t, W.announce + 5); // Ankündigung hat immer Platz
  }
  // Zielwerte für Optik und Regen
  let cloudT = 0.1, darkT = 0, rainT = 0;
  if (w.state === 'cloudy') {
    cloudT = 0.7;
    if (w.next === 'rain') { const k = clamp01(1 - w.t / W.announce); darkT = k; cloudT = 0.7 + 0.3 * k; }
  } else if (w.state === 'rain') {
    cloudT = 1; darkT = 1; rainT = w.peak;
    if (w.t < W.rampOut) rainT *= clamp01(w.t / W.rampOut);
  }
  const ease = (cur, tgt, rate) => cur + (tgt - cur) * Math.min(1, dt * rate);
  w.cloud = ease(w.cloud, cloudT, 0.25);
  w.dark = ease(w.dark, darkT, 0.4);
  const rampRate = rainT > w.rain ? 1 / W.rampIn : 1 / W.rampOut;
  w.rain = rainT > w.rain ? Math.min(rainT, w.rain + dt * rampRate) : Math.max(rainT, w.rain - dt * rampRate);
  return w;
}

export const weatherLabel = w => w.state === 'rain' ? (w.rain >= SURVIVAL_TUNING.heavyRain ? 'Starkregen' : 'Regen')
  : w.state === 'cloudy' ? (w.next === 'rain' && w.dark > 0.3 ? 'Schauer zieht auf' : 'Bewölkt') : 'Sonnig';
export const weatherIcon = (w, night) => w.state === 'rain' ? '🌧️' : w.state === 'cloudy' ? (w.dark > 0.3 ? '🌩️' : '☁️') : (night ? '🌙' : '☀️');

// ---------------------------------------------------------------------------
// Lagerfeuer
// ---------------------------------------------------------------------------
/** Wärme (°C) und Nähe 0..1 eines Feuers in Abstand d. */
export function fireHeatAt(d, T = SURVIVAL_TUNING) {
  if (d >= T.fireRadius) return { heat: 0, near: 0 };
  const near = 1 - d / T.fireRadius;
  return { heat: T.fireHeatEdge + (T.fireHeatMax - T.fireHeatEdge) * near, near };
}

/** Zusätzlicher Brennstoffverbrauch pro s durch Regen (0, wenn Dach oder kein Starkregen). */
export function fireRainDrain(rain, roofed, T = SURVIVAL_TUNING) {
  if (roofed || rain < T.heavyRain) return 0;
  return T.fireRainDrain * rain;
}

// ---------------------------------------------------------------------------
// Körper
// ---------------------------------------------------------------------------
/**
 * env:
 *   air        Lufttemperatur °C (Tageszeit/Klima/Höhe, ohne Feuer)
 *   rain       0..1 Regenstärke draußen
 *   roof       true = Dach direkt über dir
 *   water      'none' | 'wade' | 'swim'
 *   sun        0..1 direkte Sonne (Tag × klar × nicht im Schatten)
 *   night      true = Nacht (langsameres Trocknen)
 *   fireHeat   °C Wärme vom nächsten brennenden Feuer (0 = keins)
 *   fireNear   0..1 Nähe zum Feuer (1 = direkt daneben)
 *   cloak      true = Umhang an
 */
export function feltTemp(st, env, T = SURVIVAL_TUNING) {
  let f = env.air;
  if (env.rain > 0) f -= T.rainAirDrop * env.rain;
  const rainOnYou = env.roof ? 0 : env.rain;
  f -= T.rainChill * rainOnYou * (env.cloak ? 0.5 : 1);
  f -= T.wetChill * st.wet / 100;
  if (env.water === 'swim') f -= T.waterChill; else if (env.water === 'wade') f -= T.wadeChill;
  f += T.sunWarmth * (env.sun || 0);
  if (env.roof) f += T.shelterWarmth;
  f += env.fireHeat || 0;
  return f;
}

export function coldStage(body, T = SURVIVAL_TUNING) {
  return body < T.stage3 ? 3 : body < T.stage2 ? 2 : body < T.stage1 ? 1 : 0;
}

/** Ein Schritt (dt wird intern in Teilschritte ≤ maxStepDt zerlegt). Ändert st, gibt Infos zurück. */
export function stepSurvival(st, env, dt, T = SURVIVAL_TUNING) {
  let damage = 0, dWet = 0, dBody = 0, felt = 0;
  let left = Math.max(0, dt);
  while (left > 1e-9) {
    const h = Math.min(left, T.maxStepDt); left -= h;
    const w0 = st.wet, b0 = st.body;
    // --- Nässe ---
    const rainOnYou = env.roof ? 0 : env.rain || 0;
    let gain = rainOnYou * T.rainWetRate * (env.cloak ? T.cloakRainFactor : 1);
    if (env.water === 'swim') gain += T.swimWetRate;
    else if (env.water === 'wade' && st.wet < T.wadeWetCap) gain += T.wadeWetRate;
    let dry = 0;
    if (env.water !== 'swim' && !(env.water === 'wade' && st.wet <= T.wadeWetCap)) {
      const fireDry = T.dryFire * (env.fireNear || 0) * (env.roof ? T.dryShelterFireMul : rainOnYou > 0 ? T.dryFireInRain : 1);
      if (rainOnYou > 0.05) dry = fireDry;                       // im Regen trocknet nur das Feuer etwas
      else dry = (env.night ? T.dryNight : T.dryShade) + T.drySun * (env.sun || 0) + fireDry;
    }
    let wet = st.wet + (gain - dry) * h;
    if (env.water === 'wade' && st.wet < T.wadeWetCap) wet = Math.min(wet, T.wadeWetCap);
    st.wet = clamp(wet, 0, 100);
    // --- Körpertemperatur ---
    felt = feltTemp(st, env, T);
    const diff = felt - T.comfortTemp;
    if (diff < 0) st.body += diff * T.coolRate * h;
    else if (st.body < T.bodyNormal) st.body = Math.min(T.bodyNormal, st.body + (T.warmBase + diff * T.warmRate) * h);
    st.body = clamp(st.body, T.bodyMin, T.bodyNormal);
    // --- Schaden erst bei Stufe 3 ---
    if (st.body < T.stage3) damage += (T.healthLossStage3 + (T.stage3 - st.body) * T.healthLossPerDeg) * h;
    dWet += st.wet - w0; dBody += st.body - b0;
  }
  return { damage, dWet, dBody, felt, stage: coldStage(st.body, T) };
}

/** Sprint-Faktor je Kältestufe. */
export function sprintFactor(body, T = SURVIVAL_TUNING) {
  const s = coldStage(body, T);
  return s >= 3 ? T.sprintMulStage3 : s >= 2 ? T.sprintMulStage2 : 1;
}

// ---------------------------------------------------------------------------
// Texte fürs HUD
// ---------------------------------------------------------------------------
export function wetLabel(wet, T = SURVIVAL_TUNING) {
  return wet >= T.wetSoaked ? 'Durchnässt' : wet >= T.wetWet ? 'Nass' : wet >= T.wetDamp ? 'Feucht' : 'Trocken';
}

/**
 * Baut die HUD-Zeile.
 * trend: { body: °C/s, wet: Einheiten/s } (geglättet), env wie oben, atFire: bool
 * Liefert { wet, cold, tip, trend, level } – level 0..3 für Farbe.
 */
export function describe(st, env, trend, T = SURVIVAL_TUNING) {
  const stage = coldStage(st.body, T);
  const cold = ['', 'Dir ist kalt', 'Du kühlst stark aus', 'Unterkühlt – du verlierst Leben!'][stage];
  let tr = '';
  if (trend.body > 0.0008 && st.body < T.bodyNormal - 0.05) tr = '↑ Du wärmst dich auf';
  else if (trend.body < -0.0008) tr = stage ? '↓ Du kühlst weiter aus' : '↓ Du kühlst aus';
  if (!tr && trend.wet < -0.05 && st.wet > 2) tr = '↓ Du trocknest';
  if (trend.wet < -0.05 && st.wet > 2 && tr.startsWith('↑')) tr += ' und trocknest';
  // Tipp = Ort (Am Feuer / Unter Dach) + ggf. ein Ratschlag
  const rainOnYou = !env.roof && env.rain > 0.05;
  let place = '';
  if (env.fireHeat > 0) place = env.roof ? '🔥 Am Feuer unter Dach' : '🔥 Am Feuer';
  else if (env.roof) place = '🏠 Unter Dach';
  let advice = '';
  if (rainOnYou && (stage >= 1 || st.wet > T.wetWet || !place)) { place = ''; advice = 'Such ein Dach'; }
  else if (stage >= 1 && !env.fireHeat) advice = 'Wärm dich am Feuer';
  else if (st.wet >= T.wetWet && env.water === 'none' && !env.fireHeat && !rainOnYou) {
    // Sonne nur vorschlagen, wenn es gerade nicht regnet und es Tag ist
    advice = env.sun > 0.5 ? 'In der Sonne trocknest du schneller'
      : (env.night || env.roof || env.rain > 0.05) ? 'Ein Feuer trocknet dich schneller' : 'In der Sonne oder am Feuer trocknest du schneller';
  }
  const tip = [place, advice].filter(Boolean).join(' · ');
  return { wet: wetLabel(st.wet, T), cold, tip, trend: tr, level: stage, stage };
}
