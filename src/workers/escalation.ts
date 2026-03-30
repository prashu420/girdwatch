import { query, queryOne, pool } from "../lib/db";
import { emitEscalation } from "../lib/events";

/**
 * Auto-Escalation Worker
 * Runs every 30 seconds.
 * Finds critical alerts that have been open (not acknowledged) for >5 minutes.
 * Escalates exactly once per alert.
 */
export async function checkEscalations() {
  // Find open critical alerts that are older than 5 minutes and not yet escalated
  const alertsToEscalate = await query<any>(
    `SELECT a.id as alert_id, a.sensor_id, a.zone_id, a.assigned_to,
            s.zone_id as sensor_zone_id
     FROM alerts a
     JOIN sensors s ON a.sensor_id = s.id
     WHERE a.status = 'open'
       AND a.severity = 'critical'
       AND a.escalated = FALSE
       AND a.suppressed = FALSE
       AND a.created_at < NOW() - INTERVAL '5 minutes'`
  );

  for (const alert of alertsToEscalate) {
    // Find the supervisor for escalation
    // If the alert has an assigned operator, escalate to their supervisor
    // Otherwise, find any supervisor
    let supervisorId: string | null = null;

    if (alert.assigned_to) {
      const operator = await queryOne<any>(
        `SELECT supervisor_id FROM operators WHERE id = $1`,
        [alert.assigned_to]
      );
      supervisorId = operator?.supervisor_id;
    }

    if (!supervisorId) {
      // Find any supervisor
      const supervisor = await queryOne<any>(
        `SELECT id FROM operators WHERE role = 'supervisor' LIMIT 1`
      );
      supervisorId = supervisor?.id;
    }

    if (!supervisorId) {
      console.error(`No supervisor found for escalation of alert ${alert.alert_id}`);
      continue;
    }

    // Use a transaction with advisory lock to prevent duplicate escalations
    const client = await pool.connect();
    try {
      await client.query("BEGIN");

      // Re-check with lock to prevent race conditions
      const check = await client.query(
        `SELECT id, escalated FROM alerts WHERE id = $1 AND escalated = FALSE FOR UPDATE`,
        [alert.alert_id]
      );

      if (check.rows.length === 0 || check.rows[0].escalated) {
        await client.query("ROLLBACK");
        continue;
      }

      // Mark alert as escalated and reassign to supervisor
      await client.query(
        `UPDATE alerts SET escalated = TRUE, assigned_to = $1, updated_at = NOW() WHERE id = $2`,
        [supervisorId, alert.alert_id]
      );

      // Write to escalation_log (UNIQUE on alert_id ensures exactly-once)
      await client.query(
        `INSERT INTO escalation_log (alert_id, escalated_from, escalated_to, reason)
         VALUES ($1, $2, $3, 'Critical alert not acknowledged within 5 minutes')
         ON CONFLICT (alert_id) DO NOTHING`,
        [alert.alert_id, alert.assigned_to, supervisorId]
      );

      // Audit log entry
      await client.query(
        `INSERT INTO alert_audit_log (alert_id, from_status, to_status, changed_by)
         VALUES ($1, 'open', 'open', NULL)`,
        [alert.alert_id]
      );

      await client.query("COMMIT");

      emitEscalation(alert.zone_id, {
        alertId: alert.alert_id,
        escalatedTo: supervisorId,
      });

      console.log(`Escalated alert ${alert.alert_id} to supervisor ${supervisorId}`);
    } catch (err: any) {
      await client.query("ROLLBACK").catch(() => {});
      // If it's a unique constraint violation on escalation_log, it's already escalated
      if (err.code !== "23505") {
        console.error(`Failed to escalate alert ${alert.alert_id}:`, err);
      }
    } finally {
      client.release();
    }
  }
}
