// Creates the MARINE user, tables, demo data and procedures in a new database.
// Usage: npm run setup     (once, after "docker compose up -d" reports healthy)
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const CONTAINER = process.env.ORACLE_CONTAINER ?? "marine-oracle";
const { ORACLE_PWD, MARINE_PWD } = process.env;
const SCRIPTS = [
  "02_tables_and_demo_data.sql", "03_risk_and_alerts.sql",
  "04_detected_slicks.sql", "05_drift.sql",
];

for (const [name, value] of Object.entries({ ORACLE_PWD, MARINE_PWD })) {
  if (!/^[A-Za-z][A-Za-z0-9]{9,29}$/.test(value ?? "")) {
    console.error(`${name} in .env must be 10 to 30 letters and digits, starting with a letter.`);
    process.exit(1);
  }
}

const readSql = (file) => readFileSync(new URL(`../sql/${file}`, import.meta.url), "utf8");

function runSql(user, password, sql) {
  const input = `WHENEVER SQLERROR EXIT FAILURE\nCONNECT ${user}/"${password}"@//localhost:1521/FREEPDB1\n${sql}\nEXIT\n`;
  const result = spawnSync("docker", ["exec", "-i", CONTAINER, "sqlplus", "-s", "-L", "/nolog"],
    { input, encoding: "utf8" });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  // SQL*Plus can finish normally after a compile warning, so look for that too
  if (result.error || result.status !== 0 || /Warning: .*compilation errors/.test(output)) {
    console.error(result.error?.message ?? output);
    process.exit(1);
  }
  return output;
}

const found = runSql("system", ORACLE_PWD,
  "SET HEADING OFF FEEDBACK OFF\nSELECT 'users=' || COUNT(*) FROM dba_users WHERE username = 'MARINE';");
if (!found.includes("users=0")) {
  console.error("The MARINE user already exists, so nothing was changed.");
  process.exit(1);
}

console.log("Creating the MARINE user");
runSql("system", ORACLE_PWD, readSql("00_create_user.sql").replace('"&1"', `"${MARINE_PWD}"`));
for (const script of SCRIPTS) {
  console.log(`Running ${script}`);
  runSql("marine", MARINE_PWD, readSql(script));
}
console.log("Database ready.");
