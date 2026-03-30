"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams, useRouter } from "next/navigation";
import Navbar from "@/components/dashboard/Navbar";
import { api } from "@/lib/api-client";
import { connectSocket } from "@/lib/socket-client";

const SEVERITY_STYLES: Record<string, { color: string; bg: string }> = {
  critical: { color: "#fca5a5", bg: "#ef444420" },
  warning: { color: "#fde047", bg: "#eab30820" },
};

export default function SensorDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [readings, setReadings] = useState<any[]>([]);
  const [sensor, setSensor] = useState<any>(null);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [suppressions, setSuppressions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [pagination, setPagination] = useState<any>(null);
  const [page, setPage] = useState(1);

  const [showSuppForm, setShowSuppForm] = useState(false);
  const [suppStart, setSuppStart] = useState("");
  const [suppEnd, setSuppEnd] = useState("");
  const [suppReason, setSuppReason] = useState("");

  const fetchData = useCallback(async () => {
    try {
      const now = new Date();
      const from = new Date(now.getTime() - 48 * 60 * 60 * 1000).toISOString();
      const to = now.toISOString();

      const [historyData, alertData, suppData] = await Promise.all([
        api.getSensorHistory(id, { from, to, page: String(page), limit: "50" }),
        api.getAlerts({ sensor_id: id, limit: "20" }),
        api.getSuppressions({ sensor_id: id }),
      ]);

      setSensor(historyData.sensor);
      setReadings(historyData.readings);
      setPagination(historyData.pagination);
      setAlerts(alertData.alerts);
      setSuppressions(suppData.suppressions);
    } catch (err: any) {
      if (err.message?.includes("Authentication")) router.push("/");
    } finally {
      setLoading(false);
    }
  }, [id, page, router]);

  useEffect(() => {
    fetchData();
    const token = localStorage.getItem("gridwatch_token");
    if (!token) return;
    const socket = connectSocket(token);
    socket.on("sensor:status", (data: any) => { if (data.sensorId === id) fetchData(); });
    return () => { socket.off("sensor:status"); };
  }, [fetchData, id]);

  async function handleSuppression(e: React.FormEvent) {
    e.preventDefault();
    try {
      await api.createSuppression({
        sensor_id: id,
        start_time: new Date(suppStart).toISOString(),
        end_time: new Date(suppEnd).toISOString(),
        reason: suppReason || undefined,
      });
      setShowSuppForm(false);
      setSuppStart(""); setSuppEnd(""); setSuppReason("");
      fetchData();
    } catch (err: any) {
      window.alert(err.message);
    }
  }

  async function handleAlertTransition(alertId: string, status: string) {
    try {
      await api.updateAlert(alertId, status);
      fetchData();
    } catch (err: any) {
      window.alert(err.message);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen" style={{ background: "#0a0e1a" }}>
        <Navbar />
        <main className="flex items-center justify-center p-6" style={{ minHeight: "80vh" }}>
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen" style={{ background: "#0a0e1a" }}>
      <Navbar />
      <main className="p-6">
        {/* Header */}
        <div className="mb-6 flex items-center justify-between">
          <div>
            <button
              onClick={() => router.push("/dashboard")}
              className="mb-1 flex items-center gap-1 text-sm transition-colors"
              style={{ color: "#64748b" }}
              onMouseEnter={(e) => { e.currentTarget.style.color = "#60a5fa"; }}
              onMouseLeave={(e) => { e.currentTarget.style.color = "#64748b"; }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M19 12H5M12 19l-7-7 7-7"/></svg>
              Back to Dashboard
            </button>
            <h2 className="text-2xl font-bold" style={{ color: "#f1f5f9" }}>{sensor?.name || id}</h2>
          </div>
          <button
            onClick={() => setShowSuppForm(!showSuppForm)}
            className="rounded-lg px-4 py-2 text-sm font-semibold transition-all"
            style={{
              background: showSuppForm ? "#ef444420" : "#f9731620",
              color: showSuppForm ? "#fca5a5" : "#fdba74",
              border: `1px solid ${showSuppForm ? "#ef444440" : "#f9731640"}`,
            }}
          >
            {showSuppForm ? "Cancel" : "Suppress Alerts"}
          </button>
        </div>

        {/* Suppression Form */}
        {showSuppForm && (
          <form onSubmit={handleSuppression} className="mb-6 rounded-xl border p-5" style={{ background: "#f9731608", borderColor: "#f9731630" }}>
            <h3 className="mb-4 text-sm font-semibold" style={{ color: "#fdba74" }}>Create Alert Suppression</h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium" style={{ color: "#94a3b8" }}>Start Time</label>
                <input type="datetime-local" value={suppStart} onChange={(e) => setSuppStart(e.target.value)}
                  className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                  style={{ background: "#0f172a", borderColor: "#2a3654", color: "#e2e8f0" }} required />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium" style={{ color: "#94a3b8" }}>End Time</label>
                <input type="datetime-local" value={suppEnd} onChange={(e) => setSuppEnd(e.target.value)}
                  className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                  style={{ background: "#0f172a", borderColor: "#2a3654", color: "#e2e8f0" }} required />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium" style={{ color: "#94a3b8" }}>Reason</label>
                <input type="text" value={suppReason} onChange={(e) => setSuppReason(e.target.value)}
                  placeholder="e.g. Planned maintenance"
                  className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                  style={{ background: "#0f172a", borderColor: "#2a3654", color: "#e2e8f0" }} />
              </div>
              <div className="flex items-end">
                <button type="submit" className="w-full rounded-lg px-4 py-2 text-sm font-semibold text-white"
                  style={{ background: "linear-gradient(135deg, #f97316, #ea580c)" }}>
                  Create
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Active Suppressions */}
        {suppressions.length > 0 && (
          <div className="mb-6 space-y-2">
            {suppressions.map((s: any) => (
              <div key={s.id} className="flex items-center gap-3 rounded-lg border px-4 py-2.5" style={{ background: "#f9731608", borderColor: "#f9731630" }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#f97316" strokeWidth="2"><path d="M18.36 6.64a9 9 0 11-12.73 0M12 2v10"/></svg>
                <span className="text-sm" style={{ color: "#fdba74" }}>
                  {new Date(s.start_time).toLocaleString()} — {new Date(s.end_time).toLocaleString()}
                </span>
                {s.reason && <span className="text-xs" style={{ color: "#64748b" }}>({s.reason})</span>}
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Recent Alerts */}
          <div className="rounded-xl border p-5" style={{ background: "#1a2035", borderColor: "#2a3654" }}>
            <h3 className="mb-4 text-sm font-semibold uppercase tracking-wider" style={{ color: "#94a3b8" }}>Recent Alerts</h3>
            {alerts.length === 0 ? (
              <p className="py-8 text-center text-sm" style={{ color: "#64748b" }}>No recent alerts</p>
            ) : (
              <div className="space-y-2">
                {alerts.map((a: any) => {
                  const sev = SEVERITY_STYLES[a.severity] || SEVERITY_STYLES.warning;
                  return (
                    <div key={a.id} className="rounded-lg border p-3" style={{ background: "#0f172a", borderColor: "#2a3654" }}>
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <span className="rounded px-1.5 py-0.5 text-[10px] font-bold uppercase" style={{ background: sev.bg, color: sev.color }}>
                            {a.severity}
                          </span>
                          <span className="text-xs" style={{ color: "#94a3b8" }}>{a.rule_type}</span>
                          <span className="text-[10px] uppercase" style={{ color: "#64748b" }}>{a.status}</span>
                        </div>
                        <div className="flex gap-1.5">
                          {a.status === "open" && (
                            <>
                              <button onClick={() => handleAlertTransition(a.id, "acknowledged")}
                                className="rounded-md px-2 py-1 text-[11px] font-semibold"
                                style={{ background: "#3b82f620", color: "#60a5fa" }}>Ack</button>
                              <button onClick={() => handleAlertTransition(a.id, "resolved")}
                                className="rounded-md px-2 py-1 text-[11px] font-semibold"
                                style={{ background: "#22c55e20", color: "#86efac" }}>Resolve</button>
                            </>
                          )}
                          {a.status === "acknowledged" && (
                            <button onClick={() => handleAlertTransition(a.id, "resolved")}
                              className="rounded-md px-2 py-1 text-[11px] font-semibold"
                              style={{ background: "#22c55e20", color: "#86efac" }}>Resolve</button>
                          )}
                        </div>
                      </div>
                      <p className="mt-1 text-[11px]" style={{ color: "#64748b" }}>{new Date(a.created_at).toLocaleString()}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Recent Readings */}
          <div className="rounded-xl border p-5" style={{ background: "#1a2035", borderColor: "#2a3654" }}>
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold uppercase tracking-wider" style={{ color: "#94a3b8" }}>Readings</h3>
              <span className="text-xs" style={{ color: "#64748b" }}>{pagination?.total || 0} total</span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr style={{ borderBottom: "1px solid #2a3654" }}>
                    {["Time", "Voltage", "Current", "Temp", "Status"].map((h) => (
                      <th key={h} className="px-2 py-2 text-left text-[10px] font-semibold uppercase tracking-wider" style={{ color: "#64748b" }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {readings.map((r: any) => (
                    <tr key={r.reading_id} style={{ borderBottom: "1px solid #1e293b" }}>
                      <td className="px-2 py-2" style={{ color: "#94a3b8" }}>
                        {new Date(r.timestamp).toLocaleTimeString()}
                      </td>
                      <td className="px-2 py-2 font-mono" style={{ color: "#e2e8f0" }}>{r.voltage.toFixed(1)}V</td>
                      <td className="px-2 py-2 font-mono" style={{ color: "#e2e8f0" }}>{r.current.toFixed(2)}A</td>
                      <td className="px-2 py-2 font-mono" style={{ color: "#e2e8f0" }}>{r.temperature.toFixed(1)}&deg;C</td>
                      <td className="px-2 py-2">
                        {r.has_anomalies ? (
                          <span className="rounded px-1.5 py-0.5 text-[10px] font-bold" style={{ background: "#ef444420", color: "#fca5a5" }}>
                            {r.anomalies.map((a: any) => a.rule_type).join(", ")}
                          </span>
                        ) : (
                          <span className="rounded px-1.5 py-0.5 text-[10px] font-bold" style={{ background: "#22c55e15", color: "#86efac" }}>
                            OK
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {pagination && pagination.total_pages > 1 && (
              <div className="mt-4 flex items-center justify-center gap-3">
                <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-30"
                  style={{ background: "#0f172a", color: "#94a3b8", border: "1px solid #2a3654" }}>Prev</button>
                <span className="text-xs" style={{ color: "#64748b" }}>Page {page} / {pagination.total_pages}</span>
                <button onClick={() => setPage((p) => Math.min(pagination.total_pages, p + 1))}
                  disabled={page === pagination.total_pages}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-30"
                  style={{ background: "#0f172a", color: "#94a3b8", border: "1px solid #2a3654" }}>Next</button>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
