// Small read-only API: Oracle Spatial -> GeoJSON -> browser.
import http from "node:http";
import { readFile } from "node:fs/promises";
import oracledb from "oracledb";
import { connectionSettings } from "./db.js";

oracledb.outFormat = oracledb.OUT_FORMAT_OBJECT;
oracledb.fetchAsString = [oracledb.CLOB]; // TO_GEOJSON returns a CLOB

const PORT = Number(process.env.PORT ?? 3000);

const pool = await oracledb.createPool({
  ...connectionSettings,
  poolMin: 0,
  poolMax: 4,
});

async function query(sql, binds = {}) {
  const connection = await pool.getConnection();
  try {
    return (await connection.execute(sql, binds)).rows;
  } finally {
    await connection.close();
  }
}

// Every plant and protected area, with its shape as GeoJSON
const SITES_SQL = `
  SELECT t.site_name AS "name", t.site_type AS "type", t.importance AS "importance",
         SDO_UTIL.TO_GEOJSON(t.geom) AS "shape"
  FROM   sensitive_sites t
  ORDER  BY t.site_name`;

// The spill's shape and size at each moment
const SNAPSHOTS_SQL = `
  SELECT s.snapshot_id AS "id",
         TO_CHAR(s.observed_at, 'YYYY-MM-DD HH24:MI') AS "time",
         ROUND(SDO_GEOM.SDO_AREA(s.geom, 0.05, 'unit=SQ_KM'), 1) AS "areaKm2",
         SDO_UTIL.TO_GEOJSON(s.geom) AS "shape"
  FROM   spill_snapshots s
  WHERE  s.spill_id = :id
  ORDER  BY s.observed_at`;

// The spill_risk view, plus how much of each protected area is oiled
// and whether raise_alerts() has saved an alert
const RISKS_SQL = `
  WITH oiled AS (
    SELECT s.snapshot_id, p.area_name,
           ROUND(100 *
                 SDO_GEOM.SDO_AREA(
                   SDO_GEOM.SDO_INTERSECTION(p.geom, s.geom, 0.05),
                   0.05, 'unit=SQ_KM')
                 / SDO_GEOM.SDO_AREA(p.geom, 0.05, 'unit=SQ_KM'), 1) AS pct
    FROM   spill_snapshots s
    JOIN   protected_areas p
    ON     SDO_RELATE(p.geom, s.geom, 'mask=ANYINTERACT') = 'TRUE'
    WHERE  s.spill_id = :id
  )
  SELECT r.snapshot_id AS "snapshotId", r.site_name AS "site",
         ROUND(r.km, 1) AS "km", r.score AS "score",
         CASE WHEN r.score >= 75 THEN 'CRITICAL'
              WHEN r.score >= 50 THEN 'HIGH'
              WHEN r.score >= 25 THEN 'MEDIUM'
              ELSE 'LOW' END AS "risk",
         CASE WHEN r.site_type = 'PROTECTED_AREA' THEN NVL(o.pct, 0) END AS "oiledPct",
         CASE WHEN a.alert_id IS NULL THEN 0 ELSE 1 END AS "alertSaved"
  FROM   spill_risk r
  LEFT JOIN oiled o ON o.snapshot_id = r.snapshot_id AND o.area_name = r.site_name
  LEFT JOIN alerts a ON a.snapshot_id = r.snapshot_id AND a.site_name = r.site_name
  WHERE  r.spill_id = :id
  ORDER  BY r.snapshot_id, r.score DESC, r.site_name`;

