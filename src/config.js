import fs from "node:fs";
import path from "node:path";

loadDotEnv();

export const config = {
  port: Number(process.env.PORT || 5050),
  hubApiKey: process.env.HUB_API_KEY || "",
  dataFile: process.env.DATA_FILE || "./data/integration-state.json",
  outbox: {
    maxAttempts: Number(process.env.OUTBOX_MAX_ATTEMPTS || 5),
    baseDelayMs: Number(process.env.OUTBOX_BASE_DELAY_MS || 500),
  },
  services: {
    crm: {
      baseUrl: process.env.CRM_BASE_URL || "",
      apiKey: process.env.CRM_API_KEY || "",
    },
    finance: {
      baseUrl: process.env.FINANCE_BASE_URL || "",
      apiKey: process.env.FINANCE_API_KEY || "",
    },
    pagacuotas: {
      baseUrl: process.env.PAGACUOTAS_BASE_URL || "",
      publicUrl: process.env.PAGACUOTAS_PUBLIC_URL || "",
      apiKey: process.env.PAGACUOTAS_API_KEY || "",
    },
    atInforma: {
      baseUrl: process.env.ATINFORMA_BASE_URL || "",
      apiKey: process.env.ATINFORMA_API_KEY || "",
    },
  },
};

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;

  const content = fs.readFileSync(envPath, "utf8");
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const separator = trimmed.indexOf("=");
    if (separator === -1) continue;

    const key = trimmed.slice(0, separator).trim();
    let value = trimmed.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = value;
  }
}
