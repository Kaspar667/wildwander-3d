# Wildwander 3D

Ein kantiges Low-Poly-Survival- und Crafting-Spiel im Browser, gebaut mit [Three.js](https://threejs.org).
Sammeln, Werkzeug herstellen, Bäume fällen, angeln, Häuser bauen – auf einer Welt, die die
ganze Erde im Maßstab 1:1 abdecken kann.

## Starten

Man braucht keinen Build-Schritt, nur einen beliebigen statischen Webserver:

```bash
python3 -m http.server 8765
```

Dann <http://localhost:8765> öffnen. Three.js kommt über ein CDN.

## Steuerung

| Taste | Aktion |
|---|---|
| WASD, Shift, Leertaste | laufen, sprinten, springen |
| Maus | umschauen, die Maus ist im Spiel gefangen; Esc = Pause |
| Klick | Werkzeug benutzen bzw. Bauteil setzen |
| F | Boden absuchen |
| E | interagieren: trinken, Tür, Feuer, hinsetzen, hinlegen, aufstehen |
| C / B / I / M / H | Herstellen / Bauen / Tasche / Weltkarte / Hilfe |
| 1–5, Tab | Gürtel benutzen, Werkzeug wechseln |
| beim Bauen: ←→ ↑↓, G, X | drehen, Höhe, Raster an/aus, Gebautes verschieben |
| V | Ego-Perspektive |

## Wetter, Wärme und Nässe

- **Wetter** wechselt zwischen Sonne, Bewölkung und Regen bzw. Starkregen. Werden die Wolken
  dunkel („Schauer zieht auf“), kommt bald Regen.
- **Nässe** (💦 unten links):
  - Regen macht nach und nach nass.
  - Waten macht nur die Beine nass, Schwimmen sofort ganz.
  - Danach trocknest du langsam: in der Sonne schnell, im Schatten und nachts langsam, am Feuer
    am schnellsten (unter Dach noch schneller).
- **Körperwärme** (🌡️): Nass kühlst du viel schneller aus, nachts mehr als am Tag. Die Stufen:
  1. „Dir ist kalt“: Figur und Anzeige zittern, der Bildrand wird frostig.
  2. „Du kühlst stark aus“: Du sprintest langsamer.
  3. „Unterkühlt“: Du verlierst langsam Leben.

  Wärmst du dich auf, verschwinden die Effekte wieder („↑ Du wärmst dich auf“).
- **Dach:** Es zählt nur ein Bauteil direkt über dir: Dachschräge, Holzboden oder Fundament als
  Decke, oder der ⛺ Unterstand. Eine Wand daneben reicht nicht. Unter Dach wirst du nicht nass,
  über dir regnet es nicht, und der Regen klingt dumpf.
- **Lagerfeuer:** Es wärmt im Umkreis von 6 m (HUD: „Am Feuer“). Starkregen löscht ein Feuer ohne
  Dach nach und nach. Mit einem 🪵 Holzscheit (E) zündest du es wieder an.
- **Grasumhang** (Herstellen: 12 Fasern + 2 Stöcke): Im Gürtel mit 1–5 an- oder ablegen. Damit
  kommen nur 40 % des Regens durch. Gegen Schwimmen hilft er nicht.

Alle Balance-Werte stehen kommentiert in `SURVIVAL_TUNING` in [world/survival.js](world/survival.js).

## Testen/Debug

Logik-Simulation ohne Browser (Node ≥ 18):

```bash
node tests/survival.test.mjs
```

Optionaler Browser-Smoke-Test. Er braucht Playwright und Chromium, die in `.claude/pw` landen und
nicht ins Repo gehören:

```bash
python3 -m http.server 8765 &
npm install --prefix .claude/pw playwright
npx --prefix .claude/pw playwright install chromium
node tests/browser.smoke.mjs        # Screenshots in tests/screens/
```

In der Browser-Konsole (F12) gibt es `window.__survival`:

| Befehl | Wirkung |
|---|---|
| `__survival.state` | aktueller Zustand: Körper, Nässe, Stufe, Wetter, Dach, Feuer, Schatten … |
| `__survival.hud()` | aktuelle HUD-Texte |
| `__survival.setWeather('clear' \| 'cloudy' \| 'rain' \| 'storm', sek, next)` | Wetter setzen, z. B. `('cloudy', 40, 'rain')` für einen angekündigten Schauer |
| `__survival.setWet(0..100)` · `setBody(31..37)` · `setHealth(n)` | Werte setzen |
| `__survival.setTime(23)` | Uhrzeit (0–24) |
| `__survival.timeScale(20)` | Zeitraffer für Tageszeit, Wetter, Körper, Hunger (1 = normal, 0 = Stopp) |
| `__survival.advance(600)` | 600 s Spielzeit sofort durchrechnen (Spieler steht still) |
| `__survival.roof()` | Dachschräge direkt über dich bauen |
| `__survival.fire(1.6)` | brennendes Lagerfeuer 1,6 m vor dich setzen |
| `__survival.cloak(true)` | Umhang geben und anlegen |
| `__survival.swim()` | zum nächsten tiefen Wasser springen |
| `__survival.tuning` | `SURVIVAL_TUNING` live ändern, z. B. `__survival.tuning.coolRate *= 2` |

Beispiele:

```js
__survival.setTime(22); __survival.setWeather('storm', 900); __survival.setWet(100); __survival.timeScale(30)
// → nach kurzer Zeit „Dir ist kalt“, dann „Du kühlst stark aus“, später „Unterkühlt“
__survival.roof(); __survival.fire()    // Dach + Feuer: „↑ Du wärmst dich auf“, Nässe sinkt schnell
```

## Projektaufbau

```
index.html                 UI, HUD, Styles
main.js                    Spiel: Chunk-Streaming, Bauen, Figur, Überleben, Karte, Speichern
world/terrain.js           Welt-Datenquelle (prozedurale Erde; später OSM + Höhendaten)
world/survival.js          Körpertemperatur, Nässe, Wetter (reine Funktionen + SURVIVAL_TUNING)
tests/                     survival.test.mjs (Simulation), browser.smoke.mjs (Playwright)
world/util.js              Noise und Mathe
assets/character.glb       Figur mit Animationen (erzeugt von tools/build_character.py)
tools/build_character.py   Blender-Skript für Figur, Werkzeuge und Animationen
docs/WORLD.md              Weltsystem und Plan für den OpenStreetMap-/DEM-Import
```

Die Figur neu erzeugen (Blender 4.x):

```bash
blender --background --python tools/build_character.py -- assets/character.glb
```

## Welt

Koordinaten sind Web-Mercator-Meter. Die Welt wird in 128-m-Chunks gestreamt und nutzt einen
Floating Origin, damit sie überall präzise bleibt. Details und der Plan für echte Kartendaten
stehen in [docs/WORLD.md](docs/WORLD.md).

Der Spielstand liegt im `localStorage` des Browsers.
