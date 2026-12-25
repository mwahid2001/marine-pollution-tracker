# Marine Pollution Tracker

Which plants and protected areas does an oil slick threaten, and where might it drift next?

This demo answers that for the waters around Kuwait. It loads satellite detections of possible
oil slicks into **Oracle Spatial**, does the spatial analysis in **SQL and PL/SQL**, and shows the
results on an **ArcGIS** web map.

![Estimated 24-hour drift of a detected slick](docs/drift.jpg)

## What it does

- **Loads real detections** from the SkyTruth Cerulean API, then converts, validates and repairs each shape in Oracle.
- **Estimates 24 hours of drift** for each slick from hourly wind and sea-current data.
- **Finds the nearest desalination plant** to each slick and to each estimated position.
- **Scores risk** for a simulated spill, and saves an alert when a site scores 50 or more.
- **Plays it all back** on a map with a time slider.

![Risk scores for the simulated spill](docs/simulated-spill.jpg)

## How it fits together

```text
SkyTruth Cerulean ──> import-slicks.js ──┐
   (slick shapes)                        ├──> Oracle Spatial ──> server.js ──> ArcGIS map
Open-Meteo ─────────> import-weather.js ─┘    (SQL, PL/SQL)      (GeoJSON)
   (wind, currents)
```

The database does the spatial work. The JavaScript only moves data and draws it.

| Oracle Spatial feature | Used for | File |
|---|---|---|
| `SDO_UTIL.FROM_GEOJSON`, `RECTIFY_GEOMETRY` | Converting and repairing slick shapes | [04_detected_slicks.sql](sql/04_detected_slicks.sql) |
| `SDO_CS.TRANSFORM`, `SDO_UTIL.AFFINETRANSFORMS` | Moving shapes in metres (UTM 39N) | [05_drift.sql](sql/05_drift.sql) |
| `SDO_GEOM.SDO_DISTANCE` | Risk score | [03_risk_and_alerts.sql](sql/03_risk_and_alerts.sql) |
| `SDO_NN` | Nearest plant, using the spatial index | [server.js](app/server.js) |

## Run it

You need [Docker](https://www.docker.com/) and [Node.js](https://nodejs.org/) 20.6 or later.

1. Copy `.env.example` to `.env` and choose two passwords (10 to 30 letters and digits, starting with a letter).
2. Start Oracle. The first run downloads several GB. Wait until `docker ps` shows `(healthy)`.

   ```
   docker compose up -d
   ```

3. Install the driver, create the database objects, then load the data:

   ```
   npm --prefix app install
   npm --prefix app run setup
   npm --prefix app run import
   npm --prefix app run drift
   ```

4. Start the map and open <http://localhost:3000>:

   ```
   npm --prefix app start
   ```

Run `import` and then `drift` again whenever you want newer detections. Neither creates duplicates.

## Tests

```
npm --prefix app test
```

The tests check the risk scores, saved alerts, shape repair, repeated imports and drift inside Oracle. They use fixed data, not the live services, and undo their own changes. If one times out, commit or roll back any open work in your SQL editor first.

GitHub Actions builds the database from zero and runs them on [every pull request](.github/workflows/tests.yml).

## Limits

- **A detection is not proof of oil.** Many detections have low confidence, and the map shows the score.
- **Satellite passes are separate sightings.** The map does not track one slick over time.
- **Drift is a rough estimate:** sea current plus 3% of the wind speed. Shapes do not spread, break up or stop
  at the coast, and one weather point is used per slick. Do not use it for real emergencies.
- **The risk score is a demo formula,** not an official standard. It applies only to the simulated spill.
- The spill and coral zone in the simulated view are made up. Plant locations are approximate.
- The search area is a rectangle, so it includes some neighbouring waters.

## Data and credits

- Oil slicks: [SkyTruth Cerulean](https://cerulean.skytruth.org), 2026,
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). Shapes were converted, repaired and,
  for drift, moved. The screenshots that show them are shared under the same licence.
- Wind and currents: [Open-Meteo](https://open-meteo.com), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Map: © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors, drawn with the ArcGIS Maps SDK for JavaScript.

Built with AI assistance (Claude Code). An independent learning project, not affiliated with any of the organisations above.
