import { requestJson } from "../lib/http.js";

export class AtInformaConnector {
  constructor(config) {
    this.config = config;
  }

  async createLegalCase({ customer, proposal, financeIds, payment, correlationId, idempotencyKey }) {
    const body = {
      idempotency_key: idempotencyKey,
      correlation_id: correlationId,
      customer: {
        full_name: customer.full_name,
        email: customer.email,
        phone: customer.phone,
        tax_id: customer.tax_id,
      },
      proposal,
      finance: financeIds,
      payment,
    };

    const attempts = [
      "/api/v1/legal-cases",
      "/api/legal-cases",
      "/legal-cases",
    ];

    let lastError = null;
    for (const path of attempts) {
      try {
        const response = await requestJson({
          system: "atInforma",
          operation: "createLegalCase",
          baseUrl: this.config.baseUrl,
          apiKey: this.config.apiKey,
          path,
          method: "POST",
          body,
        });
        return response.data;
      } catch (error) {
        lastError = error;
      }
    }

    return {
      legal_case_id: `legal:${correlationId}`,
      status: "PENDING_EXTERNAL_CREATION",
      fallback: true,
      last_error: lastError?.message,
    };
  }
}
