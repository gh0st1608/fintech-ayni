import { useState } from 'react';

import {
  type BusinessParameter,
  GROUP_HELP,
  GROUP_LABELS,
  DOMAIN_LABELS,
  GROUP_ORDER,
  HISTORY_STATE_LABELS,
  type HistoryEntryState,
  type RetroactivityGroup,
  SOURCE_LABELS,
} from '@/domain/parameters/BusinessParameter';

import { Badge, Button, EmptyState, ErrorAlert, Spinner } from '../components/ui';
import { formatDateTime, formatDay } from '../format';
import { useStaff } from '../providers/AppProviders';
import { PendingProposals } from './PendingProposals';
import { ProposeChangeDialog } from './ProposeChangeDialog';
import { useBusinessParameters, useParameterVersions } from './useParameters';

/** Verde lo que rige, ámbar lo que todavía no, gris lo que ya no, rojo lo rechazado. */
const HISTORY_TONES: Record<HistoryEntryState, 'success' | 'warning' | 'neutral' | 'danger'> = {
  effective: 'success',
  scheduled: 'warning',
  superseded: 'neutral',
  rejected: 'danger',
};

/**
 * El historial de un parámetro (COPAYNI-140). Se pide al abrirlo y no con la lista: son 53
 * parámetros y casi ninguno tiene versiones todavía.
 */
function History({ parameterKey }: { parameterKey: string }) {
  const versions = useParameterVersions(parameterKey);
  if (versions.isPending) return <Spinner label="Cargando historial" />;
  if (versions.isError) return <ErrorAlert error={versions.error} />;
  if (versions.data.length === 0) {
    return (
      <p className="text-sm text-ink-soft">Nunca se publicó una versión: rige el despliegue.</p>
    );
  }
  return (
    <ol aria-label={`Historial de ${parameterKey}`} className="flex flex-col gap-2 text-sm">
      {versions.data.map((entry) => (
        <li key={`${entry.kind}-${entry.effectiveFrom}-${entry.at.toISOString()}`}>
          <p>
            <span className="font-mono">{entry.value}</span>
            {/* El estado antes que la fecha: una pendiente de entrar no rige, y leerla como si
                rigiera es el error que este marcado evita. */}
            <Badge tone={HISTORY_TONES[entry.state]}>{HISTORY_STATE_LABELS[entry.state]}</Badge>
            <span className="ml-2 text-ink-soft">desde {formatDay(entry.effectiveFrom)}</span>
          </p>
          <p className="text-ink-soft">
            {entry.proposedBy} → {entry.decidedBy} · {formatDateTime(entry.at)}
          </p>
          <p className="text-ink-soft">{entry.reason}</p>
          {entry.rejectionReason && (
            <p className="text-ink-soft">Rechazada: {entry.rejectionReason}</p>
          )}
        </li>
      ))}
    </ol>
  );
}

/** El valor, o el aviso de que nadie lo configuró. Un valor largo no debe romper la columna. */
function Value({ parameter }: { parameter: BusinessParameter }) {
  if (parameter.value === null) {
    return <span className="text-sm text-ink-soft italic">sin configurar</span>;
  }
  return (
    <span className="font-mono text-sm break-all">
      {parameter.value}
      {parameter.unit && <span className="ml-1 text-ink-soft not-italic">{parameter.unit}</span>}
    </span>
  );
}

/**
 * De dónde sale el valor. La distinción importa para quien audita: «lo decidió alguien aquí» y
 * «viene del despliegue» no son lo mismo, aunque el número sea idéntico.
 */
function Source({ parameter }: { parameter: BusinessParameter }) {
  if (parameter.source === 'version' && parameter.version) {
    return (
      <div className="text-sm">
        {/* Verde: alguien lo decidió aquí. Gris: viene del despliegue. Ámbar: nadie lo configuró. */}
        <Badge tone="success">{SOURCE_LABELS.version}</Badge>
        <p className="mt-1 text-ink-soft">
          Rige desde {formatDay(parameter.version.effectiveFrom)} · {parameter.version.approvedBy}
        </p>
        <p className="text-ink-soft">{parameter.version.reason}</p>
      </div>
    );
  }
  return (
    <Badge tone={parameter.source === 'unset' ? 'warning' : 'neutral'}>
      {SOURCE_LABELS[parameter.source]}
    </Badge>
  );
}

