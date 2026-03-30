"use client";

import { useRouter, usePathname } from "next/navigation";
import { useEffect, useState } from "react";

const navItems = [
  { label: "Dashboard", href: "/dashboard", icon: "M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" },
  { label: "Alerts", href: "/alerts", icon: "M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" },
];

export default function Navbar() {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<any>({});

  useEffect(() => {
    const stored = localStorage.getItem("gridwatch_user");
    if (stored) setUser(JSON.parse(stored));
  }, []);

  function handleLogout() {
    localStorage.removeItem("gridwatch_token");
    localStorage.removeItem("gridwatch_user");
    router.push("/");
  }

  return (
    <header className="sticky top-0 z-50 border-b" style={{ background: "#111827ee", borderColor: "#2a3654", backdropFilter: "blur(12px)" }}>
      <div className="flex h-14 items-center justify-between px-6">
        <div className="flex items-center gap-8">
          {/* Logo */}
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg" style={{ background: "linear-gradient(135deg, #3b82f6, #8b5cf6)" }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                <path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z" />
              </svg>
            </div>
            <span className="text-base font-bold tracking-tight" style={{ color: "#f1f5f9" }}>GridWatch</span>
          </div>

          {/* Nav Links */}
          <nav className="flex gap-1">
            {navItems.map((item) => {
              const isActive = pathname === item.href || (item.href !== "/dashboard" && pathname.startsWith(item.href));
              return (
                <button
                  key={item.href}
                  onClick={() => router.push(item.href)}
                  className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-medium transition-all"
                  style={{
                    background: isActive ? "#3b82f620" : "transparent",
                    color: isActive ? "#60a5fa" : "#94a3b8",
                  }}
                  onMouseEnter={(e) => { if (!isActive) e.currentTarget.style.color = "#e2e8f0"; }}
                  onMouseLeave={(e) => { if (!isActive) e.currentTarget.style.color = "#94a3b8"; }}
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d={item.icon} />
                  </svg>
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>

        {/* User info */}
        <div className="flex items-center gap-4">
          <div className="text-right">
            <p className="text-sm font-medium" style={{ color: "#e2e8f0" }}>{user.name}</p>
            <p className="text-xs" style={{ color: "#64748b" }}>{user.role === "supervisor" ? "Supervisor" : "Operator"}</p>
          </div>
          <div className="flex h-8 w-8 items-center justify-center rounded-full text-xs font-bold" style={{ background: "#3b82f630", color: "#60a5fa" }}>
            {user.name?.split(" ").map((n: string) => n[0]).join("") || "?"}
          </div>
          <button
            onClick={handleLogout}
            className="rounded-lg px-3 py-1.5 text-sm transition-all"
            style={{ color: "#94a3b8" }}
            onMouseEnter={(e) => { e.currentTarget.style.color = "#ef4444"; }}
            onMouseLeave={(e) => { e.currentTarget.style.color = "#94a3b8"; }}
          >
            Logout
          </button>
        </div>
      </div>
    </header>
  );
}
