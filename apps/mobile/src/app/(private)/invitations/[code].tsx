import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';

import { InvitationScreen } from '@/presentation/circles/screens/InvitationScreen';
import { useRefreshInvitation } from '@/presentation/circles/useInvitation';

/**
 * La invitación se abre por su código, nunca por el identificador de la junta: quien la recibió
 * no lo conoce, y tampoco debe conocerlo antes de que la invitación se compruebe (COPAYNI-164).
 */
export default function InvitationRoute() {
  const { code } = useLocalSearchParams<{ code: string }>();
  // Al volver —de verificar la identidad, sobre todo— se vuelve a leer: mirarla no la consume.
  const refresh = useRefreshInvitation(code);
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );
  return (
    <InvitationScreen
      code={code}
      onOpenCircle={(circleId) => router.replace(`/circles/${circleId}`)}
      onBrowseCircles={() => router.dismissTo('/circles')}
      onEnterAnotherCode={() => router.replace('/invitations')}
      // Al volver de verificar la identidad, la invitación sigue sirviendo: no se consumió.
      onVerifyIdentity={() => router.push('/profile/documents/identity')}
      onDone={() => router.dismissTo('/circles')}
      onSign={() => router.dismissTo('/agreements')}
    />
  );
}
