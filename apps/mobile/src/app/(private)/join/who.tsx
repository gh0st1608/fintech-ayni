import { router } from 'expo-router';

import { WhoScreen } from '@/presentation/join/screens/WhoScreen';

export default function WhoRoute() {
  return <WhoScreen onNext={() => router.push('/join/payout-amount')} />;
}
