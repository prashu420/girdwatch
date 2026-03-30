"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api-client";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const router = useRouter();

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      const { token, user } = await api.login(email, password);
      localStorage.setItem("gridwatch_token", token);
      localStorage.setItem("gridwatch_user", JSON.stringify(user));
      router.push("/dashboard");
    } catch (err: any) {
      setError(err.message || "Login failed");
    } finally {
      setLoading(false);
    }
  }

  function quickLogin(email: string) {
    setEmail(email);
    setPassword("password123");
  }

  return (
    <div className="flex min-h-screen items-center justify-center" style={{ background: "linear-gradient(135deg, #0a0e1a 0%, #111827 50%, #0f172a 100%)" }}>
      {/* Subtle grid background */}
      <div className="absolute inset-0 opacity-5" style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg width='60' height='60' viewBox='0 0 60 60' xmlns='http://www.w3.org/2000/svg'%3E%3Cg fill='none' fill-rule='evenodd'%3E%3Cg fill='%239C92AC' fill-opacity='0.4'%3E%3Cpath d='M36 34v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zm0-30V0h-2v4h-4v2h4v4h2V6h4V4h-4zM6 34v-4H4v4H0v2h4v4h2v-4h4v-2H6zM6 4V0H4v4H0v2h4v4h2V6h4V4H6z'/%3E%3C/g%3E%3C/g%3E%3C/svg%3E\")" }} />

      <div className="relative z-10 w-full max-w-md">
        {/* Logo / Header */}
        <div className="mb-8 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl" style={{ background: "linear-gradient(135deg, #3b82f6, #8b5cf6)" }}>
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
            </svg>
          </div>
          <h1 className="text-3xl font-bold tracking-tight" style={{ color: "#f1f5f9" }}>GridWatch</h1>
          <p className="mt-2 text-sm" style={{ color: "#64748b" }}>Real-Time Infrastructure Anomaly Detection</p>
        </div>

        {/* Login Card */}
        <div className="rounded-2xl border p-8" style={{ background: "#1a2035", borderColor: "#2a3654" }}>
          <form onSubmit={handleLogin} className="space-y-5">
            {error && (
              <div className="rounded-lg p-3 text-sm font-medium" style={{ background: "#991b1b20", color: "#fca5a5", border: "1px solid #991b1b40" }}>
                {error}
              </div>
            )}

            <div>
              <label className="mb-1.5 block text-sm font-medium" style={{ color: "#94a3b8" }}>
                Email
              </label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-lg border px-4 py-2.5 text-sm outline-none transition-all focus:ring-2"
                style={{
                  background: "#0f172a",
                  borderColor: "#2a3654",
                  color: "#f1f5f9",
                }}
                onFocus={(e) => { e.target.style.borderColor = "#3b82f6"; e.target.style.boxShadow = "0 0 0 3px rgba(59,130,246,0.1)"; }}
                onBlur={(e) => { e.target.style.borderColor = "#2a3654"; e.target.style.boxShadow = "none"; }}
                placeholder="Enter your email"
                required
              />
            </div>

            <div>
              <label className="mb-1.5 block text-sm font-medium" style={{ color: "#94a3b8" }}>
                Password
              </label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-lg border px-4 py-2.5 text-sm outline-none transition-all"
                style={{
                  background: "#0f172a",
                  borderColor: "#2a3654",
                  color: "#f1f5f9",
                }}
                onFocus={(e) => { e.target.style.borderColor = "#3b82f6"; e.target.style.boxShadow = "0 0 0 3px rgba(59,130,246,0.1)"; }}
                onBlur={(e) => { e.target.style.borderColor = "#2a3654"; e.target.style.boxShadow = "none"; }}
                placeholder="Enter your password"
                required
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg px-4 py-2.5 text-sm font-semibold text-white transition-all hover:shadow-lg disabled:opacity-50"
              style={{ background: "linear-gradient(135deg, #3b82f6, #2563eb)", boxShadow: "0 4px 14px rgba(59,130,246,0.3)" }}
            >
              {loading ? "Signing in..." : "Sign In"}
            </button>
          </form>

          {/* Quick login buttons */}
          <div className="mt-6 border-t pt-5" style={{ borderColor: "#2a3654" }}>
            <p className="mb-3 text-xs font-medium uppercase tracking-wider" style={{ color: "#64748b" }}>Demo Accounts</p>
            <div className="space-y-2">
              {[
                { email: "operator1@gridwatch.io", label: "Operator 1", desc: "Zone Alpha" },
                { email: "operator2@gridwatch.io", label: "Operator 2", desc: "Zone Beta" },
                { email: "supervisor@gridwatch.io", label: "Supervisor", desc: "All Zones" },
              ].map((account) => (
                <button
                  key={account.email}
                  onClick={() => quickLogin(account.email)}
                  className="flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left transition-all hover:border-blue-500/30"
                  style={{ background: "#0f172a", borderColor: "#2a3654" }}
                >
                  <div>
                    <span className="text-sm font-medium" style={{ color: "#e2e8f0" }}>{account.label}</span>
                    <span className="ml-2 text-xs" style={{ color: "#64748b" }}>{account.desc}</span>
                  </div>
                  <span className="text-xs" style={{ color: "#64748b" }}>{account.email}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
