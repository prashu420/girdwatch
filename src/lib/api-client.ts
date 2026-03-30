const BASE_URL = typeof window !== "undefined" ? "" : "http://localhost:3000";

function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("gridwatch_token");
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;

  const res = await fetch(`${BASE_URL}${path}`, { ...options, headers });
  if (!res.ok) {
    const body = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(body.error || `API error: ${res.status}`);
  }
  return res.json();
}

export const api = {
  // Auth
  login: (email: string, password: string) =>
    apiFetch<{ token: string; user: any }>("/api/auth", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),

  // Dashboard
  getDashboard: () => apiFetch<any>("/api/dashboard"),

  // Alerts
  getAlerts: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return apiFetch<any>(`/api/alerts${qs}`);
  },
  getAlert: (id: string) => apiFetch<any>(`/api/alerts/${id}`),
  updateAlert: (id: string, status: string) =>
    apiFetch<any>(`/api/alerts/${id}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),

  // Sensors
  getSensorHistory: (id: string, params: Record<string, string>) => {
    const qs = new URLSearchParams(params).toString();
    return apiFetch<any>(`/api/sensors/${id}/history?${qs}`);
  },

  // Suppressions
  createSuppression: (data: { sensor_id: string; start_time: string; end_time: string; reason?: string }) =>
    apiFetch<any>("/api/suppressions", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getSuppressions: (params?: Record<string, string>) => {
    const qs = params ? "?" + new URLSearchParams(params).toString() : "";
    return apiFetch<any>(`/api/suppressions${qs}`);
  },
};
