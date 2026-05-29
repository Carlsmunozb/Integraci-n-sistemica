import { NextResponse } from "next/server";
import { z } from "zod";
import { withSystemRls } from "@/lib/rls";
import { CaseStage, Role } from "@/lib/db-enums";
import { reactivateCaseIfPaid } from "@/lib/case-health";
import { logAudit } from "@/lib/audit";
import { verifyIntegrationAuth, getCorrelationId } from "@/lib/integration-auth";
import { normalizeRut } from "@/lib/identity";
import { getIdempotencyKey, withIdempotency } from "@/lib/idempotency";

/**
 * POST /api/internal/integration/financial-warning-cleared
 *
 * Recibe la orden del sistema contable (hive-financial-control) de levantar el
 * estado de morosidad de un cliente SIN un pago nuevo. Casos típicos:
 *
 *   - CONDONED: deuda condonada por gerencia.
 *   - RESCHEDULED: replan de cuotas firmado, mora congelada.
 *   - PRESCRIBED: deuda prescrita por antigüedad.
 *   - PAYMENT_PLAN_RESTRUCTURED: nuevo plan acordado.
 *   - MANUAL_OVERRIDE: decisión administrativa explícita.
 *
 * Si el cliente tiene un caso en HALTED_BY_PAYMENT (o cualquier no-FINISHED),
 * lo reactiva via `reactivateCaseIfPaid` y reactiva la cuenta. La decisión
 * sigue siendo del sistema contable; este endpoint solo ejecuta.
 *
 * Idempotencia: por header `Idempotency-Key`.
 * Auth: bearer/x-api-key igual a `INTEGRATION_INTERNAL_API_KEY`.
 */

const schema = z.object({
  source: z.string().optional(),
  cliente: z.object({
    id: z.number().int().optional(),
    rut: z.string().min(1),
    nombre: z.string().min(1).optional(),
  }),
  contrato: z
    .object({
      id: z.number().int().optional(),
      external_id: z.string().nullable().optional(),
    })
    .optional(),
  reason: z.enum([
    "CONDONED",
    "RESCHEDULED",
    "PRESCRIBED",
    "PAYMENT_PLAN_RESTRUCTURED",
    "MANUAL_OVERRIDE",
  ]),
  decided_by: z.string().nullable().optional(),
  decided_at: z.string().datetime().nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

export async function POST(req: Request) {
  if (!verifyIntegrationAuth(req, { kind: "internal" })) {
    return NextResponse.json({ ok: false, error: "No autorizado." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Body JSON inválido." }, { status: 400 });
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: "Payload inválido.", details: parsed.error.flatten() },
      { status: 422 },
    );
  }

  const { cliente, contrato, reason, decided_by, decided_at, notes, source } = parsed.data;
  const rut = normalizeRut(cliente.rut);
  const corrId = getCorrelationId(req);
  const idempotencyKey = getIdempotencyKey(req);

  try {
    const cached = await withIdempotency(idempotencyKey, async () => {
      const result = await withSystemRls(async (tx) => {
        // 1. Localizar al cliente por RUT.
        const clientUser = await tx.user.findFirst({
          where: { rut, role: Role.CLIENTE },
          select: { id: true, active: true },
        });

        if (!clientUser) {
          return {
            matched: false as const,
            reason: `Cliente RUT ${rut} no existe en hive-service-control.`,
          };
        }

        // 2. Encontrar el caso a reactivar. Prioridad: el detenido por mora.
        //    Fallback: el más reciente no terminado.
        const haltedCase = await tx.case.findFirst({
          where: { client_id: clientUser.id, stage: CaseStage.HALTED_BY_PAYMENT },
          orderBy: { updatedAt: "desc" },
          select: { id: true, code: true, stage: true },
        });

        const kase =
          haltedCase ??
          (await tx.case.findFirst({
            where: {
              client_id: clientUser.id,
              stage: { notIn: [CaseStage.FINISHED] },
            },
            orderBy: { updatedAt: "desc" },
            select: { id: true, code: true, stage: true },
          }));

        if (!kase) {
          return {
            matched: false as const,
            reason: `Cliente ${rut} no tiene casos elegibles para reactivar.`,
          };
        }

        // 3. Si ya estaba activo, no-op (idempotente a nivel de dominio).
        if (kase.stage !== CaseStage.HALTED_BY_PAYMENT && clientUser.active) {
          await logAudit({
            tx,
            action: "CASE_REACTIVATED",
            caseId: kase.id,
            message: `Aviso de cese de mora recibido (${reason}). Caso ya estaba activo en stage ${kase.stage}; sin cambios.`,
            metadata: {
              reason,
              decided_by,
              decided_at,
              notes,
              source,
              correlation_id: corrId,
              contrato_id: contrato?.id ?? null,
              contrato_external_id: contrato?.external_id ?? null,
              noop: true,
            },
          });

          return {
            matched: true as const,
            caseId: kase.id,
            caseCode: kase.code,
            stage: kase.stage,
            action: "noop",
            reason_received: reason,
          };
        }

        // 4. Reactivar caso + cuenta del cliente.
        await reactivateCaseIfPaid(tx, kase.id);

        await logAudit({
          tx,
          action: "CASE_REACTIVATED",
          caseId: kase.id,
          message: `Sistema contable levantó la mora (${reason}). Caso reactivado sin pago nuevo.`,
          metadata: {
            reason,
            decided_by,
            decided_at,
            notes,
            source,
            correlation_id: corrId,
            contrato_id: contrato?.id ?? null,
            contrato_external_id: contrato?.external_id ?? null,
          },
        });

        return {
          matched: true as const,
          caseId: kase.id,
          caseCode: kase.code,
          stage: CaseStage.OPEN,
          action: "reactivated",
          reason_received: reason,
        };
      });

      const status = result.matched ? 200 : 202;
      return { status, body: { ok: true, ...result } };
    });

    return NextResponse.json(cached.body, { status: cached.status });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Error interno";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
