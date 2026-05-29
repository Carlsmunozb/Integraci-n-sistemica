import { auth } from "@/lib/auth";
import { withRls } from "@/lib/rls";
import { CaseStage, Role } from "@/lib/db-enums";
import { Eye, Clock, AlertTriangle, FolderOpen } from "lucide-react";
import Link from "next/link";
import { stageLabel, stageDescription } from "@/lib/labels";
import { HelpTip } from "@/components/HelpTip";
import { EmptyState } from "@/components/EmptyState";

const STAGE_BADGE_STYLE: Record<string, { bg: string; color: string; border: string }> = {
  OPEN: { bg: "rgba(34, 197, 94, 0.10)", color: "#15803D", border: "rgba(34, 197, 94, 0.32)" },
  IN_PROGRESS: { bg: "rgba(37, 99, 235, 0.10)", color: "#1D4ED8", border: "rgba(37, 99, 235, 0.32)" },
  FINISHED: { bg: "rgba(148, 163, 184, 0.18)", color: "#475569", border: "rgba(148, 163, 184, 0.40)" },
  HALTED_BY_PAYMENT: { bg: "rgba(220, 38, 38, 0.10)", color: "#B91C1C", border: "rgba(220, 38, 38, 0.32)" },
  WAITING_CUOTAS: { bg: "rgba(217, 119, 6, 0.10)", color: "#B45309", border: "rgba(217, 119, 6, 0.32)" },
};

