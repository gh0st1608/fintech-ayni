import type { TFunction } from 'i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import {
  InvalidInvitationCodeError,
  type InvitationPreview,
  InvitationNotFoundError,
} from '@/domain/circles/CircleInvitation';
import type { JoinedCircle } from '@/domain/circles/JoinedCircle';
import type { Slot, SlotsQuote } from '@/domain/circles/value-objects/Slot';
import type { Money } from '@/domain/shared/value-objects/Money';
import { useFormatDate } from '@/presentation/formatters/formatDate';
import { useFormatMoney } from '@/presentation/formatters/formatMoney';
import { errorMessage } from '@/presentation/i18n/errorMessageKey';
import { JoinSuccess } from '@/presentation/join/components/JoinSuccess';
import { useJoinConfig } from '@/presentation/join/hooks/useJoinConfig';
import { recoveryFor } from '@/presentation/join/joinRecovery';
import { AppText } from '@/presentation/shared/components/AppText';
import { Button } from '@/presentation/shared/components/Button';
import { Card } from '@/presentation/shared/components/Card';
import { Checkbox } from '@/presentation/shared/components/Checkbox';
import { InfoBanner } from '@/presentation/shared/components/InfoBanner';
import { Screen } from '@/presentation/shared/components/Screen';
import { colors, radius, spacing } from '@/presentation/theme/tokens';

import { useAcceptInvitation, useDeclineInvitation, useInvitationPreview } from '../useInvitation';

export interface InvitationScreenProps {
  /** Lo que se teclea o llega por el enlace, sin normalizar: lo normaliza el caso de uso. */
  code: string;
  /** Abre la junta en la que ya está (`alreadyMember`). */
  onOpenCircle: (circleId: string) => void;
  /** La salida que no es el vacío cuando la invitación ya no sirve (D17, maqueta 4b). */
  onBrowseCircles: () => void;
  /** Escribir otro código: la salida de un código mal dictado. */
  onEnterAnotherCode: () => void;
  /** Verificar la identidad (COPAYNI-47). Al volver, la invitación sigue sirviendo. */
  onVerifyIdentity?: () => void;
  /** Proof of Income para subir el límite (R5). Sin ruta todavía: solo se explica. */
  onIncreaseLimit?: () => void;
  /** Tras entrar: a mis juntas. */
  onDone: () => void;
  /** Firmar el contrato y el pagaré, sin lo que el turno no queda firme (COPAYNI-89). */
  onSign: () => void;
}

/** Un día `YYYY-MM-DD` a mediodía, para formatearlo sin que el huso lo corra de día. */
const atNoon = (date: string) => `${date}T12:00:00`;

/**
 * «Entrar con la invitación» (D17, maquetas 4a, 4b y 4c; COPAYNI-162).
 *
 * El código es la única llave: quien abre una invitación no conoce el identificador de la junta, y
 * por eso esta pantalla no recibe ninguno. Lo que se ve antes de decidir son las condiciones
 * **reales** —el turno que queda y su fecha de cobro—, no las de la junta en abstracto.
 *
 * Mirar la invitación no la consume, así que la pantalla puede volver a pedirla tantas veces como
 * haga falta: al reintentar y, sobre todo, al volver de verificar la identidad.
 */
