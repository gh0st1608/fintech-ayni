import { router } from 'expo-router';

import { EnterInvitationCodeScreen } from '@/presentation/circles/screens/EnterInvitationCodeScreen';

export default function EnterInvitationCodeRoute() {
  // `replace`: el código tecleado no es un paso al que volver, es la llave de la pantalla siguiente.
  return <EnterInvitationCodeScreen onFound={(code) => router.replace(`/invitations/${code}`)} />;
}
