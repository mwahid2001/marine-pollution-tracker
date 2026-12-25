-- Real oil slick detections from SkyTruth Cerulean (cerulean.skytruth.org, CC BY-SA 4.0).
-- Run once as MARINE. app/import-slicks.js then fills the table.
WHENEVER SQLERROR EXIT FAILURE

CREATE TABLE detected_slicks (
  slick_id           NUMBER PRIMARY KEY,          -- Cerulean's own ID
  detected_at        TIMESTAMP     NOT NULL,      -- UTC
  machine_confidence NUMBER,                      -- 0 to 1
  slick_confidence   NUMBER,                      -- 0 to 1
  source_url         VARCHAR2(300),
  geom               SDO_GEOMETRY  NOT NULL,
  imported_at        TIMESTAMP     DEFAULT SYSTIMESTAMP NOT NULL
);

INSERT INTO user_sdo_geom_metadata (table_name, column_name, diminfo, srid)
VALUES ('DETECTED_SLICKS', 'GEOM',
  SDO_DIM_ARRAY(
    SDO_DIM_ELEMENT('Longitude', -180, 180, 0.05),
    SDO_DIM_ELEMENT('Latitude',   -90,  90, 0.05)),
  4326);
COMMIT;

CREATE INDEX detected_slicks_sidx ON detected_slicks (geom)
  INDEXTYPE IS MDSYS.SPATIAL_INDEX_V2;

-- Converts one GeoJSON shape, repairs it if needed, then inserts or updates it.
CREATE OR REPLACE PROCEDURE save_slick (
  p_slick_id           IN NUMBER,
  p_detected_at        IN VARCHAR2,
  p_machine_confidence IN NUMBER,
  p_slick_confidence   IN NUMBER,
  p_source_url         IN VARCHAR2,
  p_geojson            IN CLOB,
  p_repaired           OUT NUMBER
) AS
  c_tolerance CONSTANT NUMBER := 0.05;  -- metres
  v_geom SDO_GEOMETRY := SDO_UTIL.FROM_GEOJSON(p_geojson, NULL, 4326);
BEGIN
  p_repaired := 0;
  IF SDO_GEOM.VALIDATE_GEOMETRY_WITH_CONTEXT(v_geom, c_tolerance) <> 'TRUE' THEN
    v_geom := SDO_UTIL.RECTIFY_GEOMETRY(v_geom, c_tolerance);
    p_repaired := 1;
    IF v_geom IS NULL OR SDO_GEOM.VALIDATE_GEOMETRY_WITH_CONTEXT(v_geom, c_tolerance) <> 'TRUE' THEN
      RAISE_APPLICATION_ERROR(-20002, 'Slick ' || p_slick_id || ' has a shape that cannot be repaired');
    END IF;
  END IF;

  MERGE INTO detected_slicks d
  USING (SELECT p_slick_id AS slick_id FROM dual) n
  ON (d.slick_id = n.slick_id)
  WHEN MATCHED THEN UPDATE SET
    d.detected_at        = TO_TIMESTAMP(p_detected_at, 'YYYY-MM-DD"T"HH24:MI:SS'),
    d.machine_confidence = p_machine_confidence,
    d.slick_confidence   = p_slick_confidence,
    d.source_url         = p_source_url,
    d.geom               = v_geom,
    d.imported_at        = SYSTIMESTAMP
  WHEN NOT MATCHED THEN INSERT
    (slick_id, detected_at, machine_confidence, slick_confidence, source_url, geom)
  VALUES
    (p_slick_id, TO_TIMESTAMP(p_detected_at, 'YYYY-MM-DD"T"HH24:MI:SS'),
     p_machine_confidence, p_slick_confidence, p_source_url, v_geom);
END;
/
SHOW ERRORS
