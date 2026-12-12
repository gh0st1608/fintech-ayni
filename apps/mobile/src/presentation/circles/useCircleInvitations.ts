import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import type { CircleInvitation } from '@/domain/circles/CircleInvitation';
import { useContainer } from '@/presentation/providers/ContainerProvider';

export const circleInvitationsQueryKey = (circleId: string) =>
  ['circles', circleId, 'invitations'] as const;

/** Quién fue invitado, quién aceptó y quién falta (GET /circles/:id/invitations). */
export function useCircleInvitations(circleId: string) {
  const { circles } = useContainer();
  return useQuery({
    queryKey: circleInvitationsQueryKey(circleId),
    queryFn: ({ signal }) => circles.listInvitations.execute(circleId, signal),
  });
}

/**
 * Emite una invitación. Al terminar se recarga la lista, porque el recuento que decide la
 * advertencia (`pending` frente a `freeTurns`) lo lleva el servidor: alguien puede haber aceptado
 * mientras se escribía el nombre.
 */
export function useIssueInvitation(circleId: string) {
  const { circles } = useContainer();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (label: string) => circles.issueInvitation.execute(circleId, label),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: circleInvitationsQueryKey(circleId) }),
  });
}

/**
 * Anula una invitación. Se recarga la lista también cuando falla: un `INVITATION_NOT_USABLE`
 * significa que el estado que se tenía delante ya no era el de verdad.
 */
export function useRevokeInvitation(circleId: string) {
  const { circles } = useContainer();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (invitationId: string) => circles.revokeInvitation.execute(circleId, invitationId),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: circleInvitationsQueryKey(circleId) }),
  });
}

export function useShareInvitation() {
  const { circles } = useContainer();
  return useMutation({
    mutationFn: ({ invitation, message }: { invitation: CircleInvitation; message: string }) =>
      circles.shareInvitation.execute(invitation, message),
  });
}

export function useCopyInvitationLink() {
  const { circles } = useContainer();
  return useMutation({
    mutationFn: (invitation: CircleInvitation) => circles.copyInvitationLink.execute(invitation),
  });
}
