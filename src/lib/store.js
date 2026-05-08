import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";

const initialState = {
  processes: {},
  idempotency: {},
  outbox: [],
  dlq: [],
  audit: [],
};

export class Store {
  constructor(filePath = config.dataFile) {
    this.filePath = path.resolve(process.cwd(), filePath);
    this.state = this.read();
  }

  read() {
    if (!fs.existsSync(this.filePath)) return structuredClone(initialState);

    try {
      return { ...structuredClone(initialState), ...JSON.parse(fs.readFileSync(this.filePath, "utf8")) };
    } catch {
      return structuredClone(initialState);
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    fs.writeFileSync(this.filePath, JSON.stringify(this.state, null, 2));
  }

  audit(entry) {
    this.state.audit.push({ at: new Date().toISOString(), ...entry });
    this.save();
  }

  getProcess(correlationId) {
    return this.state.processes[correlationId] || null;
  }

  upsertProcess(correlationId, patch) {
    const current = this.state.processes[correlationId] || {
      correlation_id: correlationId,
      global_status: "LEAD_CREATED",
      ids: {},
      steps: [],
      errors: [],
      created_at: new Date().toISOString(),
    };

    this.state.processes[correlationId] = {
      ...current,
      ...patch,
      updated_at: new Date().toISOString(),
    };
    this.save();
    return this.state.processes[correlationId];
  }

  appendStep(correlationId, step) {
    const process = this.getProcess(correlationId) || this.upsertProcess(correlationId, {});
    process.steps.push({ at: new Date().toISOString(), ...step });
    process.updated_at = new Date().toISOString();
    this.save();
    return process;
  }

  appendError(correlationId, error) {
    const process = this.getProcess(correlationId) || this.upsertProcess(correlationId, {});
    process.errors.push({ at: new Date().toISOString(), ...error });
    process.global_status = "FAILED";
    process.updated_at = new Date().toISOString();
    this.save();
    return process;
  }

  getIdempotency(key) {
    return this.state.idempotency[key] || null;
  }

  setIdempotency(key, response) {
    this.state.idempotency[key] = {
      stored_at: new Date().toISOString(),
      response,
    };
    this.save();
  }

  enqueue(event) {
    this.state.outbox.push({
      attempts: 0,
      status: "PENDING",
      available_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
      ...event,
    });
    this.save();
  }

  listOutbox() {
    return this.state.outbox;
  }

  listDlq() {
    return this.state.dlq;
  }

  moveToDlq(event, error) {
    this.state.outbox = this.state.outbox.filter((item) => item.event_id !== event.event_id);
    this.state.dlq.push({
      ...event,
      status: "DLQ",
      failed_at: new Date().toISOString(),
      last_error: serializeError(error),
    });
    this.save();
  }

  markOutboxDone(eventId) {
    const item = this.state.outbox.find((event) => event.event_id === eventId);
    if (item) {
      item.status = "DONE";
      item.done_at = new Date().toISOString();
    }
    this.save();
  }

  rescheduleOutbox(eventId, error, delayMs) {
    const item = this.state.outbox.find((event) => event.event_id === eventId);
    if (item) {
      item.attempts += 1;
      item.status = "RETRY";
      item.available_at = new Date(Date.now() + delayMs).toISOString();
      item.last_error = serializeError(error);
    }
    this.save();
  }

  retryDlq(eventId) {
    const event = this.state.dlq.find((item) => item.event_id === eventId);
    if (!event) return null;

    this.state.dlq = this.state.dlq.filter((item) => item.event_id !== eventId);
    const retryEvent = { ...event, status: "PENDING", attempts: 0, available_at: new Date().toISOString() };
    delete retryEvent.failed_at;
    this.state.outbox.push(retryEvent);
    this.save();
    return retryEvent;
  }
}

function serializeError(error) {
  return {
    message: error?.message || String(error),
    code: error?.code,
    system: error?.system,
    operation: error?.operation,
    details: error?.details,
  };
}