// Real satellite detections, each with its nearest plant (SDO_NN uses the spatial index)
const SLICKS_SQL = `
  SELECT s.slick_id AS "id",
         TO_CHAR(s.detected_at, 'YYYY-MM-DD HH24:MI') AS "time",
         ROUND(SDO_GEOM.SDO_AREA(s.geom, 0.05, 'unit=SQ_KM'), 1) AS "areaKm2",
         ROUND(100 * s.slick_confidence)   AS "confidence",
         ROUND(100 * s.machine_confidence) AS "machineConfidence",
         s.source_url AS "url",
         n.facility_name AS "nearest", ROUND(n.km) AS "km",
         SDO_UTIL.TO_GEOJSON(s.geom) AS "shape"
  FROM   detected_slicks s
  OUTER APPLY (SELECT f.facility_name, SDO_NN_DISTANCE(1) AS km
               FROM   facilities f
               WHERE  SDO_NN(f.geom, s.geom, 'sdo_num_res=1 unit=KM', 1) = 'TRUE') n
  ORDER  BY s.slick_confidence DESC NULLS LAST, s.slick_id`;

// Where one slick was seen (hour 0) and where it may have drifted, with the nearest plant each time
const DRIFT_SQL = `
  WITH positions AS (
    SELECT 0 AS hours_after, 0 AS moved_km, d.geom
    FROM   detected_slicks d WHERE d.slick_id = :id
    UNION ALL
    SELECT r.hours_after, r.moved_km, r.geom
    FROM   slick_drift r WHERE r.slick_id = :id
  ),
  distances AS (
    SELECT p.hours_after, f.facility_name,
           SDO_GEOM.SDO_DISTANCE(p.geom, f.geom, 0.05, 'unit=KM') AS km
    FROM   positions p CROSS JOIN facilities f
  ),
  nearest AS (
    SELECT hours_after, MIN(km) AS km,
           MIN(facility_name) KEEP (DENSE_RANK FIRST ORDER BY km) AS facility_name
    FROM   distances GROUP BY hours_after
  )
  SELECT p.hours_after AS "hours", ROUND(p.moved_km, 1) AS "movedKm",
         n.facility_name AS "nearest", ROUND(n.km, 1) AS "km",
         SDO_UTIL.TO_GEOJSON(p.geom) AS "shape"
  FROM   positions p LEFT JOIN nearest n ON n.hours_after = p.hours_after
  ORDER  BY p.hours_after`;

const withShape = (row) => ({ ...row, shape: JSON.parse(row.shape) });

async function api(path) {
  if (path === "/api/sites") return (await query(SITES_SQL)).map(withShape);
  if (path === "/api/slicks") return (await query(SLICKS_SQL)).map(withShape);
  const drift = path.match(/^\/api\/slicks\/(\d{1,12})\/drift$/);
  if (drift) return (await query(DRIFT_SQL, { id: Number(drift[1]) })).map(withShape);
  const match = path.match(/^\/api\/spills\/(\d{1,9})$/);
  if (match) {
    const id = Number(match[1]);
    const [snapshots, risks] = await Promise.all([
      query(SNAPSHOTS_SQL, { id }),
      query(RISKS_SQL, { id }),
    ]);
    return snapshots.map((s) => ({
      ...withShape(s),
      risks: risks.filter((r) => r.snapshotId === s.id),
    }));
  }
  return null;
}

const FILES = {
  "/": ["index.html", "text/html"],
  "/app.js": ["app.js", "text/javascript"],
  "/style.css": ["style.css", "text/css"],
};

http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  const send = (status, type, body) => {
    res.writeHead(status, { "Content-Type": `${type}; charset=utf-8`, "Cache-Control": "no-store" });
    res.end(body);
  };
  try {
    if (FILES[pathname]) {
      const [file, type] = FILES[pathname];
      return send(200, type, await readFile(new URL(`./public/${file}`, import.meta.url)));
    }
    const data = await api(pathname);
    if (data) return send(200, "application/json", JSON.stringify(data));
    send(404, "application/json", '{"error":"Not found"}');
  } catch (error) {
    console.error(error.message);
    send(500, "application/json", '{"error":"Could not read the database. Is marine-oracle running?"}');
  }
}).listen(PORT, "127.0.0.1", () => console.log(`Map ready at http://localhost:${PORT}`));
