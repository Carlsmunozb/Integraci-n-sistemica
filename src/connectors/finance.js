import { requestJson } from "../lib/http.js";

export class FinanceConnector {
  constructor(config) {
    this.config = config;
  }

  async createEconomicCustomer({ customer, correlationId, idempotencyKey }) {
    const body = {
      idempotency_key: idempotencyKey,
      correlation_id: correlationId,
      full_name: customer.full_name,
      email: customer.email,
      phone: customer.phone,
      tax_id: customer.tax_id,
    };

    return this.postWithFallback({
      operation: "createEconomicCustomer",
      paths: ["/api/v1/economic-customers", "/economic-customers"],
      body,
      fallback: {
        debtor_id: `debtor:${customer.tax_id || customer.email}`,
        customer_id: `customer:${customer.tax_id || customer.email}`,
      },
    });
  }

  async createContract({ debtorId, proposal, customer, opportunityId, correlationId, idempotencyKey }) {
    const body = {
      idempotency_key: idempotencyKey,
      correlation_id: correlationId,
      debtor_id: debtorId,
      opportunity_id: opportunityId,
      service_code: proposal.service_code,
      currency: proposal.currency || "CLP",
      initial_fee_amount: proposal.initial_fee_amount,
      term_months: proposal.term_months,
      customer,
    };

    return this.postWithFallback({
      operation: "createContract",
      paths: ["/api/v1/contracts", "/contracts"],
      body,
      fallback: {
        contract_id: `contract:${correlationId}`,
        debtor_id: debtorId,
      },
    });
  }

  async createInitialInstallment({ contractId, proposal, correlationId, idempotencyKey }) {
    const body = {
      idempotency_key: idempotencyKey,
      correlation_id: correlationId,
      contract_id: contractId,
      amount: proposal.initial_fee_amount,
      currency: proposal.currency || "CLP",
      installment_type: "INITIAL",
    };

    return this.postWithFallback({
      operation: "createInitialInstallment",
      paths: [
        `/api/v1/contracts/${encodeURIComponent(contractId)}/initial-installment`,
        `/contracts/${encodeURIComponent(contractId)}/initial-installment`,
      ],
      body,
      fallback: {
        installment_id: `installment:${correlationId}:initial`,
        contract_id: contractId,
        amount: proposal.initial_fee_amount,
      },
    });
  }

  async confirmPayment({ payment, correlationId, idempotencyKey }) {
    const body = {
      idempotency_key: idempotencyKey,
      correlation_id: correlationId,
      payment_id: payment.payment_id,
      contract_id: payment.contract_id,
      installment_id: payment.installment_id,
      amount: payment.amount,
      currency: payment.currency || "CLP",
      paid_at: payment.paid_at,
      gateway_reference: payment.gateway_reference,
    };

    return this.postWithFallback({
      operation: "confirmPayment",
      paths: [
        "/api/v1/payments/confirmed",
        "/api/integrations/pagacuotas/payments/confirmed",
        "/payments/confirmed",
      ],
      body,
      fallback: { ok: true, status: "PAYMENT_REGISTERED" },
    });
  }

  async activateContract({ contractId, correlationId, idempotencyKey }) {
    const body = {
      idempotency_key: idempotencyKey,
      correlation_id: correlationId,
      contract_id: contractId,
    };

    return this.postWithFallback({
      operation: "activateContract",
      paths: [
        `/api/v1/contracts/${encodeURIComponent(contractId)}/activate`,
        `/contracts/${encodeURIComponent(contractId)}/activate`,
      ],
      body,
      fallback: { ok: true, contract_id: contractId, status: "ACTIVE" },
    });
  }

  async postWithFallback({ operation, paths, body, fallback }) {
    let lastError = null;
    for (const path of paths) {
      try {
        const response = await requestJson({
          system: "finance",
          operation,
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

    if (this.config.allowFallback !== false) return { ...fallback, fallback: true, last_error: lastError?.message };
    throw lastError;
  }
}
