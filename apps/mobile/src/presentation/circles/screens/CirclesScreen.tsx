import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';

import { installmentFor, type MyCircle, type MyCircleStatus } from '@/domain/circles/MyCircle';
import type { Money } from '@/domain/shared/value-objects/Money';
import { useFormatDate } from '@/presentation/formatters/formatDate';
import { useFormatMoney } from '@/presentation/formatters/formatMoney';
import { errorMessage } from '@/presentation/i18n/errorMessageKey';
import { AppText } from '@/presentation/shared/components/AppText';
import { Button } from '@/presentation/shared/components/Button';
import { CircleCard } from '@/presentation/shared/components/CircleCard';
import { EmptyState } from '@/presentation/shared/components/EmptyState';
import { InfoBanner } from '@/presentation/shared/components/InfoBanner';
import { Screen } from '@/presentation/shared/components/Screen';
import { SegmentedTabs } from '@/presentation/shared/components/SegmentedTabs';
import { NoCirclesIllustration } from '@/presentation/shared/illustrations';
import { colors, spacing } from '@/presentation/theme/tokens';

import { RecommendedCircles } from '../components/RecommendedCircles';
import { StartProposals, useRefreshStartProposals } from '../components/StartProposals';
import { useMyCircles } from '../useMyCircles';
import type { JoinTarget } from '@/domain/circles/RecommendedCircle';

interface CirclesScreenProps {
  /** Estado vacío de Active: empieza el flujo de unión. */
  onJoin: () => void;
  /** Abre el detalle de uno de mis círculos (COPAYNI-88). */
  onOpenCircle?: (circleId: string) => void;
  /** "Únete ahora" de un recomendado: el flujo de unión con ese payout precargado. */
  onJoinCircle: (payout: Money, target?: JoinTarget) => void;
  /**
   * Entrar con una invitación (COPAYNI-162): la pantalla que pide el código.
   *
   * Hace falta un sitio visible desde el que llegar: una junta privada no aparece en ninguna
   * lista —no se descubre, es su definición— y los enlaces universales no existen todavía
   * (COPAYNI-12), así que teclear el código es hoy el único camino que funciona siempre.
   */
  onEnterInvitation: () => void;
}

/** Primer día del mes `YYYY-MM`, para formatearlo con el idioma activo. */
function periodDate(period: string): Date {
  const [year, month] = period.split('-').map(Number);
  return new Date(year!, month! - 1, 1);
}

function currentPeriod(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Circles (Figma 55:9572 y 55:9688): pestañas Active y Finished con mis círculos. El diseño no
 * se pudo leer por el límite de Figma; se armó con el inventario y los componentes existentes.
 * Active muestra los recomendados debajo de las juntas propias, y también cuando no hay
 * ninguna (COPAYNI-25, COPAYNI-128).
 */
export function CirclesScreen({
  onJoin,
  onJoinCircle,
  onOpenCircle,
  onEnterInvitation,
}: CirclesScreenProps) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<MyCircleStatus>('active');

  return (
    <Screen>
      <AppText
        variant="highlight"
        weight="semibold"
        accessibilityRole="header"
        style={styles.title}
      >
        {t('tabs.circles')}
      </AppText>
      <SegmentedTabs
        options={[
          { key: 'active', label: t('circles.tabs.active') },
          { key: 'finished', label: t('circles.tabs.finished') },
        ]}
        selectedKey={status}
        onChange={setStatus}
        testID="circles-tabs"
      />
      {/* Una lista por pestaña: cada una conserva su caché y su página. */}
      <MyCirclesList
        key={status}
        status={status}
        onJoin={onJoin}
        onJoinCircle={onJoinCircle}
        onOpenCircle={onOpenCircle}
        onEnterInvitation={onEnterInvitation}
      />
    </Screen>
  );
}

