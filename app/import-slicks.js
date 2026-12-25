// Loads recent oil slick detections near Kuwait from SkyTruth Cerulean into Oracle.
// Usage: npm run import            (last 30 days)
//        npm run import -- 90      (last 90 days)
// Data: SkyTruth Cerulean (https://cerulean.skytruth.org), CC BY-SA 4.0.
import oracledb from "oracledb";
import { connectionSettings } from "./db.js";

const AREA = "47.7,28.5,49.2,30.0"; // west, south, east, north
const API = "https://api.cerulean.skytruth.org/collections/public.slick_plus/items";
const PAGE_SIZE = 100;

const days = Number(process.argv[2] ?? 30);
if (!Number.isInteger(days) || days < 1 || days > 365) {
  console.error("Days must be a whole number from 1 to 365.");
  process.exit(1);
}

// 1. EXTRACT: ask the API for slicks in our area and period, one page at a time
async function download() {
  const now = new Date();
  const from = new Date(now - days * 24 * 60 * 60 * 1000);
  const period = `${from.toISOString().slice(0, 19)}Z/${now.toISOString().slice(0, 19)}Z`;
  const slicks = [];
  for (;;) {
    const query = new URLSearchParams({
      bbox: AREA, datetime: period, sortby: "slick_timestamp",
      limit: PAGE_SIZE, offset: slicks.length,
    });
    const response = await fetch(`${API}?${query}`, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`The slick service answered ${response.status}`);
    const page = await response.json();
    slicks.push(...page.features);
    if (!page.features.length || slicks.length >= page.numberMatched) return slicks;
  }
}

const slicks = await download();
console.log(`Downloaded ${slicks.length} detections from the last ${days} days.`);

const connection = await oracledb.getConnection(connectionSettings);
try {
  const count = async () => (await connection.execute("SELECT COUNT(*) FROM detected_slicks")).rows[0][0];
  const before = await count();
  let repaired = 0;
  let skipped = 0;

  // 2. TRANSFORM and 3. LOAD: save_slick() converts, repairs and stores each shape
  for (const { id, properties: p, geometry } of slicks) {
    try {
      const { outBinds } = await connection.execute(
        `BEGIN save_slick(:id, :detected, :machine, :confidence, :url, :shape, :repaired); END;`,
        {
          id: Number(id),
          detected: p.slick_timestamp.slice(0, 19),
          machine: p.machine_confidence,
          confidence: p.slick_confidence,
          url: p.slick_url,
          shape: { val: JSON.stringify(geometry), type: oracledb.CLOB },
          repaired: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER },
        });
      repaired += outBinds.repaired;
    } catch (error) {
      skipped++;
      console.warn(`Skipped slick ${id}: ${error.message.split("\n")[0]}`);
    }
  }
  await connection.commit();
  const added = (await count()) - before;
  console.log(`Added ${added}, updated ${slicks.length - skipped - added}, repaired ${repaired}, skipped ${skipped}.`);
  if (skipped) process.exitCode = 1;
} finally {
  await connection.close();
}
