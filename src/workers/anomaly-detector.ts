import { pool, query, queryOne, withTransaction } from "../lib/db";
import redis from "../lib/redis";
import { emitSensorUpdate, emitNewAlert } from "../lib/events";

interface ReadingData {
  id: string;
  sensor_id: string;
  voltage: number;
  current: number;
  temperature: number;
  timestamp: string;
}

/**
 * Process a batch of readings from the Redis queue.
 * Runs Rule A (threshold) and Rule B (rate-of-change) on each reading.
 */
export async function processAnomalyBatch(batchPayload: string) {
  const batch = JSON.parse(batchPayload);
  const readings: ReadingData[] = batch.sensorReadings;

  for (const reading of readings) {
    await detectAnomalies(reading);
  }
}

async function detectAnomalies(reading: ReadingData) {
  // Fetch rules for this sensor
  const rules = await query<any>(
    `SELECT * FROM sensor_rules WHERE sensor_id = $1 AND enabled = TRUE AND rule_type IN ('threshold', 'rate_of_change')`,
    [reading.sensor_id]
  );

  // Check if sensor is currently suppressed
  const suppression = await queryOne<any>(
    `SELECT id FROM alert_suppressions
     WHERE sensor_id = $1 AND start_time <= NOW() AND end_time >= NOW()
     LIMIT 1`,
    [reading.sensor_id]
  );
  const isSuppressed = !!suppression;

  // Get sensor's zone_id
  const sensor = await queryOne<any>(`SELECT zone_id, status FROM sensors WHERE id = $1`, [reading.sensor_id]);
  if (!sensor) return;

  let worstSeverity: string | null = null;

  for (const rule of rules) {
    let triggered = false;
    let actualValue: number | null = null;
    let thresholdValue: number | null = null;
    let details: any = {};

    if (rule.rule_type === "threshold") {
      // Rule A: Threshold Breach
      const value = getMetricValue(reading, rule.metric);
      if (value === null) continue;

      actualValue = value;
      if (rule.min_value !== null && value < rule.min_value) {
        triggered = true;
        thresholdValue = rule.min_value;
        details = { breach: "below_min", metric: rule.metric, value, min: rule.min_value };
      } else if (rule.max_value !== null && value > rule.max_value) {
        triggered = true;
        thresholdValue = rule.max_value;
        details = { breach: "above_max", metric: rule.metric, value, max: rule.max_value };
      }
    } else if (rule.rule_type === "rate_of_change") {
      // Rule B: Rate-of-Change Spike
      const value = getMetricValue(reading, rule.metric);
      if (value === null) continue;

      // Get average of previous 3 readings for this sensor
      const prevReadings = await query<any>(
        `SELECT voltage, current, temperature FROM sensor_readings
         WHERE sensor_id = $1 AND id != $2
         ORDER BY timestamp DESC LIMIT 3`,
        [reading.sensor_id, reading.id]
      );

      if (prevReadings.length >= 1) {
        const avgValue = prevReadings.reduce((sum: number, r: any) => sum + getMetricValue(r, rule.metric)!, 0) / prevReadings.length;
        if (avgValue !== 0) {
          const changePercent = Math.abs((value - avgValue) / avgValue) * 100;
          if (changePercent > rule.change_threshold_pct) {
            triggered = true;
            actualValue = value;
            thresholdValue = rule.change_threshold_pct;
            details = { metric: rule.metric, value, avgPrevious: avgValue, changePct: changePercent, threshold: rule.change_threshold_pct };
          }
        }
      }
    }

    if (triggered) {
      // Track worst severity for sensor status update
      if (rule.severity === "critical") worstSeverity = "critical";
      else if (!worstSeverity) worstSeverity = "warning";

      // Create anomaly record
      const anomaly = await queryOne<any>(
        `INSERT INTO anomalies (sensor_id, reading_id, rule_id, rule_type, metric, actual_value, threshold_value, details, suppressed)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [reading.sensor_id, reading.id, rule.id, rule.rule_type, rule.metric, actualValue, thresholdValue, JSON.stringify(details), isSuppressed]
      );

      // Create alert (even if suppressed — marked as suppressed)
      if (!isSuppressed) {
        const alert = await queryOne<any>(
          `INSERT INTO alerts (anomaly_id, sensor_id, zone_id, severity, status, suppressed)
           VALUES ($1, $2, $3, $4, 'open', $5)
           RETURNING id`,
          [anomaly.id, reading.sensor_id, sensor.zone_id, rule.severity, isSuppressed]
        );

        // Write initial audit log entry
        await pool.query(
          `INSERT INTO alert_audit_log (alert_id, from_status, to_status) VALUES ($1, NULL, 'open')`,
          [alert.id]
        );

        // Emit real-time event
        emitNewAlert(sensor.zone_id, {
          alertId: alert.id,
          sensorId: reading.sensor_id,
          severity: rule.severity,
          ruleType: rule.rule_type,
        });
      }
    }
  }

  // Update sensor status based on worst anomaly
  if (worstSeverity) {
    const newStatus = worstSeverity === "critical" ? "critical" : "warning";
    if (sensor.status !== newStatus) {
      await pool.query(`UPDATE sensors SET status = $1 WHERE id = $2`, [newStatus, reading.sensor_id]);
      emitSensorUpdate(sensor.zone_id, {
        sensorId: reading.sensor_id,
        status: newStatus,
        previousStatus: sensor.status,
      });
    }
  } else if (sensor.status !== "healthy" && sensor.status !== "silent") {
    // No anomalies on this reading — check if there are still open alerts
    const openAlerts = await queryOne<any>(
      `SELECT COUNT(*) as cnt FROM alerts WHERE sensor_id = $1 AND status = 'open' AND suppressed = FALSE`,
      [reading.sensor_id]
    );
    if (parseInt(openAlerts.cnt) === 0) {
      await pool.query(`UPDATE sensors SET status = 'healthy' WHERE id = $1`, [reading.sensor_id]);
      emitSensorUpdate(sensor.zone_id, {
        sensorId: reading.sensor_id,
        status: "healthy",
        previousStatus: sensor.status,
      });
    }
  }
}

function getMetricValue(reading: any, metric: string): number | null {
  switch (metric) {
    case "voltage": return reading.voltage;
    case "current": return reading.current;
    case "temperature": return reading.temperature;
    default: return null;
  }
}
