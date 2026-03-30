import Redis from "ioredis";

const redis = new Redis(process.env.REDIS_URL || "redis://localhost:6379", {
  maxRetriesPerRequest: 3,
  retryStrategy(times) {
    return Math.min(times * 200, 5000);
  },
});

redis.on("error", (err) => {
  console.error("Redis connection error:", err);
});

// Separate connection for subscriptions
export function createSubscriber(): Redis {
  return new Redis(process.env.REDIS_URL || "redis://localhost:6379");
}

export default redis;
