import { useState } from 'react';

import type { BusinessParameter, ParameterProposal } from '@/domain/parameters/BusinessParameter';

import { Badge, Button, ErrorAlert, Field, inputClass, Spinner } from '../components/ui';
import { formatDateTime, formatDay } from '../format';
import { useCanApprove, useDecideProposal, useParameterProposals } from './useParameters';

/**
 * Una propuesta pendiente y su decisión (COPAYNI-137).
 *
 * El botón de aprobar no aparece si esta persona no decide ese grupo, o si es quien la propuso: en
 * los dos casos el backend lo rechazaría, y ofrecerlo sería prometer algo que no va a pasar. La
 * reja de verdad sigue siendo suya, no esta.
 */
function ProposalRow({
  proposal,
  parameter,
  mine,
}: {
  proposal: ParameterProposal;
  parameter: BusinessParameter | undefined;
  mine: boolean;
}) {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const decide = useDecideProposal(proposal.id);
  const canApproveGroup = useCanApprove(parameter?.group ?? 'entry_gate', parameter?.domain);
  const canDecide = canApproveGroup && !mine;

  return (
    <li className="flex flex-col gap-2 rounded-md border border-line bg-surface p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-mono text-sm">{proposal.parameterKey}</p>
        <Badge tone="warning">Pendiente</Badge>
      </div>
      <p className="text-sm">
        <span className="text-ink-soft">{parameter?.value ?? 'sin configurar'}</span>
        {' → '}
        <span className="font-mono font-medium">{proposal.value}</span>
        <span className="ml-2 text-ink-soft">desde {formatDay(proposal.effectiveFrom)}</span>
      </p>
      <p className="text-sm text-ink-soft">{proposal.reason}</p>
      <p className="text-xs text-ink-soft">
        {proposal.proposedBy.email ?? proposal.proposedBy.staffId} ·{' '}
        {formatDateTime(proposal.proposedAt)} · vence {formatDateTime(proposal.expiresAt)}
      </p>

      {decide.isError && <ErrorAlert error={decide.error} />}

      {!canDecide && (
        <p className="text-sm text-ink-soft">
          {mine
            ? 'La propuso usted: tiene que decidirla otra persona.'
            : 'Su rol no decide este grupo de parámetros.'}
        </p>
      )}

      {canDecide && !rejecting && (
        <div className="flex gap-2">
          <Button loading={decide.isPending} onClick={() => decide.mutate({ action: 'approve' })}>
            Aprobar y publicar
          </Button>
          <Button variant="secondary" onClick={() => setRejecting(true)}>
            Rechazar
          </Button>
        </div>
      )}

      {canDecide && rejecting && (
        <form
          className="flex flex-col gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            decide.mutate({ action: 'reject', reason });
          }}
        >
          <Field label="Motivo del rechazo">
            {(field) => (
              <textarea
                {...field}
                className={inputClass}
                rows={2}
                minLength={10}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                required
              />
            )}
          </Field>
          <div className="flex gap-2">
            <Button type="submit" loading={decide.isPending}>
              Confirmar rechazo
            </Button>
            <Button type="button" variant="secondary" onClick={() => setRejecting(false)}>
              Cancelar
            </Button>
          </div>
        </form>
      )}
    </li>
  );
}

/**
 * Las propuestas pendientes, arriba de todo (COPAYNI-137).
 *
 * Van aquí y no en otra pantalla porque son lo único que tiene plazo: una propuesta vence, y
 * esconderla en otra ruta haría que venciera sin que nadie la viera.
 */
export function PendingProposals({
  parameters,
  staffId,
}: {
  parameters: BusinessParameter[];
  staffId: string;
}) {
  const proposals = useParameterProposals();
  const items = proposals.data?.items ?? [];
  const byKey = new Map(parameters.map((parameter) => [parameter.key, parameter]));

  if (proposals.isPending) return <Spinner label="Cargando propuestas" />;
  if (proposals.isError) {
    return <ErrorAlert error={proposals.error} onRetry={() => void proposals.refetch()} />;
  }
  if (items.length === 0) return null;

  return (
    <section className="flex flex-col gap-3">
      <header>
        <h2 className="text-lg font-semibold">Propuestas pendientes</h2>
        <p className="text-sm text-ink-soft">
          Las decide otra persona, nunca quien las propuso. Al aprobar, la versión queda publicada y
          rige desde su vigencia.
        </p>
      </header>
      <ul aria-label="Propuestas pendientes" className="flex flex-col gap-2">
        {items.map((proposal) => (
          <ProposalRow
            key={proposal.id}
            proposal={proposal}
            parameter={byKey.get(proposal.parameterKey)}
            mine={proposal.proposedBy.staffId === staffId}
          />
        ))}
      </ul>
    </section>
  );
}
