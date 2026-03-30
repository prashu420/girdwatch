import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticate, type AuthUser } from "@/lib/auth";

/**
 * GET /api/alerts
 * Paginated, filtered, zone-scoped alert list.
 * Query params: status, severity, sensor_id, page, limit
 */
export async function GET(request: NextRequest) {
  const authResult = await authenticate(request);
  if (authResult instanceof Response) return authResult;
  const user = authResult as AuthUser;

  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status");
  const severity = searchParams.get("severity");
  const sensorId = searchParams.get("sensor_id");
  const page = Math.max(1, parseInt(searchParams.get("page") || "1"));
  const limit = Math.min(100, Math.max(1, parseInt(searchParams.get("limit") || "50")));
  const offset = (page - 1) * limit;

  const conditions: string[] = [];
  const params: any[] = [];
  let paramIdx = 1;

  // Zone isolation
  if (user.role !== "supervisor") {
    conditions.push(`a.zone_id = ANY($${paramIdx}::uuid[])`);
    params.push(user.zone_ids);
    paramIdx++;
  }

  if (status) {
    conditions.push(`a.status = $${paramIdx}`);
    params.push(status);
    paramIdx++;
  }

  if (severity) {
    conditions.push(`a.severity = $${paramIdx}`);
    params.push(severity);
    paramIdx++;
  }

  if (sensorId) {
    conditions.push(`a.sensor_id = $${paramIdx}`);
    params.push(sensorId);
    paramIdx++;
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const [alerts, countResult] = await Promise.all([
    query<any>(
      `SELECT a.id, a.anomaly_id, a.sensor_id, a.zone_id, a.severity, a.status,
              a.assigned_to, a.suppressed, a.escalated, a.created_at, a.updated_at,
              s.name as sensor_name, z.name as zone_name,
              an.rule_type, an.details as anomaly_details
       FROM alerts a
       JOIN sensors s ON a.sensor_id = s.id
       JOIN zones z ON a.zone_id = z.id
       JOIN anomalies an ON a.anomaly_id = an.id
       ${whereClause}
       ORDER BY a.created_at DESC
       LIMIT $${paramIdx} OFFSET $${paramIdx + 1}`,
      [...params, limit, offset]
    ),
    query<any>(
      `SELECT COUNT(*) as total FROM alerts a ${whereClause}`,
      params
    ),
  ]);

  const total = parseInt(countResult[0].total);

  return NextResponse.json({
    alerts,
    pagination: {
      page,
      limit,
      total,
      total_pages: Math.ceil(total / limit),
    },
  });
}