export function InvitationScreen(props: InvitationScreenProps) {
  const { t } = useTranslation();
  const preview = useInvitationPreview(props.code);
  /*
   * Lo que la persona decidió en esta pantalla, por encima de lo que diga el servidor después.
   *
   * Vive aquí y no dentro de la oferta porque la invitación se vuelve a leer al volver a la
   * pantalla —es lo que hace que entrar siga siendo posible tras verificar la identidad— y esa
   * lectura dice `already_member` o `declined`, que es verdad y no es lo que hay que leer: quien
   * acaba de entrar tiene que ver lo que recibe, cuándo y que falta firmar.
   */
  const [outcome, setOutcome] = useState<JoinedCircle | 'declined' | null>(null);

  if (outcome === 'declined') {
    return (
      <Screen edges={['bottom']}>
        <Blocked
          title={t('circles.invitation.declined.title')}
          description={t('circles.invitation.declined.description')}
          tone="info"
          action={{ label: t('circles.invitation.browse'), onPress: props.onBrowseCircles }}
          testID="invitation-declined"
        />
      </Screen>
    );
  }

  if (outcome) {
    return (
      <Screen edges={['bottom']}>
        <JoinSuccess circle={outcome} onDone={props.onDone} onSign={props.onSign} />
      </Screen>
    );
  }

  if (preview.isPending) {
    return (
      <Screen edges={['bottom']}>
        <ActivityIndicator accessibilityLabel={t('common.loading')} style={styles.center} />
      </Screen>
    );
  }

  if (preview.isError) {
    /*
     * Un código que no existe o que no tiene la forma de una invitación no es un fallo de red: no
     * se ofrece reintentar, porque repetir no lo va a hacer existir. Se ofrece escribir otro, que
     * es lo que de verdad resuelve un código mal dictado por teléfono.
     */
    const wrongCode =
      preview.error instanceof InvitationNotFoundError ||
      preview.error instanceof InvalidInvitationCodeError;
    if (wrongCode) {
      return (
        <Screen edges={['bottom']}>
          <Blocked
            title={t(
              preview.error instanceof InvalidInvitationCodeError
                ? 'circles.invitation.states.invalidCode.title'
                : 'circles.invitation.states.notFound.title',
            )}
            description={t('circles.invitation.states.notFound.description')}
            action={{
              label: t('circles.invitation.enterAnotherCode'),
              onPress: props.onEnterAnotherCode,
            }}
            testID="invitation-wrong-code"
          />
        </Screen>
      );
    }
    return (
      <Screen edges={['bottom']}>
        <View style={styles.center}>
          <AppText accessibilityRole="alert" style={styles.centerText}>
            {errorMessage(t, preview.error)}
          </AppText>
          <Button
            label={t('common.retry')}
            variant="secondary"
            onPress={() => void preview.refetch()}
          />
        </View>
      </Screen>
    );
  }

  return <Preview preview={preview.data} onDecided={setOutcome} {...props} />;
}

interface DecidedProps {
  /** Lo que la persona acaba de decidir, para que la pantalla lo recuerde. */
  onDecided: (outcome: JoinedCircle | 'declined') => void;
}

function Preview({
  preview,
  ...props
}: InvitationScreenProps & DecidedProps & { preview: InvitationPreview }) {
  const { t } = useTranslation();

  if (preview.state === 'open') {
    /*
     * `open` siempre trae condiciones; sin ellas no hay nada que decidir y se trata como llena,
     * que es el único desenlace que no inventa nada: no se empareja ni se crea ninguna junta.
     */
    return preview.circle ? (
      <Offer circle={preview.circle} {...props} />
    ) : (
      <Screen edges={['bottom']}>
        <Blocked
          title={t('circles.invitation.states.full.title')}
          description={t('circles.invitation.states.full.description')}
          action={{ label: t('circles.invitation.browse'), onPress: props.onBrowseCircles }}
          testID="invitation-full"
        />
      </Screen>
    );
  }

  if (preview.state === 'alreadyMember') {
    const circleId = preview.memberOfCircleId;
    return (
      <Screen edges={['bottom']}>
        <Blocked
          title={t('circles.invitation.alreadyMember.title')}
          description={t('circles.invitation.alreadyMember.description')}
          tone="info"
          action={
            circleId
              ? {
                  label: t('circles.invitation.openCircle'),
                  onPress: () => props.onOpenCircle(circleId),
                }
              : { label: t('circles.invitation.browse'), onPress: props.onBrowseCircles }
          }
          testID="invitation-already-member"
        />
      </Screen>
    );
  }

  /*
   * Los seis motivos restantes comparten composición: qué pasó, qué hacer, y una salida. Ninguno
   * culpa a quien invitó ni insinúa que la persona hizo algo mal, y el de la junta llena dice
   * explícito que no se la metió en otra, porque la expectativa del producto es la contraria.
   */
  return (
    <Screen edges={['bottom']}>
      <Blocked
        title={t(`circles.invitation.states.${preview.state}.title` as const)}
        description={t(`circles.invitation.states.${preview.state}.description` as const)}
        action={{ label: t('circles.invitation.browse'), onPress: props.onBrowseCircles }}
        testID={`invitation-${preview.state}`}
      />
    </Screen>
  );
}

