import type { Cadence } from '@/domain/circles/Circle';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { ApprovalStatus, FundMovementKind } from '@/domain/finance/Approval';
import type {
  DebtWriteOffProposal,
  ExpulsionReversalProposal,
  RefundReleaseProposal,
  LateFeeWaiverProposal,
  WaiverReason,
  WriteOffReason,
  ReleaseReason,
  ReversalReason,
} from '@/domain/finance/Delinquency';
import type { InstallmentStatus } from '@/domain/finance/Finance';

import { useContainer, useStaff } from '../providers/AppProviders';

const PAGE_SIZE = 25;

export function useInstallments(
  status: InstallmentStatus | undefined,
  period: string | undefined,
  cadence?: Cadence,
) {
  const { finance } = useContainer();
  return useInfiniteQuery({
    queryKey: [
      'finance',
      'installments',
      { status: status ?? 'all', period: period ?? 'all', cadence: cadence ?? 'all' },
    ],
    queryFn: ({ pageParam, signal }) =>
      finance.installments.execute(
        { status, period, cadence, cursor: pageParam, limit: PAGE_SIZE },
        signal,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
}

export function usePayouts() {
  const { finance } = useContainer();
  return useInfiniteQuery({
    queryKey: ['finance', 'payouts'],
    queryFn: ({ pageParam, signal }) =>
      finance.payouts.execute({ cursor: pageParam, limit: PAGE_SIZE }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
}

export function useGuaranteeFund() {
  const { finance } = useContainer();
  return useInfiniteQuery({
    queryKey: ['finance', 'guarantee-fund'],
    queryFn: ({ pageParam, signal }) =>
      finance.guaranteeFund.execute({ cursor: pageParam, limit: PAGE_SIZE }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
}

export function useApprovals(status: ApprovalStatus | undefined) {
  const { finance } = useContainer();
  return useInfiniteQuery({
    queryKey: ['finance', 'approvals', status ?? 'all'],
    queryFn: ({ pageParam, signal }) =>
      finance.approvals.execute({ status, cursor: pageParam, limit: PAGE_SIZE }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
}

/** Tras proponer o decidir se recargan las propuestas y el fondo (un aprobado lo mueve). */
function useRefreshFinance() {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['finance', 'approvals'] }),
      queryClient.invalidateQueries({ queryKey: ['finance', 'guarantee-fund'] }),
    ]);
}

export function useProposeMovement() {
  const { finance } = useContainer();
  const staff = useStaff();
  const refresh = useRefreshFinance();
  return useMutation({
    mutationFn: (input: {
      kind: FundMovementKind;
      amount: string;
      currency: string;
      reason: string;
    }) => finance.proposeMovement.execute(staff, input),
    onSuccess: refresh,
  });
}

export function useDecideApproval(approvalId: string) {
  const { finance } = useContainer();
  const staff = useStaff();
  const refresh = useRefreshFinance();
  return useMutation({
    mutationFn: (decision: { action: 'approve' } | { action: 'reject'; reason: string }) =>
      finance.decide.execute(staff, approvalId, decision),
    onSuccess: refresh,
  });
}

/**
 * Las condonaciones del cargo por mora que esperan decisión (COPAYNI-143).
 *
 * Se piden todas en una sola consulta y se filtra por deuda en memoria: la bandeja nunca tiene
 * muchas, y así abrir varios desgloses no dispara una petición por cada uno.
 */
export function usePendingWaivers(expulsionId: string) {
  const { finance } = useContainer();
  return useQuery({
    queryKey: ['finance', 'delinquency', 'waivers', 'pending'],
    queryFn: ({ signal }) =>
      finance.waiverProposals.execute({ status: 'pending', limit: 100 }, signal),
    select: (page): LateFeeWaiverProposal[] =>
      page.items.filter((item) => item.waiver?.expulsionId === expulsionId),
  });
}

/** Tras proponer o decidir una condonación se recargan la mora, el desglose y la bandeja. */
function useRefreshDelinquency() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['finance', 'delinquency'] });
}

export function useProposeWaiver(expulsionId: string) {
  const { finance } = useContainer();
  const staff = useStaff();
  const refresh = useRefreshDelinquency();
  return useMutation({
    mutationFn: (input: { amount: string; reasonCode: WaiverReason; note: string }) =>
      finance.proposeWaiver.execute(staff, { expulsionId, ...input }),
    onSuccess: refresh,
  });
}

export function useDecideWaiver(proposalId: string) {
  const { finance } = useContainer();
  const staff = useStaff();
  const refresh = useRefreshDelinquency();
  return useMutation({
    mutationFn: (decision: { action: 'approve' } | { action: 'reject'; reason: string }) =>
      finance.decideWaiver.execute(staff, proposalId, decision),
    onSuccess: refresh,
  });
}

/**
 * Las quitas pendientes de esa deuda (COPAYNI-144). Como las condonaciones: una sola consulta de
 * la bandeja, filtrada aquí, porque el backend no la filtra por deuda.
 */
export function usePendingWriteOffs(expulsionId: string) {
  const { finance } = useContainer();
  return useQuery({
    queryKey: ['finance', 'delinquency', 'write-offs', 'pending'],
    queryFn: ({ signal }) =>
      finance.writeOffProposals.execute({ status: 'pending', limit: 100 }, signal),
    select: (page): DebtWriteOffProposal[] =>
      page.items.filter((item) => item.writeOff?.expulsionId === expulsionId),
  });
}

export function useProposeWriteOff(expulsionId: string) {
  const { finance } = useContainer();
  const staff = useStaff();
  const refresh = useRefreshDelinquency();
  return useMutation({
    mutationFn: (input: { amount: string; reasonCode: WriteOffReason; note: string }) =>
      finance.proposeWriteOff.execute(staff, { expulsionId, ...input }),
    onSuccess: refresh,
  });
}

export function useDecideWriteOff(proposalId: string) {
  const { finance } = useContainer();
  const staff = useStaff();
  const refresh = useRefreshDelinquency();
  return useMutation({
    mutationFn: (decision: { action: 'approve' } | { action: 'reject'; reason: string }) =>
      finance.decideWriteOff.execute(staff, proposalId, decision),
    onSuccess: refresh,
  });
}

/**
 * Las liberaciones pendientes de esa devolución (COPAYNI-145). Igual que las otras dos: una sola
 * consulta de la bandeja, filtrada aquí.
 */
export function usePendingRefundReleases(expulsionId: string) {
  const { finance } = useContainer();
  return useQuery({
    queryKey: ['finance', 'delinquency', 'refund-releases', 'pending'],
    queryFn: ({ signal }) =>
      finance.releaseProposals.execute({ status: 'pending', limit: 100 }, signal),
    select: (page): RefundReleaseProposal[] =>
      page.items.filter((item) => item.release?.expulsionId === expulsionId),
  });
}

export function useProposeRefundRelease(expulsionId: string) {
  const { finance } = useContainer();
  const staff = useStaff();
  const refresh = useRefreshDelinquency();
  return useMutation({
    mutationFn: (input: { reasonCode: ReleaseReason; note: string }) =>
      finance.proposeRelease.execute(staff, { expulsionId, ...input }),
    onSuccess: refresh,
  });
}

export function useDecideRefundRelease(proposalId: string) {
  const { finance } = useContainer();
  const staff = useStaff();
  const refresh = useRefreshDelinquency();
  return useMutation({
    mutationFn: (decision: { action: 'approve' } | { action: 'reject'; reason: string }) =>
      finance.decideRelease.execute(staff, proposalId, decision),
    onSuccess: refresh,
  });
}

/**
 * Las reversiones pendientes de esa expulsión (COPAYNI-146). Igual que las demás: una sola
 * consulta de la bandeja, filtrada aquí.
 */
export function usePendingExpulsionReversals(expulsionId: string) {
  const { finance } = useContainer();
  return useQuery({
    queryKey: ['finance', 'delinquency', 'expulsion-reversals', 'pending'],
    queryFn: ({ signal }) =>
      finance.reversalProposals.execute({ status: 'pending', limit: 100 }, signal),
    select: (page): ExpulsionReversalProposal[] =>
      page.items.filter((item) => item.reversal?.expulsionId === expulsionId),
  });
}

export function useProposeExpulsionReversal(expulsionId: string) {
  const { finance } = useContainer();
  const staff = useStaff();
  const refresh = useRefreshDelinquency();
  return useMutation({
    mutationFn: (input: { reasonCode: ReversalReason; note: string }) =>
      finance.proposeReversal.execute(staff, { expulsionId, ...input }),
    onSuccess: refresh,
  });
}

export function useDecideExpulsionReversal(proposalId: string) {
  const { finance } = useContainer();
  const staff = useStaff();
  const refresh = useRefreshDelinquency();
  return useMutation({
    mutationFn: (decision: { action: 'approve' } | { action: 'reject'; reason: string }) =>
      finance.decideReversal.execute(staff, proposalId, decision),
    onSuccess: refresh,
  });
}
