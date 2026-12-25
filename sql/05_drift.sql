-- Simple drift estimate for detected slicks. Run once as MARINE.
-- app/import-weather.js then loads the weather and calls build_drift.
--
-- Rule of thumb: oil moves with the sea current plus about 3% of the wind speed.
-- Simplified on purpose: the shape does not spread, break up or stop at the coast,
-- and one weather point is used for the whole slick. Not for real emergencies.
WHENEVER SQLERROR EXIT FAILURE

CREATE TABLE slick_weather (            -- Open-Meteo, CC BY 4.0
  slick_id     NUMBER    NOT NULL REFERENCES detected_slicks (slick_id) ON DELETE CASCADE,
  valid_at     TIMESTAMP NOT NULL,      -- UTC
  current_kmh  NUMBER    NOT NULL,
  current_to   NUMBER    NOT NULL,      -- degrees, direction the water flows TO
  wind_kmh     NUMBER    NOT NULL,
  wind_from    NUMBER    NOT NULL,      -- degrees, direction the wind comes FROM
  PRIMARY KEY (slick_id, valid_at)
);

CREATE TABLE slick_drift (
  slick_id    NUMBER       NOT NULL REFERENCES detected_slicks (slick_id) ON DELETE CASCADE,
  hours_after NUMBER       NOT NULL,
  moved_km    NUMBER       NOT NULL,    -- straight line from where it was seen
  geom        SDO_GEOMETRY NOT NULL,
  PRIMARY KEY (slick_id, hours_after)
);

INSERT INTO user_sdo_geom_metadata (table_name, column_name, diminfo, srid)
VALUES ('SLICK_DRIFT', 'GEOM',
  SDO_DIM_ARRAY(
    SDO_DIM_ELEMENT('Longitude', -180, 180, 0.05),
    SDO_DIM_ELEMENT('Latitude',   -90,  90, 0.05)),
  4326);
COMMIT;

CREATE INDEX slick_drift_sidx ON slick_drift (geom)
  INDEXTYPE IS MDSYS.SPATIAL_INDEX_V2;

CREATE OR REPLACE PROCEDURE build_drift (p_slick_id IN NUMBER) AS
  c_wind_share CONSTANT NUMBER := 0.03;
  c_to_radians CONSTANT NUMBER := ACOS(-1) / 180;
  v_metres SDO_GEOMETRY;       -- the slick in UTM zone 39N, where units are metres
  v_east   NUMBER := 0;        -- total movement so far, in km
  v_north  NUMBER := 0;
  v_hour   PLS_INTEGER := 0;
BEGIN
  SELECT SDO_CS.TRANSFORM(d.geom, 32639) INTO v_metres
  FROM   detected_slicks d
  WHERE  d.slick_id = p_slick_id;

  DELETE FROM slick_drift WHERE slick_id = p_slick_id;

  FOR w IN (SELECT * FROM slick_weather
            WHERE  slick_id = p_slick_id
            ORDER  BY valid_at
            FETCH  FIRST 24 ROWS ONLY)
  LOOP
    v_hour  := v_hour + 1;
    -- One hour at x km/h is x km. Wind pushes AWAY from where it comes from, hence the minus.
    v_east  := v_east  + w.current_kmh * SIN(w.current_to * c_to_radians)
                       - c_wind_share * w.wind_kmh * SIN(w.wind_from * c_to_radians);
    v_north := v_north + w.current_kmh * COS(w.current_to * c_to_radians)
                       - c_wind_share * w.wind_kmh * COS(w.wind_from * c_to_radians);

    IF MOD(v_hour, 3) = 0 THEN
      INSERT INTO slick_drift (slick_id, hours_after, moved_km, geom)
      VALUES (p_slick_id, v_hour, SQRT(v_east * v_east + v_north * v_north),
              SDO_CS.TRANSFORM(
                SDO_UTIL.AFFINETRANSFORMS(
                  geometry    => v_metres,
                  translation => 'TRUE',
                  tx          => v_east  * 1000,
                  ty          => v_north * 1000,
                  tz          => 0),
                4326));
    END IF;
  END LOOP;

  IF v_hour < 24 THEN
    RAISE_APPLICATION_ERROR(-20003, 'Slick ' || p_slick_id || ' has only ' || v_hour || ' of 24 weather hours');
  END IF;
END;
/
SHOW ERRORS
