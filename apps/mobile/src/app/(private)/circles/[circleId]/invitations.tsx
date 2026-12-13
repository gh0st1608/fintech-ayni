import { useLocalSearchParams } from 'expo-router';

import { CircleInvitationsScreen } from '@/presentation/circles/screens/CircleInvitationsScreen';

export default function CircleInvitationsRoute() {
  const { circleId } = useLocalSearchParams<{ circleId: string }>();
  return <CircleInvitationsScreen circleId={circleId} />;
}
