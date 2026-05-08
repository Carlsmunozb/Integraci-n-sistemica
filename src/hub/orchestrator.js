import { config } from "../config.js";
import { CrmConnector } from "../connectors/crm.js";
import { FinanceConnector } from "../connectors/finance.js";
import { PagaCuotasConnector } from "../connectors/pagacuotas.js";
import { AtInformaConnector } from "../connectors/atInforma.js";
import { hashObject, uuid } from "../lib/ids.js";
import { HttpError } from "../lib/errors.js";

export class Orchestrator {
  constructor(store) {
    this.store = store;
    this.crm = new CrmConnector(config.services.crm);
    this.finance = new FinanceConnector(config.services.finance);
    this.pagacuotas = new PagaCuotasConnector(config.services.pagacuotas);
    this.atInforma = new AtInformaConnector(config.services.atInforma);
  }

  async handleOpportunityAccepted(event) {
    validateOpportunityAccepted(event);

    const correlationId = event.correlation_id || uuid();
    const { customer, proposal, opportunity_id: opportunityId, lead_id: leadId } = event.payload;

    this.store.upsertProcess(correlationId, {
      global_status: "PROPOSAL_ACCEPTED",
      source_event: event,
      ids: { lead_id: leadId, opportunity_id: opportunityId },
      customer,
      proposal,
    });

    this.store.appendStep(correlationId, { step: "crm.opportunity.accepted", status: "DONE" });

    const debtor = await this.runStep(correlationId, "finance.createEconomicCustomer", () =>
      this.finance.createEconomicCustomer({
        customer,
        correlationId,
        idempotencyKey: `finance.customer:${hashObject({ correlationId, customer })}`,
      })
    );

    const debtorId = debtor.debtor_id || debtor.customer_id || debtor.id;
    this.store.upsertProcess(correlationId, {
      global_status: "FINANCIAL_ONBOARDING",
      ids: mergeIds(this.store.getProcess(correlationId), { debtor_id: debtorId, customer_id: debtor.customer_id || debtorId }),
    });

    const contract = await this.runStep(correlationId, "finance.createContract", () =>
      this.finance.createContract({
        debtorId,
        proposal,
        customer,
        opportunityId,
        correlationId,
        idempotencyKey: `finance.contract:${correlationId}`,
      })
    );

    const contractId = contract.contract_id || contract.id;
    this.store.upsertProcess(correlationId, {
      ids: mergeIds(this.store.getProcess(correlationId), { contract_id: contractId }),
    });

    const installment = await this.runStep(correlationId, "finance.createInitialInstallment", () =>
      this.finance.createInitialInstallment({
        contractId,
        proposal,
        correlationId,
        idempotencyKey: `finance.initialInstallment:${correlationId}`,
      })
    );

    const installmentId = installment.installment_id || installment.id;
    this.store.upsertProcess(correlationId, {
      ids: mergeIds(this.store.getProcess(correlationId), { installment_id: installmentId }),
    });

    const paymentOrder = await this.runStep(correlationId, "pagacuotas.createPaymentOrder", () =>
      this.pagacuotas.createPaymentOrder({
        customer: { ...customer, debtor_id: debtorId },
        contractId,
        installmentId,
        amount: proposal.initial_fee_amount,
        currency: proposal.currency,
        correlationId,
        idempotencyKey: `pagacuotas.paymentOrder:${correlationId}`,
      })
    );

    await this.runStep(correlationId, "crm.markFinancialOnboardingStarted", () =>
      this.crm.markFinancialOnboardingStarted({ opportunityId, correlationId })
    );

    const process = this.store.upsertProcess(correlationId, {
      global_status: "INITIAL_PAYMENT_PENDING",
      ids: mergeIds(this.store.getProcess(correlationId), {
        payment_order_id: paymentOrder.payment_order_id,
      }),
      payment_url: paymentOrder.payment_url,
    });

    this.store.enqueue({
      event_id: uuid(),
      event_type: "payments.initial.pending.v1",
      correlation_id: correlationId,
      payload: {
        contract_id: contractId,
        installment_id: installmentId,
        amount: proposal.initial_fee_amount,
        currency: proposal.currency || "CLP",
        payment_url: paymentOrder.payment_url,
      },
    });

    return process;
  }

