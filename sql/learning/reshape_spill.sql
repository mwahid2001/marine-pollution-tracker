-- Replaces the square demo shapes of spill 1 with irregular ones that stay on the sea.
-- Same rules as before: longitude first, counterclockwise, last corner = first corner.
-- The shapes are simulated. Commits only if all three are valid.
WHENEVER SQLERROR EXIT FAILURE ROLLBACK

-- Stop after 5 seconds if another window has uncommitted changes to these rows
SELECT snapshot_id FROM spill_snapshots WHERE spill_id = 1 FOR UPDATE WAIT 5;

-- 06:00
UPDATE spill_snapshots SET geom = SDO_GEOMETRY(2003, 4326, NULL,
  SDO_ELEM_INFO_ARRAY(1, 1003, 1),
  SDO_ORDINATE_ARRAY(
    48.432,28.772, 48.441,28.770, 48.450,28.775, 48.458,28.784,
    48.461,28.794, 48.456,28.802, 48.447,28.804, 48.438,28.800,
    48.430,28.794, 48.425,28.786, 48.426,28.778, 48.432,28.772))
WHERE snapshot_id = 1 AND spill_id = 1;

-- 12:00
UPDATE spill_snapshots SET geom = SDO_GEOMETRY(2003, 4326, NULL,
  SDO_ELEM_INFO_ARRAY(1, 1003, 1),
  SDO_ORDINATE_ARRAY(
    48.420,28.748, 48.431,28.744, 48.443,28.749, 48.453,28.759,
    48.461,28.773, 48.465,28.788, 48.460,28.799, 48.449,28.804,
    48.437,28.802, 48.426,28.796, 48.414,28.791, 48.404,28.783,
    48.401,28.773, 48.405,28.762, 48.412,28.754, 48.420,28.748))
WHERE snapshot_id = 2 AND spill_id = 1;

-- 18:00
UPDATE spill_snapshots SET geom = SDO_GEOMETRY(2003, 4326, NULL,
  SDO_ELEM_INFO_ARRAY(1, 1003, 1),
  SDO_ORDINATE_ARRAY(
    48.414,28.727, 48.426,28.722, 48.440,28.726, 48.452,28.737,
    48.461,28.752, 48.468,28.770, 48.470,28.787, 48.463,28.799,
    48.450,28.806, 48.436,28.805, 48.423,28.800, 48.410,28.798,
    48.396,28.794, 48.385,28.786, 48.379,28.775, 48.381,28.764,
    48.390,28.757, 48.400,28.752, 48.406,28.743, 48.408,28.734,
    48.414,28.727))
WHERE snapshot_id = 3 AND spill_id = 1;

DECLARE
  v_bad NUMBER;
BEGIN
  SELECT COUNT(*) INTO v_bad
  FROM   spill_snapshots s
  WHERE  s.spill_id = 1
  AND    SDO_GEOM.VALIDATE_GEOMETRY_WITH_CONTEXT(s.geom, 0.05) <> 'TRUE';
  IF v_bad > 0 THEN
    RAISE_APPLICATION_ERROR(-20001, v_bad || ' invalid shape(s); nothing was changed');
  END IF;
END;
/
COMMIT;
