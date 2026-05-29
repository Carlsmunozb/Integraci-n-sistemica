import { Redis } from "ioredis";
import type { ConnectionOptions } from "bullmq";

const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";

// maxRetriesPerRequest: null required by BullMQ.
// retryStrategy: give up after 3 attempts so a missing Redis instance fails
// fast instead of hanging the request indefinitely.
//
// Cast a ConnectionOptions: BullMQ bundlea su propia copia de ioredis dentro
// de node_modules y los tipos divergen estructuralmente con el ioredis top
// level (ConnectorConstructor.connecting es protected). Funcionalmente la
// instancia es válida; el cast hace explícito que se consume vía BullMQ.
export const connection = new Redis(redisUrl, {
  maxRetriesPerRequest: null,
  lazyConnect: true,
  retryStrategy(times) {
    if (times > 3) return null; // null = stop retrying, connection emits error
    return Math.min(times * 300, 1000);
  },
}) as unknown as ConnectionOptions;
