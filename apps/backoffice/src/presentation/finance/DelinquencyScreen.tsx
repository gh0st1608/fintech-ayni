import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { Link, useSearchParams } from 'react-router';

import { MAX_REASON_LENGTH } from '@/application/usecases';
import type { Money } from '@/domain/circles/Circle';
import { isSameStaff } from '@/domain/finance/Approval';
import {
  DELINQUENCY_VIEW_LABELS,
  DELINQUENCY_VIEWS,
  RELEASE_REASON_LABELS,
  RELEASE_REASONS,
  REVERSAL_BLOCKER_LABELS,
  REVERSAL_REASON_LABELS,
  REVERSAL_REASONS,
  WAIVER_REASON_LABELS,
  WAIVER_REASONS,
  WRITE_OFF_REASON_LABELS,
  WRITE_OFF_REASONS,
  writeOffCeiling,
  type DebtBreakdown,
  type DebtDetail,
  type DebtInstallment,
  type DebtWriteOffProposal,
  type DelinquencyItem,
  type DelinquencyView,
  type ExpulsionReversalProposal,
  type LateFeeWaiverProposal,
  type RefundReleaseProposal,
  type ReleaseReason,
  type ReversalReason,
  type WaiverReason,
  type WriteOffReason,
} from '@/domain/finance/Delinquency';
import { AppError } from '@/domain/shared/AppError';
import { can } from '@/domain/staff/Staff';

import {
  Badge,
  Button,
  Dialog,
  EmptyState,
  ErrorAlert,
  Field,
  inputClass,
  Spinner,
} from '../components/ui';
import { formatDateTime, formatDay, formatMoney, formatPeriod } from '../format';
import { useContainer, useSession, useStaff } from '../providers/AppProviders';
import {
  useDecideExpulsionReversal,
  useDecideRefundRelease,
  useDecideWaiver,
  useDecideWriteOff,
  usePendingExpulsionReversals,
  usePendingRefundReleases,
  usePendingWaivers,
  usePendingWriteOffs,
  useProposeExpulsionReversal,
  useProposeRefundRelease,
  useProposeWaiver,
  useProposeWriteOff,
} from './useFinance';

const isView = (value: string | null): value is DelinquencyView =>
  (DELINQUENCY_VIEWS as readonly string[]).includes(value ?? '');

const DATE_LABEL: Record<DelinquencyView, string> = {
  grace: 'Venció',
  expelled: 'Expulsión',
  debts: 'Expulsión',
  refunds: 'Expulsión',
};
const AMOUNT_LABEL: Record<DelinquencyView, string> = {
  grace: 'Cuota',
  expelled: 'Vencido',
  debts: 'Vencido',
  refunds: 'A devolver',
};

