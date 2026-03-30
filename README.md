# GridWatch — Real-Time Infrastructure Anomaly Detection Platform

## 1. Setup

```bash
docker-compose up
```

Open `http://localhost:3000`. That's it.

**Demo accounts:**

| Account | Email | Password | Access |
|---------|-------|----------|--------|
| Operator 1 | operator1@gridwatch.io | password123 | Zone Alpha only |
| Operator 2 | operator2@gridwatch.io | password123 | Zone Beta only |
| Supervisor | supervisor@gridwatch.io | password123 | All zones |

The system auto-seeds: 1000 sensors across 3 zones, 4000 rules, 800K+ historical readings spanning 48 hours. A built-in simulator generates live data every 5 seconds with ~3% anomaly injection rate.

---

## 2. Architecture

```
                                   ┌─────────────┐
                                   │   Browser    │
                                   │  (React UI)  │
                                   └──────┬───────┘
                                          │ WebSocket + REST
                                          ▼
┌──────────────────────────────────────────────────────────────┐
│                    App Server (Next.js)                       │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐  ┌─────────────┐ │
│  │  Ingest   │  │  Alerts  │  │ History  │  │  Socket.IO  │ │
│  │ Endpoint  │  │   API    │  │   API    │  │   Server    │ │
│  └────┬──────┘  └──────────┘  └──────────┘  └──────┬──────┘ │
│       │                                             │        │
│       │  ┌──────────────────────────────────────┐   │        │
│       └─▶│            Redis                     │◀──┘        │
│          │  Queue: anomaly_detection            │            │
│          │  Pub/Sub: sensor:status, alert:*     │            │
│          └──────────────┬───────────────────────┘            │
└──────────────────────────────────────────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────────────────┐
│                    Worker Process                             │
│  ┌───────────────┐  ┌──────────────┐  ┌──────────────────┐  │
│  │   Anomaly      │  │  Pattern     │  │  Auto-Escalation │  │
│  │   Detector     │  │  Absence     │  │  Timer           │  │
│  │  (Queue)       │  │  (30s loop)  │  │  (30s loop)      │  │
│  │  Rule A + B    │  │  Rule C      │  │  5min threshold  │  │
│  └───────────────┘  └──────────────┘  └──────────────────┘  │
│  ┌───────────────┐  ┌──────────────┐                         │
│  │   Simulator    │  │  Retry       │                        │
│  │  (5s loop)     │  │  Worker      │                        │
│  └───────────────┘  └──────────────┘                         │
└──────────────────────────────────────────────────────────────┘
                          │
                          ▼
┌──────────────────────────────────────────────────────────────┐
│                 PostgreSQL (Source of Truth)                   │
│  zones, operators, sensors, sensor_readings, sensor_rules,   │
│  anomalies, alerts, alert_audit_log, escalation_log,         │
│  alert_suppressions, failed_readings                          │
└──────────────────────────────────────────────────────────────┘
```

**Data flow:** Sensor readings hit the ingest endpoint → bulk-inserted into PostgreSQL (durable) → response returned immediately → reading IDs pushed to Redis queue → worker pops from queue → runs Rule A (threshold) and Rule B (rate-of-change) → creates anomalies and alerts → publishes events to Redis pub/sub → app server subscribes and forwards to Socket.IO clients → dashboard updates in real-time.

Rule C (pattern absence) and auto-escalation run on independent timers in the worker, not triggered by ingest.

---

## 3. Schema Decisions

### Core tables

**`sensor_readings`** — The highest-volume table. Indexed on `(sensor_id, timestamp DESC)` to power the historical query endpoint (<300ms on 30 days). Readings are inserted via `unnest()` for bulk performance — one SQL statement for up to 1000 rows.

**`sensor_rules`** — Configurable per sensor. Supports three rule types (`threshold`, `rate_of_change`, `pattern_absence`) with metric-specific thresholds. This allows operators to tune detection sensitivity per sensor without code changes.

**`anomalies`** — Links back to both the triggering reading (`reading_id`) and the rule (`rule_id`). Has a `suppressed` boolean so we never lose detection data even during maintenance windows.

**`alerts`** — Separate from anomalies because an anomaly is a detection event, an alert is an operational workflow item. Alerts carry status lifecycle (`open` → `acknowledged` → `resolved`), assignment, and escalation state. Indexed on `(zone_id, status, created_at DESC)` for the paginated alert list (<150ms target).

**`alert_audit_log`** — Append-only. Every status transition is logged with who changed it, from/to status, and timestamp. No rows are ever updated or deleted. This is the compliance requirement.

**`escalation_log`** — Has a `UNIQUE` constraint on `alert_id`. This is the exactly-once guarantee: even if the escalation worker runs concurrently or crashes mid-escalation, the database enforces that each alert is escalated at most once. The worker uses `ON CONFLICT (alert_id) DO NOTHING` as a safety net.

**`failed_readings`** — Recovery table for readings that fail processing. Has retry_count and next_retry_at for exponential backoff. A background worker retries every 60 seconds.

### Key indexes

| Index | Purpose | Target |
|-------|---------|--------|
| `idx_readings_sensor_ts` on (sensor_id, timestamp DESC) | Historical query | <300ms |
| `idx_alerts_zone_status` on (zone_id, status, created_at DESC) | Alert list pagination | <150ms |
| `idx_alerts_escalation` (partial index: open + critical + not escalated) | Escalation worker | Reduce scan to only actionable alerts |
| `idx_sensors_zone_status` on (zone_id, status) | Dashboard queries | Fast zone summary |
| `idx_suppressions_sensor_time` on (sensor_id, start_time, end_time) | Suppression lookups during anomaly detection | Range scan |

