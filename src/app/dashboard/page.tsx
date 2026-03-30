"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import Navbar from "@/components/dashboard/Navbar";
import { api } from "@/lib/api-client";
import { connectSocket } from "@/lib/socket-client";

interface Sensor {
  id: string;
  name: string;
  zone_id: string;
  zone_name: string;
  status: string;
  last_reading_at: string;
  open_alerts: string;
}

interface ZoneSummary {
  id: string;
  name: string;
  sensor_count: string;
  healthy: string;
  warning: string;
  critical: string;
  silent: string;
}

const STATUS_CONFIG: Record<string, { color: string; bg: string; pulse: string; label: string }> = {
  healthy: { color: "#22c55e", bg: "#22c55e15", pulse: "pulse-healthy", label: "Healthy" },
  warning: { color: "#eab308", bg: "#eab30815", pulse: "pulse-warning", label: "Warning" },
  critical: { color: "#ef4444", bg: "#ef444415", pulse: "pulse-critical", label: "Critical" },
  silent: { color: "#64748b", bg: "#64748b15", pulse: "", label: "Silent" },
};

export default function DashboardPage() {
  const [sensors, setSensors] = useState<Sensor[]>([]);
  const [zones, setZones] = useState<ZoneSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterZone, setFilterZone] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const router = useRouter();

  const fetchDashboard = useCallback(async () => {
    try {
      const data = await api.getDashboard();
      setSensors(data.sensors);
      setZones(data.zones);
    } catch (err: any) {
      if (err.message?.includes("Authentication")) router.push("/");
    } finally {
      setLoading(false);
    }
  }, [router]);

  useEffect(() => {
    fetchDashboard();
    const token = localStorage.getItem("gridwatch_token");
    if (!token) { router.push("/"); return; }

    const socket = connectSocket(token);

    // Real-time: update individual sensor status instantly
    const handleSensorStatus = (data: { sensorId: string; status: string }) => {
      setSensors((prev) =>
        prev.map((s) => (s.id === data.sensorId ? { ...s, status: data.status } : s))
      );
    };

    // Real-time: refetch on alert events
    const handleRefresh = () => fetchDashboard();

    socket.on("sensor:status", handleSensorStatus);
    socket.on("alert:new", handleRefresh);
    socket.on("alert:update", handleRefresh);
    socket.on("alert:escalated", handleRefresh);

    // Auto-refresh every 10 seconds as fallback
    const interval = setInterval(fetchDashboard, 10_000);

    return () => {
      socket.off("sensor:status", handleSensorStatus);
      socket.off("alert:new", handleRefresh);
      socket.off("alert:update", handleRefresh);
      socket.off("alert:escalated", handleRefresh);
      clearInterval(interval);
    };
  }, [fetchDashboard, router]);

  const filteredSensors = sensors
    .filter((s) => filterZone === "all" || s.zone_id === filterZone)
    .filter((s) => searchQuery === "" || s.name.toLowerCase().includes(searchQuery.toLowerCase()));

  const statusCounts = {
    healthy: filteredSensors.filter((s) => s.status === "healthy").length,
    warning: filteredSensors.filter((s) => s.status === "warning").length,
    critical: filteredSensors.filter((s) => s.status === "critical").length,
    silent: filteredSensors.filter((s) => s.status === "silent").length,
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center">
          <div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
          <p style={{ color: "#64748b" }}>Loading dashboard...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen" style={{ background: "#0a0e1a" }}>
      <Navbar />
      <main className="p-6">
        {/* Status Overview Bar */}
        <div className="mb-6 flex items-center gap-6">
          {(["healthy", "warning", "critical", "silent"] as const).map((status) => {
            const cfg = STATUS_CONFIG[status];
            const count = statusCounts[status];
            return (
              <div key={status} className="flex items-center gap-2.5">
                <div className="h-3 w-3 rounded-full" style={{ background: cfg.color, boxShadow: `0 0 8px ${cfg.color}40` }} />
                <span className="text-2xl font-bold" style={{ color: cfg.color }}>{count}</span>
                <span className="text-sm" style={{ color: "#64748b" }}>{cfg.label}</span>
              </div>
            );
          })}
          <div className="ml-auto text-sm" style={{ color: "#64748b" }}>
            {sensors.length} total sensors
          </div>
        </div>

        {/* Zone Summary Cards */}
        <div className="mb-6 grid grid-cols-1 gap-4 md:grid-cols-3">
          {zones.map((zone) => {
            const total = parseInt(zone.sensor_count);
            const healthy = parseInt(zone.healthy);
            const healthPct = total > 0 ? Math.round((healthy / total) * 100) : 0;
            return (
              <div
                key={zone.id}
                className="rounded-xl border p-5 transition-all hover:border-blue-500/30"
                style={{ background: "#1a2035", borderColor: "#2a3654" }}
              >
                <div className="flex items-start justify-between">
                  <div>
                    <h3 className="text-base font-semibold" style={{ color: "#f1f5f9" }}>{zone.name}</h3>
                    <p className="mt-0.5 text-sm" style={{ color: "#64748b" }}>{zone.sensor_count} sensors</p>
                  </div>
                  <div className="text-right">
                    <span className="text-2xl font-bold" style={{ color: healthPct > 80 ? "#22c55e" : healthPct > 50 ? "#eab308" : "#ef4444" }}>
                      {healthPct}%
                    </span>
                    <p className="text-xs" style={{ color: "#64748b" }}>health</p>
                  </div>
                </div>

                {/* Health bar */}
                <div className="mt-4 flex h-2 overflow-hidden rounded-full" style={{ background: "#0f172a" }}>
                  {parseInt(zone.healthy) > 0 && <div style={{ width: `${(parseInt(zone.healthy)/total)*100}%`, background: "#22c55e" }} />}
                  {parseInt(zone.warning) > 0 && <div style={{ width: `${(parseInt(zone.warning)/total)*100}%`, background: "#eab308" }} />}
                  {parseInt(zone.critical) > 0 && <div style={{ width: `${(parseInt(zone.critical)/total)*100}%`, background: "#ef4444" }} />}
                  {parseInt(zone.silent) > 0 && <div style={{ width: `${(parseInt(zone.silent)/total)*100}%`, background: "#64748b" }} />}
                </div>

                <div className="mt-3 flex gap-4 text-xs" style={{ color: "#94a3b8" }}>
                  <span className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#22c55e" }} /> {zone.healthy}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#eab308" }} /> {zone.warning}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#ef4444" }} /> {zone.critical}
                  </span>
                  <span className="flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: "#64748b" }} /> {zone.silent}
                  </span>
                </div>
              </div>
            );
          })}
        </div>

        {/* Filters */}
        <div className="mb-4 flex items-center gap-3">
          <select
            value={filterZone}
            onChange={(e) => setFilterZone(e.target.value)}
            className="rounded-lg border px-3 py-2 text-sm outline-none"
            style={{ background: "#1a2035", borderColor: "#2a3654", color: "#e2e8f0" }}
          >
            <option value="all">All Zones</option>
            {zones.map((z) => (
              <option key={z.id} value={z.id}>{z.name}</option>
            ))}
          </select>
          <input
            type="text"
            placeholder="Search sensors..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="rounded-lg border px-3 py-2 text-sm outline-none"
            style={{ background: "#1a2035", borderColor: "#2a3654", color: "#e2e8f0", width: "240px" }}
          />
          <span className="text-sm" style={{ color: "#64748b" }}>
            Showing {filteredSensors.length} sensors
          </span>
        </div>

        {/* Sensor Grid */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 xl:grid-cols-8">
          {filteredSensors.map((sensor) => {
            const cfg = STATUS_CONFIG[sensor.status] || STATUS_CONFIG.healthy;
            const alertCount = parseInt(sensor.open_alerts);
            return (
              <button
                key={sensor.id}
                onClick={() => router.push(`/sensors/${sensor.id}`)}
                className="group flex flex-col rounded-xl border p-4 text-left transition-all hover:scale-[1.02]"
                style={{
                  background: "#1a2035",
                  borderColor: alertCount > 0 ? `${cfg.color}40` : "#2a3654",
                  borderLeft: `3px solid ${cfg.color}`,
                }}
                onMouseEnter={(e) => { e.currentTarget.style.borderColor = `${cfg.color}80`; e.currentTarget.style.background = "#1f2847"; e.currentTarget.style.borderLeftColor = cfg.color; }}
                onMouseLeave={(e) => { e.currentTarget.style.borderColor = alertCount > 0 ? `${cfg.color}40` : "#2a3654"; e.currentTarget.style.background = "#1a2035"; e.currentTarget.style.borderLeftColor = cfg.color; }}
              >
                <div className="flex w-full items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div
                      className={`h-4 w-4 rounded-full ${cfg.pulse}`}
                      style={{ background: cfg.color, boxShadow: `0 0 10px ${cfg.color}60` }}
                    />
                    <span className="text-sm font-semibold" style={{ color: "#e2e8f0" }}>
                      {sensor.name}
                    </span>
                  </div>
                  {alertCount > 0 && (
                    <span className="rounded-full px-2 py-0.5 text-xs font-bold" style={{ background: "#ef444430", color: "#fca5a5" }}>
                      {alertCount}
                    </span>
                  )}
                </div>
                <div className="mt-2 flex items-center justify-between">
                  <span className="rounded-md px-2 py-1 text-xs font-bold uppercase tracking-wider" style={{ background: cfg.bg, color: cfg.color }}>
                    {sensor.status}
                  </span>
                  <span className="text-[11px]" style={{ color: "#64748b" }}>
                    {sensor.zone_name}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </main>
    </div>
  );
}
