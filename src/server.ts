import { createServer } from "http";
import next from "next";
import { Server as SocketIOServer } from "socket.io";
import Redis from "ioredis";
import { verifyToken } from "./lib/auth";
import { query } from "./lib/db";

const dev = process.env.NODE_ENV !== "production";
const port = parseInt(process.env.PORT || "3000", 10);

const app = next({ dev });
const handle = app.getRequestHandler();

app.prepare().then(() => {
  const httpServer = createServer((req, res) => {
    handle(req, res);
  });

  const io = new SocketIOServer(httpServer, {
    cors: { origin: "*", methods: ["GET", "POST"] },
    path: "/socket.io",
  });

  // Store io instance globally so API routes can emit events
  (globalThis as any).__io = io;

  // ============================================
  // Redis Pub/Sub Bridge
  // Subscribe to Redis channels from the worker and forward to Socket.io
  // This is the key: worker publishes to Redis, server forwards to clients
  // ============================================
  const subscriber = new Redis(process.env.REDIS_URL || "redis://localhost:6379");

  subscriber.subscribe(
    "sensor:status",
    "alert:new",
    "alert:update",
    "alert:escalated",
    (err) => {
      if (err) console.error("Redis subscribe error:", err);
      else console.log("Subscribed to Redis event channels");
    }
  );

  subscriber.on("message", (channel, message) => {
    try {
      const data = JSON.parse(message);
      const zoneId = data.zoneId;

      switch (channel) {
        case "sensor:status":
          // Send to the correct zone room
          if (zoneId) io.to(`zone:${zoneId}`).emit("sensor:status", data);
          // Also send to supervisors
          io.to("supervisor").emit("sensor:status", data);
          break;

        case "alert:new":
          if (zoneId) io.to(`zone:${zoneId}`).emit("alert:new", data);
          io.to("supervisor").emit("alert:new", data);
          break;

        case "alert:update":
          if (zoneId) io.to(`zone:${zoneId}`).emit("alert:update", data);
          io.to("supervisor").emit("alert:update", data);
          break;

        case "alert:escalated":
          if (zoneId) io.to(`zone:${zoneId}`).emit("alert:escalated", data);
          io.to("supervisor").emit("alert:escalated", data);
          break;
      }
    } catch (err) {
      console.error("Error forwarding Redis message to Socket.io:", err);
    }
  });

  // ============================================
  // Socket.io Authentication & Zone Rooms
  // ============================================
  io.use(async (socket, next) => {
    const token = socket.handshake.auth.token;
    if (!token) return next(new Error("Authentication required"));

    try {
      const payload = verifyToken(token);
      const user = await query<any>(
        `SELECT o.id, o.role,
                COALESCE(array_agg(oz.zone_id) FILTER (WHERE oz.zone_id IS NOT NULL), '{}') as zone_ids
         FROM operators o
         LEFT JOIN operator_zones oz ON o.id = oz.operator_id
         WHERE o.id = $1
         GROUP BY o.id`,
        [payload.userId]
      );
      if (!user[0]) return next(new Error("User not found"));

      socket.data.userId = user[0].id;
      socket.data.role = user[0].role;
      socket.data.zoneIds = user[0].zone_ids;
      next();
    } catch {
      next(new Error("Invalid token"));
    }
  });

  io.on("connection", (socket) => {
    console.log(`Socket connected: ${socket.data.userId} (${socket.data.role})`);

    // Join zone-specific rooms for scoped event delivery
    if (socket.data.role === "supervisor") {
      socket.join("supervisor");
      // Supervisors join ALL zone rooms
      query<any>("SELECT id FROM zones").then((zones) => {
        zones.forEach((z) => socket.join(`zone:${z.id}`));
      });
    } else {
      const zoneIds: string[] = socket.data.zoneIds;
      zoneIds.forEach((zid) => socket.join(`zone:${zid}`));
    }

    socket.on("disconnect", () => {
      console.log(`Socket disconnected: ${socket.data.userId}`);
    });
  });

  httpServer.listen(port, () => {
    console.log(`GridWatch server running on http://localhost:${port}`);
  });
});
