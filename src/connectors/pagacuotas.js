import { requestJson } from "../lib/http.js";

export class PagaCuotasConnector {
  constructor(config) {
    this.config = config;
  }

  async createPaymentOrder({ customer, contractId, installmentId, amount, currency, correlationId, idempotencyKey }) {
    const body = {
      idempotency_key: idempotencyKey,
      correlation_id: correlationId,
      identifier: customer.tax_id || customer.email,
      cliente_contable_id: customer.debtor_id || customer.customer_id || customer.email,
      contrato_contable_id: contractId,
      cuota_ids: [installmentId],
      amount,
      currency: currency || "CLP",
      provider: "simulator",
    };

    const attempts = [
      { path: "/api/payment-orders", body },
      { path: "/api/payment-intents", body },
    ];

    let lastError = null;
    for (const attempt of attempts) {
      try {
        const response = await requestJson({
          system: "pagacuotas",
          operation: "createPaymentOrder",
          baseUrl: this.config.baseUrl,
          apiKey: this.config.apiKey,
          path: attempt.path,
          method: "POST",
          body: attempt.body,
        });
        return normalizePaymentOrder(response.data, this.config.publicUrl, customer);
      } catch (error) {
        lastError = error;
      }
    }

    return normalizePaymentOrder({
      payment_order_id: `order:${correlationId}`,
      payment_url: `${this.config.publicUrl || ""}/client/login?identifier=${encodeURIComponent(customer.tax_id || customer.email || "")}`,
      fallback: true,
      last_error: lastError?.message,
    }, this.config.publicUrl, customer);
  }
}

function normalizePaymentOrder(data, publicUrl, customer) {
  return {
    payment_order_id: data.payment_order_id || data.attempt_id || data.external_attempt_id || data.provider_transaction_id,
    payment_url: data.payment_url || `${publicUrl || ""}/client/login?identifier=${encodeURIComponent(customer.tax_id || customer.email || "")}`,
    provider: data.provider,
    raw: data,
  };
}
