-- Risk score and saved alerts for the simulated spill. Run once as MARINE.
-- Base score = importance x closeness, out of 100.
-- Once oil reaches a protected area, the oiled share adds part of the points left up to 100.
-- Any oil on such an area is already critical; the extra points show how bad it is.
-- Example: base 80 with 27.2% oiled gives 80 + 20 x 0.272 = 85.
-- The 20 km range and the 75/50 levels are demo choices, not an official standard.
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
         SDO_GEOM.SDO_DISTANCE(s.geom, t.geom, 0.05, 'unit=KM') AS km,
         -- 0 to 1. Plants are points, so they have no area to cover.
         CASE WHEN t.site_type = 'PROTECTED_AREA' THEN
           NVL(SDO_GEOM.SDO_AREA(SDO_GEOM.SDO_INTERSECTION(t.geom, s.geom, 0.05), 0.05)
               / SDO_GEOM.SDO_AREA(t.geom, 0.05), 0)
         ELSE 0 END AS oiled_share
  FROM   spill_snapshots s
  CROSS JOIN sensitive_sites t
),
b AS (
  SELECT d.*,
         100 * (importance / 5) * GREATEST(0, 1 - km / 20) AS base_score
  FROM   d
)
SELECT spill_id, snapshot_id, observed_at, site_name, site_type, importance, km, oiled_share,
       ROUND(base_score + (100 - base_score) * oiled_share) AS score
FROM   b;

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
