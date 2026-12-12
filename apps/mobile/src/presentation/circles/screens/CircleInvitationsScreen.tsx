import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';

import type { CircleInvitation, CircleInvitations } from '@/domain/circles/CircleInvitation';
import { moreInvitationsThanTurns } from '@/domain/circles/CircleInvitation';
import type { MyCircleDetail } from '@/domain/circles/MyCircleDetail';
import { AppError } from '@/domain/shared/errors/AppError';
import { useFormatDate } from '@/presentation/formatters/formatDate';
import { useFormatMoney } from '@/presentation/formatters/formatMoney';
import { errorMessage } from '@/presentation/i18n/errorMessageKey';
import { useContainer } from '@/presentation/providers/ContainerProvider';
import { AppText } from '@/presentation/shared/components/AppText';
import { Badge } from '@/presentation/shared/components/Badge';
import { Button } from '@/presentation/shared/components/Button';
import { Card } from '@/presentation/shared/components/Card';
import { EmptyState } from '@/presentation/shared/components/EmptyState';
import { InfoBanner } from '@/presentation/shared/components/InfoBanner';
import { Screen } from '@/presentation/shared/components/Screen';
import { colors, spacing } from '@/presentation/theme/tokens';

import { InviteSheet } from '../components/InviteSheet';
import { myCircleQueryKey } from './CircleDetailScreen';
import { useCircleInvitations, useRevokeInvitation } from '../useCircleInvitations';

/** Un día `YYYY-MM-DD` a mediodía, para formatearlo sin que el huso lo corra de día. */
const atNoon = (date: string) => `${date}T12:00:00`;

/** El tono de cada estado: solo aceptar es una buena noticia. */
const STATUS_TONE = {
  pending: 'subtle',
  accepted: 'successSubtle',
  revoked: 'subtle',
  /*
   * Rechazar tampoco se pinta de rojo (COPAYNI-162). Es una respuesta legítima, no un fallo: el
   * criterio de la historia es que rechazar no deje nada registrado contra quien rechaza, y
   * señalarlo con el color del error sería la versión visual de ese registro.
   */
  declined: 'subtle',
  expired: 'subtle',
} as const;

/**
 * «Invitaciones de la junta» (D17, maqueta 3b; COPAYNI-161).
 *
 * Solo llega aquí quien abrió la junta: el detalle dice si fue él (`originatedByMe`) y es lo que
 * decide que el acceso exista. La puerta de verdad la pone el backend, que responde 404 a quien
 * no es miembro —el mismo que si la junta no existiera— y 403 al miembro que no la abrió.
 *
 * La pantalla **advierte** en lugar de bloquear cuando hay más invitaciones vivas que turnos
 * libres (D17, decisión 5): una invitación no reserva el turno, así que entran los primeros que
 * acepten, y decirlo es más honesto que impedir una invitación legítima.
 */
export function CircleInvitationsScreen({ circleId }: { circleId: string }) {
  const { t } = useTranslation();
  const { circles } = useContainer();
  const detail = useQuery({
    queryKey: myCircleQueryKey(circleId),
    queryFn: ({ signal }) => circles.getMyCircle.execute(circleId, signal),
  });
  const invitations = useCircleInvitations(circleId);

  if (detail.isPending || invitations.isPending) {
    return (
      <Screen edges={['bottom']}>
        <ActivityIndicator accessibilityLabel={t('common.loading')} style={styles.center} />
      </Screen>
    );
  }
  if (detail.isError || invitations.isError) {
    return (
      <Screen edges={['bottom']}>
        <View style={styles.center}>
          <AppText accessibilityRole="alert" style={styles.centerText}>
            {errorMessage(t, detail.error ?? invitations.error)}
          </AppText>
          <Button
            label={t('common.retry')}
            variant="secondary"
            onPress={() => {
              void detail.refetch();
              void invitations.refetch();
            }}
          />
        </View>
      </Screen>
    );
  }

  return <Invitations circle={detail.data} invitations={invitations.data} />;
}

