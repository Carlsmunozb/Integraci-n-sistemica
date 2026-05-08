import http from "node:http";
import { config } from "./config.js";
import { Store } from "./lib/store.js";
import { HttpError } from "./lib/errors.js";
import { idempotencyKey, uuid } from "./lib/ids.js";
import { Orchestrator } from "./hub/orchestrator.js";

const store = new Store();
const orchestrator = new Orchestrator(store);

const server = http.createServer(async (req, res) => {
  const startedAt = Date.now();
  try {
    const response = await route(req);
    sendJson(res, response.statusCode || 200, response.body ?? response);
  } catch (error) {
    const status = error.status || 500;
    sendJson(res, status, {
      ok: false,
      code: error.code || "INTERNAL_ERROR",
      message: error.message || "Internal Server Error",
      details: error.details || null,
    });
  } finally {
    const durationMs = Date.now() - startedAt;
    console.log(`${req.method} ${req.url} ${durationMs}ms`);
  }
});

server.listen(config.port, () => {
  console.log(`Integration Hub listening on http://localhost:${config.port}`);
});

async function route(req) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const path = url.pathname;

  if (req.method === "GET" && path === "/health") {
    return {
      ok: true,
      status: "healthy",
      service: "integration-hub",
      version: "1.0.0",
      time: new Date().toISOString(),
    };
  }

  requireAuth(req);

  if (req.method === "POST" && path === "/api/v1/events/crm/opportunity-accepted") {
    return withIdempotency(req, async () => {
      const event = await readJson(req);
      event.event_id ||= uuid();
      event.event_type ||= "crm.opportunity.accepted.v1";
      event.occurred_at ||= new Date().toISOString();
      event.correlation_id ||= uuid();
      const process = await orchestrator.handleOpportunityAccepted(event);
      return { ok: true, process };
    });
  }

  if (req.method === "POST" && path === "/api/v1/orchestrations/onboard") {
    return withIdempotency(req, async () => {
      const body = await readJson(req);
      const event = {
        event_id: body.event_id || uuid(),
        event_type: "crm.opportunity.accepted.v1",
        occurred_at: body.occurred_at || new Date().toISOString(),
        correlation_id: body.correlation_id || uuid(),
        payload: body.payload || body,
      };
      const process = await orchestrator.handleOpportunityAccepted(event);
      return { ok: true, process };
    });
  }

  if (req.method === "POST" && path === "/api/v1/events/payments/initial-paid") {
    return withIdempotency(req, async () => {
      const event = await readJson(req);
      event.event_id ||= uuid();
      event.event_type ||= "payments.initial.paid.v1";
      event.occurred_at ||= new Date().toISOString();
      const process = await orchestrator.handleInitialPaid(event);
      return { ok: true, process };
    });
  }

  const processMatch = path.match(/^\/api\/v1\/processes\/([^/]+)$/);
  if (req.method === "GET" && processMatch) {
    const process = store.getProcess(decodeURIComponent(processMatch[1]));
    if (!process) throw new HttpError(404, "PROCESS_NOT_FOUND", "Process not found");
    return { ok: true, process };
  }

  if (req.method === "GET" && path === "/api/v1/processes") {
    return { ok: true, processes: Object.values(store.state.processes) };
  }

  if (req.method === "GET" && path === "/api/v1/outbox") {
    return { ok: true, outbox: store.listOutbox() };
  }

  if (req.method === "POST" && path === "/api/v1/outbox/process") {
    const results = await orchestrator.processOutbox();
    return { ok: true, results };
  }

  if (req.method === "GET" && path === "/api/v1/dlq") {
    return { ok: true, dlq: store.listDlq() };
  }

  const dlqRetryMatch = path.match(/^\/api\/v1\/dlq\/([^/]+)\/retry$/);
  if (req.method === "POST" && dlqRetryMatch) {
    const event = store.retryDlq(decodeURIComponent(dlqRetryMatch[1]));
    if (!event) throw new HttpError(404, "DLQ_EVENT_NOT_FOUND", "DLQ event not found");
    return { ok: true, event };
  }

  throw new HttpError(404, "NOT_FOUND", "Route not found");
}

async function withIdempotency(req, handler) {
  const bodyBuffer = await readBody(req);
  req.__bodyBuffer = bodyBuffer;

  const providedKey = req.headers["idempotency-key"];
  const key = providedKey || idempotencyKey(`${req.method}:${req.url}`, parseBody(bodyBuffer));
  const stored = store.getIdempotency(key);
  if (stored) return { statusCode: 200, body: { ...stored.response, idempotent_replay: true } };

  const response = await handler();
  store.setIdempotency(key, response);
  return { statusCode: 201, body: response };
}

function requireAuth(req) {
  if (!config.hubApiKey) return;
  const received = req.headers["x-hub-api-key"] || req.headers.authorization?.replace(/^Bearer\s+/i, "");
  if (received !== config.hubApiKey) {
    throw new HttpError(401, "UNAUTHORIZED", "Invalid or missing x-hub-api-key");
  }
}

async function readJson(req) {
  const buffer = req.__bodyBuffer || await readBody(req);
  return parseBody(buffer);
}

async function readBody(req) {
  if (req.__bodyBuffer) return req.__bodyBuffer;

  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function parseBody(buffer) {
  if (!buffer) return {};
  try {
    return JSON.parse(buffer);
  } catch {
    throw new HttpError(400, "INVALID_JSON", "Request body must be valid JSON");
  }
}

function sendJson(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body, null, 2));
}
