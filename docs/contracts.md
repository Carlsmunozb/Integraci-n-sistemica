# Contratos canonicos v1

## Headers comunes

```http
x-hub-api-key: <HUB_API_KEY>
idempotency-key: <clave unica de operacion>
content-type: application/json
```

## IDs transversales

- `event_id`: UUID del evento.
- `correlation_id`: UUID que identifica el flujo completo.
- `idempotency_key`: clave estable por comando.
- `customer.tax_id`: RUT/DNI/NIT del cliente.
- `contract_id`: contrato financiero o caso equivalente.
- `installment_id`: cuota inicial o cuota cobrada.
- `legal_case_id`: caso juridico en AT.Informa.

## Evento CRM aceptado

`crm.opportunity.accepted.v1`

Campos obligatorios:

- `payload.opportunity_id`
- `payload.customer.email` o `payload.customer.tax_id`
- `payload.proposal.initial_fee_amount`

## Evento pago inicial confirmado

`payments.initial.paid.v1`

Campos obligatorios:

- `correlation_id`
- `payload.payment_id`
- `payload.contract_id`
- `payload.installment_id`
- `payload.amount`

## Politica de idempotencia

Si se repite la misma peticion con el mismo `idempotency-key`, el Hub devuelve la respuesta persistida con:

```json
{ "idempotent_replay": true }
```

## Outbox y DLQ

Cada evento interno se guarda en `data/integration-state.json`. Si un procesamiento falla mas de `OUTBOX_MAX_ATTEMPTS`, pasa a DLQ y puede reintentarse con:

```http
POST /api/v1/dlq/:event_id/retry
```