function useDelinquency(view: DelinquencyView) {
  const { finance } = useContainer();
  return useInfiniteQuery({
    queryKey: ['finance', 'delinquency', view],
    queryFn: ({ pageParam, signal }) =>
      finance.delinquency.execute({ view, cursor: pageParam, limit: 25 }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
}

/**
 * Mora (COPAYNI-94, fase 3 del back-office), solo lectura: quién está en gracia, los expulsados,
 * sus deudas con cargo por mora y las devoluciones pendientes. La vista vive en la URL.
 */
export function DelinquencyScreen() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('view');
  const view: DelinquencyView = isView(raw) ? raw : 'grace';
  const delinquency = useDelinquency(view);
  const pages = delinquency.data?.pages ?? [];
  const items = pages.flatMap((page) => page.items);
  const pending = pages[0]?.pending ?? [];

  return (
    <section className="flex flex-col gap-6">
      <header className="flex flex-col gap-3">
        <h1 className="text-2xl font-semibold">Mora</h1>
        <p className="text-sm text-ink-soft">
          Los nombres van enmascarados; el detalle está en la ficha de la persona. Lo único que se
          escribe aquí es la condonación del cargo por mora, y la decide otra persona.
        </p>
        <nav aria-label="Vistas de mora" className="flex flex-wrap gap-1">
          {DELINQUENCY_VIEWS.map((key) => (
            <button
              key={key}
              type="button"
              aria-current={view === key ? 'page' : undefined}
              onClick={() => setParams(key === 'grace' ? {} : { view: key })}
              className={`rounded-md px-3 py-2 text-sm font-medium ${
                view === key ? 'bg-muted text-ink' : 'text-ink-soft hover:text-ink'
              }`}
            >
              {DELINQUENCY_VIEW_LABELS[key]}
            </button>
          ))}
        </nav>
      </header>
      {pending.length > 0 && (
        <ul aria-label="Pendiente" className="flex flex-wrap gap-2">
          {pending.map((money) => (
            <li key={money.currency} className="rounded-md border border-line bg-surface p-3">
              <p className="text-xs text-ink-soft">Pendiente ({money.currency})</p>
              <p className="text-lg font-semibold">{formatMoney(money)}</p>
            </li>
          ))}
        </ul>
      )}
      {delinquency.isPending && <Spinner label="Cargando la mora" />}
      {delinquency.isError && items.length === 0 && (
        <ErrorAlert error={delinquency.error} onRetry={() => void delinquency.refetch()} />
      )}
      {delinquency.isSuccess && items.length === 0 && (
        <EmptyState title="No hay nadie en esta vista" />
      )}
      {items.length > 0 && <DelinquencyTable view={view} items={items} />}
      {delinquency.hasNextPage && (
        <div>
          <Button
            variant="secondary"
            loading={delinquency.isFetchingNextPage}
            onClick={() => void delinquency.fetchNextPage()}
          >
            Cargar más
          </Button>
        </div>
      )}
    </section>
  );
}

function DelinquencyTable({ view, items }: { view: DelinquencyView; items: DelinquencyItem[] }) {
  // Una deuda abierta a la vez: el desglose es largo y dos abiertos vuelven la tabla ilegible.
  const [open, setOpen] = useState<string | null>(null);
  const staff = useStaff();
  const canSeePeople = can(staff, 'users.read');
  const canSeeCircles = can(staff, 'circles.read');
  return (
    <div className="overflow-x-auto rounded-md border border-line">
      <table className="min-w-full divide-y divide-line text-sm">
        <caption className="sr-only">{DELINQUENCY_VIEW_LABELS[view]}</caption>
        <thead className="bg-muted text-left">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">
              Persona
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Mes
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              {DATE_LABEL[view]}
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              {AMOUNT_LABEL[view]}
            </th>
            {view !== 'grace' && view !== 'refunds' && (
              <Fragment>
                <th scope="col" className="px-4 py-2 font-medium">
                  Cargo por mora
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Condonado
                </th>
                <th scope="col" className="px-4 py-2 font-medium">
                  Quitado
                </th>
              </Fragment>
            )}
            <th scope="col" className="px-4 py-2 font-medium">
              Estado
            </th>
            {view === 'debts' && (
              <th scope="col" className="px-4 py-2 font-medium">
                <span className="sr-only">Desglose</span>
              </th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-line bg-surface">
          {items.map((item) => (
            <Fragment key={item.id}>
              <tr>
                <td className="px-4 py-2">
                  {canSeePeople ? (
                    <Link
                      to={`/users/${item.member.userId}`}
                      className="font-medium text-brand underline-offset-2 hover:underline"
                    >
                      {item.member.name ?? 'Sin nombre'}
                    </Link>
                  ) : (
                    (item.member.name ?? 'Sin nombre')
                  )}
                </td>
                <td className="px-4 py-2">
                  {canSeeCircles ? (
                    <Link
                      to={`/circles/${item.circleId}`}
                      className="text-brand underline-offset-2 hover:underline"
                    >
                      {formatPeriod(item.period)}
                    </Link>
                  ) : (
                    formatPeriod(item.period)
                  )}
                </td>
                <td className="px-4 py-2">{formatDay(item.date)}</td>
                <td className="px-4 py-2">{formatMoney(item.amount)}</td>
                {view !== 'grace' && view !== 'refunds' && (
                  <Fragment>
                    <td className="px-4 py-2">{item.lateFee ? formatMoney(item.lateFee) : '—'}</td>
                    <td className="px-4 py-2">
                      {item.waived && item.waived.amount > 0 ? (
                        <span>−{formatMoney(item.waived)}</span>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className="px-4 py-2">
                      {item.writtenOff && item.writtenOff.amount > 0 ? (
                        <span>−{formatMoney(item.writtenOff)}</span>
                      ) : (
                        '—'
                      )}
                    </td>
                  </Fragment>
                )}
                <td className="px-4 py-2">
                  {view === 'grace' ? (
                    <Badge tone="warning">
                      Gracia hasta {item.graceEndsOn ? formatDay(item.graceEndsOn) : '—'}
                    </Badge>
                  ) : item.revertedAt ? (
                    // Revertida va primero: la expulsión se deshizo, así que no hay nada que
                    // cobrar ni que devolver, y tampoco suma en el pendiente de la vista.
                    <Badge tone="neutral">
                      Expulsión revertida el {formatDateTime(item.revertedAt)}
                    </Badge>
                  ) : item.settledAt ? (
                    <Badge tone="success">
                      {view === 'refunds' ? 'Devuelto' : 'Saldada'} el{' '}
                      {formatDateTime(item.settledAt)}
                    </Badge>
                  ) : item.writtenOffAt ? (
                    // Cerrada por quita no es saldada: nadie pagó, se dejó de cobrar.
                    <Badge tone="neutral">
                      Cerrada por quita el {formatDateTime(item.writtenOffAt)}
                    </Badge>
                  ) : item.refundFrozenAt ? (
                    // Retenida no es pendiente de pagar: hay un motivo, y cobrar la deuda la
                    // libera sola (opción X). Decir solo «Pendiente» haría pensar que se traspapeló.
                    <Badge tone="warning">
                      Bloqueada por deuda activa desde {formatDateTime(item.refundFrozenAt)}
                    </Badge>
                  ) : (
                    <Badge tone="danger">Pendiente</Badge>
                  )}
                </td>
                {view === 'debts' && (
                  <td className="px-4 py-2 text-right">
                    <button
                      type="button"
                      aria-expanded={open === item.id}
                      aria-controls={`desglose-${item.id}`}
                      onClick={() => setOpen(open === item.id ? null : item.id)}
                      className="rounded-md px-2 py-1 text-sm font-medium text-brand underline-offset-2 hover:underline"
                    >
                      {open === item.id ? 'Ocultar desglose' : 'Ver desglose'}
                    </button>
                  </td>
                )}
              </tr>
              {view === 'debts' && open === item.id && (
                <tr id={`desglose-${item.id}`}>
                  <td colSpan={8} className="bg-muted/40 px-4 py-4">
                    <DebtDetailPanel expulsionId={item.id} />
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * El desglose de una deuda (COPAYNI-142): de qué se compone la cifra que operaciones tiene que
 * explicarle a la persona.
 *
 * Las dos secciones responden a la objeción concreta —«me están cobrando meses en los que ya no
 * estoy en la junta»—: lo que ya había dejado de pagar y lo que todavía no vencía cuando se le
 * expulsó, cada cuota con su turno y su día. El cargo por mora va aparte del capital porque son
 * dos conceptos y se negocian distinto.
 */
function DebtDetailPanel({ expulsionId }: { expulsionId: string }) {
  const { finance } = useContainer();
  const detail = useQuery({
    queryKey: ['finance', 'delinquency', 'debt', expulsionId],
    queryFn: ({ signal }) => finance.debt.execute(expulsionId, signal),
  });

  if (detail.isPending) return <Spinner label="Cargando el desglose" />;
  if (detail.isError) {
    return <ErrorAlert error={detail.error} onRetry={() => void detail.refetch()} />;
  }
  const { breakdown, total } = detail.data;

  return (
    <div className="flex flex-col gap-4">
      {breakdown ? (
        <Fragment>
          <DebtSection
            title="Cuotas vencidas al expulsar"
            installments={breakdown.overdue}
            subtotal={breakdown.overdueSubtotal}
          />
          {breakdown.upcoming.length > 0 && (
            <DebtSection
              title="Cuotas que aún no vencían"
              installments={breakdown.upcoming}
              subtotal={breakdown.upcomingSubtotal}
            />
          )}
        </Fragment>
      ) : (
        // El backend no entrega un desglose que no sume el total: antes que negociar sobre una
        // cifra equivocada, se dice que no se pudo componer.
        <p className="text-sm text-ink-soft">
          No se pudo componer el desglose de esta deuda. El total sigue siendo{' '}
          <strong className="font-semibold text-ink">{formatMoney(total)}</strong>.
        </p>
      )}
      <DebtSummary detail={detail.data} />
      <WaiverPanel detail={detail.data} />
      <WriteOffPanel detail={detail.data} />
      <RefundReleasePanel detail={detail.data} />
      <ExpulsionReversalPanel detail={detail.data} />
    </div>
  );
}

/**
 * El resumen de la deuda. Lo condonado (COPAYNI-143) aparece como componente propio y restando:
 * el cargo que la regla aplicó se sigue viendo arriba, porque un cero sin explicación en la fila
 * de esa persona es justo lo que una auditoría no puede leer.
 */
function DebtSummary({ detail }: { detail: DebtDetail }) {
  const { breakdown, waived, writtenOff, outstanding, total, lateFee } = detail;
  return (
    <section aria-label="Resumen de la deuda" className="border-t border-line pt-3">
      <dl className="flex flex-col gap-1 text-sm">
        {breakdown && breakdown.retention.amount > 0 && (
          <div className="flex justify-between gap-4">
            <dt className="text-ink-soft">Retención que ya fue al fondo</dt>
            <dd>−{formatMoney(breakdown.retention)}</dd>
          </div>
        )}
        {breakdown && (
          <div className="flex justify-between gap-4">
            <dt className="text-ink-soft">Capital</dt>
            <dd>{formatMoney(breakdown.principal)}</dd>
          </div>
        )}
        <div className="flex justify-between gap-4">
          <dt className="text-ink-soft">Cargo por mora</dt>
          <dd>{formatMoney(lateFee)}</dd>
        </div>
        <div className="flex justify-between gap-4 font-semibold">
          <dt>Total</dt>
          <dd>{formatMoney(total)}</dd>
        </div>
        {waived.amount > 0 && (
          <div className="flex justify-between gap-4">
            <dt className="text-ink-soft">Cargo condonado</dt>
            <dd>−{formatMoney(waived)}</dd>
          </div>
        )}
        {writtenOff.amount > 0 && (
          <div className="flex justify-between gap-4">
            <dt className="text-ink-soft">Deuda quitada</dt>
            <dd>−{formatMoney(writtenOff)}</dd>
          </div>
        )}
        {(waived.amount > 0 || writtenOff.amount > 0) && (
          <div className="flex justify-between gap-4 font-semibold">
            <dt>Queda por cobrar</dt>
            <dd>{formatMoney(outstanding)}</dd>
          </div>
        )}
        {detail.refund && (
          // Dos estados distintos y una sola cifra: la devolución está retenida por esta deuda
          // (opción X) o sencillamente todavía no vence porque la junta no ha cerrado. Llamar
          // «congelada» a las dos daba por bloqueado un dinero que nadie llegó a retener.
          <div className="flex justify-between gap-4">
            <dt className="text-ink-soft">
              {detail.frozenRefund ? 'Devolución bloqueada por deuda activa' : 'Su devolución'}
            </dt>
            <dd>{formatMoney(detail.refund)}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

/**
 * Condonar el cargo por mora (COPAYNI-143): la acción, la propuesta que espera decisión y las
 * condonaciones ya registradas con su motivo y su aprobador.
 *
 * El techo es el cargo aplicado menos lo ya condonado, y lo comprueba el backend; aquí se enseña
 * para que nadie escriba un importe que va a rebotar. Una deuda saldada no admite condonación: ya
 * no hay nada que cobrar.
 */
function WaiverPanel({ detail }: { detail: DebtDetail }) {
  const staff = useStaff();
  const [proposing, setProposing] = useState(false);
  const pending = usePendingWaivers(detail.id);
  const proposals = pending.data ?? [];
  const available = {
    amount: detail.lateFee.amount - detail.waived.amount,
    currency: detail.lateFee.currency,
  };
  const canWaive = can(staff, 'delinquency.waive');
  const offerAction = canWaive && !detail.settledAt && available.amount > 0;

  return (
    <section aria-label="Condonación del cargo por mora" className="flex flex-col gap-3">
      {detail.waivers.length > 0 && (
        <ul className="flex flex-col gap-2 text-sm" aria-label="Condonaciones registradas">
          {detail.waivers.map((waiver) => (
            <li key={waiver.id} className="rounded-md border border-line bg-surface p-3">
              <p className="font-medium">
                {formatMoney(waiver.amount)} · {WAIVER_REASON_LABELS[waiver.reasonCode]}
              </p>
              {waiver.note && <p className="text-ink-soft">{waiver.note}</p>}
              <p className="text-xs text-ink-soft">
                Aprobó {waiver.approvedBy ?? 'otra persona'} el {formatDateTime(waiver.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {proposals.map((proposal) => (
        <WaiverProposalCard key={proposal.id} proposal={proposal} />
      ))}
      {proposals.length === 0 && offerAction && (
        <div>
          <Button variant="secondary" onClick={() => setProposing(true)}>
            Condonar el cargo
          </Button>
        </div>
      )}
      {proposals.length === 0 && canWaive && available.amount === 0 && !detail.settledAt && (
        <p className="text-sm text-ink-soft">
          {detail.waived.amount > 0
            ? 'El cargo por mora ya está condonado del todo.'
            : 'Esta deuda no tiene cargo por mora que condonar.'}
        </p>
      )}
      {proposing && (
        <ProposeWaiverDialog
          expulsionId={detail.id}
          available={available}
          onClose={() => setProposing(false)}
          onDone={() => setProposing(false)}
        />
      )}
      {pending.isError && (
        <ErrorAlert error={pending.error} onRetry={() => void pending.refetch()} />
      )}
    </section>
  );
}

function WaiverProposalCard({ proposal }: { proposal: LateFeeWaiverProposal }) {
  const staff = useStaff();
  const [deciding, setDeciding] = useState<'approve' | 'reject' | null>(null);
  const own = isSameStaff(proposal.proposedBy, staff);
  const { waiver } = proposal;
  if (!waiver) return null;

  return (
    <article className="flex flex-col gap-2 rounded-md border border-warning bg-surface p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          Condonación propuesta: {formatMoney(waiver.amount)} ·{' '}
          {WAIVER_REASON_LABELS[waiver.reasonCode]}
        </p>
        <Badge tone="warning">Pendiente</Badge>
      </div>
      {waiver.note && <p className="text-ink-soft">{waiver.note}</p>}
      <p className="text-xs text-ink-soft">
        Propuso {proposal.proposedBy.email ?? proposal.proposedBy.staffId} el{' '}
        {formatDateTime(proposal.proposedAt)} · Vence el {formatDateTime(proposal.expiresAt)}
      </p>
      {can(staff, 'delinquency.waive') &&
        (own ? (
          <p className="text-xs text-ink-soft">Es tu propuesta: la decide otra persona.</p>
        ) : (
          <div className="flex gap-2">
            <Button onClick={() => setDeciding('approve')}>Aprobar</Button>
            <Button variant="danger" onClick={() => setDeciding('reject')}>
              Rechazar
            </Button>
          </div>
        ))}
      {deciding && (
        <DecideWaiverDialog
          key={deciding}
          proposal={proposal}
          action={deciding}
          onClose={() => setDeciding(null)}
        />
      )}
    </article>
  );
}

function DecideWaiverDialog({
  proposal,
  action,
  onClose,
}: {
  proposal: LateFeeWaiverProposal;
  action: 'approve' | 'reject';
  onClose: () => void;
}) {
  const decide = useDecideWaiver(proposal.id);
  const { signOut } = useSession();
  const [reason, setReason] = useState('');
  const stepUp = decide.error instanceof AppError && decide.error.kind === 'step_up_required';
  const amount = proposal.waiver ? formatMoney(proposal.waiver.amount) : '';

  return (
    <Dialog
      open
      title={action === 'approve' ? 'Aprobar la condonación' : 'Rechazar la condonación'}
      onClose={onClose}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          decide.mutate(action === 'approve' ? { action } : { action, reason }, {
            onSuccess: onClose,
          });
        }}
      >
        <p className="text-sm">
          {action === 'approve'
            ? `La deuda bajará ${amount}. El cargo original queda registrado igual, con esta excepción y su motivo. Pide una autenticación reciente.`
            : 'El cargo se queda como está. El motivo queda en la auditoría.'}
        </p>
        {action === 'reject' && (
          <Field label="Motivo">
            {(field) => (
              <textarea
                {...field}
                className={inputClass}
                rows={2}
                maxLength={MAX_REASON_LENGTH}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
        )}
        {decide.isError && <ErrorAlert error={decide.error} />}
        <div className="flex justify-end gap-2">
          {stepUp ? (
            <Button onClick={signOut}>Volver a iniciar sesión</Button>
          ) : (
            <>
              <Button variant="secondary" onClick={onClose}>
                Cancelar
              </Button>
              <Button
                type="submit"
                variant={action === 'approve' ? 'primary' : 'danger'}
                loading={decide.isPending}
              >
                Confirmar
              </Button>
            </>
          )}
        </div>
      </form>
    </Dialog>
  );
}

function ProposeWaiverDialog({
  expulsionId,
  available,
  onClose,
  onDone,
}: {
  expulsionId: string;
  available: { amount: number; currency: string };
  onClose: () => void;
  onDone: () => void;
}) {
  const propose = useProposeWaiver(expulsionId);
  const [amount, setAmount] = useState('');
  const [reasonCode, setReasonCode] = useState<WaiverReason>('gateway_failure');
  const [note, setNote] = useState('');

  return (
    <Dialog open title="Condonar el cargo por mora" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          propose.mutate({ amount, reasonCode, note }, { onSuccess: onDone });
        }}
      >
        <p className="text-sm">
          No cambia la deuda todavía: queda pendiente hasta que otra persona la apruebe. Solo se
          condona el cargo por mora, nunca el capital de la cuota.
        </p>
        <Field
          label="Importe a condonar"
          hint={`Como máximo ${formatMoney(available)}, que es el cargo aplicado menos lo ya condonado.`}
        >
          {(field) => (
            <input
              {...field}
              className={inputClass}
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          )}
        </Field>
        <Field label="Motivo">
          {(field) => (
            <select
              {...field}
              className={inputClass}
              value={reasonCode}
              onChange={(event) => setReasonCode(event.target.value as WaiverReason)}
            >
              {WAIVER_REASONS.map((value) => (
                <option key={value} value={value}>
                  {WAIVER_REASON_LABELS[value]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Nota" hint="Opcional: el caso, el ticket o la hora del fallo.">
          {(field) => (
            <textarea
              {...field}
              className={inputClass}
              rows={2}
              maxLength={MAX_REASON_LENGTH}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </Field>
        {propose.isError && <ErrorAlert error={propose.error} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={propose.isPending}>
            Proponer
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Quitar la deuda (COPAYNI-144): la acción, la propuesta que espera decisión y las quitas ya
 * registradas con su motivo y su aprobador.
 *
 * El techo son dos cosas a la vez —el saldo pendiente y lo que el piso del 5 % de penalidad deja
 * recuperar— y las comprueba el backend; aquí se enseña el menor de los dos para que nadie escriba
 * un importe que va a rebotar.
 */
function WriteOffPanel({ detail }: { detail: DebtDetail }) {
  const staff = useStaff();
  const [proposing, setProposing] = useState(false);
  const pending = usePendingWriteOffs(detail.id);
  const proposals = pending.data ?? [];
  const available = writeOffCeiling(detail);
  const canWriteOff = can(staff, 'delinquency.write_off');
  const offerAction =
    canWriteOff && !detail.settledAt && !detail.closedByWriteOff && available.amount > 0;

  return (
    <section aria-label="Quita de la deuda" className="flex flex-col gap-3">
      {detail.closedByWriteOff && (
        <p className="text-sm text-ink-soft">
          Esta deuda está <strong className="font-semibold text-ink">cerrada por quita</strong>: no
          se cobra y ya no impide que la persona se una a otra junta. La deuda original sigue
          registrada por {formatMoney(detail.total)}.
        </p>
      )}
      {detail.writeOffs.length > 0 && (
        <ul className="flex flex-col gap-2 text-sm" aria-label="Quitas registradas">
          {detail.writeOffs.map((writeOff) => (
            <li key={writeOff.id} className="rounded-md border border-line bg-surface p-3">
              <p className="font-medium">
                {formatMoney(writeOff.amount)} · {WRITE_OFF_REASON_LABELS[writeOff.reasonCode]}
              </p>
              {writeOff.note && <p className="text-ink-soft">{writeOff.note}</p>}
              <p className="text-xs text-ink-soft">
                Aprobó {writeOff.approvedBy ?? 'otra persona'} el{' '}
                {formatDateTime(writeOff.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {proposals.map((proposal) => (
        <WriteOffProposalCard key={proposal.id} proposal={proposal} />
      ))}
      {proposals.length === 0 && offerAction && (
        <div>
          <Button variant="secondary" onClick={() => setProposing(true)}>
            Quitar la deuda
          </Button>
        </div>
      )}
      {proposals.length === 0 &&
        canWriteOff &&
        available.amount === 0 &&
        !detail.settledAt &&
        !detail.closedByWriteOff && (
          <p className="text-sm text-ink-soft">
            {detail.outstanding.amount === 0
              ? 'Esta deuda ya no tiene saldo que quitar.'
              : 'El piso del 5 % de penalidad no deja quitar nada de esta deuda: su devolución ya' +
                ' recupera todo lo que el piso permite.'}
          </p>
        )}
      {proposing && (
        <ProposeWriteOffDialog
          expulsionId={detail.id}
          available={available}
          outstanding={detail.outstanding}
          onClose={() => setProposing(false)}
          onDone={() => setProposing(false)}
        />
      )}
      {pending.isError && (
        <ErrorAlert error={pending.error} onRetry={() => void pending.refetch()} />
      )}
    </section>
  );
}

function WriteOffProposalCard({ proposal }: { proposal: DebtWriteOffProposal }) {
  const staff = useStaff();
  const [deciding, setDeciding] = useState<'approve' | 'reject' | null>(null);
  const own = isSameStaff(proposal.proposedBy, staff);
  const { writeOff } = proposal;
  if (!writeOff) return null;

  return (
    <article className="flex flex-col gap-2 rounded-md border border-warning bg-surface p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          Quita propuesta: {formatMoney(writeOff.amount)} ·{' '}
          {WRITE_OFF_REASON_LABELS[writeOff.reasonCode]}
        </p>
        <Badge tone="warning">Pendiente</Badge>
      </div>
      {writeOff.note && <p className="text-ink-soft">{writeOff.note}</p>}
      <p className="text-xs text-ink-soft">
        Propuso {proposal.proposedBy.email ?? proposal.proposedBy.staffId} el{' '}
        {formatDateTime(proposal.proposedAt)} · Vence el {formatDateTime(proposal.expiresAt)}
      </p>
      {can(staff, 'delinquency.write_off') &&
        (own ? (
          <p className="text-xs text-ink-soft">Es tu propuesta: la decide otra persona.</p>
        ) : (
          <div className="flex gap-2">
            <Button onClick={() => setDeciding('approve')}>Aprobar</Button>
            <Button variant="danger" onClick={() => setDeciding('reject')}>
              Rechazar
            </Button>
          </div>
        ))}
      {deciding && (
        <DecideWriteOffDialog
          key={deciding}
          proposal={proposal}
          action={deciding}
          onClose={() => setDeciding(null)}
        />
      )}
    </article>
  );
}

function DecideWriteOffDialog({
  proposal,
  action,
  onClose,
}: {
  proposal: DebtWriteOffProposal;
  action: 'approve' | 'reject';
  onClose: () => void;
}) {
  const decide = useDecideWriteOff(proposal.id);
  const { signOut } = useSession();
  const [reason, setReason] = useState('');
  const stepUp = decide.error instanceof AppError && decide.error.kind === 'step_up_required';
  const amount = proposal.writeOff ? formatMoney(proposal.writeOff.amount) : '';

  return (
    <Dialog
      open
      title={action === 'approve' ? 'Aprobar la quita' : 'Rechazar la quita'}
      onClose={onClose}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          decide.mutate(action === 'approve' ? { action } : { action, reason }, {
            onSuccess: onClose,
          });
        }}
      >
        <p className="text-sm">
          {action === 'approve'
            ? `El saldo bajará ${amount} y, si llega a cero, la deuda quedará cerrada por quita. La deuda original queda registrada igual, con esta excepción y su motivo. Pide una autenticación reciente.`
            : 'La deuda se queda viva. El motivo queda en la auditoría.'}
        </p>
        {action === 'reject' && (
          <Field label="Motivo">
            {(field) => (
              <textarea
                {...field}
                className={inputClass}
                rows={2}
                maxLength={MAX_REASON_LENGTH}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
        )}
        {decide.isError && <ErrorAlert error={decide.error} />}
        <div className="flex justify-end gap-2">
          {stepUp ? (
            <Button onClick={signOut}>Volver a iniciar sesión</Button>
          ) : (
            <>
              <Button variant="secondary" onClick={onClose}>
                Cancelar
              </Button>
              <Button
                type="submit"
                variant={action === 'approve' ? 'primary' : 'danger'}
                loading={decide.isPending}
              >
                Confirmar
              </Button>
            </>
          )}
        </div>
      </form>
    </Dialog>
  );
}

function ProposeWriteOffDialog({
  expulsionId,
  available,
  outstanding,
  onClose,
  onDone,
}: {
  expulsionId: string;
  available: Money;
  /** El saldo, para poder decir cuándo el techo lo recorta el piso y no el saldo. */
  outstanding: Money;
  onClose: () => void;
  onDone: () => void;
}) {
  const propose = useProposeWriteOff(expulsionId);
  const [amount, setAmount] = useState('');
  const [reasonCode, setReasonCode] = useState<WriteOffReason>('unlocatable');
  const [note, setNote] = useState('');
  const cappedByFloor = available.amount < outstanding.amount;

  return (
    <Dialog open title="Quitar la deuda" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          propose.mutate({ amount, reasonCode, note }, { onSuccess: onDone });
        }}
      >
        <p className="text-sm">
          No cambia el saldo todavía: queda pendiente hasta que otra persona la apruebe. La deuda
          original se sigue viendo; lo que se registra es la excepción con su motivo.
        </p>
        <Field
          label="Importe a quitar"
          hint={
            cappedByFloor
              ? `Como máximo ${formatMoney(available)}: el piso del 5 % de penalidad no deja quitar el saldo entero, que es ${formatMoney(outstanding)}.`
              : `Como máximo ${formatMoney(available)}, que es el saldo pendiente.`
          }
        >
          {(field) => (
            <input
              {...field}
              className={inputClass}
              inputMode="decimal"
              value={amount}
              onChange={(event) => setAmount(event.target.value)}
            />
          )}
        </Field>
        <Field label="Motivo">
          {(field) => (
            <select
              {...field}
              className={inputClass}
              value={reasonCode}
              onChange={(event) => setReasonCode(event.target.value as WriteOffReason)}
            >
              {WRITE_OFF_REASONS.map((value) => (
                <option key={value} value={value}>
                  {WRITE_OFF_REASON_LABELS[value]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Nota" hint="Opcional: la gestión de cobro, el acuerdo o el expediente.">
          {(field) => (
            <textarea
              {...field}
              className={inputClass}
              rows={2}
              maxLength={MAX_REASON_LENGTH}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </Field>
        {propose.isError && <ErrorAlert error={propose.error} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={propose.isPending}>
            Proponer
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Liberar la devolución retenida (COPAYNI-145): la acción, la propuesta que espera decisión y las
 * liberaciones ya registradas con su motivo y su aprobador.
 *
 * Solo se ofrece sobre una devolución **retenida**. Saldar la deuda la libera sola (COPAYNI-170),
 * así que esto es la excepción: pagar aunque la deuda siga viva. No se pide importe: la devolución
 * se paga entera, y ya viene neta de la penalidad.
 */
function RefundReleasePanel({ detail }: { detail: DebtDetail }) {
  const staff = useStaff();
  const [proposing, setProposing] = useState(false);
  const pending = usePendingRefundReleases(detail.id);
  const proposals = pending.data ?? [];
  const canRelease = can(staff, 'delinquency.release_refund');
  if (!canRelease && detail.refundReleases.length === 0) return null;

  return (
    <section aria-label="Devolución retenida" className="flex flex-col gap-3">
      {detail.refundReleases.length > 0 && (
        <ul className="flex flex-col gap-2 text-sm" aria-label="Liberaciones registradas">
          {detail.refundReleases.map((release) => (
            <li key={release.id} className="rounded-md border border-line bg-surface p-3">
              <p className="font-medium">
                Devolución liberada: {formatMoney(release.amount)} ·{' '}
                {RELEASE_REASON_LABELS[release.reasonCode]}
              </p>
              {release.note && <p className="text-ink-soft">{release.note}</p>}
              <p className="text-xs text-ink-soft">
                Aprobó {release.approvedBy ?? 'otra persona'} el {formatDateTime(release.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {proposals.map((proposal) => (
        <RefundReleaseProposalCard key={proposal.id} proposal={proposal} />
      ))}
      {proposals.length === 0 && canRelease && detail.frozenRefund && (
        <div>
          <Button variant="secondary" onClick={() => setProposing(true)}>
            Liberar la devolución
          </Button>
        </div>
      )}
      {proposing && detail.frozenRefund && (
        <ProposeRefundReleaseDialog
          expulsionId={detail.id}
          amount={detail.frozenRefund}
          outstanding={detail.outstanding}
          onClose={() => setProposing(false)}
          onDone={() => setProposing(false)}
        />
      )}
      {pending.isError && (
        <ErrorAlert error={pending.error} onRetry={() => void pending.refetch()} />
      )}
    </section>
  );
}

function RefundReleaseProposalCard({ proposal }: { proposal: RefundReleaseProposal }) {
  const staff = useStaff();
  const [deciding, setDeciding] = useState<'approve' | 'reject' | null>(null);
  const own = isSameStaff(proposal.proposedBy, staff);
  const { release } = proposal;
  if (!release) return null;

  return (
    <article className="flex flex-col gap-2 rounded-md border border-warning bg-surface p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          Liberación propuesta: {formatMoney(release.amount)} ·{' '}
          {RELEASE_REASON_LABELS[release.reasonCode]}
        </p>
        <Badge tone="warning">Pendiente</Badge>
      </div>
      {release.note && <p className="text-ink-soft">{release.note}</p>}
      <p className="text-xs text-ink-soft">
        Propuso {proposal.proposedBy.email ?? proposal.proposedBy.staffId} el{' '}
        {formatDateTime(proposal.proposedAt)} · Vence el {formatDateTime(proposal.expiresAt)}
      </p>
      {can(staff, 'delinquency.release_refund') &&
        (own ? (
          <p className="text-xs text-ink-soft">Es tu propuesta: la decide otra persona.</p>
        ) : (
          <div className="flex gap-2">
            <Button onClick={() => setDeciding('approve')}>Aprobar</Button>
            <Button variant="danger" onClick={() => setDeciding('reject')}>
              Rechazar
            </Button>
          </div>
        ))}
      {deciding && (
        <DecideRefundReleaseDialog
          key={deciding}
          proposal={proposal}
          action={deciding}
          onClose={() => setDeciding(null)}
        />
      )}
    </article>
  );
}

function DecideRefundReleaseDialog({
  proposal,
  action,
  onClose,
}: {
  proposal: RefundReleaseProposal;
  action: 'approve' | 'reject';
  onClose: () => void;
}) {
  const decide = useDecideRefundRelease(proposal.id);
  const { signOut } = useSession();
  const [reason, setReason] = useState('');
  const stepUp = decide.error instanceof AppError && decide.error.kind === 'step_up_required';
  const amount = proposal.release ? formatMoney(proposal.release.amount) : '';

  return (
    <Dialog
      open
      title={action === 'approve' ? 'Aprobar la liberación' : 'Rechazar la liberación'}
      onClose={onClose}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          decide.mutate(action === 'approve' ? { action } : { action, reason }, {
            onSuccess: onClose,
          });
        }}
      >
        <p className="text-sm">
          {action === 'approve'
            ? `Se le transferirán ${amount}. La deuda no cambia: liberar la devolución no la cobra ni la cierra. Pide una autenticación reciente.`
            : 'La devolución se queda retenida. El motivo queda en la auditoría.'}
        </p>
        {action === 'reject' && (
          <Field label="Motivo">
            {(field) => (
              <textarea
                {...field}
                className={inputClass}
                rows={2}
                maxLength={MAX_REASON_LENGTH}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
        )}
        {decide.isError && <ErrorAlert error={decide.error} />}
        <div className="flex justify-end gap-2">
          {stepUp ? (
            <Button onClick={signOut}>Volver a iniciar sesión</Button>
          ) : (
            <>
              <Button variant="secondary" onClick={onClose}>
                Cancelar
              </Button>
              <Button
                type="submit"
                variant={action === 'approve' ? 'primary' : 'danger'}
                loading={decide.isPending}
              >
                Confirmar
              </Button>
            </>
          )}
        </div>
      </form>
    </Dialog>
  );
}

function ProposeRefundReleaseDialog({
  expulsionId,
  amount,
  outstanding,
  onClose,
  onDone,
}: {
  expulsionId: string;
  /** La devolución retenida: no se elige, se muestra. */
  amount: Money;
  /** Lo que seguirá debiendo después de cobrar, para que nadie crea que esto lo salda. */
  outstanding: Money;
  onClose: () => void;
  onDone: () => void;
}) {
  const propose = useProposeRefundRelease(expulsionId);
  const [reasonCode, setReasonCode] = useState<ReleaseReason>('debt_written_off');
  const [note, setNote] = useState('');

  return (
    <Dialog open title="Liberar la devolución" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          propose.mutate({ reasonCode, note }, { onSuccess: onDone });
        }}
      >
        <p className="text-sm">
          Se le devolverán <strong className="font-semibold">{formatMoney(amount)}</strong>, que es
          su devolución entera, ya neta de la penalidad. No se paga todavía: queda pendiente hasta
          que otra persona lo apruebe.
        </p>
        <p className="text-sm text-ink-soft">
          Su deuda seguirá viva por {formatMoney(outstanding)}: liberar la devolución no la cobra ni
          la cierra. Para cerrarla hay que saldarla o quitarla.
        </p>
        <Field label="Motivo">
          {(field) => (
            <select
              {...field}
              className={inputClass}
              value={reasonCode}
              onChange={(event) => setReasonCode(event.target.value as ReleaseReason)}
            >
              {RELEASE_REASONS.map((value) => (
                <option key={value} value={value}>
                  {RELEASE_REASON_LABELS[value]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Nota" hint="Opcional: el expediente, el acuerdo o el ticket de la pasarela.">
          {(field) => (
            <textarea
              {...field}
              className={inputClass}
              rows={2}
              maxLength={MAX_REASON_LENGTH}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </Field>
        {propose.isError && <ErrorAlert error={propose.error} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={propose.isPending}>
            Proponer
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function DebtSection({
  title,
  installments,
  subtotal,
}: {
  title: string;
  installments: DebtInstallment[];
  subtotal: DebtBreakdown['overdueSubtotal'];
}) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      <ul className="flex flex-col gap-1 text-sm">
        {installments.map((installment) => (
          <li key={installment.turn} className="flex justify-between gap-4">
            <span className="text-ink-soft">{installment.label}</span>
            <span>
              {formatMoney(installment.amount)}
              {installment.lateFee && (
                <span className="text-ink-soft"> + {formatMoney(installment.lateFee)} de mora</span>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className="flex justify-between gap-4 text-sm font-medium">
        <span>Subtotal</span>
        <span>{formatMoney(subtotal)}</span>
      </p>
    </section>
  );
}

/**
 * Revertir la expulsión (COPAYNI-146): la acción, la propuesta que espera decisión y la reversión
 * ya aplicada con su motivo y su aprobador.
 *
 * Cuándo se puede lo decide el backend y llega en `reversible`: la pantalla no vuelve a comprobar
 * el turno, el estado de la junta ni la cuota, porque duplicar esas reglas aquí sería inventarse
 * una segunda verdad. Cuando no se puede, se dice **por qué**, que es lo que operaciones necesita
 * para responderle a la persona.
 */
function ExpulsionReversalPanel({ detail }: { detail: DebtDetail }) {
  const staff = useStaff();
  const [proposing, setProposing] = useState(false);
  const pending = usePendingExpulsionReversals(detail.id);
  const proposals = pending.data ?? [];
  const canRevert = can(staff, 'delinquency.revert_expulsion');
  if (!canRevert && detail.expulsionReversals.length === 0) return null;

  return (
    <section aria-label="Reversión de la expulsión" className="flex flex-col gap-3">
      {detail.expulsionReversals.length > 0 && (
        <ul className="flex flex-col gap-2 text-sm" aria-label="Reversiones registradas">
          {detail.expulsionReversals.map((reversal) => (
            <li key={reversal.id} className="rounded-md border border-line bg-surface p-3">
              <p className="font-medium">
                Expulsión revertida · {REVERSAL_REASON_LABELS[reversal.reasonCode]}
              </p>
              <p className="text-ink-soft">
                Volvió a la junta con su turno y su cuota volvió a ser cobrable.
                {reversal.retentionReturned
                  ? ` Se le devolvieron ${formatMoney(reversal.retentionReturned)} de retención.`
                  : ''}
              </p>
              {reversal.note && <p className="text-ink-soft">{reversal.note}</p>}
              <p className="text-xs text-ink-soft">
                Aprobó {reversal.approvedBy ?? 'otra persona'} el{' '}
                {formatDateTime(reversal.createdAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {proposals.map((proposal) => (
        <ExpulsionReversalProposalCard key={proposal.id} proposal={proposal} />
      ))}
      {proposals.length === 0 && canRevert && detail.reversible.can && (
        <div>
          <Button variant="secondary" onClick={() => setProposing(true)}>
            Revertir la expulsión
          </Button>
        </div>
      )}
      {proposals.length === 0 && canRevert && detail.reversible.blockedBy && !detail.revertedAt && (
        <p className="text-sm text-ink-soft">
          No se puede revertir: {REVERSAL_BLOCKER_LABELS[detail.reversible.blockedBy].toLowerCase()}
          .
        </p>
      )}
      {proposing && (
        <ProposeExpulsionReversalDialog
          expulsionId={detail.id}
          retention={detail.breakdown?.retention ?? null}
          onClose={() => setProposing(false)}
          onDone={() => setProposing(false)}
        />
      )}
      {pending.isError && (
        <ErrorAlert error={pending.error} onRetry={() => void pending.refetch()} />
      )}
    </section>
  );
}

function ExpulsionReversalProposalCard({ proposal }: { proposal: ExpulsionReversalProposal }) {
  const staff = useStaff();
  const [deciding, setDeciding] = useState<'approve' | 'reject' | null>(null);
  const own = isSameStaff(proposal.proposedBy, staff);
  const { reversal } = proposal;
  if (!reversal) return null;

  return (
    <article className="flex flex-col gap-2 rounded-md border border-warning bg-surface p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium">
          Reversión propuesta · {REVERSAL_REASON_LABELS[reversal.reasonCode]}
        </p>
        <Badge tone="warning">Pendiente</Badge>
      </div>
      {reversal.note && <p className="text-ink-soft">{reversal.note}</p>}
      <p className="text-xs text-ink-soft">
        Propuso {proposal.proposedBy.email ?? proposal.proposedBy.staffId} el{' '}
        {formatDateTime(proposal.proposedAt)} · Vence el {formatDateTime(proposal.expiresAt)}
      </p>
      {can(staff, 'delinquency.revert_expulsion') &&
        (own ? (
          <p className="text-xs text-ink-soft">Es tu propuesta: la decide otra persona.</p>
        ) : (
          <div className="flex gap-2">
            <Button onClick={() => setDeciding('approve')}>Aprobar</Button>
            <Button variant="danger" onClick={() => setDeciding('reject')}>
              Rechazar
            </Button>
          </div>
        ))}
      {deciding && (
        <DecideExpulsionReversalDialog
          key={deciding}
          proposal={proposal}
          action={deciding}
          onClose={() => setDeciding(null)}
        />
      )}
    </article>
  );
}

function DecideExpulsionReversalDialog({
  proposal,
  action,
  onClose,
}: {
  proposal: ExpulsionReversalProposal;
  action: 'approve' | 'reject';
  onClose: () => void;
}) {
  const decide = useDecideExpulsionReversal(proposal.id);
  const { signOut } = useSession();
  const [reason, setReason] = useState('');
  const stepUp = decide.error instanceof AppError && decide.error.kind === 'step_up_required';

  return (
    <Dialog
      open
      title={action === 'approve' ? 'Aprobar la reversión' : 'Rechazar la reversión'}
      onClose={onClose}
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          decide.mutate(action === 'approve' ? { action } : { action, reason }, {
            onSuccess: onClose,
          });
        }}
      >
        <p className="text-sm">
          {action === 'approve'
            ? 'Volverá a la junta con su turno, su cuota volverá a ser cobrable y su deuda dejará de existir. Pide una autenticación reciente.'
            : 'La expulsión se mantiene y la persona sigue fuera. El motivo queda en la auditoría.'}
        </p>
        {action === 'reject' && (
          <Field label="Motivo">
            {(field) => (
              <textarea
                {...field}
                className={inputClass}
                rows={2}
                maxLength={MAX_REASON_LENGTH}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
        )}
        {decide.isError && <ErrorAlert error={decide.error} />}
        <div className="flex justify-end gap-2">
          {stepUp ? (
            <Button onClick={signOut}>Volver a iniciar sesión</Button>
          ) : (
            <>
              <Button variant="secondary" onClick={onClose}>
                Cancelar
              </Button>
              <Button
                type="submit"
                variant={action === 'approve' ? 'primary' : 'danger'}
                loading={decide.isPending}
              >
                Confirmar
              </Button>
            </>
          )}
        </div>
      </form>
    </Dialog>
  );
}

function ProposeExpulsionReversalDialog({
  expulsionId,
  retention,
  onClose,
  onDone,
}: {
  expulsionId: string;
  /** Lo que la expulsión movió al fondo, si había cobrado su pozo; `null` si no hay desglose. */
  retention: Money | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const propose = useProposeExpulsionReversal(expulsionId);
  const [reasonCode, setReasonCode] = useState<ReversalReason>('gateway_outage');
  const [note, setNote] = useState('');

  return (
    <Dialog open title="Revertir la expulsión" onClose={onClose}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          propose.mutate({ reasonCode, note }, { onSuccess: onDone });
        }}
      >
        <p className="text-sm">
          Volverá a la junta con su turno, su cuota volverá a ser cobrable —sin el cargo por mora— y
          su deuda dejará de existir. No se deshace todavía: queda pendiente hasta que otra persona
          lo apruebe.
        </p>
        {retention && retention.amount > 0 && (
          <p className="text-sm text-ink-soft">
            También se le devolverán {formatMoney(retention)} de retención, que volverán del fondo
            de garantía.
          </p>
        )}
        <Field label="Motivo">
          {(field) => (
            <select
              {...field}
              className={inputClass}
              value={reasonCode}
              onChange={(event) => setReasonCode(event.target.value as ReversalReason)}
            >
              {REVERSAL_REASONS.map((value) => (
                <option key={value} value={value}>
                  {REVERSAL_REASON_LABELS[value]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Nota" hint="Opcional: el ticket de la caída, el expediente o el reclamo.">
          {(field) => (
            <textarea
              {...field}
              className={inputClass}
              rows={2}
              maxLength={MAX_REASON_LENGTH}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </Field>
        {propose.isError && <ErrorAlert error={propose.error} />}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" loading={propose.isPending}>
            Proponer
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
