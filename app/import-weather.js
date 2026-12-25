// Loads 24 hours of wind and sea current for each detected slick, then lets Oracle estimate its drift.
// Usage: npm run drift
// Data: Open-Meteo (https://open-meteo.com), CC BY 4.0.
import oracledb from "oracledb";
import { connectionSettings } from "./db.js";

const HOUR = 60 * 60 * 1000;

async function getHourly(url, params) {
  const response = await fetch(`${url}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`Open-Meteo answered ${response.status}`);
  return (await response.json()).hourly;
}

// 24 hourly rows, starting with the hour in which the slick was seen
async function getWeather({ LON, LAT, DETECTED }) {
  const start = Math.floor(Date.parse(`${DETECTED}Z`) / HOUR) * HOUR;
  const day = (time) => new Date(time).toISOString().slice(0, 10);
  const common = {
    latitude: LAT.toFixed(4), longitude: LON.toFixed(4), timezone: "GMT",
    start_date: day(start), end_date: day(start + 23 * HOUR), cell_selection: "sea",
  };
  const [sea, air] = await Promise.all([
    getHourly("https://marine-api.open-meteo.com/v1/marine",
      { ...common, hourly: "ocean_current_velocity,ocean_current_direction" }),
    getHourly("https://api.open-meteo.com/v1/forecast",
      { ...common, hourly: "wind_speed_10m,wind_direction_10m" }),
  ]);
  return Array.from({ length: 24 }, (_, i) => {
    const time = new Date(start + i * HOUR).toISOString().slice(0, 16);
    const s = sea.time.indexOf(time);
    const a = air.time.indexOf(time);
    const row = {
      time,
      current: sea.ocean_current_velocity[s], currentTo: sea.ocean_current_direction[s],
      wind: air.wind_speed_10m[a], windFrom: air.wind_direction_10m[a],
    };
    if (Object.values(row).some((value) => value == null)) throw new Error(`no weather data at ${time}`);
    return row;
  });
}

const connection = await oracledb.getConnection(connectionSettings);
try {
  const { rows: slicks } = await connection.execute(
    `SELECT slick_id, TO_CHAR(detected_at, 'YYYY-MM-DD"T"HH24:MI:SS') AS detected,
            c.point.sdo_point.x AS lon, c.point.sdo_point.y AS lat
     FROM  (SELECT d.slick_id, d.detected_at, SDO_GEOM.SDO_CENTROID(d.geom, 0.05) AS point
            FROM detected_slicks d) c
     ORDER BY slick_id`, {}, { outFormat: oracledb.OUT_FORMAT_OBJECT });

  // Download a few at a time, to be polite to a free service
  const downloads = [];
  for (let i = 0; i < slicks.length; i += 4) {
    downloads.push(...await Promise.allSettled(slicks.slice(i, i + 4).map(getWeather)));
  }

  let done = 0;
  for (const [i, { SLICK_ID: id }] of slicks.entries()) {
    try {
      if (downloads[i].status === "rejected") throw downloads[i].reason;
      await connection.execute("DELETE FROM slick_weather WHERE slick_id = :id", { id });
      await connection.executeMany(
        `INSERT INTO slick_weather (slick_id, valid_at, current_kmh, current_to, wind_kmh, wind_from)
         VALUES (:id, TO_TIMESTAMP(:time, 'YYYY-MM-DD"T"HH24:MI'), :cur, :curTo, :wind, :windFrom)`,
        downloads[i].value.map((w) => ({
          id, time: w.time, cur: w.current, curTo: w.currentTo, wind: w.wind, windFrom: w.windFrom,
        })));
      await connection.execute("BEGIN build_drift(:id); END;", { id });
      await connection.commit();
      done++;
    } catch (error) {
      await connection.rollback();
      console.warn(`Skipped slick ${id}: ${error.message.split("\n")[0]}`);
    }
  }
  console.log(`Estimated drift for ${done} of ${slicks.length} slicks.`);
  if (done < slicks.length) process.exitCode = 1;
} finally {
  await connection.close();
}
