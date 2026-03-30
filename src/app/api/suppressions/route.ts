import { NextRequest, NextResponse } from "next/server";
import { query, queryOne } from "@/lib/db";
import { authenticate, type AuthUser } from "@/lib/auth";

/**
 * POST /api/suppressions — Create alert suppression for a sensor
 * Body: { sensor_id, start_time, end_time, reason? }
 *
 * Design decision: If an alert is already open for this sensor when a suppression
 * is created, the existing alert remains open and can still be managed normally.
 * The suppression only affects NEW anomalies detected during the window.
 * This is documented in the README.
 */
export async function POST(request: NextRequest) {
  const authResult = await authenticate(request);
  if (authResult instanceof Response) return authResult;
  const user = authResult as AuthUser;

  const { sensor_id, start_time, end_time, reason } = await request.json();

  if (!sensor_id || !start_time || !end_time) {
    return NextResponse.json(
      { error: "sensor_id, start_time, and end_time are required" },
      { status: 400 }
    );
  }

  if (new Date(end_time) <= new Date(start_time)) {
    return NextResponse.json({ error: "end_time must be after start_time" }, { status: 400 });
  }

  // Verify sensor exists and user has zone access
  const sensor = await queryOne<any>(`SELECT id, zone_id FROM sensors WHERE id = $1`, [sensor_id]);
  if (!sensor) {
    return NextResponse.json({ error: "Sensor not found" }, { status: 404 });
  }

  if (user.role !== "supervisor" && !user.zone_ids.includes(sensor.zone_id)) {
    return NextResponse.json({ error: "Access denied" }, { status: 403 });
  }

  const suppression = await queryOne<any>(
    `INSERT INTO alert_suppressions (sensor_id, start_time, end_time, reason, created_by)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [sensor_id, start_time, end_time, reason || null, user.id]
  );

  return NextResponse.json(suppression, { status: 201 });
}

/**
 * GET /api/suppressions — List suppressions (zone-scoped)
 */
export async function GET(request: NextRequest) {
  const authResult = await authenticate(request);
  if (authResult instanceof Response) return authResult;
  const user = authResult as AuthUser;

  const { searchParams } = new URL(request.url);
  const sensorId = searchParams.get("sensor_id");
  const active = searchParams.get("active");

  const conditions: string[] = [];
  const params: any[] = [];
  let paramIdx = 1;

  // Zone isolation
  if (user.role !== "supervisor") {
    conditions.push(`s.zone_id = ANY($${paramIdx}::uuid[])`);
    params.push(user.zone_ids);
    paramIdx++;
  }

  if (sensorId) {
    conditions.push(`sup.sensor_id = $${paramIdx}`);
    params.push(sensorId);
    paramIdx++;
  }

  if (active === "true") {
    conditions.push(`sup.start_time <= NOW() AND sup.end_time >= NOW()`);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const suppressions = await query<any>(
    `SELECT sup.*, s.name as sensor_name
     FROM alert_suppressions sup
     JOIN sensors s ON sup.sensor_id = s.id
     ${whereClause}
     ORDER BY sup.created_at DESC`,
    params
  );

  return NextResponse.json({ suppressions });
}
