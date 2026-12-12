import { router, Stack } from 'expo-router';
import { useCallback } from 'react';

import { useOpenPendingInvitation } from '@/presentation/circles/useInvitation';
import { useRetryPendingLanguageSync } from '@/presentation/i18n/useLanguage';
import { JoinFlowProvider } from '@/presentation/join/JoinFlowProvider';
import { usePushRegistration } from '@/presentation/notifications/usePushRegistration';
import { useClaimPendingReferral } from '@/presentation/referrals/useReferrals';

import {
  useCatalogScreenOptions,
  useCircleScreenOptions,
  useIsDevEnvironment,
  useJoinScreenOptions,
  useNotificationScreenOptions,
  usePaymentScreenOptions,
  useProfileScreenOptions,
} from '@/presentation/navigation/screenOptions';

export default function PrivateLayout() {
  const joinOptions = useJoinScreenOptions();
  const catalogOptions = useCatalogScreenOptions();
  const paymentOptions = usePaymentScreenOptions();
  const circleOptions = useCircleScreenOptions();
  const profileOptions = useProfileScreenOptions();
  const notificationOptions = useNotificationScreenOptions();
  const isDev = useIsDevEnvironment();
  // El perfil del backend exige sesión: el idioma pendiente se reintenta al entrar a la zona privada.
  useRetryPendingLanguageSync();
  // Igual con el código de un enlace de invitación abierto antes de iniciar sesión.
  useClaimPendingReferral();
  /*
   * Y con el de una invitación a una junta privada (COPAYNI-162), que no se envía sola: lleva a
   * verla. Entrar abre un pagaré a nombre de una persona, así que la decisión es de ella.
   */
  useOpenPendingInvitation(
    useCallback((code: string) => router.navigate(`/invitations/${code}`), []),
  );
  // Registra el celular para los avisos y, al tocar uno, abre la bandeja (COPAYNI-85).
  usePushRegistration(useCallback(() => router.navigate('/notifications'), []));

  // El borrador de unión vive mientras dure la sesión privada; cada flujo lo reinicia al empezar.
  return (
    <JoinFlowProvider>
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="join/index" options={joinOptions.chooseService} />
        <Stack.Screen name="join/who" options={joinOptions.who} />
        <Stack.Screen name="join/frequency" options={joinOptions.frequency} />
        <Stack.Screen name="join/payout-amount" options={joinOptions.payoutAmount} />
        <Stack.Screen name="join/monthly-pay-in" options={joinOptions.monthlyPayIn} />
        <Stack.Screen name="join/slot" options={joinOptions.slot} />
        <Stack.Screen name="join/payout-method" options={joinOptions.payoutMethod} />
        <Stack.Screen name="join/confirm" options={joinOptions.confirm} />
        <Stack.Screen name="join/saving-program" options={joinOptions.savingProgram} />
        <Stack.Screen name="join/saving-confirm" options={joinOptions.savingConfirm} />
        <Stack.Screen name="circles/[circleId]" options={circleOptions.detail} />
        {/*
          Sin `/index` en el nombre: la carpeta `[circleId]/` no tiene layout propio, así que
          expo-router aplana su `index.tsx` al nombre de la carpeta. Nombrarla
          `circles/[circleId]/index` deja la pantalla sin declarar y el stack sin construir.
        */}
        <Stack.Screen name="circles/[circleId]/invitations" options={circleOptions.invitations} />
        <Stack.Screen name="invitations/index" options={circleOptions.invitationCode} />
        <Stack.Screen name="invitations/[code]" options={circleOptions.invitation} />
        <Stack.Screen name="notifications/index" options={notificationOptions.inbox} />
        <Stack.Screen name="notifications/settings" options={notificationOptions.settings} />
        <Stack.Screen name="payment/history" options={paymentOptions.history} />
        <Stack.Screen
          name="payment/transaction/[transactionId]"
          options={paymentOptions.transaction}
        />
        <Stack.Screen name="payment/eligibility" options={paymentOptions.eligibility} />
        <Stack.Screen name="payment/settings" options={paymentOptions.settings} />
        <Stack.Screen name="payment/payout-method" options={paymentOptions.payoutMethod} />
        <Stack.Screen name="payment/cards" options={paymentOptions.cards} />
        <Stack.Screen name="payment/add-card" options={paymentOptions.addCard} />
        <Stack.Screen name="payment/pay/[installmentId]" options={paymentOptions.pay} />
        <Stack.Screen name="payment/help" options={paymentOptions.help} />
        <Stack.Screen name="payment/policy" options={paymentOptions.policy} />
        <Stack.Screen name="profile/personal-info" options={profileOptions.personalInfo} />
        <Stack.Screen name="profile/contact/[type]" options={profileOptions.contact} />
        <Stack.Screen name="profile/passcode" options={profileOptions.passcode} />
        <Stack.Screen name="profile/documents/index" options={profileOptions.documents} />
        <Stack.Screen name="profile/documents/national-id" options={profileOptions.nationalId} />
        <Stack.Screen name="profile/documents/identity" options={profileOptions.identity} />
        <Stack.Screen
          name="profile/documents/proof-of-income"
          options={profileOptions.proofOfIncome}
        />
        <Stack.Screen name="profile/referral" options={profileOptions.referral} />
        <Stack.Protected guard={isDev}>
          <Stack.Screen name="catalog" options={catalogOptions} />
        </Stack.Protected>
      </Stack>
    </JoinFlowProvider>
  );
}