/** Las condiciones reales y las dos decisiones: entrar o no (D17, maqueta 4a). */
function Offer({
  circle,
  ...props
}: Omit<InvitationScreenProps, 'onOpenCircle'> & DecidedProps & { circle: SlotsQuote }) {
  const { t } = useTranslation();
  const formatMoney = useFormatMoney();
  const formatDate = useFormatDate();
  const money = (amount: Money) => formatMoney(amount, { trimZeroDecimals: true });
  const config = useJoinConfig();
  const termsVersion = config.data?.termsVersion;
  const accept = useAcceptInvitation(props.code);
  const decline = useDeclineInvitation(props.code);
  const free = circle.slots.filter((slot) => slot.available);
  // El turno que se ofrece primero es el primero que la persona puede tomar de verdad.
  const [position, setPosition] = useState<number | null>(
    (free.find((slot) => slot.selectable) ?? free[0])?.position ?? null,
  );
  const slot = free.find((one) => one.position === position) ?? free[0];
  // La aceptación es de una versión: si cambia, hay que volver a aceptarla.
  const [acceptedVersion, setAcceptedVersion] = useState<string | null>(null);
  const accepted = termsVersion !== undefined && acceptedVersion === termsVersion;

  // Sin turno libre no hay nada que ofrecer; el servidor ya lo dice con `full`, esto es el cinturón.
  if (!slot) {
    return (
      <Screen edges={['bottom']}>
        <Blocked
          title={t('circles.invitation.states.full.title')}
          description={t('circles.invitation.states.full.description')}
          action={{ label: t('circles.invitation.browse'), onPress: props.onBrowseCircles }}
          testID="invitation-full"
        />
      </Screen>
    );
  }

  const monthName = (period: string) => formatDate(`${period}-01T12:00:00`, 'monthYear');
  // Las fechas se formatean antes de dibujar: en el JSX, el formato sería un literal suelto.
  const turnDates = free.map((turn) => ({
    turn,
    payoutDate: formatDate(atNoon(turn.payoutOn), 'date'),
  }));
  const recovery = recoveryFor(t, money, monthName, accept.error, {
    onVerifyIdentity: props.onVerifyIdentity,
    onIncreaseLimit: props.onIncreaseLimit,
  });

  /*
   * El requisito que le falta para **ese** turno, leído del turno y no de una lista fija (D17,
   * maqueta 4c): en una junta privada hoy solo puede ser la identidad (COPAYNI-168), pero la
   * pantalla no lo da por hecho. Se dice antes de aceptar y sin culpar a quien invitó.
   */
  if (slot.notAllowedReason) {
    return (
      <Screen edges={['bottom']}>
        <ScrollView contentContainerStyle={styles.content} testID="invitation-requirement">
          <View style={styles.heading}>
            <AppText variant="title" weight="semibold" accessibilityRole="header">
              {t(`circles.invitation.requirements.${slot.notAllowedReason}.title`)}
            </AppText>
            <AppText variant="caption" color={colors.neutral600}>
              {t(`circles.invitation.requirements.${slot.notAllowedReason}.description`)}
            </AppText>
          </View>
          <InfoBanner
            message={t('circles.invitation.requirements.kept')}
            testID="invitation-turn-kept"
          />
        </ScrollView>
        <View style={styles.actions}>
          {props.onVerifyIdentity && slot.notAllowedReason === 'identityRequired' && (
            <Button
              label={t('circles.invitation.requirements.identityRequired.action')}
              onPress={props.onVerifyIdentity}
              testID="invitation-verify-identity"
            />
          )}
          <Button
            label={t('circles.invitation.requirements.later')}
            variant="secondary"
            onPress={props.onBrowseCircles}
          />
        </View>
      </Screen>
    );
  }

  return (
    <Screen edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content} testID="invitation-offer">
        <View style={styles.heading}>
          <AppText variant="title" weight="semibold" accessibilityRole="header">
            {t('circles.invitation.heading')}
          </AppText>
          <AppText variant="caption" color={colors.neutral600}>
            {t('circles.invitation.intro')}
          </AppText>
        </View>

        <Card>
          <Row label={t('circles.invitation.payout')} value={money(circle.payout)} />
          <Row
            label={t('circles.invitation.installment', {
              per: t(`circles.cadences.${circle.cadence}.per`),
            })}
            value={money(circle.baseInstallment)}
          />
          <Row
            label={t('circles.invitation.duration')}
            value={t(`circles.cadences.${circle.cadence}.turns`, { count: circle.turns })}
          />
          <Row label={t('circles.invitation.turn')} value={turnValue(t, slot, circle.turns)} />
          <Row
            label={t('circles.invitation.payoutOn')}
            value={formatDate(atNoon(slot.payoutOn), 'date')}
            last
          />
        </Card>

        {/* El fee o el descuento del turno, con las mismas palabras que al unirse. */}
        {slot.fee.amount > 0 && (
          <AppText variant="footnote" color={colors.neutral600}>
            {t('join.slot.fee', { amount: money(slot.fee) })}
          </AppText>
        )}
        {slot.discount.amount > 0 && (
          <AppText variant="footnote" color={colors.success}>
            {t('join.slot.discount', { amount: money(slot.discount) })}
          </AppText>
        )}

        {free.length === 1 ? (
          <AppText variant="footnote" color={colors.neutral600}>
            {t('circles.invitation.onlyTurn')}
          </AppText>
        ) : (
          /*
           * Con más de un turno libre, elegir es de la persona: cobrar primero o al final cambia
           * lo que vale entrar, y decidirlo por ella sería decidir su dinero.
           */
          <View style={styles.turns}>
            <AppText variant="caption" weight="semibold">
              {t('circles.invitation.chooseTurn')}
            </AppText>
            <View style={styles.chips}>
              {turnDates.map(({ turn, payoutDate }) => (
                <Pressable
                  key={turn.position}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: turn.position === slot.position }}
                  accessibilityLabel={[turnValue(t, turn, circle.turns), payoutDate].join('. ')}
                  onPress={() => setPosition(turn.position)}
                  style={({ pressed }) => [
                    styles.chip,
                    turn.position === slot.position && styles.chipSelected,
                    pressed && styles.pressed,
                  ]}
                  testID={`invitation-turn-${turn.position}`}
                >
                  <AppText
                    variant="caption"
                    weight="semibold"
                    color={turn.position === slot.position ? colors.primary : colors.black}
                  >
                    {t('join.slot.position', { position: turn.position })}
                  </AppText>
                  <AppText variant="footnote" color={colors.neutral600}>
                    {payoutDate}
                  </AppText>
                </Pressable>
              ))}
            </View>
          </View>
        )}

        <InfoBanner message={t('circles.invitation.rules')} testID="invitation-rules" />

        <Checkbox
          label={t('join.confirm.acceptTerms')}
          checked={accepted}
          disabled={termsVersion === undefined}
          onChange={(checked) => setAcceptedVersion(checked ? (termsVersion ?? null) : null)}
          testID="invitation-accept-terms"
        />

        {accept.isError && (
          <View style={styles.error}>
            <AppText accessibilityRole="alert" color={colors.error}>
              {recovery ? recovery.message : errorMessage(t, accept.error)}
            </AppText>
            {recovery?.action && (
              <Button
                label={recovery.action.label}
                variant="secondary"
                onPress={recovery.action.onPress}
              />
            )}
          </View>
        )}
        {decline.isError && (
          <AppText variant="caption" accessibilityRole="alert" color={colors.error}>
            {t('circles.invitation.declineFailed')}
          </AppText>
        )}
      </ScrollView>
      <View style={styles.actions}>
        <Button
          label={t('circles.invitation.accept')}
          loading={accept.isPending}
          disabled={!accepted || decline.isPending}
          onPress={() => {
            // Un reintento tras un fallo de red repite la misma clave: no crea otra membresía.
            if (!accept.isPending && accepted) {
              accept.mutate(
                { position: slot.position, termsVersion: termsVersion! },
                { onSuccess: props.onDecided },
              );
            }
          }}
          testID="invitation-accept"
        />
        <Button
          label={t('circles.invitation.decline')}
          variant="secondary"
          loading={decline.isPending}
          disabled={accept.isPending}
          onPress={() =>
            decline.mutate(undefined, { onSuccess: () => props.onDecided('declined') })
          }
          testID="invitation-decline"
        />
      </View>
    </Screen>
  );
}

