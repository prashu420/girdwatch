import { pool, query } from "../lib/db";
import redis from "../lib/redis";

/**
 * Data Simulator — generates realistic sensor readings continuously.
 * Runs every 5 seconds, picks a batch of sensors, sends readings.
 * Some readings intentionally trigger anomalies for demo purposes.
 */
export async function runSimulator() {
  console.log("Simulator: waiting 10s for migration/seed to complete...");
  await sleep(10_000);

  while (true) {
    try {
      // Get all sensor IDs
      const sensors = await query<any>(`SELECT id, zone_id FROM sensors ORDER BY random() LIMIT 200`);

      if (sensors.length === 0) {
        await sleep(5000);
        continue;
      }

      const sensorIds: string[] = [];
      const timestamps: string[] = [];
      const voltages: number[] = [];
      const currents: number[] = [];
      const temperatures: number[] = [];
      const statusCodes: string[] = [];

      const now = new Date();

      for (const sensor of sensors) {
        const isAnomaly = Math.random() < 0.03; // 3% anomaly rate

        sensorIds.push(sensor.id);
        timestamps.push(now.toISOString());

        if (isAnomaly && Math.random() > 0.5) {
          // Voltage anomaly — out of range
          voltages.push(Math.random() > 0.5 ? 260 + Math.random() * 20 : 190 - Math.random() * 20);
        } else {
          voltages.push(225 + Math.random() * 10);
        }

        currents.push(8 + Math.random() * 8);

        if (isAnomaly && Math.random() > 0.5) {
          // Temperature anomaly
          temperatures.push(95 + Math.random() * 15);
        } else {
          temperatures.push(40 + Math.random() * 25);
        }

        statusCodes.push(isAnomaly ? "ANOMALY" : "OK");
      }

      // Bulk insert readings
      const insertResult = await pool.query(
        `INSERT INTO sensor_readings (sensor_id, timestamp, voltage, current, temperature, status_code)
         SELECT * FROM unnest(
           $1::uuid[], $2::timestamptz[], $3::double precision[],
           $4::double precision[], $5::double precision[], $6::varchar[]
         )
         RETURNING id, sensor_id`,
        [sensorIds, timestamps, voltages, currents, temperatures, statusCodes]
      );

      // Update last_reading_at
      const uniqueIds = [...new Set(sensorIds)];
      await pool.query(
        `UPDATE sensors SET last_reading_at = NOW(), status = CASE WHEN status = 'silent' THEN 'healthy' ELSE status END
         WHERE id = ANY($1::uuid[])`,
        [uniqueIds]
      );

      // Push to anomaly detection queue
      const batchPayload = JSON.stringify({
        readingIds: insertResult.rows.map((r: any) => r.id),
        sensorReadings: insertResult.rows.map((r: any, i: number) => ({
          id: r.id,
          sensor_id: r.sensor_id,
          voltage: voltages[i],
          current: currents[i],
          temperature: temperatures[i],
          timestamp: timestamps[i],
        })),
      });
      await redis.lpush("queue:anomaly_detection", batchPayload);

    } catch (err) {
      console.error("Simulator error:", err);
    }

    await sleep(5000); // Every 5 seconds
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
