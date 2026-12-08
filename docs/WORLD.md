# Die Welt: Erde im Maßstab 1:1

Die Engine ist so gebaut, dass die **ganze Erde** spielbar ist. Im Moment liefert eine
prozedurale Quelle die Kontinente. Später kommen echte Daten aus OpenStreetMap und
Höhenmodellen dazu, ohne dass das Spiel selbst umgebaut werden muss.

## Koordinaten

| | |
|---|---|
| System | Web-Mercator (EPSG:3857), in Metern |
| `x` | Osten (Rechtswert) |
| `z` | **Süden** (= −Nordwert), weil in Three.js +z „nach hinten“ zeigt |
| Ursprung | 0° N / 0° O. Dort liegt die handgemachte Startinsel. |
| Ausdehnung | x, z ∈ ±20 037 508 m (`WORLD_HALF`), Breite bis ±85,05° |

Hilfsfunktionen stehen in `world/terrain.js`: `toLatLon(x, z)`, `fromLatLon(lat, lon)`,
`fmtLatLon(x, z)` und `mercScale(z)`.

> **Hinweis zum Maßstab:** Mercator-Meter sind nur am Äquator echte Meter. Bei der
> geographischen Breite φ entspricht 1 Mercator-Meter cos φ echten Metern (in Deutschland
> etwa 0,62). Für ein Spiel ist das unkritisch. Wer es exakt will, skaliert Höhe und
> Bewegung mit `mercScale(z)`.

## Aufbau

```
world/terrain.js   Datenquelle (TerrainSource) – hier wird später OSM/DEM angeschlossen
world/util.js      Noise & Mathe
main.js            Chunk-Streaming, Floating Origin, Rendering, Spiel
```

- **Chunks:** Ein Chunk ist 128 m × 128 m groß, mit Höhenpunkten im 2-m-Raster
  (65 × 65 Werte).
  - Geladen werden Chunks im Umkreis von 3 Chunks um den Spieler.
  - Nah am Spieler gibt es volle Auflösung, weiter weg ein Detail von 4 m.
  - „Schürzen“ an den Chunk-Rändern verdecken Ritzen zwischen den Detailstufen.
- **Floating Origin:** Alle Weltobjekte hängen in der Gruppe `world`, die um `-ORIGIN`
  verschoben ist.
  - Entfernt sich der Spieler mehr als 1,5 km vom Ursprung, springt `ORIGIN` mit.
  - Die Spiel-Logik rechnet in JS-Doubles (Welt-Meter), die GPU sieht nur kleine Zahlen.
    So bleiben Schatten und Geometrie auch 20 000 km vom Nullpunkt entfernt sauber.
- **Wasser:** Jeder Höhenpunkt hat einen eigenen Wasserspiegel `wl`.
  - Das Meer liegt auf 0 m.
  - Flüsse und Seen dürfen höher liegen, etwa ein Bergsee auf 1800 m.
  - Wasser ist überall dort, wo `wl > h` gilt.
- **Natur:** Bäume, Felsen und Büsche werden pro Chunk deterministisch aus der Chunk-Nummer
  erzeugt.
  - Abgebaute Objekte stehen mit ihrer ID im Spielstand und wachsen nach einer Weile nach.
- **Karte:** Die Karte arbeitet mit einem eigenen Kachel-Renderer im Schema `z/x/y`, wie bei
  Slippy Maps.
  - Sie reicht vom 0,4-m-Detail bis zur ganzen Erde.
  - Klick auf Land teleportiert dorthin, die Umgebung wird dabei sofort geladen.

## Die Schnittstelle `TerrainSource`

Jede Datenquelle braucht genau diese Methoden:

```js
class MySource {
  // Pflicht: Werte an einem Punkt (Welt-Meter). Schreibt in `o` und gibt `o` zurück.
  sample(x, z, o) { o.h = …; o.wl = …; o.salt = …; o.m = …; return o; }
  //   h     Geländehöhe (m)
  //   wl    Wasserspiegel (m); 0 = Meeresspiegel; kein Wasser, wenn wl <= h
  //   salt  true = Meer/Salzwasser (kann man nicht trinken)
  //   m     Feuchte 0..1 (Wald, Wiese, Steppe, Wüste)

  // Pflicht: Klima für Farben und Temperatur
  climate(x, z) { return { lat, snow /* Schneegrenze m */, lapse /* °C pro m */, baseT /* °C auf 0 m */ }; }

  // Optional: Daten für ein Rechteck nachladen (z. B. Kacheln vom Server).
  // Der Streamer ruft das vor dem ersten sample() eines Chunks auf und wartet auf das Promise.
  async prepare(x0, z0, x1, z1) {}
}
```

