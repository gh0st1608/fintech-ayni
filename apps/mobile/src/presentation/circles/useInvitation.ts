import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';

import { useContainer } from '@/presentation/providers/ContainerProvider';

export const invitationQueryKey = (code: string) => ['invitations', code] as const;

/**
 * Las condiciones de la invitación que alguien abrió (GET /invitations/:code).
 *
 * `retry: false` porque los dos fallos que importan aquí no se arreglan repitiendo: un código mal
 * dictado no va a existir en el segundo intento, y una invitación anulada tampoco va a revivir.
 * Mirarla no la consume, así que la pantalla puede volver a pedirla cuando la persona vuelve de
 * verificar su identidad, que es el criterio de que la invitación siga válida al volver.
 */
export function useInvitationPreview(code: string) {
  const { circles } = useContainer();
  return useQuery({
    queryKey: invitationQueryKey(code),
    queryFn: ({ signal }) => circles.previewInvitation.execute(code, signal),
    retry: false,
  });
}

/**
 * Vuelve a leer la invitación. La ruta lo llama al recuperar el foco, igual que las propuestas de
 * inicio: al volver de verificar la identidad, el requisito que bloqueaba el turno ya no está, y
 * la invitación sigue sirviendo porque mirarla nunca la consumió.
 */
export function useRefreshInvitation(code: string) {
  const queryClient = useQueryClient();
  return useCallback(
    () => queryClient.invalidateQueries({ queryKey: invitationQueryKey(code) }),
    [queryClient, code],
  );
}

/**
 * Entra con la invitación. Al terminar se recargan mis juntas y la propia invitación: la junta
 * nueva tiene que aparecer en la lista, y el enlace que se vuelva a abrir ya dice `alreadyMember`.
 */
export function useAcceptInvitation(code: string) {
  const { circles } = useContainer();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ position, termsVersion }: { position: number; termsVersion: string }) =>
      circles.acceptInvitation.execute(code, position, termsVersion),
    /*
     * La invitación **no** se recarga al entrar, y la junta sí. Recargarla reemplazaría la
     * pantalla de la unión recién hecha —lo que recibe, cuándo, que falta firmar— por un «ya
     * estás dentro» que no dice nada de eso, justo en el momento en que hay algo que leer.
     */
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['circles'] }),
    // Al fallar sí: un rechazo significa que lo que había delante ya no era el estado real.
    onError: () => queryClient.invalidateQueries({ queryKey: invitationQueryKey(code) }),
  });
}

export function useDeclineInvitation(code: string) {
  const { circles } = useContainer();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => circles.declineInvitation.execute(code),
    /*
     * Tampoco se recarga al rechazar: «rechazaste la invitación» está dicho en segunda persona y
     * es lo que hay que leer, en vez del «esta invitación ya se rechazó» que verá quien vuelva.
     */
    onError: () => queryClient.invalidateQueries({ queryKey: invitationQueryKey(code) }),
  });
}

/**
 * Abre la invitación que llegó por un enlace antes de que hubiera sesión (COPAYNI-162).
 *
 * Se recoge al entrar a la zona privada, que es el primer momento en que la invitación se puede
 * mirar: entrar a una junta abre un pagaré a nombre de una persona. El código se consume al
 * recogerlo, así que esto lleva a la pantalla **una vez** y no cada vez que la app arranca.
 *
 * `open` tiene que ser estable (`useCallback`): es la dependencia que decide cuándo se mira.
 */
export function useOpenPendingInvitation(open: (code: string) => void) {
  const { circles } = useContainer();
  useEffect(() => {
    let cancelled = false;
    void circles.takePendingInvitation.execute().then((code) => {
      if (code && !cancelled) open(code);
    });
    return () => {
      cancelled = true;
    };
  }, [circles, open]);
}
