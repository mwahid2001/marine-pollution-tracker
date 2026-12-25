-- First spatial test: two approximate points in Kuwait and the distance between them.
-- Run as MARINE. Safe to run again: it rebuilds the demo table.
WHENEVER SQLERROR EXIT FAILURE
SET LINESIZE 120 PAGESIZE 50
COLUMN name FORMAT A20
COLUMN from_place FORMAT A20
COLUMN to_place FORMAT A20

DROP TABLE IF EXISTS demo_places PURGE;
DELETE FROM user_sdo_geom_metadata WHERE table_name = 'DEMO_PLACES';

CREATE TABLE demo_places (
  id    NUMBER PRIMARY KEY,
  name  VARCHAR2(50) NOT NULL,
  geom  SDO_GEOMETRY
);

-- 2001 = 2D point, 4326 = longitude/latitude (longitude first)
INSERT INTO demo_places VALUES (1, 'Kuwait City',
  SDO_GEOMETRY(2001, 4326, SDO_POINT_TYPE(47.98, 29.38, NULL), NULL, NULL));
INSERT INTO demo_places VALUES (2, 'Failaka Island',
  SDO_GEOMETRY(2001, 4326, SDO_POINT_TYPE(48.33, 29.44, NULL), NULL, NULL));

-- Tell Oracle the coordinate limits, the tolerance (0.05 metres) and the SRID
INSERT INTO user_sdo_geom_metadata VALUES ('DEMO_PLACES', 'GEOM',
  SDO_DIM_ARRAY(
    SDO_DIM_ELEMENT('Longitude', -180, 180, 0.05),
    SDO_DIM_ELEMENT('Latitude',   -90,  90, 0.05)),
  4326);
COMMIT;

CREATE INDEX demo_places_sidx ON demo_places (geom)
  INDEXTYPE IS MDSYS.SPATIAL_INDEX_V2;

PROMPT == Distance between the two points ==
SELECT a.name AS from_place, b.name AS to_place,
       ROUND(SDO_GEOM.SDO_DISTANCE(a.geom, b.geom, 0.05, 'unit=KM'), 2) AS km
FROM   demo_places a JOIN demo_places b ON a.id = 1 AND b.id = 2;

PROMPT == Places within 40 km of Kuwait City (uses the spatial index) ==
SELECT p.name
FROM   demo_places p
WHERE  SDO_WITHIN_DISTANCE(p.geom,
         SDO_GEOMETRY(2001, 4326, SDO_POINT_TYPE(47.98, 29.38, NULL), NULL, NULL),
         'distance=40 unit=KM') = 'TRUE'
ORDER  BY p.name;
EXIT
