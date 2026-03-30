import redis, { createSubscriber } from "../lib/redis";
import { processAnomalyBatch } from "./anomaly-detector";
import { checkPatternAbsence } from "./pattern-absence";
import { checkEscalations } from "./escalation";
import { runSimulator } from "./simulator";

console.log("GridWatch Worker starting...");

// ============================
// Anomaly Detection Queue Consumer
// ============================
async function consumeAnomalyQueue() {
  while (true) {
    try {
      // BRPOP blocks until a message is available (timeout 5 seconds)
      const result = await redis.brpop("queue:anomaly_detection", 5);
      if (result) {
        const [, payload] = result;
        await processAnomalyBatch(payload);
      }
    } catch (err) {
      console.error("Anomaly queue consumer error:", err);
      await sleep(1000);
    }
  }
}

// ============================
// Pattern Absence Timer (Rule C)
// Every 30 seconds, check for sensors that haven't reported in 2+ minutes
// ============================
async function patternAbsenceLoop() {
  while (true) {
    try {
      await checkPatternAbsence();
    } catch (err) {
      console.error("Pattern absence check error:", err);
    }
    await sleep(30_000);
  }
}

// ============================
// Auto-Escalation Timer
// Every 30 seconds, check for critical alerts not acknowledged in 5+ minutes
// ============================
async function escalationLoop() {
  while (true) {
    try {
      await checkEscalations();
    } catch (err) {
      console.error("Escalation check error:", err);
    }
    await sleep(30_000);
  }
}

// ============================
// Failed Readings Retry
// Every 60 seconds, retry failed readings
// ============================
async function retryFailedReadings() {
  const { pool } = await import("../lib/db");
  while (true) {
    try {
      const failed = await pool.query(
        `SELECT id, payload FROM failed_readings
         WHERE retry_count < max_retries AND next_retry_at <= NOW()
         LIMIT 10`
      );

      for (const row of failed.rows) {
        try {
          const readings = JSON.parse(row.payload);
          // Re-enqueue for processing
          await redis.lpush("queue:anomaly_detection", JSON.stringify({
            readingIds: [],
            sensorReadings: readings,
          }));
          await pool.query(`DELETE FROM failed_readings WHERE id = $1`, [row.id]);
        } catch {
          await pool.query(
            `UPDATE failed_readings SET retry_count = retry_count + 1, next_retry_at = NOW() + INTERVAL '1 minute' WHERE id = $1`,
            [row.id]
          );
        }
      }
    } catch (err) {
      console.error("Failed readings retry error:", err);
    }
    await sleep(60_000);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Start all workers concurrently
Promise.all([
  consumeAnomalyQueue(),
  patternAbsenceLoop(),
  escalationLoop(),
  retryFailedReadings(),
  runSimulator(),
]).catch((err) => {
  console.error("Worker fatal error:", err);
  process.exit(1);
});

console.log("GridWatch Worker started: anomaly-detection, pattern-absence, escalation, retry, simulator");
