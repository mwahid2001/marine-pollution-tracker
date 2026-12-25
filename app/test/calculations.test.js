// Checks the spatial calculations in Oracle, using fixed data instead of the live APIs.
// Usage: npm test     (after "npm run setup")
// Every test is rolled back, so nothing stays in the database.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import oracledb from "oracledb";
import { connectionSettings } from "../db.js";

const ID = -1; // real slick IDs are positive
// A square of 0.01 x 0.01 degrees, about 1.08 km². GeoJSON wants the corners anticlockwise.
const SQUARE = [[48.50, 29.00], [48.51, 29.00], [48.51, 29.01], [48.50, 29.01], [48.50, 29.00]];

let db;
before(async () => {
  db = await oracledb.getConnection(connectionSettings);
  // Stop instead of waiting forever if another session, such as VS Code, has uncommitted changes
  db.callTimeout = 30_000;
});
afterEach(() => db.rollback());
after(() => db?.close());

async function query(sql, binds = {}) {
  return (await db.execute(sql, binds, { outFormat: oracledb.OUT_FORMAT_OBJECT })).rows;
}

async function saveSlick(corners, confidence = 0.5) {
  const { outBinds } = await db.execute(
    `BEGIN save_slick(:id, '2026-01-01T00:30:00', 1, :confidence, NULL, :shape, :repaired); END;`,
    {
      id: ID, confidence,
      shape: { val: JSON.stringify({ type: "Polygon", coordinates: [corners] }), type: oracledb.CLOB },
      repaired: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
    });
  return outBinds.repaired;
}

const savedSlicks = () => query(
  `SELECT slick_confidence AS "confidence",
          SDO_GEOM.VALIDATE_GEOMETRY_WITH_CONTEXT(geom, 0.05) AS "valid",
          SDO_GEOM.SDO_AREA(geom, 0.05, 'unit=SQ_KM') AS "km2"
   FROM   detected_slicks WHERE slick_id = :id`, { id: ID });

// The same weather every hour, then the estimated drift
async function drift({ current = 0, currentTo = 0, wind = 0, windFrom = 0, hours = 24 }) {
  await saveSlick(SQUARE);
  await db.execute(
    `INSERT INTO slick_weather (slick_id, valid_at, current_kmh, current_to, wind_kmh, wind_from)
     SELECT :id, TIMESTAMP '2026-01-01 00:00:00' + NUMTODSINTERVAL(LEVEL - 1, 'HOUR'),
            :cur, :curTo, :wind, :windFrom
     FROM   dual CONNECT BY LEVEL <= :hours`,
    { id: ID, cur: current, curTo: currentTo, wind, windFrom, hours });
  await db.execute("BEGIN build_drift(:id); END;", { id: ID });
  return query(
    `SELECT hours_after AS "hours", moved_km AS "km",
            SDO_GEOM.SDO_AREA(s.geom, 0.05, 'unit=SQ_KM') AS "km2",
            SDO_GEOM.SDO_CENTROID(s.geom, 0.05).sdo_point.x - 48.505 AS "east",
            SDO_GEOM.SDO_CENTROID(s.geom, 0.05).sdo_point.y - 29.005 AS "north"
     FROM   slick_drift s WHERE slick_id = :id ORDER BY hours_after`, { id: ID });
}

function assertClose(actual, expected, margin, what) {
  assert.ok(Math.abs(actual - expected) <= margin, `${what}: expected about ${expected}, got ${actual}`);
}

test("risk: the coral zone score rises with the share that is oiled", async () => {
  const rows = await query(
    `SELECT score AS "score", ROUND(100 * oiled_share, 1) AS "oiled"
     FROM   spill_risk WHERE spill_id = 1 AND site_name = 'Demo coral zone' ORDER BY observed_at`);
  assert.deepEqual(rows.map((r) => r.score), [74, 81, 85]);
  assert.deepEqual(rows.map((r) => r.oiled), [0, 4.5, 27.2]);
});

test("risk: a plant scores by distance only, and scores 0 beyond 20 km", async () => {
  const scores = async (site) => (await query(
    `SELECT score AS "score" FROM spill_risk
     WHERE  spill_id = 1 AND site_name = :site ORDER BY observed_at`, { site })).map((r) => r.score);
  assert.deepEqual(await scores("Az-Zour South"), [54, 68, 77]);
  assert.deepEqual(await scores("Doha West"), [0, 0, 0]);
});

test("alerts: every score of 50 or more is saved once, even when run twice", async () => {
  await db.execute("DELETE FROM alerts"); // setup already saved them; rolled back afterwards
  await db.execute("BEGIN raise_alerts(1); raise_alerts(1); END;");
  const rows = await query(
    `SELECT a.site_name || ' ' || a.risk AS "alert"
     FROM   alerts a JOIN spill_snapshots s ON s.snapshot_id = a.snapshot_id
     WHERE  s.spill_id = 1 ORDER BY s.observed_at, a.site_name`);
  assert.deepEqual(rows.map((r) => r.alert), [
    "Az-Zour South HIGH", "Demo coral zone HIGH",
    "Az-Zour South HIGH", "Demo coral zone CRITICAL",
    "Az-Zour South CRITICAL", "Demo coral zone CRITICAL",
  ]);
});

test("import: a correct shape is stored without repair", async () => {
  assert.equal(await saveSlick(SQUARE), 0);
  const [slick] = await savedSlicks();
  assert.equal(slick.valid, "TRUE");
  assertClose(slick.km2, 1.08, 0.01, "area in km²");
});

test("import: a shape with its corners in the wrong order is repaired", async () => {
  assert.equal(await saveSlick(SQUARE.toReversed()), 1);
  const [slick] = await savedSlicks();
  assert.equal(slick.valid, "TRUE");
  assertClose(slick.km2, 1.08, 0.01, "area in km²");
});

test("import: the same slick twice is updated, not duplicated", async () => {
  await saveSlick(SQUARE, 0.5);
  await saveSlick(SQUARE, 0.9);
  const rows = await savedSlicks();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].confidence, 0.9);
});

test("drift: a current flowing east carries the slick east", async () => {
  const steps = await drift({ current: 1, currentTo: 90 });
  assert.deepEqual(steps.map((s) => s.hours), [3, 6, 9, 12, 15, 18, 21, 24]);
  const last = steps.at(-1);
  assertClose(last.km, 24, 0.001, "km moved");
  assertClose(last.east, 24 / 97.4, 0.002, "degrees east"); // 1 degree is about 97.4 km here
  assertClose(last.north, 0, 0.005, "degrees north");
  assertClose(last.km2, 1.08, 0.01, "area in km²");
});

test("drift: a wind from the north pushes the slick south, at 3% of its speed", async () => {
  const last = (await drift({ wind: 10, windFrom: 0 })).at(-1);
  assertClose(last.km, 7.2, 0.001, "km moved"); // 10 km/h x 3% x 24 hours
  assertClose(last.north, -7.2 / 110.8, 0.002, "degrees north"); // 1 degree is about 110.8 km
  assertClose(last.east, 0, 0.002, "degrees east");
});

test("drift: fewer than 24 hours of weather is refused", async () => {
  await assert.rejects(drift({ current: 1, hours: 23 }), /ORA-20003/);
});
