-- GridWatch Database Schema
-- Run with: npm run migrate

BEGIN;

-- Extensions
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ============================================
-- ZONES
-- ============================================
CREATE TABLE IF NOT EXISTS zones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================
-- OPERATORS (includes supervisors)
-- ============================================
CREATE TABLE IF NOT EXISTS operators (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL CHECK (role IN ('operator', 'supervisor')),
  supervisor_id UUID REFERENCES operators(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================
-- OPERATOR <-> ZONE mapping
-- ============================================
CREATE TABLE IF NOT EXISTS operator_zones (
  operator_id UUID NOT NULL REFERENCES operators(id) ON DELETE CASCADE,
  zone_id UUID NOT NULL REFERENCES zones(id) ON DELETE CASCADE,
  PRIMARY KEY (operator_id, zone_id)
);

-- ============================================
-- SENSORS
-- ============================================
CREATE TABLE IF NOT EXISTS sensors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(255) NOT NULL,
  zone_id UUID NOT NULL REFERENCES zones(id),
  status VARCHAR(20) NOT NULL DEFAULT 'healthy' CHECK (status IN ('healthy', 'warning', 'critical', 'silent')),
  last_reading_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sensors_zone ON sensors(zone_id);
CREATE INDEX IF NOT EXISTS idx_sensors_zone_status ON sensors(zone_id, status);
CREATE INDEX IF NOT EXISTS idx_sensors_last_reading ON sensors(last_reading_at);

-- ============================================
-- SENSOR READINGS (time-series)
-- ============================================
CREATE TABLE IF NOT EXISTS sensor_readings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sensor_id UUID NOT NULL REFERENCES sensors(id),
  timestamp TIMESTAMPTZ NOT NULL,
  voltage DOUBLE PRECISION NOT NULL,
  current DOUBLE PRECISION NOT NULL,
  temperature DOUBLE PRECISION NOT NULL,
  status_code VARCHAR(50) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Critical index: powers the historical query (<300ms on 30 days)
CREATE INDEX IF NOT EXISTS idx_readings_sensor_ts ON sensor_readings(sensor_id, timestamp DESC);
-- Powers the rate-of-change check (last 3 readings)
CREATE INDEX IF NOT EXISTS idx_readings_sensor_created ON sensor_readings(sensor_id, created_at DESC);

-- ============================================
-- SENSOR RULES (configurable per sensor)
-- ============================================
CREATE TABLE IF NOT EXISTS sensor_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sensor_id UUID NOT NULL REFERENCES sensors(id),
  rule_type VARCHAR(30) NOT NULL CHECK (rule_type IN ('threshold', 'rate_of_change', 'pattern_absence')),
  metric VARCHAR(30) CHECK (metric IN ('voltage', 'current', 'temperature')),
  min_value DOUBLE PRECISION,
  max_value DOUBLE PRECISION,
  change_threshold_pct DOUBLE PRECISION,  -- percentage for rate-of-change
  severity VARCHAR(20) NOT NULL DEFAULT 'warning' CHECK (severity IN ('warning', 'critical')),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_rules_sensor ON sensor_rules(sensor_id, rule_type);

-- ============================================
-- ANOMALIES
-- ============================================
CREATE TABLE IF NOT EXISTS anomalies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sensor_id UUID NOT NULL REFERENCES sensors(id),
  reading_id UUID REFERENCES sensor_readings(id),
  rule_id UUID REFERENCES sensor_rules(id),
  rule_type VARCHAR(30) NOT NULL,
  metric VARCHAR(30),
  actual_value DOUBLE PRECISION,
  threshold_value DOUBLE PRECISION,
  details JSONB,
  suppressed BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_anomalies_sensor ON anomalies(sensor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_anomalies_reading ON anomalies(reading_id);

-- ============================================
-- ALERTS
-- ============================================
CREATE TABLE IF NOT EXISTS alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  anomaly_id UUID NOT NULL REFERENCES anomalies(id),
  sensor_id UUID NOT NULL REFERENCES sensors(id),
  zone_id UUID NOT NULL REFERENCES zones(id),
  severity VARCHAR(20) NOT NULL CHECK (severity IN ('warning', 'critical')),
  status VARCHAR(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'acknowledged', 'resolved')),
  assigned_to UUID REFERENCES operators(id),
  suppressed BOOLEAN NOT NULL DEFAULT FALSE,
  escalated BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Powers: GET /alerts filtered by zone + status, paginated
CREATE INDEX IF NOT EXISTS idx_alerts_zone_status ON alerts(zone_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_alerts_sensor ON alerts(sensor_id, created_at DESC);
-- Powers: escalation worker — find open critical alerts older than 5 min
CREATE INDEX IF NOT EXISTS idx_alerts_escalation ON alerts(status, severity, escalated, created_at)
  WHERE status = 'open' AND severity = 'critical' AND escalated = FALSE;

-- ============================================
-- ALERT AUDIT LOG (append-only — never update or delete)
-- ============================================
CREATE TABLE IF NOT EXISTS alert_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id UUID NOT NULL REFERENCES alerts(id),
  changed_by UUID REFERENCES operators(id),
  from_status VARCHAR(20),
  to_status VARCHAR(20) NOT NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_alert ON alert_audit_log(alert_id, changed_at);

-- ============================================
-- ESCALATION LOG
-- ============================================
CREATE TABLE IF NOT EXISTS escalation_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  alert_id UUID NOT NULL UNIQUE,  -- exactly one escalation per alert
  escalated_from UUID REFERENCES operators(id),
  escalated_to UUID REFERENCES operators(id),
  reason VARCHAR(255) NOT NULL DEFAULT 'Critical alert not acknowledged within 5 minutes',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================
-- ALERT SUPPRESSIONS
-- ============================================
CREATE TABLE IF NOT EXISTS alert_suppressions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sensor_id UUID NOT NULL REFERENCES sensors(id),
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  reason VARCHAR(255),
  created_by UUID REFERENCES operators(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS idx_suppressions_sensor_time ON alert_suppressions(sensor_id, start_time, end_time);

-- ============================================
-- PROCESSING QUEUE (for failed/retryable readings)
-- ============================================
CREATE TABLE IF NOT EXISTS failed_readings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  payload JSONB NOT NULL,
  error_message TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 3,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  next_retry_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_failed_readings_retry ON failed_readings(next_retry_at)
  WHERE retry_count < max_retries;

COMMIT;