export default async function CasosPage({ searchParams }: { searchParams: { sort?: string } }) {
  const session = await auth();
  const role = session!.user.role;
  const userId = session!.user.id;
  const isJefe = role === Role.JEFE_DE_MESA;

  const where =
    role === Role.SUPER_ADMIN
      ? {}
      : role === Role.JEFE_DE_MESA
      ? {
          OR: [
            { jefe_mesa_id: userId },
            { abogados: { some: { managedById: userId } } },
          ],
        }
      : role === Role.ABOGADO
      ? { abogados: { some: { id: userId } } }
      : { id: "__none__" };



  const cases = await withRls((tx) =>
    tx.case.findMany({
      where,
      include: {
        client: { select: { fullName: true } },
        abogados: { select: { fullName: true } },
        jefeMesa: { select: { fullName: true } },
      },

      orderBy: searchParams.sort === "client_asc" ? { client: { fullName: "asc" } } : { updatedAt: "desc" },
      take: searchParams.sort === "client_asc" ? undefined : 100,
    }),
  );

  return (
    <div className="max-w-7xl mx-auto">
      <header className="mb-8">
         <div className="flex items-center gap-2">
           <h1 className="text-3xl font-bold tracking-tight text-[var(--text)] font-serif">
              Gestión de Casos
           </h1>
           <HelpTip
             content="Listado completo de expedientes bajo tu responsabilidad. Las filas en rojo indican casos detenidos por morosidad reportada por el sistema contable."
             side="bottom"
             size="md"
             asInfo
           />
         </div>
         <p className="text-sm text-[var(--text-muted)] mt-1 font-medium">
            Listado completo de expedientes bajo su responsabilidad profesional.
         </p>
      </header>

      <div className="bg-[var(--surface)] border border-[var(--border-glass)] rounded-sm shadow-sm overflow-x-auto">
        <table className="w-full min-w-[820px] text-left border-collapse">
          <thead>
            <tr style={{ background: "var(--surface-2)" }}>
              <th className="px-6 py-4 text-[10px] font-bold uppercase tracking-widest text-[var(--gold)] border-b border-[var(--border-glass)]">Código</th>
              <th className="px-6 py-4 text-[10px] font-bold uppercase tracking-widest text-[var(--gold)] border-b border-[var(--border-glass)]">
                <Link 
                  href={`?sort=${searchParams.sort === "client_asc" ? "" : "client_asc"}`}
                  className="flex items-center gap-1 hover:text-[var(--text)] transition-colors"
                  title="Alternar orden alfabético"
                >
                  Cliente
                  {searchParams.sort === "client_asc" ? (
                    <span className="text-[var(--text)] font-extrabold">↑ A-Z</span>
                  ) : (
                    <span className="opacity-50 font-normal">⇵</span>
                  )}
                </Link>
              </th>
              <th className="px-6 py-4 text-[10px] font-bold uppercase tracking-widest text-[var(--gold)] border-b border-[var(--border-glass)]">
                <span className="inline-flex items-center gap-1.5">
                  Estado
                  <HelpTip content="Etapa actual en el ciclo del caso: Abierto (esperando asignación), En Proceso (con abogado), Detenido por Mora, Esperando Pago Inicial o Finalizado." />
                </span>
              </th>
              {!isJefe && (
                <th className="px-6 py-4 text-[10px] font-bold uppercase tracking-widest text-[var(--gold)] border-b border-[var(--border-glass)]">
                  <span className="inline-flex items-center gap-1.5">
                    Finanzas
                    <HelpTip content="Estado financiero según el sistema contable. 'Mora' indica caso detenido por impago; queda bloqueado para asignación hasta que contabilidad confirme regularización." />
                  </span>
                </th>
              )}
              <th className="px-6 py-4 text-[10px] font-bold uppercase tracking-widest text-[var(--gold)] border-b border-[var(--border-glass)]">Responsable</th>
              <th className="px-6 py-4 text-[10px] font-bold uppercase tracking-widest text-[var(--gold)] border-b border-[var(--border-glass)] text-right">Acción</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-glass)]">
            {cases.length === 0 ? (
              <tr>
                <td colSpan={isJefe ? 5 : 6} className="p-0">
                  <EmptyState
                    icon={FolderOpen}
                    title="No tienes expedientes asignados"
                    description={
                      isJefe
                        ? "Aún no hay casos bajo tu supervisión. Cuando el SuperAdmin te derive un caso, aparecerá aquí para que asignes el equipo legal."
                        : "Aún no hay casos registrados en tu mesa de trabajo. Los expedientes que te asignen aparecerán en esta vista."
                    }
                    size="lg"
                  />
                </td>
              </tr>
            ) : (
              cases.map((c) => {
                const isMoroso = c.stage === CaseStage.HALTED_BY_PAYMENT;
                const stageStyle = STAGE_BADGE_STYLE[c.stage] ?? STAGE_BADGE_STYLE.OPEN;

                return (
                  <tr
                    key={c.id}
                    className="transition-colors group"
                    style={
                      isMoroso
                        ? {
                            background: "rgba(220, 38, 38, 0.07)",
                            borderLeft: "3px solid var(--red)",
                          }
                        : undefined
                    }
                  >
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-[var(--text)] tracking-wider">{c.code}</span>
                        {isMoroso && (
                          <span title="Caso detenido por morosidad (sistema contable)">
                            <AlertTriangle className="w-3.5 h-3.5 text-[var(--red)]" />
                          </span>
                        )}
                      </div>
                      <div className="text-[9px] text-[var(--text-muted)] font-bold uppercase tracking-tighter mt-0.5 flex items-center gap-1">
                         <Clock className="w-2.5 h-2.5" />
                         Act: {new Date(c.updatedAt).toLocaleDateString("es-CL")}
                      </div>
                    </td>
                    <td className="px-6 py-4">
                      <div className="text-sm font-bold text-[var(--text)]">{c.client.fullName}</div>
                    </td>
                    <td className="px-6 py-4">
                      <span
                        title={stageDescription(c.stage)}
                        className="text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-sm border"
                        style={{ background: stageStyle.bg, color: stageStyle.color, borderColor: stageStyle.border }}
                      >
                        {stageLabel(c.stage)}
                      </span>
                    </td>
                    {!isJefe && (
                      <td className="px-6 py-4">
                        {isMoroso ? (
                          <span
                            title="Caso detenido por morosidad. Reactivación queda a cargo del sistema contable."
                            className="text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-sm border"
                            style={{ background: "var(--red-dim)", color: "var(--red)", borderColor: "var(--red-border)" }}
                          >
                            Mora · Bloqueado
                          </span>
                        ) : (
                          <span
                            className="text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-sm border"
                            style={{ background: "var(--green-dim)", color: "var(--green)", borderColor: "var(--green-border)" }}
                          >
                            Al día
                          </span>
                        )}
                      </td>
                    )}
                    <td className="px-6 py-4 text-xs font-medium text-[var(--text-muted)]">
                      {c.abogados[0]?.fullName ?? "No asignado"}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <Link
                        href={`/admin/casos/${c.id}`}
                        className="inline-flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest text-[var(--gold)] hover:text-[var(--text)] transition-colors"
                      >
                        Ver Expediente
                        <Eye className="w-3.5 h-3.5" />
                      </Link>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
