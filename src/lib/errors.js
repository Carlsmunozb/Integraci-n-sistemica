export class HttpError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class ConnectorError extends Error {
  constructor(system, operation, message, details = null) {
    super(message);
    this.system = system;
    this.operation = operation;
    this.details = details;
  }
}
