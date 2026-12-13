import { useTranslation } from 'react-i18next';

import { useContainer } from '@/presentation/providers/ContainerProvider';

/** Cabeceras del flujo de unión dentro del stack privado. */
export function useJoinScreenOptions() {
  const { t } = useTranslation();
  const options = (title: string) => ({ title, headerBackButtonDisplayMode: 'minimal' }) as const;
  return {
    chooseService: options(t('join.title')),
    who: options(t('join.who.title')),
    frequency: options(t('join.frequency.title')),
    payoutAmount: options(t('join.payout.title')),
    // La mensual es el título por defecto; fuera de ella la pone la propia pantalla, que es
    // la que conoce la cadencia del borrador (COPAYNI-116).
    monthlyPayIn: options(t('join.monthlyPayIn.titles.monthly')),
    slot: options(t('join.slot.title')),
    payoutMethod: options(t('join.payoutMethod.title')),
    confirm: options(t('join.confirm.title')),
    savingProgram: options(t('saving.chooseCircle.title')),
    savingConfirm: options(t('saving.confirm.title')),
  };
}

/** Cabecera del catálogo del design system. */
export function useCatalogScreenOptions() {
  const { t } = useTranslation();
  return { title: t('catalog.title'), headerBackButtonDisplayMode: 'minimal' } as const;
}

/** Pantallas de Circles apiladas sobre las pestañas. */
export function useCircleScreenOptions() {
  const { t } = useTranslation();
  return {
    detail: { title: t('circles.detail.title'), headerBackButtonDisplayMode: 'minimal' },
    invitations: {
      title: t('circles.invitations.title'),
      headerBackButtonDisplayMode: 'minimal',
    },
    /** El otro lado: quien recibió la invitación (COPAYNI-162). */
    invitation: {
      title: t('circles.invitation.title'),
      headerBackButtonDisplayMode: 'minimal',
    },
    invitationCode: {
      title: t('circles.invitation.enter.title'),
      headerBackButtonDisplayMode: 'minimal',
    },
  } as const;
}

/** La bandeja de notificaciones (COPAYNI-84), apilada sobre las pestañas. */
export function useNotificationScreenOptions() {
  const { t } = useTranslation();
  return {
    inbox: { title: t('notifications.title'), headerBackButtonDisplayMode: 'minimal' },
    settings: {
      title: t('notifications.settings.title'),
      headerBackButtonDisplayMode: 'minimal',
    },
  } as const;
}

/** Pantallas de la sección Payment apiladas sobre las pestañas. */
export function usePaymentScreenOptions() {
  const { t } = useTranslation();
  return {
    history: { title: t('payment.history.title'), headerBackButtonDisplayMode: 'minimal' },
    transaction: {
      title: t('payment.transaction.title'),
      headerBackButtonDisplayMode: 'minimal',
    },
    eligibility: {
      title: t('payment.eligibility.title'),
      headerBackButtonDisplayMode: 'minimal',
    },
    settings: { title: t('payment.settings.title'), headerBackButtonDisplayMode: 'minimal' },
    payoutMethod: {
      title: t('payment.settings.changePayoutMethod'),
      headerBackButtonDisplayMode: 'minimal',
    },
    cards: { title: t('payment.settings.savedCards'), headerBackButtonDisplayMode: 'minimal' },
    addCard: { title: t('payment.addCard.title'), headerBackButtonDisplayMode: 'minimal' },
    pay: { title: t('payment.pay.title'), headerBackButtonDisplayMode: 'minimal' },
    help: { title: t('help.title'), headerBackButtonDisplayMode: 'minimal' },
    policy: { title: t('help.policyTitle'), headerBackButtonDisplayMode: 'minimal' },
  } as const;
}

/** Pantallas de Perfil apiladas sobre las pestañas. */
export function useProfileScreenOptions() {
  const { t } = useTranslation();
  return {
    personalInfo: {
      title: t('profile.personalInfo.title'),
      headerBackButtonDisplayMode: 'minimal',
    },
    contact: { title: t('profile.contact.title'), headerBackButtonDisplayMode: 'minimal' },
    passcode: { title: t('profile.passcode.title'), headerBackButtonDisplayMode: 'minimal' },
    documents: { title: t('documents.list.title'), headerBackButtonDisplayMode: 'minimal' },
    nationalId: { title: t('documents.nationalId.title'), headerBackButtonDisplayMode: 'minimal' },
    identity: { title: t('identity.headerTitle'), headerBackButtonDisplayMode: 'minimal' },
    proofOfIncome: { title: t('documents.income.title'), headerBackButtonDisplayMode: 'minimal' },
    referral: { title: t('referrals.title'), headerBackButtonDisplayMode: 'minimal' },
  } as const;
}

/** El catálogo de componentes solo existe en el ambiente dev. */
export function useIsDevEnvironment(): boolean {
  return useContainer().config.environment === 'dev';
}
