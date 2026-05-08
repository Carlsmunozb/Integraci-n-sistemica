import { ConnectorError } from "./errors.js";

export async function requestJson({ system, operation, baseUrl, path, method = "GET", apiKey = "", body, headers = {} }) {
  if (!baseUrl) {
    throw new ConnectorError(system, operation, `Missing base URL for ${system}`);
  }

  const url = `${baseUrl.replace(/\/$/, "")}${path}`;
  const requestHeaders = {
    Accept: "application/json",
    ...headers,
  };

  if (apiKey) requestHeaders["x-internal-api-key"] = apiKey;
  if (body !== undefined) requestHeaders["Content-Type"] = "application/json";

  const startedAt = Date.now();
  let response;
  let text;

  try {
    response = await fetch(url, {
      method,
      headers: requestHeaders,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    text = await response.text();
  } catch (error) {
    throw new ConnectorError(system, operation, `Network error calling ${url}: ${error.message}`, { url });
  }

  const durationMs = Date.now() - startedAt;
  const data = parseJson(text);

  if (!response.ok) {
    throw new ConnectorError(system, operation, `HTTP ${response.status} calling ${url}`, {
      url,
      status: response.status,
      duration_ms: durationMs,
      response: data ?? text,
    });
  }

  return {
    data: data ?? {},
    meta: {
      url,
      status: response.status,
      duration_ms: durationMs,
    },
  };
}

function parseJson(text) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
