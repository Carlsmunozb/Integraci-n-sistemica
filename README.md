# Integracion sistemica CRM + Finanzas + Cobranza + Juridico

Integration Hub para orquestar:

- NEXIO CRM
- SIS.CONTABLE / legal-finance-mvp
- PagaCuotas
- AT.Informa

El objetivo es automatizar el flujo completo: lead aceptado en CRM, alta financiera, creacion de orden de pago, confirmacion de pago inicial, activacion de contrato y creacion/reactivacion del caso juridico.

## Arquitectura

Este repositorio implementa una API liviana event-driven + comandos sin dependencias externas:

- API HTTP en Node.js nativo.
- Conectores configurables por variables de entorno.
- Idempotencia por `idempotency_key`.
- `correlation_id` transversal.
- Outbox persistido en JSON.
- DLQ para eventos fallidos.
- Reintentos exponenciales con jitter.
- Estado operacional por proceso.

## Ejecutar

```powershell
copy .env.example .env
npm start
```

Puerto por defecto: `5050`.

```text
GET http://localhost:5050/health
```

## Variables

```env
PORT=5050
HUB_API_KEY=change_me_hub_key

CRM_BASE_URL=http://localhost:3100
CRM_API_KEY=

FINANCE_BASE_URL=http://localhost:3001
FINANCE_API_KEY=change_me_pagacuotas_internal_key

PAGACUOTAS_BASE_URL=http://localhost:4000
PAGACUOTAS_API_KEY=
PAGACUOTAS_PUBLIC_URL=http://localhost:3000

ATINFORMA_BASE_URL=http://localhost:3001
ATINFORMA_API_KEY=change_me_pagacuotas_internal_key
```

Para produccion, apunta los `*_BASE_URL` a los dominios reales. Por ejemplo:

```env
ATINFORMA_BASE_URL=https://at-informa.vercel.app
```

## Endpoints principales

### Iniciar flujo desde oportunidad aceptada

```http
POST /api/v1/events/crm/opportunity-accepted
x-hub-api-key: change_me_hub_key
idempotency-key: crm-opp-456-accepted
content-type: application/json
```

```json
{
  "event_id": "evt-001",
  "event_type": "crm.opportunity.accepted.v1",
  "occurred_at": "2026-05-08T10:00:00Z",
  "correlation_id": "corr-001",
  "payload": {
    "lead_id": "crm-lead-123",
    "opportunity_id": "crm-opp-456",
    "customer": {
      "full_name": "Juan Perez",
      "email": "juan@email.com",
      "phone": "+56911111111",
      "tax_id": "11.111.111-1"
    },
    "proposal": {
      "service_code": "DEF_LEGAL_PREMIUM",
      "currency": "CLP",
      "initial_fee_amount": 150000,
      "term_months": 12
    }
  }
}
```

El Hub crea o sincroniza:

1. Cliente economico/deudor en SIS.CONTABLE.
2. Contrato.
3. Cuota inicial.
4. Orden/intencion de pago en PagaCuotas.
5. Estado del proceso queda en `INITIAL_PAYMENT_PENDING`.

### Confirmar pago inicial

```http
POST /api/v1/events/payments/initial-paid
x-hub-api-key: change_me_hub_key
idempotency-key: pay-789
content-type: application/json
```

```json
{
  "event_id": "evt-pay-001",
  "event_type": "payments.initial.paid.v1",
  "occurred_at": "2026-05-08T10:10:00Z",
  "correlation_id": "corr-001",
  "payload": {
    "payment_id": "pay-789",
    "contract_id": "ctr-001",
    "installment_id": "ins-001",
    "amount": 150000,
    "currency": "CLP",
    "paid_at": "2026-05-08T10:09:55Z",
    "gateway_reference": "trx-abc-999"
  }
}
```

El Hub:

1. Confirma pago en SIS.CONTABLE.
2. Activa contrato.
3. Crea caso en AT.Informa.
4. Actualiza CRM a servicio iniciado.
5. Marca el proceso `SERVICE_STARTED`.

### Estado de proceso

```http
GET /api/v1/processes/:correlation_id
x-hub-api-key: change_me_hub_key
```

### Outbox y DLQ

```http
GET /api/v1/outbox
POST /api/v1/outbox/process
GET /api/v1/dlq
POST /api/v1/dlq/:event_id/retry
```

## Contratos soportados

### `crm.opportunity.accepted.v1`

```json
{
  "event_id": "uuid",
  "event_type": "crm.opportunity.accepted.v1",
  "occurred_at": "2026-05-08T10:00:00Z",
  "correlation_id": "uuid",
  "payload": {
    "lead_id": "crm-lead-123",
    "opportunity_id": "crm-opp-456",
    "customer": {
      "full_name": "Juan Perez",
      "email": "juan@email.com",
      "phone": "+56911111111",
      "tax_id": "11.111.111-1"
    },
    "proposal": {
      "service_code": "DEF_LEGAL_PREMIUM",
      "currency": "CLP",
      "initial_fee_amount": 150000,
      "term_months": 12
    }
  }
}
```

### `payments.initial.paid.v1`

```json
{
  "event_id": "uuid",
  "event_type": "payments.initial.paid.v1",
  "occurred_at": "2026-05-08T10:10:00Z",
  "correlation_id": "uuid",
  "payload": {
    "payment_id": "pay-789",
    "contract_id": "ctr-001",
    "installment_id": "ins-001",
    "amount": 150000,
    "currency": "CLP",
    "paid_at": "2026-05-08T10:09:55Z",
    "gateway_reference": "trx-abc-999"
  }
}
```

## Estados globales

| Estado global | Descripcion |
|---|---|
| `LEAD_CREATED` | Lead creado en CRM |
| `PROPOSAL_ACCEPTED` | Propuesta aceptada |
| `FINANCIAL_ONBOARDING` | Alta en SIS.CONTABLE en curso |
| `INITIAL_PAYMENT_PENDING` | Pago inicial pendiente |
| `INITIAL_PAYMENT_CONFIRMED` | Pago inicial confirmado |
| `CONTRACT_ACTIVE` | Contrato financiero activo |
| `SERVICE_STARTED` | Caso juridico creado/iniciado |
| `FAILED` | Flujo detenido por error |

## Notas de integracion

El Hub usa endpoints configurables y tolera variaciones de respuesta. Para SIS.CONTABLE compatible con PagaCuotas/AT.Informa usa:

- `GET /api/integrations/pagacuotas/deudas/:identifier`
- `GET /api/integrations/pagacuotas/contratos/:contratoId/cuotas`
- `POST /api/integrations/pagacuotas/payment-intents/validate`
- `POST /api/integrations/pagacuotas/payments/confirmed`

Para sistemas que todavia no tengan endpoints definitivos, los conectores usan comandos canonicos versionados y guardan toda respuesta en el estado del proceso.
