import { NextRequest, NextResponse } from "next/server";
import { query, queryOne } from "@/lib/db";
import { authenticate, type AuthUser } from "@/lib/auth";

/**
 * GET /api/sensors/:id/history
 * Returns readings for a sensor within a time window, with anomaly and alert flags.
 * Query params: from, to, page, limit
 * Performance target: <300ms on 30 days of data
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id: sensorId } = await params;
  const authResult = await authenticate(request);
  if (authResult instanceof Response) return authResult;
  const user = authResult as AuthUser;

  const { searchParams } = new URL(request.url);
  const from = searchParams.get("from");
  const to = searchParams.get("to");
  const page = Math.max(1, parseInt(searchParams.get("page") || "1"));
  const limit = Math.min(500, Math.max(1, parseInt(searchParams.get("limit") || "100")));
  const offset = (page - 1) * limit;

  if (!from || !to) {
    return NextResponse.json({ error: "from and to query params required" }, { status: 400 });
  }

  // Verify sensor exists and zone access
  const sensor = await queryOne<any>(`SELECT id, zone_id, name FROM sensors WHERE id = $1`, [sensorId]);
  if (!sensor) {
    return NextResponse.json({ error: "Sensor not found" }, { status: 404 });
  }

  if (user.role !== "supervisor" && !user.zone_ids.includes(sensor.zone_id)) {
    return NextResponse.json({ error: "Access denied" }, { status: 403 });
  }

  // Single query using LEFT JOINs to get readings + anomalies + alerts
  // Uses the idx_readings_sensor_ts index for performance
  const [readings, countResult] = await Promise.all([
    query<any>(
      `SELECT
        r.id as reading_id,
        r.timestamp,
        r.voltage,
        r.current,
        r.temperature,
        r.status_code,
        COALESCE(
          json_agg(
            json_build_object(
              'anomaly_id', an.id,
              'rule_type', an.rule_type,
              'metric', an.metric,
              'details', an.details,
              'alert_id', al.id,
              'alert_status', al.status,
              'alert_severity', al.severity
            )
          ) FILTER (WHERE an.id IS NOT NULL),
          '[]'::json
        ) as anomalies
      FROM sensor_readings r
      LEFT JOIN anomalies an ON an.reading_id = r.id
      LEFT JOIN alerts al ON al.anomaly_id = an.id
      WHERE r.sensor_id = $1
        AND r.timestamp >= $2
        AND r.timestamp <= $3
      GROUP BY r.id, r.timestamp, r.voltage, r.current, r.temperature, r.status_code
      ORDER BY r.timestamp DESC
      LIMIT $4 OFFSET $5`,
      [sensorId, from, to, limit, offset]
    ),
    query<any>(
      `SELECT COUNT(*) as total FROM sensor_readings
       WHERE sensor_id = $1 AND timestamp >= $2 AND timestamp <= $3`,
      [sensorId, from, to]
    ),
  ]);

  const total = parseInt(countResult[0].total);

  return NextResponse.json({
    sensor: { id: sensor.id, name: sensor.name },
    readings: readings.map((r: any) => ({
      ...r,
      has_anomalies: r.anomalies.length > 0,
    })),
    pagination: {
      page,
      limit,
      total,
      total_pages: Math.ceil(total / limit),
    },
  });
}
