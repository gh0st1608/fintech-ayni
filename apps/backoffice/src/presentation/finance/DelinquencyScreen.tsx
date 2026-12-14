import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { Link, useSearchParams } from 'react-router';

import {
  DELINQUENCY_VIEW_LABELS,
  DELINQUENCY_VIEWS,
  type DebtBreakdown,
  type DebtInstallment,
  type DelinquencyItem,
  type DelinquencyView,
} from '@/domain/finance/Delinquency';
import { can } from '@/domain/staff/Staff';

import { Badge, Button, EmptyState, ErrorAlert, Spinner } from '../components/ui';
import { formatDateTime, formatDay, formatMoney, formatPeriod } from '../format';
import { useContainer, useStaff } from '../providers/AppProviders';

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
          Solo lectura. Los nombres van enmascarados; el detalle está en la ficha de la persona.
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
              <th scope="col" className="px-4 py-2 font-medium">
                Cargo por mora
              </th>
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
                  <td className="px-4 py-2">{item.lateFee ? formatMoney(item.lateFee) : '—'}</td>
                )}
                <td className="px-4 py-2">
                  {view === 'grace' ? (
                    <Badge tone="warning">
                      Gracia hasta {item.graceEndsOn ? formatDay(item.graceEndsOn) : '—'}
                    </Badge>
                  ) : item.settledAt ? (
                    <Badge tone="success">
                      {view === 'refunds' ? 'Devuelto' : 'Saldada'} el{' '}
                      {formatDateTime(item.settledAt)}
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
                  <td colSpan={6} className="bg-muted/40 px-4 py-4">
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
  if (!breakdown) {
    // El backend no entrega un desglose que no sume el total: antes que negociar sobre una cifra
    // equivocada, se dice que no se pudo componer.
    return (
      <p className="text-sm text-ink-soft">
        No se pudo componer el desglose de esta deuda. El total sigue siendo{' '}
        <strong className="font-semibold text-ink">{formatMoney(total)}</strong>.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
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
      <section aria-label="Resumen de la deuda" className="border-t border-line pt-3">
        <dl className="flex flex-col gap-1 text-sm">
          {breakdown.retention.amount > 0 && (
            <div className="flex justify-between gap-4">
              <dt className="text-ink-soft">Retención que ya fue al fondo</dt>
              <dd>−{formatMoney(breakdown.retention)}</dd>
            </div>
          )}
          <div className="flex justify-between gap-4">
            <dt className="text-ink-soft">Capital</dt>
            <dd>{formatMoney(breakdown.principal)}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-ink-soft">Cargo por mora</dt>
            <dd>{formatMoney(breakdown.lateFee)}</dd>
          </div>
          <div className="flex justify-between gap-4 font-semibold">
            <dt>Total</dt>
            <dd>{formatMoney(breakdown.total)}</dd>
          </div>
        </dl>
      </section>
    </div>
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
