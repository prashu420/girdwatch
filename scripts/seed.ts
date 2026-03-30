import { Pool } from "pg";
import bcrypt from "bcryptjs";

const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function seed() {
  const client = await pool.connect();

  try {
    // Check if already seeded
    const existing = await client.query("SELECT COUNT(*) as cnt FROM zones");
    if (parseInt(existing.rows[0].cnt) > 0) {
      console.log("Database already seeded, skipping...");
      return;
    }

    console.log("Seeding database...");
    await client.query("BEGIN");

    const passwordHash = await bcrypt.hash("password123", 10);

    // ============================================
    // Create 3 zones
    // ============================================
    const zones = await client.query(
      `INSERT INTO zones (name) VALUES ('Zone Alpha'), ('Zone Beta'), ('Zone Gamma')
       RETURNING id, name`
    );
    const zoneIds = zones.rows.map((z: any) => z.id);
    console.log(`Created ${zones.rows.length} zones`);

    // ============================================
    // Create operators and supervisor
    // ============================================
    const supervisor = await client.query(
      `INSERT INTO operators (name, email, password_hash, role)
       VALUES ('Sarah Chen', 'supervisor@gridwatch.io', $1, 'supervisor')
       RETURNING id`,
      [passwordHash]
    );
    const supervisorId = supervisor.rows[0].id;

    const op1 = await client.query(
      `INSERT INTO operators (name, email, password_hash, role, supervisor_id)
       VALUES ('Alex Rivera', 'operator1@gridwatch.io', $1, 'operator', $2)
       RETURNING id`,
      [passwordHash, supervisorId]
    );

    const op2 = await client.query(
      `INSERT INTO operators (name, email, password_hash, role, supervisor_id)
       VALUES ('Jordan Lee', 'operator2@gridwatch.io', $1, 'operator', $2)
       RETURNING id`,
      [passwordHash, supervisorId]
    );

    // Assign operators to zones
    // Operator 1 → Zone Alpha
    await client.query(
      `INSERT INTO operator_zones (operator_id, zone_id) VALUES ($1, $2)`,
      [op1.rows[0].id, zoneIds[0]]
    );
    // Operator 2 → Zone Beta
    await client.query(
      `INSERT INTO operator_zones (operator_id, zone_id) VALUES ($1, $2)`,
      [op2.rows[0].id, zoneIds[1]]
    );

    console.log("Created 3 users (2 operators, 1 supervisor)");

    // ============================================
    // Create 1000+ sensors across 3 zones
    // ============================================
    const sensorNames: string[] = [];
    const sensorZones: string[] = [];
    const sensorsPerZone = [340, 340, 320]; // Total: 1000

    for (let z = 0; z < 3; z++) {
      for (let i = 0; i < sensorsPerZone[z]; i++) {
        sensorNames.push(`SS-${String.fromCharCode(65 + z)}${String(i + 1).padStart(4, "0")}`);
        sensorZones.push(zoneIds[z]);
      }
    }

    const sensorResult = await client.query(
      `INSERT INTO sensors (name, zone_id, last_reading_at)
       SELECT name, zone_id, NOW()
       FROM unnest($1::text[], $2::uuid[]) AS t(name, zone_id)
       RETURNING id, zone_id`,
      [sensorNames, sensorZones]
    );

    const sensorIds = sensorResult.rows.map((s: any) => s.id);
    console.log(`Created ${sensorIds.length} sensors`);

    // ============================================
    // Create sensor rules for all sensors
    // ============================================
    const ruleValues: string[] = [];
    const ruleParams: any[] = [];
    let paramIdx = 1;

    for (const sId of sensorIds) {
      // Threshold rule for voltage (normal: 220-240V)
      ruleValues.push(`($${paramIdx}, 'threshold', 'voltage', 210, 250, NULL, 'critical')`);
      ruleParams.push(sId);
      paramIdx++;

      // Threshold rule for temperature (normal: 20-80C)
      ruleValues.push(`($${paramIdx}, 'threshold', 'temperature', 10, 90, NULL, 'warning')`);
      ruleParams.push(sId);
      paramIdx++;

      // Rate-of-change rule for voltage (>15% change)
      ruleValues.push(`($${paramIdx}, 'rate_of_change', 'voltage', NULL, NULL, 15, 'critical')`);
      ruleParams.push(sId);
      paramIdx++;

      // Pattern absence rule
      ruleValues.push(`($${paramIdx}, 'pattern_absence', NULL, NULL, NULL, NULL, 'warning')`);
      ruleParams.push(sId);
      paramIdx++;
    }

    // Batch insert rules in chunks (PostgreSQL parameter limit)
    const CHUNK = 250; // 250 sensors * 4 rules = 1000 params per chunk
    for (let i = 0; i < sensorIds.length; i += CHUNK) {
      const chunkSensorIds = sensorIds.slice(i, i + CHUNK);
      const chunkValues: string[] = [];
      const chunkParams: any[] = [];
      let cpIdx = 1;

      for (const sId of chunkSensorIds) {
        chunkValues.push(`($${cpIdx}, 'threshold', 'voltage', 210, 250, NULL, 'critical')`);
        chunkParams.push(sId);
        cpIdx++;
        chunkValues.push(`($${cpIdx}, 'threshold', 'temperature', 10, 90, NULL, 'warning')`);
        chunkParams.push(sId);
        cpIdx++;
        chunkValues.push(`($${cpIdx}, 'rate_of_change', 'voltage', NULL, NULL, 15, 'critical')`);
        chunkParams.push(sId);
        cpIdx++;
        chunkValues.push(`($${cpIdx}, 'pattern_absence', NULL, NULL, NULL, NULL, 'warning')`);
        chunkParams.push(sId);
        cpIdx++;
      }

      await client.query(
        `INSERT INTO sensor_rules (sensor_id, rule_type, metric, min_value, max_value, change_threshold_pct, severity)
         VALUES ${chunkValues.join(", ")}`,
        chunkParams
      );
    }

    console.log("Created sensor rules");

    // ============================================
    // Generate 48 hours of readings (sampled for speed)
    // We'll generate readings for a sample of sensors to keep seed time reasonable
    // For the first 100 sensors: dense data (every 10s for 48h = ~17,280 per sensor)
    // For the rest: sparse data (every 5min for 48h = ~576 per sensor)
    // ============================================
    const now = new Date();
    const start48h = new Date(now.getTime() - 48 * 60 * 60 * 1000);

    console.log("Generating readings for first 100 sensors (dense)...");
    // Dense readings for first 100 sensors
    for (let si = 0; si < Math.min(100, sensorIds.length); si++) {
      const sId = sensorIds[si];
      const readTimestamps: string[] = [];
      const readVoltages: number[] = [];
      const readCurrents: number[] = [];
      const readTemps: number[] = [];
      const readCodes: string[] = [];

      // Generate every 60 seconds for 48 hours (2880 readings per sensor)
      for (let t = start48h.getTime(); t < now.getTime(); t += 60_000) {
        const baseVoltage = 230 + Math.sin(t / 3600000) * 5;
        const noise = (Math.random() - 0.5) * 4;
        // Occasionally inject anomalies (2% chance)
        const isAnomaly = Math.random() < 0.02;

        readTimestamps.push(new Date(t).toISOString());
        readVoltages.push(isAnomaly ? baseVoltage + (Math.random() > 0.5 ? 30 : -30) : baseVoltage + noise);
        readCurrents.push(10 + Math.random() * 5);
        readTemps.push(isAnomaly && Math.random() > 0.7 ? 95 + Math.random() * 10 : 45 + Math.random() * 20);
        readCodes.push(isAnomaly ? "ANOMALY" : "OK");
      }

      // Insert in one batch
      await client.query(
        `INSERT INTO sensor_readings (sensor_id, timestamp, voltage, current, temperature, status_code)
         SELECT $1, ts, v, c, t, sc
         FROM unnest($2::timestamptz[], $3::double precision[], $4::double precision[], $5::double precision[], $6::varchar[])
           AS t(ts, v, c, t, sc)`,
        [sId, readTimestamps, readVoltages, readCurrents, readTemps, readCodes]
      );

      if ((si + 1) % 20 === 0) console.log(`  Dense readings: ${si + 1}/100 sensors`);
    }

    console.log("Generating readings for remaining sensors (sparse)...");
    // Sparse readings for remaining sensors (batch of 100 sensors at a time)
    for (let batch = 100; batch < sensorIds.length; batch += 100) {
      const batchEnd = Math.min(batch + 100, sensorIds.length);
      const batchSensorIds: string[] = [];
      const batchTimestamps: string[] = [];
      const batchVoltages: number[] = [];
      const batchCurrents: number[] = [];
      const batchTemps: number[] = [];
      const batchCodes: string[] = [];

      for (let si = batch; si < batchEnd; si++) {
        // Every 5 minutes for 48 hours = 576 readings per sensor
        for (let t = start48h.getTime(); t < now.getTime(); t += 300_000) {
          batchSensorIds.push(sensorIds[si]);
          batchTimestamps.push(new Date(t).toISOString());
          batchVoltages.push(230 + (Math.random() - 0.5) * 10);
          batchCurrents.push(10 + Math.random() * 5);
          batchTemps.push(45 + Math.random() * 20);
          batchCodes.push("OK");
        }
      }

      await client.query(
        `INSERT INTO sensor_readings (sensor_id, timestamp, voltage, current, temperature, status_code)
         SELECT sid, ts, v, c, t, sc
         FROM unnest($1::uuid[], $2::timestamptz[], $3::double precision[], $4::double precision[], $5::double precision[], $6::varchar[])
           AS t(sid, ts, v, c, t, sc)`,
        [batchSensorIds, batchTimestamps, batchVoltages, batchCurrents, batchTemps, batchCodes]
      );

      console.log(`  Sparse readings: ${batchEnd}/${sensorIds.length} sensors`);
    }

    await client.query("COMMIT");
    console.log("Seed completed successfully!");

    // Print summary
    const counts = await client.query(`
      SELECT
        (SELECT COUNT(*) FROM zones) as zones,
        (SELECT COUNT(*) FROM operators) as operators,
        (SELECT COUNT(*) FROM sensors) as sensors,
        (SELECT COUNT(*) FROM sensor_rules) as rules,
        (SELECT COUNT(*) FROM sensor_readings) as readings
    `);
    console.log("Summary:", counts.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    console.error("Seed failed:", err);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

seed();