Getauscht wird die Quelle in `main.js` in einer einzigen Zeile:

```js
const SOURCE = new ProceduralEarth(SEED);   // → new TileEarth({ … })
```

## Import echter Daten (Plan)

Wichtig: **OpenStreetMap enthält keine Höhen.** Die Geländeform kommt deshalb aus einem
digitalen Höhenmodell (DEM). OSM liefert Küsten, Flüsse, Seen und Landbedeckung.

### 1. Höhen (DEM)

| Quelle | Auflösung | Hinweis |
|---|---|---|
| Copernicus GLO-30 | 30 m, weltweit | sehr gut, freie Lizenz mit Namensnennung |
| SRTM (NASA) | 30 m bzw. 90 m, ±60° Breite | Klassiker |
| Terrarium-/Terrain-RGB-Kacheln | als PNG-Kacheln | lassen sich direkt im Browser dekodieren |
| GEBCO | ca. 450 m | Meerestiefen (optional) |

Ein Vorschlag für die Pipeline:

1. GeoTIFFs mit GDAL nach EPSG:3857 umprojizieren:
   ```bash
   gdalwarp -t_srs EPSG:3857
   ```
2. In Kacheln schneiden, im selben `z/x/y`-Schema wie die Spielkarte.
3. Die Höhe als Terrarium-PNG kodieren: `h = (R·256 + G + B/256) − 32768`.
4. Für das Spiel braucht man zwei Zoomstufen:
   - **z = 15** (≈ 1,2 km pro Kachel, bei 256 px ≈ 4,8 m pro Pixel) für die Höhen im Spiel.
   - **z ≤ 8** für die Weltkarte.

   Zwischen den 30-m-Messpunkten interpoliert die `TileEarth`-Quelle und legt zusätzlich
   etwas Noise darüber, damit es nah am Boden nicht glatt wirkt.

### 2. Wasser, Küsten, Flüsse aus OSM

Ohne Städte, wie gewünscht. Gebraucht werden nur diese Objekte:

| Daten | Quelle / OSM-Tags |
|---|---|
| Küstenlinie | `natural=coastline`, als fertige Landpolygone von osmdata.openstreetmap.de |
| Seen | `natural=water`, `water=lake|reservoir|pond` |
| Flüsse und Bäche | `waterway=river|stream|canal` |
| Wald | `landuse=forest`, `natural=wood` → Feuchte `m` und Baumdichte |
| Fels, Gletscher, Sand | `natural=bare_rock|glacier|sand|beach` |

Werkzeuge: `osmium tags-filter planet.osm.pbf …` filtert vor, danach rastert ein Skript
(z. B. Python mit GDAL `gdal_rasterize`) pro Kachel eine **Wasser- und Landbedeckungsmaske**.

### 3. Wasserspiegel berechnen

- **Meer:** `wl = 0` und `salt = true`.
- **See:** `wl` ist die niedrigste DEM-Höhe am Uferpolygon. Der Seeboden wird um 1–3 m
  abgesenkt.
- **Fluss:**
  - Entlang der Linie wird die DEM-Höhe geglättet und darf nur bergab gehen.
  - `wl` ist diese Höhe.
  - Das Flussbett wird mit der Breite aus `width=*` (sonst 4–30 m je nach Typ) ins Gelände
    eingeschnitten.

### 4. Kachelformat für das Spiel (Vorschlag)

```
tiles/{z}/{x}/{y}.png     Terrarium-Höhe
tiles/{z}/{x}/{y}.w.png   R = Wasserspiegel (Terrarium in G/B), A = Wasser ja/nein, B-Bit = Salz
tiles/{z}/{x}/{y}.l.png   Landbedeckung (Wald, Fels, Sand, Gletscher …)
```

Die Kacheln für die ganze Erde auf z = 15 sind sehr viele (~1 Mrd., davon ~30 % Land). Deshalb:

- nur Land-Kacheln erzeugen (das Meer ist implizit `h < 0`),
- fehlende Kacheln aus gröberen Zoomstufen hochrechnen,
- die Kacheln per HTTP nachladen. `prepare()` holt sie, ein LRU-Cache hält sie im Speicher.

### 5. Startinsel

Die handgemachte Insel bei 0°/0° liegt mitten im Golf von Guinea, also im echten Meer. Die
`TileEarth`-Quelle kann sie als Überlagerung behalten: im Umkreis von 600 m wird mit
`ProceduralEarth.islandHeight()` gemischt, genau wie jetzt. Gebäude und Spielstand bleiben
dadurch erhalten.
