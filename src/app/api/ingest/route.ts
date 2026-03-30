import { NextRequest, NextResponse } from "next/server";
import { pool } from "@/lib/db";
import redis from "@/lib/redis";
import { authenticate, type AuthUser } from "@/lib/auth";

interface SensorReading {
  sensor_id: string;
  timestamp: string;
  voltage: number;
  current: number;
  temperature: number;
  status_code: string;
}

/**
 * POST /api/ingest
 * Accepts up to 1000 sensor readings per request.
 * Durably stores all readings before responding (<200ms target).
 * Pushes batch ID to Redis queue for async anomaly detection.
 */
export async function POST(request: NextRequest) {
  const startTime = Date.now();

  // Authentication — zone isolation enforced at data layer
  const authResult = await authenticate(request);
  if (authResult instanceof Response) return authResult;
  const user = authResult as AuthUser;

  let readings: SensorReading[];
  try {
    const body = await request.json();
    readings = body.readings;
    if (!Array.isArray(readings) || readings.length === 0) {
      return NextResponse.json({ error: "readings must be a non-empty array" }, { status: 400 });
    }
    if (readings.length > 1000) {
      return NextResponse.json({ error: "Maximum 1000 readings per batch" }, { status: 400 });
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Bulk insert using unnest for performance (single query for entire batch)
    const sensorIds: string[] = [];
    const timestamps: string[] = [];
    const voltages: number[] = [];
    const currents: number[] = [];
    const temperatures: number[] = [];
    const statusCodes: string[] = [];

    for (const r of readings) {
      if (!r.sensor_id || !r.timestamp || r.voltage == null || r.current == null || r.temperature == null || !r.status_code) {
        await client.query("ROLLBACK");
        return NextResponse.json(
          { error: "Each reading requires: sensor_id, timestamp, voltage, current, temperature, status_code" },
          { status: 400 }
        );
      }
      sensorIds.push(r.sensor_id);
      timestamps.push(r.timestamp);
      voltages.push(r.voltage);
      currents.push(r.current);
      temperatures.push(r.temperature);
      statusCodes.push(r.status_code);
    }

    // Zone isolation: verify all sensors belong to user's zones (supervisors bypass)
    if (user.role !== "supervisor") {
      const uniqueSensors = [...new Set(sensorIds)];
      const check = await client.query(
        `SELECT id FROM sensors WHERE id = ANY($1::uuid[]) AND zone_id = ANY($2::uuid[])`,
        [uniqueSensors, user.zone_ids]
      );
      if (check.rows.length !== uniqueSensors.length) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Access denied: sensors outside your assigned zone" }, { status: 403 });
      }
    }

    // Single bulk insert — much faster than individual inserts
    const insertResult = await client.query(
      `INSERT INTO sensor_readings (sensor_id, timestamp, voltage, current, temperature, status_code)
       SELECT * FROM unnest(
         $1::uuid[], $2::timestamptz[], $3::double precision[],
         $4::double precision[], $5::double precision[], $6::varchar[]
       )
       RETURNING id, sensor_id`,
      [sensorIds, timestamps, voltages, currents, temperatures, statusCodes]
    );

    // Update last_reading_at and reset silent sensors back to healthy
    const uniqueSensorIds = [...new Set(sensorIds)];
    await client.query(
      `UPDATE sensors SET
         last_reading_at = NOW(),
         status = CASE WHEN status = 'silent' THEN 'healthy' ELSE status END
       WHERE id = ANY($1::uuid[])`,
      [uniqueSensorIds]
    );

    await client.query("COMMIT");

    // Push reading IDs to Redis queue for async anomaly detection
    const readingIds = insertResult.rows.map((r: any) => r.id);
    const batchPayload = JSON.stringify({
      readingIds,
      sensorReadings: insertResult.rows.map((r: any, i: number) => ({
        id: r.id,
        sensor_id: r.sensor_id,
        voltage: voltages[i],
        current: currents[i],
        temperature: temperatures[i],
        timestamp: timestamps[i],
      })),
    });

    redis.lpush("queue:anomaly_detection", batchPayload).catch((err) => {
      console.error("Failed to enqueue anomaly detection:", err);
    });

    const elapsed = Date.now() - startTime;
    return NextResponse.json({
      accepted: readings.length,
      reading_ids: readingIds,
      processing_time_ms: elapsed,
    });
  } catch (err: any) {
    await client.query("ROLLBACK").catch(() => {});

    // Store failed batch for recovery
    try {
      await pool.query(
        `INSERT INTO failed_readings (payload, error_message) VALUES ($1, $2)`,
        [JSON.stringify(readings), err.message]
      );
    } catch (storeErr) {
      console.error("Failed to store failed readings:", storeErr);
    }

    console.error("Ingest error:", err);
    return NextResponse.json({ error: "Ingestion failed", detail: err.message }, { status: 500 });
  } finally {
    client.release();
  }
}
