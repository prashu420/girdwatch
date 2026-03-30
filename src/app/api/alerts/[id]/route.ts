import { NextRequest, NextResponse } from "next/server";
import { queryOne, pool } from "@/lib/db";
import { authenticate, type AuthUser } from "@/lib/auth";
import { emitAlertUpdate } from "@/lib/events";

const VALID_TRANSITIONS: Record<string, string[]> = {
  open: ["acknowledged", "resolved"],
  acknowledged: ["resolved"],
};

/**
 * GET /api/alerts/:id — Get alert details with audit trail
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const authResult = await authenticate(request);
  if (authResult instanceof Response) return authResult;
  const user = authResult as AuthUser;

  const alert = await queryOne<any>(
    `SELECT a.*, s.name as sensor_name, z.name as zone_name,
            an.rule_type, an.details as anomaly_details
     FROM alerts a
     JOIN sensors s ON a.sensor_id = s.id
     JOIN zones z ON a.zone_id = z.id
     JOIN anomalies an ON a.anomaly_id = an.id
     WHERE a.id = $1`,
    [id]
  );

  if (!alert) {
    return NextResponse.json({ error: "Alert not found" }, { status: 404 });
  }

  // Zone isolation check
  if (user.role !== "supervisor" && !user.zone_ids.includes(alert.zone_id)) {
    return NextResponse.json({ error: "Access denied" }, { status: 403 });
  }

  // Get audit trail
  const auditLog = await pool.query(
    `SELECT al.*, o.name as changed_by_name
     FROM alert_audit_log al
     LEFT JOIN operators o ON al.changed_by = o.id
     WHERE al.alert_id = $1
     ORDER BY al.changed_at ASC`,
    [id]
  );

  return NextResponse.json({
    ...alert,
    audit_log: auditLog.rows,
  });
}

/**
 * PATCH /api/alerts/:id — Transition alert status
 * Body: { status: "acknowledged" | "resolved" }
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const authResult = await authenticate(request);
  if (authResult instanceof Response) return authResult;
  const user = authResult as AuthUser;

  const { status: newStatus } = await request.json();
  if (!newStatus || !["acknowledged", "resolved"].includes(newStatus)) {
    return NextResponse.json({ error: "Invalid status. Must be 'acknowledged' or 'resolved'" }, { status: 400 });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const alert = await client.query(
      `SELECT * FROM alerts WHERE id = $1 FOR UPDATE`,
      [id]
    );

    if (alert.rows.length === 0) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Alert not found" }, { status: 404 });
    }

    const currentAlert = alert.rows[0];

    // Zone isolation check
    if (user.role !== "supervisor" && !user.zone_ids.includes(currentAlert.zone_id)) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }

    // Validate transition
    const validTransitions = VALID_TRANSITIONS[currentAlert.status] || [];
    if (!validTransitions.includes(newStatus)) {
      await client.query("ROLLBACK");
      return NextResponse.json(
        { error: `Invalid transition: ${currentAlert.status} → ${newStatus}` },
        { status: 400 }
      );
    }

    // Update alert status
    await client.query(
      `UPDATE alerts SET status = $1, updated_at = NOW() WHERE id = $2`,
      [newStatus, id]
    );

    // Write audit log
    await client.query(
      `INSERT INTO alert_audit_log (alert_id, changed_by, from_status, to_status)
       VALUES ($1, $2, $3, $4)`,
      [id, user.id, currentAlert.status, newStatus]
    );

    await client.query("COMMIT");

    // Emit real-time event
    emitAlertUpdate(currentAlert.zone_id, {
      alertId: id,
      status: newStatus,
      previousStatus: currentAlert.status,
    });

    // If acknowledging a critical alert, this cancels escalation (it won't fire since status != 'open')
    return NextResponse.json({
      id,
      previous_status: currentAlert.status,
      status: newStatus,
      message: `Alert transitioned: ${currentAlert.status} → ${newStatus}`,
    });
  } catch (err: any) {
    await client.query("ROLLBACK").catch(() => {});
    return NextResponse.json({ error: "Failed to update alert" }, { status: 500 });
  } finally {
    client.release();
  }
}