The partial index on `alerts` for escalation is important: instead of scanning all alerts every 30 seconds, the worker only scans the small subset that are open, critical, and not yet escalated.

---

## 4. Real-Time Design

The live dashboard uses **WebSocket** (Socket.IO) with a **Redis pub/sub bridge**.

**Why this architecture:**
- The worker process (anomaly detection, escalation) runs in a separate container from the web server
- Workers can't push directly to Socket.IO — they publish events to Redis channels
- The web server subscribes to Redis channels and forwards events to connected clients
- This decouples detection from delivery and allows scaling workers independently

**Event channels:**
- `sensor:status` — sensor state changes (healthy → warning → critical → silent)
- `alert:new` — new alert created
- `alert:update` — alert status transitioned
- `alert:escalated` — alert escalated to supervisor

**Zone isolation in real-time:** Socket.IO rooms are used for zone scoping. When a client connects:
1. JWT is verified via the Socket.IO auth middleware
2. User's zone assignments are loaded from PostgreSQL
3. Client joins Socket.IO rooms: `zone:{zoneId}` (one per assigned zone)
4. Supervisors join a `supervisor` room + all zone rooms
5. Events are emitted to the zone room, so operators only receive events for their sensors

A 10-second polling fallback exists as a safety net but is not the primary mechanism.

---

## 5. What I Finished and What I Cut

### Finished (fully working)
- Ingest pipeline with bulk insert, <200ms response, async anomaly detection
- All three anomaly detection rules (threshold, rate-of-change, pattern absence)
- Alert lifecycle with valid transitions, append-only audit trail
- Auto-escalation (exactly-once, cancellable by acknowledgment)
- Alert suppression with time windows
- Historical query with anomaly/alert annotations and pagination
- Zone isolation enforced at the data layer on every endpoint
- Real-time dashboard with WebSocket push (Redis pub/sub bridge)
- Live data simulator for demo
- docker-compose single-command startup with seed data
- JWT authentication on all endpoints

### Cut / Simplified
- **No rate limiting** on the ingest endpoint — in production, this would need request throttling
- **No HTTPS/TLS** — Docker setup runs HTTP only; production would terminate TLS at a load balancer
- **No load testing suite** — benchmarks are architecturally achievable but not formally tested under load
- **No table partitioning** — `sensor_readings` would benefit from time-based partitioning at scale (millions of rows/day), but the index strategy handles the 48-hour seed data well
- **No connection pooling tuning** — using pg's default pool (max 20 connections); production would use PgBouncer
- **Dashboard doesn't paginate sensors** — shows all sensors in a zone at once; works for 340 per zone but would need virtual scrolling at 10K+

---

## 6. The Three Hardest Problems

### 1. Exactly-once escalation

The escalation timer fires every 30 seconds and looks for critical alerts open longer than 5 minutes. The hard part: ensuring each alert is escalated exactly once — not zero times, not twice.

**Solution:** Three-layer defense:
1. The `escalation_log` table has a `UNIQUE` constraint on `alert_id` — the database prevents duplicates
2. The worker uses `SELECT ... FOR UPDATE` to lock the alert row before escalating — prevents race conditions between concurrent worker instances
3. The `INSERT ... ON CONFLICT DO NOTHING` on `escalation_log` is the final safety net
4. The `alerts.escalated` boolean is set to `TRUE` and filtered out of future escalation queries

I chose database-level guarantees over application-level flags because the database is the only component that survives crashes, restarts, and concurrent access reliably.

### 2. Real-time across separate processes

The anomaly detector runs in a different container than the web server. How do you push events to the browser when the detection happens in a process that has no Socket.IO?

**Solution:** Redis pub/sub as a message bridge. The worker publishes events to Redis channels. The web server subscribes to those channels and forwards to Socket.IO rooms. This is a standard pattern (similar to how Slack/Discord handle it), but getting the zone-scoped routing right — ensuring operator A never receives events for operator B's sensors — required careful room management in Socket.IO.

### 3. Ingest performance vs. durability

The requirement says: respond in <200ms, store durably before responding, and don't lose data. These constraints compete — disk writes are slow, and we can't return before the write completes.

**Solution:** Bulk insert using PostgreSQL's `unnest()` function. Instead of 1000 individual INSERT statements, we send one query with array parameters. PostgreSQL can insert 1000 rows in a single transaction much faster than 1000 separate transactions. The anomaly detection is decoupled entirely — it happens asynchronously via the Redis queue after the response is already sent.

---

## 7. Production Gap

**Time-based table partitioning for `sensor_readings`.** At 10,000 readings/minute, that's ~14.4 million rows/day. After a month, queries against a single unpartitioned table will degrade even with good indexes.

With one week, I would:
1. Partition `sensor_readings` by month using PostgreSQL native partitioning
2. Add automated partition creation (cron job creates next month's partition)
3. Configure partition pruning so queries with a time range only scan relevant partitions
4. Add a retention policy to archive/drop partitions older than N months
5. Move the ingest pipeline to use COPY instead of INSERT for even higher throughput
6. Add PgBouncer for connection pooling at scale

---

## Suppression Handling Decision

When a suppression is created while an alert is already open for that sensor: **the existing alert remains open and can be managed normally.** The suppression only affects new anomalies detected during the window. Rationale: an operator creating a suppression for planned maintenance shouldn't automatically clear existing alerts that may represent real issues discovered before the maintenance was planned.
