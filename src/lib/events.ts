import type { Server as SocketIOServer } from "socket.io";
import redis from "./redis";

/** Get the Socket.IO server instance */
function getIO(): SocketIOServer | null {
  return (globalThis as any).__io ?? null;
}

/** Emit a sensor state change event to the correct zone room */
export function emitSensorUpdate(zoneId: string, data: {
  sensorId: string;
  status: string;
  previousStatus: string;
}) {
  const io = getIO();
  if (io) {
    io.to(`zone:${zoneId}`).emit("sensor:status", data);
  }
  // Also publish to Redis for worker processes
  redis.publish("sensor:status", JSON.stringify({ zoneId, ...data }));
}

/** Emit a new alert event to the correct zone room */
export function emitNewAlert(zoneId: string, data: {
  alertId: string;
  sensorId: string;
  severity: string;
  ruleType: string;
}) {
  const io = getIO();
  if (io) {
    io.to(`zone:${zoneId}`).emit("alert:new", data);
  }
  redis.publish("alert:new", JSON.stringify({ zoneId, ...data }));
}

/** Emit alert status change */
export function emitAlertUpdate(zoneId: string, data: {
  alertId: string;
  status: string;
  previousStatus: string;
}) {
  const io = getIO();
  if (io) {
    io.to(`zone:${zoneId}`).emit("alert:update", data);
  }
  redis.publish("alert:update", JSON.stringify({ zoneId, ...data }));
}

/** Emit escalation event */
export function emitEscalation(zoneId: string, data: {
  alertId: string;
  escalatedTo: string;
}) {
  const io = getIO();
  if (io) {
    io.to(`zone:${zoneId}`).emit("alert:escalated", data);
    io.to("supervisor").emit("alert:escalated", data);
  }
  redis.publish("alert:escalated", JSON.stringify({ zoneId, ...data }));
}
