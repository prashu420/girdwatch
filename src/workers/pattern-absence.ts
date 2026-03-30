import { query, queryOne, pool } from "../lib/db";
import { emitSensorUpdate, emitNewAlert } from "../lib/events";

/**
 * Rule C — Pattern Absence Detection
 * Runs independently on a timer (every 30 seconds).
 * Detects sensors that have not reported any reading in more than 2 minutes.
 */
export async function checkPatternAbsence() {
  // Find sensors whose last_reading_at is older than 2 minutes
  // and are not already in 'silent' status
  const silentSensors = await query<any>(
    `SELECT s.id as sensor_id, s.zone_id, s.status, s.last_reading_at,
            sr.id as rule_id, sr.severity
     FROM sensors s
     JOIN sensor_rules sr ON s.id = sr.sensor_id AND sr.rule_type = 'pattern_absence' AND sr.enabled = TRUE
     WHERE s.last_reading_at < NOW() - INTERVAL '2 minutes'
       AND s.status != 'silent'`
  );

  for (const sensor of silentSensors) {
    // Check if suppressed
    const suppression = await queryOne<any>(
      `SELECT id FROM alert_suppressions
       WHERE sensor_id = $1 AND start_time <= NOW() AND end_time >= NOW()
       LIMIT 1`,
      [sensor.sensor_id]
    );
    const isSuppressed = !!suppression;

    // Create anomaly
    const anomaly = await queryOne<any>(
      `INSERT INTO anomalies (sensor_id, rule_id, rule_type, details, suppressed)
       VALUES ($1, $2, 'pattern_absence', $3, $4)
       RETURNING id`,
      [
        sensor.sensor_id,
        sensor.rule_id,
        JSON.stringify({
          last_reading_at: sensor.last_reading_at,
          silence_duration_seconds: Math.round((Date.now() - new Date(sensor.last_reading_at).getTime()) / 1000),
        }),
        isSuppressed,
      ]
    );

    // Create alert if not suppressed
    if (!isSuppressed) {
      const alert = await queryOne<any>(
        `INSERT INTO alerts (anomaly_id, sensor_id, zone_id, severity, status, suppressed)
         VALUES ($1, $2, $3, $4, 'open', FALSE)
         RETURNING id`,
        [anomaly.id, sensor.sensor_id, sensor.zone_id, sensor.severity]
      );

      await pool.query(
        `INSERT INTO alert_audit_log (alert_id, from_status, to_status) VALUES ($1, NULL, 'open')`,
        [alert.id]
      );

      emitNewAlert(sensor.zone_id, {
        alertId: alert.id,
        sensorId: sensor.sensor_id,
        severity: sensor.severity,
        ruleType: "pattern_absence",
      });
    }

    // Update sensor status to silent
    await pool.query(`UPDATE sensors SET status = 'silent' WHERE id = $1`, [sensor.sensor_id]);
    emitSensorUpdate(sensor.zone_id, {
      sensorId: sensor.sensor_id,
      status: "silent",
      previousStatus: sensor.status,
    });
  }
}
