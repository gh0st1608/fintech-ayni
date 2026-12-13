import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, View } from 'react-native';

import type { CircleInvitation } from '@/domain/circles/CircleInvitation';
import { INVITATION_LABEL_MAX_LENGTH } from '@/domain/circles/CircleInvitation';
import type { Money } from '@/domain/shared/value-objects/Money';
import { useFormatDate } from '@/presentation/formatters/formatDate';
import { useFormatMoney } from '@/presentation/formatters/formatMoney';
import { AppText } from '@/presentation/shared/components/AppText';
import { BottomSheet } from '@/presentation/shared/components/BottomSheet';
import { Button } from '@/presentation/shared/components/Button';
import { TextField } from '@/presentation/shared/components/TextField';
import { colors, MIN_TOUCH_TARGET, radius, spacing } from '@/presentation/theme/tokens';

import {
  useCopyInvitationLink,
  useIssueInvitation,
  useShareInvitation,
} from '../useCircleInvitations';

interface InviteSheetProps {
  visible: boolean;
  circleId: string;
  /** Las condiciones que se cuentan en el mensaje: son las de la junta, no las que se pidieron. */
  payout: Money;
  turns: number;
  installment: Money;
  /** Nombre con el que se abre, para «Reenviar» a quien ya se había invitado. */
  initialLabel?: string;
  onClose: () => void;
}

/**
 * «Invitar a alguien» (D17, maqueta 3c; COPAYNI-161).
 *
 * Dos salidas y las dos hacen falta. La hoja nativa es la principal: la familia ya tiene su canal
 * —WhatsApp, un SMS— y el sistema operativo es quien lo sabe. Copiar el enlace es la salida
 * cuando ese canal no aparece en la hoja.
 *
 * El **código** se muestra además del enlace porque en una familia se dicta por teléfono, y su
 * alfabeto está hecho para eso: ocho caracteres sin 0, O, 1, I ni L.
 */
export function InviteSheet({
  visible,
  circleId,
  payout,
  turns,
  installment,
  initialLabel = '',
  onClose,
}: InviteSheetProps) {
  const { t } = useTranslation();
  const formatMoney = useFormatMoney();
  const [label, setLabel] = useState(initialLabel);
  const [labelError, setLabelError] = useState(false);
  const issue = useIssueInvitation(circleId);
  const share = useShareInvitation();
  const copy = useCopyInvitationLink();
  const invitation = issue.data?.invitation;

  const message = t('circles.invite.message', {
    payout: formatMoney(payout, { trimZeroDecimals: true }),
    turns,
    installment: formatMoney(installment, { trimZeroDecimals: true }),
  });

  const close = () => {
    setLabel('');
    setLabelError(false);
    issue.reset();
    share.reset();
    copy.reset();
    onClose();
  };

  /*
   * La invitación se crea al compartir y no al abrir la hoja: si se creara al abrirla, cerrarla
   * sin compartir dejaría una invitación viva que nadie recibió, y quien invitó la vería en su
   * lista sin saber a quién corresponde.
   */
  const shareInvitation = () => {
    const trimmed = label.trim();
    if (!trimmed) {
      setLabelError(true);
      return;
    }
    setLabelError(false);
    if (invitation) {
      share.mutate({ invitation, message });
      return;
    }
    issue.mutate(trimmed, {
      onSuccess: (result) => share.mutate({ invitation: result.invitation, message }),
    });
  };

  return (
    <BottomSheet
      visible={visible}
      title={t('circles.invite.title')}
      onClose={close}
      closeAccessibilityLabel={t('circles.invite.close')}
      testID="invite-sheet"
    >
      <View style={styles.content}>
        <TextField
          label={t('circles.invite.label')}
          placeholder={t('circles.invite.labelPlaceholder')}
          value={label}
          onChangeText={setLabel}
          maxLength={INVITATION_LABEL_MAX_LENGTH}
          autoCapitalize="words"
          error={labelError ? t('circles.invite.labelRequired') : undefined}
          // Una vez emitida, el nombre ya viaja con ella: cambiarlo no cambiaría la invitación.
          editable={!invitation}
          testID="invite-label"
        />
        <AppText variant="footnote" color={colors.neutral600}>
          {t('circles.invite.labelHelp')}
        </AppText>
        <View style={styles.preview}>
          <AppText variant="caption" weight="semibold">
            {t('circles.invite.preview')}
          </AppText>
          <AppText variant="caption" color={colors.neutral600}>
            {message}
          </AppText>
          {invitation && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('circles.invite.codeLabel', { code: invitation.code })}
              onPress={() => copy.mutate(invitation)}
              disabled={copy.isPending}
              style={styles.code}
              testID="invite-code"
            >
              <AppText weight="semibold" color={colors.primary}>
                {invitation.code}
              </AppText>
              <Ionicons name="copy-outline" size={20} color={colors.primary} />
            </Pressable>
          )}
        </View>
        {issue.isError && (
          <AppText variant="caption" accessibilityRole="alert" color={colors.error}>
            {t('circles.invite.issueFailed')}
          </AppText>
        )}
        {share.isError && (
          <AppText variant="caption" accessibilityRole="alert" color={colors.error}>
            {t('circles.invite.shareFailed')}
          </AppText>
        )}
        {copy.isSuccess && (
          <AppText variant="caption" accessibilityLiveRegion="polite" color={colors.success}>
            {t('circles.invite.copied')}
          </AppText>
        )}
        {copy.isError && (
          <AppText variant="caption" accessibilityRole="alert" color={colors.error}>
            {t('circles.invite.copyFailed')}
          </AppText>
        )}
        <Button
          label={t('circles.invite.share')}
          loading={issue.isPending || share.isPending}
          onPress={shareInvitation}
          testID="invite-share"
        />
        <Button
          label={t('circles.invite.copy')}
          variant="secondary"
          disabled={!invitation || copy.isPending}
          onPress={() => invitation && copy.mutate(invitation)}
          testID="invite-copy"
        />
        {invitation && <Expiry invitation={invitation} />}
      </View>
    </BottomSheet>
  );
}

/** Cuándo vence: el día que empieza la junta, porque después entrar no tendría sentido. */
function Expiry({ invitation }: { invitation: CircleInvitation }) {
  const { t } = useTranslation();
  const formatDate = useFormatDate();
  return (
    <AppText variant="footnote" color={colors.neutral600} style={styles.centerText}>
      {t('circles.invite.expires', { date: formatDate(invitation.expiresOn, 'date') })}
    </AppText>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.m },
  centerText: { textAlign: 'center' },
  preview: {
    gap: spacing.xs,
    padding: spacing.m,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  code: {
    minHeight: MIN_TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
  },
});
