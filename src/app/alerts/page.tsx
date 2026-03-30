"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import Navbar from "@/components/dashboard/Navbar";
import { api } from "@/lib/api-client";
import { connectSocket } from "@/lib/socket-client";

interface Alert {
  id: string;
  sensor_id: string;
  sensor_name: string;
  zone_name: string;
  severity: string;
  status: string;
  rule_type: string;
  escalated: boolean;
  suppressed: boolean;
  created_at: string;
  anomaly_details: any;
}

const SEVERITY_STYLES: Record<string, { color: string; bg: string }> = {
  critical: { color: "#fca5a5", bg: "#ef444420" },
  warning: { color: "#fde047", bg: "#eab30820" },
};

const STATUS_STYLES: Record<string, { color: string; bg: string }> = {
  open: { color: "#fca5a5", bg: "#ef444415" },
  acknowledged: { color: "#93c5fd", bg: "#3b82f615" },
  resolved: { color: "#86efac", bg: "#22c55e15" },
};

const RULE_LABELS: Record<string, string> = {
  threshold: "Threshold Breach",
  rate_of_change: "Rate Spike",
  pattern_absence: "Silent Sensor",
};

export default function AlertsPage() {
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState({ status: "", severity: "" });
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const router = useRouter();

  const fetchAlerts = useCallback(async () => {
    try {
      const params: Record<string, string> = { page: String(page) };
      if (filter.status) params.status = filter.status;
      if (filter.severity) params.severity = filter.severity;
      const data = await api.getAlerts(params);
      setAlerts(data.alerts);
      setTotalPages(data.pagination.total_pages);
      setTotal(data.pagination.total);
    } catch (err: any) {
      if (err.message?.includes("Authentication")) router.push("/");
    } finally {
      setLoading(false);
    }
  }, [page, filter, router]);

  useEffect(() => {
    fetchAlerts();
    const token = localStorage.getItem("gridwatch_token");
    if (!token) return;
    const socket = connectSocket(token);
    socket.on("alert:new", fetchAlerts);
    socket.on("alert:update", fetchAlerts);
    socket.on("alert:escalated", fetchAlerts);

    // Auto-refresh every 10 seconds as fallback
    const interval = setInterval(fetchAlerts, 10_000);

    return () => {
      socket.off("alert:new");
      socket.off("alert:update");
      socket.off("alert:escalated");
      clearInterval(interval);
    };
  }, [fetchAlerts]);

  async function handleTransition(alertId: string, newStatus: string) {
    try {
      await api.updateAlert(alertId, newStatus);
      fetchAlerts();
    } catch (err: any) {
      window.alert(err.message);
    }
  }

  function timeAgo(dateStr: string) {
    const diff = Date.now() - new Date(dateStr).getTime();
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
  }

  return (
    <div className="min-h-screen" style={{ background: "#0a0e1a" }}>
      <Navbar />
      <main className="p-6">
        {/* Header + Filters */}
        <div className="mb-6 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-bold" style={{ color: "#f1f5f9" }}>Alerts</h2>
            <p className="mt-0.5 text-sm" style={{ color: "#64748b" }}>{total} total alerts</p>
          </div>
          <div className="flex gap-2">
            {["", "open", "acknowledged", "resolved"].map((s) => (
              <button
                key={s}
                onClick={() => { setFilter((f) => ({ ...f, status: s })); setPage(1); }}
                className="rounded-lg px-3 py-1.5 text-sm font-medium transition-all"
                style={{
                  background: filter.status === s ? "#3b82f620" : "#1a2035",
                  color: filter.status === s ? "#60a5fa" : "#94a3b8",
                  border: `1px solid ${filter.status === s ? "#3b82f640" : "#2a3654"}`,
                }}
              >
                {s || "All"}
              </button>
            ))}
            <div className="mx-1" style={{ width: "1px", background: "#2a3654" }} />
            {["", "critical", "warning"].map((s) => (
              <button
                key={s}
                onClick={() => { setFilter((f) => ({ ...f, severity: s })); setPage(1); }}
                className="rounded-lg px-3 py-1.5 text-sm font-medium transition-all"
                style={{
                  background: filter.severity === s ? (s === "critical" ? "#ef444420" : s === "warning" ? "#eab30820" : "#3b82f620") : "#1a2035",
                  color: filter.severity === s ? (s === "critical" ? "#fca5a5" : s === "warning" ? "#fde047" : "#60a5fa") : "#94a3b8",
                  border: `1px solid ${filter.severity === s ? (s === "critical" ? "#ef444440" : s === "warning" ? "#eab30840" : "#3b82f640") : "#2a3654"}`,
                }}
              >
                {s || "All Severity"}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-20">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-blue-500 border-t-transparent" />
          </div>
        ) : alerts.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border py-20" style={{ background: "#1a2035", borderColor: "#2a3654" }}>
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#64748b" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
            </svg>
            <p className="mt-4 text-sm" style={{ color: "#64748b" }}>No alerts found</p>
          </div>
        ) : (
          <div className="space-y-2">
            {alerts.map((a) => {
              const sevStyle = SEVERITY_STYLES[a.severity] || SEVERITY_STYLES.warning;
              const statStyle = STATUS_STYLES[a.status] || STATUS_STYLES.open;
              return (
                <div
                  key={a.id}
                  className="flex items-center gap-4 rounded-xl border p-4 transition-all hover:border-blue-500/20"
                  style={{
                    background: a.escalated ? "#f9731608" : "#1a2035",
                    borderColor: a.escalated ? "#f9731640" : "#2a3654",
                  }}
                >
                  {/* Severity indicator */}
                  <div className="flex flex-col items-center gap-1" style={{ minWidth: "60px" }}>
                    <span className="rounded-md px-2 py-1 text-[11px] font-bold uppercase tracking-wider" style={{ background: sevStyle.bg, color: sevStyle.color }}>
                      {a.severity}
                    </span>
                    {a.escalated && (
                      <span className="text-[10px] font-bold" style={{ color: "#f97316" }}>ESCALATED</span>
                    )}
                  </div>

                  {/* Alert info */}
                  <div className="flex-1">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => router.push(`/sensors/${a.sensor_id}`)}
                        className="text-sm font-semibold hover:underline"
                        style={{ color: "#e2e8f0" }}
                      >
                        {a.sensor_name}
                      </button>
                      <span className="rounded px-1.5 py-0.5 text-[10px] font-medium" style={{ background: "#3b82f615", color: "#93c5fd" }}>
                        {RULE_LABELS[a.rule_type] || a.rule_type}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center gap-3 text-xs" style={{ color: "#64748b" }}>
                      <span>{a.zone_name}</span>
                      <span>{timeAgo(a.created_at)}</span>
                    </div>
                  </div>

                  {/* Status badge */}
                  <span className="rounded-lg px-3 py-1 text-xs font-semibold uppercase tracking-wide" style={{ background: statStyle.bg, color: statStyle.color }}>
                    {a.status}
                  </span>

                  {/* Action buttons */}
                  <div className="flex gap-2" style={{ minWidth: "140px", justifyContent: "flex-end" }}>
                    {a.status === "open" && (
                      <>
                        <button
                          onClick={() => handleTransition(a.id, "acknowledged")}
                          className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-all"
                          style={{ background: "#3b82f620", color: "#60a5fa", border: "1px solid #3b82f640" }}
                          onMouseEnter={(e) => { e.currentTarget.style.background = "#3b82f640"; }}
                          onMouseLeave={(e) => { e.currentTarget.style.background = "#3b82f620"; }}
                        >
                          Acknowledge
                        </button>
                        <button
                          onClick={() => handleTransition(a.id, "resolved")}
                          className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-all"
                          style={{ background: "#22c55e20", color: "#86efac", border: "1px solid #22c55e40" }}
                          onMouseEnter={(e) => { e.currentTarget.style.background = "#22c55e40"; }}
                          onMouseLeave={(e) => { e.currentTarget.style.background = "#22c55e20"; }}
                        >
                          Resolve
                        </button>
                      </>
                    )}
                    {a.status === "acknowledged" && (
                      <button
                        onClick={() => handleTransition(a.id, "resolved")}
                        className="rounded-lg px-3 py-1.5 text-xs font-semibold transition-all"
                        style={{ background: "#22c55e20", color: "#86efac", border: "1px solid #22c55e40" }}
                        onMouseEnter={(e) => { e.currentTarget.style.background = "#22c55e40"; }}
                        onMouseLeave={(e) => { e.currentTarget.style.background = "#22c55e20"; }}
                      >
                        Resolve
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="mt-6 flex items-center justify-center gap-3">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1}
              className="rounded-lg px-4 py-2 text-sm font-medium transition-all disabled:opacity-30"
              style={{ background: "#1a2035", color: "#94a3b8", border: "1px solid #2a3654" }}
            >
              Previous
            </button>
            <span className="text-sm" style={{ color: "#64748b" }}>
              Page {page} of {totalPages}
            </span>
            <button
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page === totalPages}
              className="rounded-lg px-4 py-2 text-sm font-medium transition-all disabled:opacity-30"
              style={{ background: "#1a2035", color: "#94a3b8", border: "1px solid #2a3654" }}
            >
              Next
            </button>
          </div>
        )}
      </main>
    </div>
  );
}
