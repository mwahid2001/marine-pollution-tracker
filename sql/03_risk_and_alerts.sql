-- Risk score and saved alerts for the simulated spill. Run once as MARINE.
-- Score = importance x closeness, out of 100. The 20 km range and the 75/50 levels
-- are demo choices, not an official standard.
WHENEVER SQLERROR EXIT FAILURE

CREATE OR REPLACE VIEW sensitive_sites AS
SELECT f.facility_name AS site_name, f.facility_type AS site_type, f.importance, f.geom
FROM   facilities f
UNION ALL
SELECT p.area_name, 'PROTECTED_AREA', p.importance, p.geom
FROM   protected_areas p;

CREATE OR REPLACE VIEW spill_risk AS
WITH d AS (
  SELECT s.spill_id, s.snapshot_id, s.observed_at,
         t.site_name, t.site_type, t.importance,
         SDO_GEOM.SDO_DISTANCE(s.geom, t.geom, 0.05, 'unit=KM') AS km
  FROM   spill_snapshots s
  CROSS JOIN sensitive_sites t
)
SELECT d.*,
       ROUND(100 * (importance / 5) * GREATEST(0, 1 - km / 20)) AS score
FROM   d;

CREATE TABLE alerts (
  alert_id    NUMBER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  snapshot_id NUMBER        NOT NULL REFERENCES spill_snapshots (snapshot_id),
  site_name   VARCHAR2(100) NOT NULL,
  km          NUMBER        NOT NULL,
  score       NUMBER        NOT NULL,
  risk        VARCHAR2(10)  NOT NULL,
  created_at  TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL,
  CONSTRAINT alerts_uq UNIQUE (snapshot_id, site_name)
);

-- Saves every site scoring 50 or more. Safe to run again: existing alerts are skipped.
CREATE OR REPLACE PROCEDURE raise_alerts (p_spill_id IN NUMBER) AS
BEGIN
  INSERT INTO alerts (snapshot_id, site_name, km, score, risk)
  SELECT r.snapshot_id, r.site_name, ROUND(r.km, 1), r.score,
         CASE WHEN r.score >= 75 THEN 'CRITICAL' ELSE 'HIGH' END
  FROM   spill_risk r
  WHERE  r.spill_id = p_spill_id
  AND    r.score >= 50
  AND    NOT EXISTS (SELECT 1 FROM alerts a
                     WHERE  a.snapshot_id = r.snapshot_id
                     AND    a.site_name   = r.site_name);
END;
/

BEGIN
  raise_alerts(1);
  COMMIT;
END;
/
