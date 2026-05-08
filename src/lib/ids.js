import crypto from "node:crypto";

export function uuid() {
  return crypto.randomUUID();
}

export function hashObject(value) {
  return crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function idempotencyKey(prefix, payload) {
  return `${prefix}:${hashObject(payload)}`;
}
