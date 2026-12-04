import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { APPROVERS_BY_GROUP, type RetroactivityGroup } from '@/domain/parameters/BusinessParameter';

import { useContainer, useStaff } from '../providers/AppProviders';

export function useBusinessParameters() {
  const { parameters } = useContainer();
  return useQuery({
    queryKey: ['parameters'],
    queryFn: ({ signal }) => parameters.list.execute(signal),
  });
}

export function useParameterProposals() {
  const { parameters } = useContainer();
  return useQuery({
    queryKey: ['parameters', 'proposals'],
    queryFn: ({ signal }) => parameters.proposals.execute({ status: 'pending' }, signal),
  });
}

/**
 * El historial se pide solo cuando alguien lo abre: son 53 parámetros y casi ninguno tiene
 * versiones. La clave llega siempre, porque el componente solo se monta con una abierta.
 */
export function useParameterVersions(parameterKey: string) {
  const { parameters } = useContainer();
  return useQuery({
    queryKey: ['parameters', 'versions', parameterKey],
    queryFn: ({ signal }) => parameters.history.execute(parameterKey, signal),
  });
}

/**
 * La vista previa del valor escrito. Se pide al pedirla, no en cada tecla: un `useQuery` por
 * pulsación llenaría el log de auditoría del backend de consultas sin sentido.
 */
export function usePreviewChange(parameterKey: string) {
  const { parameters } = useContainer();
  return useMutation({
    mutationFn: (value: string) => parameters.preview.execute(parameterKey, value),
  });
}

function useRefreshParameters() {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ['parameters'] });
}

export function useProposeChange(parameterKey: string) {
  const { parameters } = useContainer();
  const refresh = useRefreshParameters();
  return useMutation({
    mutationFn: (input: { value: string; effectiveFrom: string; reason: string }) =>
      parameters.propose.execute(parameterKey, input),
    onSuccess: refresh,
  });
}

export function useDecideProposal(proposalId: string) {
  const { parameters } = useContainer();
  const refresh = useRefreshParameters();
  return useMutation({
    mutationFn: (decision: { action: 'approve' } | { action: 'reject'; reason: string }) =>
      parameters.decide.execute(proposalId, decision),
    onSuccess: refresh,
  });
}

/**
 * Si esta persona puede decidir ese grupo (COPAYNI-141). Se usa para no ofrecer un botón que el
 * backend va a rechazar; la autorización real es la suya.
 */
export function useCanApprove(group: RetroactivityGroup): boolean {
  const staff = useStaff();
  return staff.roles.some((role) => APPROVERS_BY_GROUP[group].includes(role));
}
