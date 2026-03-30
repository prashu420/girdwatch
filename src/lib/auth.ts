import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { query, queryOne } from "./db";

const JWT_SECRET = process.env.JWT_SECRET || "gridwatch-dev-secret";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: "operator" | "supervisor";
  supervisor_id: string | null;
  zone_ids: string[];
}

export interface TokenPayload {
  userId: string;
  role: string;
}

export function signToken(payload: TokenPayload): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "24h" });
}

export function verifyToken(token: string): TokenPayload {
  return jwt.verify(token, JWT_SECRET) as TokenPayload;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function comparePassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function getAuthUser(token: string): Promise<AuthUser | null> {
  try {
    const payload = verifyToken(token);
    const user = await queryOne<any>(
      `SELECT o.id, o.name, o.email, o.role, o.supervisor_id,
              COALESCE(array_agg(oz.zone_id) FILTER (WHERE oz.zone_id IS NOT NULL), '{}') as zone_ids
       FROM operators o
       LEFT JOIN operator_zones oz ON o.id = oz.operator_id
       WHERE o.id = $1
       GROUP BY o.id`,
      [payload.userId]
    );
    if (!user) return null;
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      supervisor_id: user.supervisor_id,
      zone_ids: user.zone_ids,
    };
  } catch {
    return null;
  }
}

export function extractToken(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7);
  return null;
}

/** Build a WHERE clause fragment for zone isolation */
export function zoneFilter(user: AuthUser, tableAlias: string = ""): { clause: string; params: string[] } {
  if (user.role === "supervisor") {
    return { clause: "TRUE", params: [] };
  }
  const prefix = tableAlias ? `${tableAlias}.` : "";
  return {
    clause: `${prefix}zone_id = ANY($ZONE_PARAM)`,
    params: user.zone_ids,
  };
}

/** Middleware helper: authenticate and return user or error response */
export async function authenticate(request: Request): Promise<AuthUser | Response> {
  const token = extractToken(request);
  if (!token) {
    return new Response(JSON.stringify({ error: "Authentication required" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  const user = await getAuthUser(token);
  if (!user) {
    return new Response(JSON.stringify({ error: "Invalid token" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  return user;
}
