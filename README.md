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

## Projektaufbau

```
index.html                 UI, HUD, Styles
main.js                    Spiel: Chunk-Streaming, Bauen, Figur, Überleben, Karte, Speichern
world/terrain.js           Welt-Datenquelle (prozedurale Erde; später OSM + Höhendaten)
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