function GroupSection({
  group,
  items,
  onPropose,
}: {
  group: RetroactivityGroup;
  items: BusinessParameter[];
  onPropose: (parameter: BusinessParameter) => void;
}) {
  const [openHistory, setOpenHistory] = useState<string | null>(null);
  if (items.length === 0) return null;
  return (
    <section className="flex flex-col gap-3">
      <header>
        <h2 className="text-lg font-semibold">{GROUP_LABELS[group]}</h2>
        <p className="max-w-3xl text-sm text-ink-soft">{GROUP_HELP[group]}</p>
      </header>
      <table className="w-full border-collapse text-left">
        <caption className="sr-only">{GROUP_LABELS[group]}</caption>
        <thead>
          <tr className="border-b border-line text-sm text-ink-soft">
            <th scope="col" className="py-2 pr-4 font-medium">
              Parámetro
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Valor vigente
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Procedencia
            </th>
            <th scope="col" className="py-2 pr-4 font-medium">
              Se puede cambiar
            </th>
            <th scope="col" className="py-2 font-medium">
              <span className="sr-only">Acciones</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {items.map((parameter) => (
            <tr key={parameter.key} className="border-b border-line align-top">
              <th scope="row" className="py-3 pr-4 text-sm font-normal">
                <span className="font-mono">{parameter.key}</span>
                {/* El dominio decide quién lo lleva, así que va junto a la clave y no escondido. */}
                <p className="text-ink-soft">{DOMAIN_LABELS[parameter.domain]}</p>
              </th>
              <td className="py-3 pr-4">
                <Value parameter={parameter} />
              </td>
              <td className="py-3 pr-4">
                <Source parameter={parameter} />
              </td>
              <td className="py-3 pr-4">
                {parameter.editable ? (
                  <Badge tone="success">Sí</Badge>
                ) : (
                  <div className="text-sm">
                    <Badge tone="neutral">No</Badge>
                    {/* Dos motivos distintos, y conviene distinguirlos: o el parámetro no se
                        cambia en caliente, o esta persona no lleva su dominio. */}
                    <p className="mt-1 text-ink-soft">
                      {parameter.configurable
                        ? `Lo lleva ${DOMAIN_LABELS[parameter.domain].toLowerCase()}`
                        : (parameter.note ?? 'No se cambia en caliente')}
                    </p>
                  </div>
                )}
              </td>
              <td className="py-3">
                <div className="flex flex-col items-start gap-1">
                  {/* `editable` ya viene calculado contra los roles de quien pregunta
                      (COPAYNI-141): si es false, o nadie puede cambiarlo o esta persona no lleva
                      su dominio, y en los dos casos no hay botón que ofrecer. */}
                  {parameter.editable && (
                    <Button variant="secondary" onClick={() => onPropose(parameter)}>
                      Proponer cambio
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    aria-expanded={openHistory === parameter.key}
                    onClick={() =>
                      setOpenHistory(openHistory === parameter.key ? null : parameter.key)
                    }
                  >
                    Historial
                  </Button>
                  {openHistory === parameter.key && <History parameterKey={parameter.key} />}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/**
 * Los parámetros de negocio vigentes (COPAYNI-134, fase 4 de `docs/backoffice-plan.md`).
 *
 * Solo lectura: proponer un cambio es COPAYNI-136 y aprobarlo COPAYNI-137.
 *
 * Se agrupan **por retroactividad** y no por módulo, aunque por módulo sería más fácil de buscar.
 * El motivo: lo único que hay que entender antes de tocar un valor es a quién alcanza el cambio, y
 * agrupar por módulo dejaría juntos parámetros que alcanzan a cosas muy distintas.
 */
export function ParametersScreen() {
  const query = useBusinessParameters();
  const staff = useStaff();
  const [proposing, setProposing] = useState<BusinessParameter | null>(null);
  const items = query.data?.items ?? [];

  return (
    <section className="flex flex-col gap-8">
      <header>
        <h1 className="text-2xl font-semibold">Parámetros de negocio</h1>
        <p className="max-w-3xl text-sm text-ink-soft">
          Las reglas con las que opera el producto. Mientras un parámetro no tenga una versión
          publicada, su valor es el del despliegue.
          {query.data && <> Resueltos al {formatDay(query.data.asOf)}.</>}
        </p>
      </header>

      {query.isPending && <Spinner label="Cargando parámetros" />}
      {query.isError && <ErrorAlert error={query.error} onRetry={() => void query.refetch()} />}
      {query.isSuccess && items.length === 0 && (
        <EmptyState
          title="No hay parámetros en el catálogo"
          description="El catálogo se siembra con la migración de parámetros de negocio."
        />
      )}

      {query.isSuccess && <PendingProposals parameters={items} staffId={staff.staffId} />}

      {GROUP_ORDER.map((group) => (
        <GroupSection
          key={group}
          group={group}
          items={items.filter((parameter) => parameter.group === group)}
          onPropose={setProposing}
        />
      ))}

      {proposing && (
        <ProposeChangeDialog parameter={proposing} open onClose={() => setProposing(null)} />
      )}
    </section>
  );
}