/**
 * «El 6.º, el último» en vez de «turno 6»: el ordinal solo no dice si cobra pronto o al final, y
 * eso es justo lo que decide si entrar vale la pena (D17, maqueta 4a).
 */
function turnValue(t: TFunction, slot: Slot, turns: number): string {
  const position = { position: slot.position };
  if (slot.position === turns) return t('circles.invitation.turnValueLast', position);
  if (slot.position === 1) return t('circles.invitation.turnValueFirst', position);
  return t('circles.invitation.turnValue', position);
}

function Row({ label, value, last }: { label: string; value: string; last?: boolean }) {
  return (
    <View
      accessible
      accessibilityLabel={`${label}: ${value}`}
      style={[styles.row, last && styles.rowLast]}
    >
      <AppText style={styles.flex}>{label}</AppText>
      <AppText weight="semibold">{value}</AppText>
    </View>
  );
}

/** Un motivo, qué hacer y una salida que no sea el vacío (D17, maqueta 4b). */
function Blocked({
  title,
  description,
  action,
  tone = 'error',
  testID,
}: {
  title: string;
  description: string;
  action: { label: string; onPress: () => void };
  tone?: 'error' | 'info';
  testID?: string;
}) {
  return (
    <>
      {/* El motivo arriba y la salida abajo, como en la maqueta: `flex` empuja el botón al pie. */}
      <View style={[styles.content, styles.flex]} testID={testID}>
        <View
          accessible
          accessibilityRole="alert"
          style={[styles.blocked, tone === 'info' && styles.blockedInfo]}
        >
          <AppText
            weight="semibold"
            color={tone === 'info' ? colors.onPrimary100 : colors.onErrorSurface}
          >
            {title}
          </AppText>
          <AppText
            variant="caption"
            color={tone === 'info' ? colors.onPrimary100 : colors.onErrorSurface}
          >
            {description}
          </AppText>
        </View>
      </View>
      <View style={styles.actions}>
        <Button label={action.label} variant="secondary" onPress={action.onPress} />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  actions: { gap: spacing.sm },
  blocked: {
    backgroundColor: colors.errorSurface,
    borderRadius: radius.md,
    gap: spacing.xxs,
    padding: spacing.m,
  },
  blockedInfo: { backgroundColor: colors.primary100 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg },
  centerText: { textAlign: 'center' },
  chip: {
    borderColor: colors.neutral100,
    borderRadius: radius.md,
    borderWidth: 1,
    gap: spacing.xxs,
    paddingHorizontal: spacing.m,
    paddingVertical: spacing.sm,
  },
  chipSelected: { borderColor: colors.primary, borderWidth: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  content: { gap: spacing.m, paddingVertical: spacing.l },
  error: { gap: spacing.m },
  flex: { flex: 1 },
  heading: { gap: spacing.xxs },
  pressed: { opacity: 0.6 },
  row: {
    alignItems: 'center',
    borderBottomColor: colors.neutral100,
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
  },
  rowLast: { borderBottomWidth: 0 },
  turns: { gap: spacing.sm },
});
