import { requestJson } from "../lib/http.js";

export class CrmConnector {
  constructor(config) {
    this.config = config;
  }

  async markFinancialOnboardingStarted({ opportunityId, correlationId }) {
    return this.patchOpportunity(opportunityId, {
      status: "FINANCIAL_ONBOARDING",
      correlation_id: correlationId,
    });
  }

  async markServiceStarted({ opportunityId, legalCaseId, correlationId }) {
    return this.patchOpportunity(opportunityId, {
      status: "SERVICE_STARTED",
      legal_case_id: legalCaseId,
      correlation_id: correlationId,
    });
  }

  async patchOpportunity(opportunityId, body) {
    if (!opportunityId) return { skipped: true, reason: "missing opportunity_id" };
    if (!this.config.baseUrl) return { skipped: true, reason: "missing CRM_BASE_URL", body };

    const result = await requestJson({
      system: "crm",
      operation: "patchOpportunity",
      baseUrl: this.config.baseUrl,
      apiKey: this.config.apiKey,
      path: `/api/v1/opportunities/${encodeURIComponent(opportunityId)}`,
      method: "PATCH",
      body,
    });

    return result.data;
  }
}