  async handleInitialPaid(event) {
    validateInitialPaid(event);

    const correlationId = event.correlation_id;
    const process = this.store.getProcess(correlationId) || this.store.upsertProcess(correlationId, {});
    const payment = event.payload;

    this.store.upsertProcess(correlationId, {
      global_status: "INITIAL_PAYMENT_CONFIRMED",
      ids: mergeIds(process, {
        payment_id: payment.payment_id,
        contract_id: payment.contract_id,
        installment_id: payment.installment_id,
      }),
    });

    await this.runStep(correlationId, "finance.confirmPayment", () =>
      this.finance.confirmPayment({
        payment,
        correlationId,
        idempotencyKey: `finance.confirmPayment:${payment.payment_id}`,
      })
    );

    await this.runStep(correlationId, "finance.activateContract", () =>
      this.finance.activateContract({
        contractId: payment.contract_id,
        correlationId,
        idempotencyKey: `finance.activateContract:${payment.contract_id}`,
      })
    );

    this.store.upsertProcess(correlationId, { global_status: "CONTRACT_ACTIVE" });

    const current = this.store.getProcess(correlationId);
    const legalCase = await this.runStep(correlationId, "atInforma.createLegalCase", () =>
      this.atInforma.createLegalCase({
        customer: current.customer || {},
        proposal: current.proposal || {},
        financeIds: current.ids,
        payment,
        correlationId,
        idempotencyKey: `atinforma.legalCase:${correlationId}`,
      })
    );

    const legalCaseId = legalCase.legal_case_id || legalCase.caseId || legalCase.id;
    this.store.upsertProcess(correlationId, {
      ids: mergeIds(this.store.getProcess(correlationId), { legal_case_id: legalCaseId }),
    });

    await this.runStep(correlationId, "crm.markServiceStarted", () =>
      this.crm.markServiceStarted({
        opportunityId: this.store.getProcess(correlationId).ids.opportunity_id,
        legalCaseId,
        correlationId,
      })
    );

    return this.store.upsertProcess(correlationId, { global_status: "SERVICE_STARTED" });
  }

  async processOutbox() {
    const now = Date.now();
    const events = this.store
      .listOutbox()
      .filter((event) => event.status !== "DONE" && new Date(event.available_at).getTime() <= now);

    const results = [];
    for (const event of events) {
      try {
        this.store.audit({ type: "outbox.processed", event_type: event.event_type, correlation_id: event.correlation_id });
        this.store.markOutboxDone(event.event_id);
        results.push({ event_id: event.event_id, ok: true });
      } catch (error) {
        if ((event.attempts || 0) + 1 >= config.outbox.maxAttempts) {
          this.store.moveToDlq(event, error);
        } else {
          this.store.rescheduleOutbox(event.event_id, error, retryDelay(event.attempts || 0));
        }
        results.push({ event_id: event.event_id, ok: false, error: error.message });
      }
    }
    return results;
  }

  async runStep(correlationId, step, fn) {
    try {
      const result = await fn();
      this.store.appendStep(correlationId, { step, status: "DONE", result });
      return result;
    } catch (error) {
      this.store.appendError(correlationId, {
        step,
        message: error.message,
        code: error.code,
        system: error.system,
        operation: error.operation,
        details: error.details,
      });
      throw error;
    }
  }
}

function validateOpportunityAccepted(event) {
  if (event.event_type !== "crm.opportunity.accepted.v1") {
    throw new HttpError(400, "INVALID_EVENT_TYPE", "Expected crm.opportunity.accepted.v1");
  }
  const payload = event.payload || {};
  if (!payload.opportunity_id) throw new HttpError(400, "MISSING_OPPORTUNITY_ID", "payload.opportunity_id is required");
  if (!payload.customer?.email && !payload.customer?.tax_id) {
    throw new HttpError(400, "MISSING_CUSTOMER_IDENTIFIER", "customer.email or customer.tax_id is required");
  }
  if (!payload.proposal?.initial_fee_amount) {
    throw new HttpError(400, "MISSING_INITIAL_FEE", "proposal.initial_fee_amount is required");
  }
}

function validateInitialPaid(event) {
  if (event.event_type !== "payments.initial.paid.v1") {
    throw new HttpError(400, "INVALID_EVENT_TYPE", "Expected payments.initial.paid.v1");
  }
  const payload = event.payload || {};
  for (const field of ["payment_id", "contract_id", "installment_id", "amount"]) {
    if (!payload[field]) throw new HttpError(400, "MISSING_FIELD", `payload.${field} is required`);
  }
  if (!event.correlation_id) throw new HttpError(400, "MISSING_CORRELATION_ID", "correlation_id is required");
}

function mergeIds(process, ids) {
  return { ...(process?.ids || {}), ...ids };
}

function retryDelay(attempts) {
  const jitter = Math.floor(Math.random() * 250);
  return config.outbox.baseDelayMs * 2 ** attempts + jitter;
}