function Invitations({
  circle,
  invitations,
}: {
  circle: MyCircleDetail;
  invitations: CircleInvitations;
}) {
  const { t } = useTranslation();
  const formatMoney = useFormatMoney();
  const formatDate = useFormatDate();
  const revoke = useRevokeInvitation(circle.circleId);
  /** Con qué nombre se abre la hoja; `null` cuando está cerrada. */
  const [inviting, setInviting] = useState<string | null>(null);
  const installment = circle.installments[0]!;
  const accepted = invitations.invitations.filter((one) => one.status === 'accepted').length;

  return (
    <Screen edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content} testID="circle-invitations">
        {circle.visibility !== 'private' && (
          <InfoBanner message={t('circles.invite.notPrivate')} testID="invitations-not-private" />
        )}
        <Card>
          <View style={styles.summary}>
            <AppText variant="title" weight="semibold">
              {formatMoney(circle.payout, { trimZeroDecimals: true })}
            </AppText>
            <AppText variant="caption" color={colors.neutral600}>
              {t(`circles.cadences.${circle.cadence}.turns`, { count: circle.turnCount })}
            </AppText>
            <AppText variant="caption" color={colors.neutral600}>
              {t('circles.detail.installmentValue', {
                amount: formatMoney(installment, { trimZeroDecimals: true }),
                perUnit: t(`circles.cadences.${circle.cadence}.per`),
              })}
            </AppText>
            <AppText variant="footnote" color={colors.neutral600}>
              {t('circles.detail.startsOn', {
                date: formatDate(atNoon(circle.startsOnDate), 'date'),
              })}
            </AppText>
          </View>
        </Card>

        <View style={styles.row}>
          <AppText weight="semibold" accessibilityRole="header" style={styles.flex}>
            {t('circles.invitations.title')}
          </AppText>
          <Badge
            label={t('circles.invitations.accepted', { accepted, turns: circle.turnCount })}
            tone="subtle"
          />
        </View>

        {invitations.invitations.length === 0 ? (
          <EmptyState
            title={t('circles.invitations.emptyTitle')}
            description={t('circles.invitations.emptyDescription')}
          />
        ) : (
          <View style={styles.list}>
            {invitations.invitations.map((invitation) => (
              <InvitationRow
                key={invitation.id}
                invitation={invitation}
                date={(value: string | Date) => formatDate(value, 'date')}
                onRevoke={() => revoke.mutate(invitation.id)}
                onResend={() => setInviting(invitation.label)}
                revoking={revoke.isPending}
              />
            ))}
          </View>
        )}

        {revoke.isError && (
          <AppText variant="caption" accessibilityRole="alert" color={colors.error}>
            {/*
              Los dos conflictos se distinguen porque no dicen lo mismo: «alguien entró con ella»
              es un hecho que cambia la junta, y «ya estaba anulada» es que la segunda pulsación
              llegó tarde. La lista se recarga en los dos casos.
            */}
            {revokeReason(revoke.error) === 'already_used'
              ? t('circles.invitations.alreadyUsed')
              : revokeReason(revoke.error) === 'revoked'
                ? t('circles.invitations.alreadyRevoked')
                : t('circles.invitations.revokeFailed')}
          </AppText>
        )}

        {moreInvitationsThanTurns(invitations) && (
          <InfoBanner
            message={t('circles.invitations.moreThanTurns')}
            testID="invitations-more-than-turns"
          />
        )}
        <View style={styles.footer}>
          <AppText variant="caption" color={colors.neutral600}>
            {t('circles.invitations.freeTurns', { count: invitations.freeTurns })}
          </AppText>
          <AppText variant="footnote" color={colors.neutral600}>
            {t('circles.invitations.startsWhenFull')}
          </AppText>
        </View>
      </ScrollView>
      <Button
        label={t('circles.invitations.action')}
        onPress={() => setInviting('')}
        testID="invitations-invite"
      />
      {inviting !== null && (
        <InviteSheet
          // Se remonta con cada apertura: la hoja empieza limpia, o con el nombre de «Reenviar».
          key={inviting}
          visible
          circleId={circle.circleId}
          payout={circle.payout}
          turns={circle.turnCount}
          installment={installment}
          initialLabel={inviting}
          onClose={() => setInviting(null)}
        />
      )}
    </Screen>
  );
}

/** El motivo que el backend puso en los detalles de `INVITATION_NOT_USABLE`, si lo puso. */
function revokeReason(error: unknown): string | undefined {
  return error instanceof AppError ? error.fieldErrors?.reason : undefined;
}

interface InvitationRowProps {
  invitation: CircleInvitation;
  date: (value: string | Date) => string;
  onRevoke: () => void;
  onResend: () => void;
  revoking: boolean;
}

function InvitationRow({ invitation, date, onRevoke, onResend, revoking }: InvitationRowProps) {
  const { t } = useTranslation();
  const detail =
    invitation.status === 'pending'
      ? t('circles.invitations.sent', {
          date: date(invitation.createdAt),
          expires: date(atNoon(invitation.expiresOn)),
        })
      : invitation.status === 'accepted'
        ? t('circles.invitations.acceptedOn', { date: date(invitation.createdAt) })
        : invitation.status === 'revoked'
          ? t('circles.invitations.revokedOn', { date: date(invitation.createdAt) })
          : invitation.status === 'declined'
            ? t('circles.invitations.declinedOn', { date: date(invitation.createdAt) })
            : t('circles.invitations.expiredOn', { date: date(atNoon(invitation.expiresOn)) });

  return (
    <Card testID={`invitation-${invitation.id}`}>
      <View style={styles.rowTop}>
        <View style={styles.flex}>
          <AppText weight="semibold">{invitation.label}</AppText>
          <AppText variant="footnote" color={colors.neutral600}>
            {detail}
          </AppText>
        </View>
        <Badge
          label={t(`circles.invitations.status.${invitation.status}`)}
          tone={STATUS_TONE[invitation.status]}
        />
      </View>
      {invitation.status === 'pending' && (
        <Button
          label={t('circles.invitations.revoke')}
          accessibilityLabel={t('circles.invitations.revokeLabel', { label: invitation.label })}
          variant="secondary"
          loading={revoking}
          onPress={onRevoke}
          testID={`invitation-revoke-${invitation.id}`}
        />
      )}
      {/*
        Y se puede volver a invitar a quien rechazó: puede haber dicho que no por el momento, no
        por la junta, y nada limita emitir otra invitación.
      */}
      {(invitation.status === 'revoked' ||
        invitation.status === 'declined' ||
        invitation.status === 'expired') && (
        <Button
          label={t('circles.invitations.resend')}
          accessibilityLabel={t('circles.invitations.resendLabel', { label: invitation.label })}
          variant="secondary"
          onPress={onResend}
          testID={`invitation-resend-${invitation.id}`}
        />
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg },
  centerText: { textAlign: 'center' },
  content: { gap: spacing.m, paddingVertical: spacing.l },
  summary: { gap: spacing.xxs },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rowTop: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  flex: { flex: 1 },
  list: { gap: spacing.sm },
  footer: { gap: spacing.xxs },
});
