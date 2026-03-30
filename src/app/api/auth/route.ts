import { NextRequest, NextResponse } from "next/server";
import { queryOne } from "@/lib/db";
import { comparePassword, signToken } from "@/lib/auth";

/**
 * POST /api/auth — Login
 * Body: { email, password }
 * Returns: { token, user }
 */
export async function POST(request: NextRequest) {
  const { email, password } = await request.json();
  if (!email || !password) {
    return NextResponse.json({ error: "Email and password required" }, { status: 400 });
  }

  const user = await queryOne<any>(
    `SELECT o.id, o.name, o.email, o.role, o.password_hash, o.supervisor_id,
            COALESCE(array_agg(oz.zone_id) FILTER (WHERE oz.zone_id IS NOT NULL), '{}') as zone_ids
     FROM operators o
     LEFT JOIN operator_zones oz ON o.id = oz.operator_id
     WHERE o.email = $1
     GROUP BY o.id`,
    [email]
  );

  if (!user || !(await comparePassword(password, user.password_hash))) {
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }

  const token = signToken({ userId: user.id, role: user.role });

  return NextResponse.json({
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      zone_ids: user.zone_ids,
    },
  });
}
