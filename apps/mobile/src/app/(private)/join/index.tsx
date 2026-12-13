import { router } from 'expo-router';

import { JoinScreen } from '@/presentation/join/screens/JoinScreen';

export default function JoinRoute() {
  return (
    <JoinScreen
      // Con quién se ahorra es lo primero del flujo de junta (COPAYNI-161): cambia lo de abajo.
      onJoinGameya={() => router.push('/join/who')}
      onJoinSavingProgram={() => router.push('/join/saving-program')}
    />
  );
}
