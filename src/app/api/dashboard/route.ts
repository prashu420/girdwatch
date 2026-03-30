import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { authenticate, type AuthUser } from "@/lib/auth";

/**
 * GET /api/dashboard — Zone-scoped dashboard data
 * Returns sensors with status, alert counts, zone info
 */
export async function GET(request: NextRequest) {
  const authResult = await authenticate(request);
  if (authResult instanceof Response) return authResult;
  const user = authResult as AuthUser;

  const conditions: string[] = [];
  const params: any[] = [];
  let paramIdx = 1;

  if (user.role !== "supervisor") {
    conditions.push(`s.zone_id = ANY($${paramIdx}::uuid[])`);
    params.push(user.zone_ids);
    paramIdx++;
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

  const [sensors, alertSummary, zoneSummary] = await Promise.all([
    query<any>(
      `SELECT s.id, s.name, s.zone_id, s.status, s.last_reading_at,
              z.name as zone_name,
              (SELECT COUNT(*) FROM alerts a WHERE a.sensor_id = s.id AND a.status = 'open') as open_alerts
       FROM sensors s
       JOIN zones z ON s.zone_id = z.id
       ${whereClause}
       ORDER BY
         CASE s.status
           WHEN 'critical' THEN 0
           WHEN 'silent' THEN 1
           WHEN 'warning' THEN 2
           ELSE 3
         END,
         s.name`,
      params
    ),
    query<any>(
      `SELECT
         a.severity,
         a.status,
         COUNT(*) as count
       FROM alerts a
       JOIN sensors s ON a.sensor_id = s.id
       ${whereClause}
       GROUP BY a.severity, a.status`,
      params
    ),
    query<any>(
      `SELECT
         z.id, z.name,
         COUNT(s.id) as sensor_count,
         COUNT(s.id) FILTER (WHERE s.status = 'healthy') as healthy,
         COUNT(s.id) FILTER (WHERE s.status = 'warning') as warning,
         COUNT(s.id) FILTER (WHERE s.status = 'critical') as critical,
         COUNT(s.id) FILTER (WHERE s.status = 'silent') as silent
       FROM zones z
       LEFT JOIN sensors s ON s.zone_id = z.id
       ${user.role !== "supervisor" ? `WHERE z.id = ANY($1::uuid[])` : ""}
       GROUP BY z.id, z.name`,
      user.role !== "supervisor" ? [user.zone_ids] : []
    ),
  ]);

  return NextResponse.json({
    sensors,
    alert_summary: alertSummary,
    zones: zoneSummary,
  });
}
