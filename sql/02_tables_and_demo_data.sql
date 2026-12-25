-- Core tables, spatial metadata, demo data and spatial indexes. Run once as MARINE.
-- The plants are real places with approximate positions. The spill and coral zone are simulated.
WHENEVER SQLERROR EXIT FAILURE

CREATE TABLE facilities (
  facility_id   NUMBER PRIMARY KEY,
  facility_name VARCHAR2(100) NOT NULL,
  facility_type VARCHAR2(50)  NOT NULL,
  importance    NUMBER(1)     NOT NULL CHECK (importance BETWEEN 1 AND 5),
  geom          SDO_GEOMETRY  NOT NULL
);

CREATE TABLE protected_areas (
  area_id    NUMBER PRIMARY KEY,
  area_name  VARCHAR2(100) NOT NULL,
  importance NUMBER(1)     NOT NULL CHECK (importance BETWEEN 1 AND 5),
  geom       SDO_GEOMETRY  NOT NULL
);

CREATE TABLE spills (
  spill_id   NUMBER PRIMARY KEY,
  spill_name VARCHAR2(100) NOT NULL,
  source     VARCHAR2(50)  NOT NULL
);

CREATE TABLE spill_snapshots (
  snapshot_id NUMBER PRIMARY KEY,
  spill_id    NUMBER       NOT NULL REFERENCES spills (spill_id),
  observed_at TIMESTAMP    NOT NULL,
  geom        SDO_GEOMETRY NOT NULL
);

-- The metadata must exist before the indexes, and its SRID must match the data
BEGIN
  FOR t IN (SELECT column_value AS name
            FROM   TABLE(sys.odcivarchar2list('FACILITIES', 'PROTECTED_AREAS', 'SPILL_SNAPSHOTS')))
  LOOP
    INSERT INTO user_sdo_geom_metadata (table_name, column_name, diminfo, srid)
    VALUES (t.name, 'GEOM',
      SDO_DIM_ARRAY(
        SDO_DIM_ELEMENT('Longitude', -180, 180, 0.05),
        SDO_DIM_ELEMENT('Latitude',   -90,  90, 0.05)),
      4326);
  END LOOP;
END;
/

INSERT INTO facilities VALUES (1, 'Az-Zour South', 'DESALINATION', 5,
  SDO_GEOMETRY(2001, 4326, SDO_POINT_TYPE(48.37, 28.71, NULL), NULL, NULL));
INSERT INTO facilities VALUES (3, 'Doha West', 'DESALINATION', 5,
  SDO_GEOMETRY(2001, 4326, SDO_POINT_TYPE(47.80, 29.37, NULL), NULL, NULL));

INSERT INTO protected_areas VALUES (1, 'Demo coral zone', 4,
  SDO_GEOMETRY(2003, 4326, NULL, SDO_ELEM_INFO_ARRAY(1, 1003, 1),
    SDO_ORDINATE_ARRAY(48.36,28.75, 48.41,28.75, 48.41,28.83, 48.36,28.83, 48.36,28.75)));

INSERT INTO spills VALUES (1, 'Demo spill A', 'SIMULATED');

INSERT INTO spill_snapshots VALUES (1, 1, TIMESTAMP '2026-01-10 06:00:00',
  SDO_GEOMETRY(2003, 4326, NULL, SDO_ELEM_INFO_ARRAY(1, 1003, 1),
    SDO_ORDINATE_ARRAY(
    48.432,28.772, 48.441,28.770, 48.450,28.775, 48.458,28.784,
    48.461,28.794, 48.456,28.802, 48.447,28.804, 48.438,28.800,
    48.430,28.794, 48.425,28.786, 48.426,28.778, 48.432,28.772)));

INSERT INTO spill_snapshots VALUES (2, 1, TIMESTAMP '2026-01-10 12:00:00',
  SDO_GEOMETRY(2003, 4326, NULL, SDO_ELEM_INFO_ARRAY(1, 1003, 1),
    SDO_ORDINATE_ARRAY(
    48.420,28.748, 48.431,28.744, 48.443,28.749, 48.453,28.759,
    48.461,28.773, 48.465,28.788, 48.460,28.799, 48.449,28.804,
    48.437,28.802, 48.426,28.796, 48.414,28.791, 48.404,28.783,
    48.401,28.773, 48.405,28.762, 48.412,28.754, 48.420,28.748)));

INSERT INTO spill_snapshots VALUES (3, 1, TIMESTAMP '2026-01-10 18:00:00',
  SDO_GEOMETRY(2003, 4326, NULL, SDO_ELEM_INFO_ARRAY(1, 1003, 1),
    SDO_ORDINATE_ARRAY(
    48.414,28.727, 48.426,28.722, 48.440,28.726, 48.452,28.737,
    48.461,28.752, 48.468,28.770, 48.470,28.787, 48.463,28.799,
    48.450,28.806, 48.436,28.805, 48.423,28.800, 48.410,28.798,
    48.396,28.794, 48.385,28.786, 48.379,28.775, 48.381,28.764,
    48.390,28.757, 48.400,28.752, 48.406,28.743, 48.408,28.734,
    48.414,28.727)));

COMMIT;

CREATE INDEX facilities_sidx      ON facilities (geom)      INDEXTYPE IS MDSYS.SPATIAL_INDEX_V2;
CREATE INDEX protected_areas_sidx ON protected_areas (geom) INDEXTYPE IS MDSYS.SPATIAL_INDEX_V2;
CREATE INDEX spill_snapshots_sidx ON spill_snapshots (geom) INDEXTYPE IS MDSYS.SPATIAL_INDEX_V2;