function MyCirclesList({
  status,
  onJoin,
  onJoinCircle,
  onOpenCircle,
  onEnterInvitation,
}: { status: MyCircleStatus } & CirclesScreenProps) {
  const { t } = useTranslation();
  const circles = useMyCircles(status);
  const refreshProposals = useRefreshStartProposals();
  const refresh = () => {
    void circles.refetch();
    void refreshProposals();
  };

  // Las propuestas de inicio (COPAYNI-62) van dentro del contenido desplazable, también mientras
  // carga o falla la lista: con varias o con texto ampliado, todas deben poder alcanzarse.
  if (circles.isPending || (circles.isError && !circles.data)) {
    return (
      <ScrollView contentContainerStyle={styles.list}>
        <StartProposals />
        {circles.isPending ? (
          <ActivityIndicator accessibilityLabel={t('common.loading')} style={styles.center} />
        ) : (
          <View style={styles.center}>
            <AppText accessibilityRole="alert" style={styles.centerText}>
              {errorMessage(t, circles.error)}
            </AppText>
            <Button label={t('common.retry')} variant="secondary" onPress={refresh} />
          </View>
        )}
      </ScrollView>
    );
  }

  const items = circles.data.pages.flatMap((page) => page.items);
  // Hay datos pero la última actualización falló (p. ej. sin conexión): se muestran con aviso.
  const stale = circles.isRefetchError || circles.isFetchNextPageError;

  return (
    <FlatList
      data={items}
      keyExtractor={(circle) => circle.circleId}
      renderItem={({ item }) => <JoinedCircleCard circle={item} onOpen={onOpenCircle} />}
      contentContainerStyle={styles.list}
      testID="my-circles-list"
      ListHeaderComponent={
        <View style={styles.header}>
          <StartProposals />
          {stale && (
            <AppText accessibilityRole="alert" color={colors.error}>
              {t('circles.stale', { reason: errorMessage(t, circles.error) })}
            </AppText>
          )}
        </View>
      }
      ListEmptyComponent={
        status === 'active' ? (
          <View style={styles.empty}>
            <EmptyState
              title={t('circles.empty.active')}
              description={t('circles.empty.activeDescription')}
              illustration={<NoCirclesIllustration size={128} />}
              action={{ label: t('circles.empty.join'), onPress: onJoin }}
              testID="circles-empty"
            />
          </View>
        ) : (
          <EmptyState title={t('circles.empty.finished')} testID="circles-empty" />
        )
      }
      ListFooterComponent={
        <View style={styles.footer}>
          {circles.isFetchingNextPage && (
            <ActivityIndicator accessibilityLabel={t('common.loading')} />
          )}
          {items.length > 0 && status === 'active' && (
            <InfoBanner message={t('circles.priceInfo')} />
          )}
          {/*
            Las juntas abiertas de otras personas, con juntas propias o sin ellas (COPAYNI-128).
            Estaban dentro del `ListEmptyComponent`, que FlatList solo monta con la lista vacía:
            al unirse a la primera junta desaparecía el único sitio de la pestaña donde se veían
            las de los demás, y cada persona se quedaba viendo solo la suya.
          */}
          {status === 'active' && <RecommendedCircles onJoin={onJoinCircle} />}
          {status === 'active' && (
            <Button
              label={t('circles.invitation.enter.title')}
              variant="secondary"
              onPress={onEnterInvitation}
              testID="circles-enter-invitation"
            />
          )}
        </View>
      }
      onEndReached={() => {
        if (circles.hasNextPage && !circles.isFetchingNextPage) void circles.fetchNextPage();
      }}
      onEndReachedThreshold={0.5}
      refreshControl={
        <RefreshControl
          refreshing={circles.isRefetching && !circles.isFetchingNextPage}
          onRefresh={refresh}
        />
      }
    />
  );
}

function JoinedCircleCard({
  circle,
  onOpen,
}: {
  circle: MyCircle;
  onOpen?: (circleId: string) => void;
}) {
  const { t } = useTranslation();
  const formatMoney = useFormatMoney();
  const formatDate = useFormatDate();
  const money = (amount: Money) => formatMoney(amount, { trimZeroDecimals: true });
  const monthYear = (period: string) => formatDate(periodDate(period), 'monthYear');
  // Los turnos de la junta no son meses fuera de la mensual (COPAYNI-120): la tarjeta decía
  // «/mes · 12 meses» también en una semanal. Un backend anterior no manda la cadencia.
  const cadence = circle.cadence ?? 'monthly';

  return (
    <CircleCard
      totalAmount={money(circle.payout)}
      installmentAmount={money(installmentFor(circle, currentPeriod()))}
      installmentPeriod={` ${t(`circles.cadences.${cadence}.perShort`)}`}
      months={circle.months}
      turnIndex={circle.position - 1}
      turnLabel={t('circles.card.yourTurn', { month: monthYear(circle.payoutPeriod) })}
      startLabel={monthYear(circle.startsOn)}
      endLabel={monthYear(circle.endsOn)}
      durationLabel={t(`circles.cadences.${cadence}.turns`, { count: circle.months })}
      feesLabel={t('circles.card.adminFees')}
      feesAmount={money(circle.adminFee)}
      badge={t(circle.expelled ? 'circles.card.expelled' : 'circles.card.joined')}
      onPress={onOpen && !circle.expelled ? () => onOpen(circle.circleId) : undefined}
      accessibilityLabel={
        onOpen && !circle.expelled
          ? t('circles.card.viewDetailA11y', { amount: money(circle.payout) })
          : undefined
      }
      testID={`my-circle-${circle.circleId}`}
    />
  );
}

const styles = StyleSheet.create({
  title: { paddingVertical: spacing.m },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.lg },
  centerText: { textAlign: 'center' },
  list: { flexGrow: 1, gap: spacing.l, paddingVertical: spacing.l },
  empty: { gap: spacing.xl },
  header: { gap: spacing.m },
  footer: { gap: spacing.xl },
});
