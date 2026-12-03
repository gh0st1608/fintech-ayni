import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';

import { type AppConfigService, configModuleOptions } from './config/configuration';
import { AuthModule } from './modules/auth/auth.module';
import { CirclesModule } from './modules/circles/circles.module';
import { HealthModule } from './modules/health/health.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { AgreementsModule } from './modules/agreements/agreements.module';
import { DocumentsModule } from './modules/documents/documents.module';
import { SavingsModule } from './modules/savings/savings.module';
import { ReferralsModule } from './modules/referrals/referrals.module';
import { HelpModule } from './modules/help/help.module';
import { ParametersModule } from './modules/parameters/parameters.module';
import { HomeModule } from './modules/home/home.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PayoutsModule } from './modules/payouts/payouts.module';
import { ClockModule } from './shared/infrastructure/clock/clock.module';
import { CurrencyModule } from './shared/infrastructure/currency/currency.module';
import { DatabaseModule } from './shared/infrastructure/persistence/database.module';
import { StaffAccessModule } from './shared/staff-access.module';
import { TelemetryShutdown } from './shared/infrastructure/observability/telemetry-shutdown';
import { AllExceptionsFilter } from './shared/presentation/filters/all-exceptions.filter';
import { BearerAuthGuard } from './shared/presentation/guards/bearer-auth.guard';
import { rateLimitOptions } from './shared/presentation/http/admin-rate-limit';
import { ResponseEnvelopeInterceptor } from './shared/presentation/interceptors/response-envelope.interceptor';
import { TimeoutInterceptor } from './shared/presentation/interceptors/timeout.interceptor';
import { createValidationPipe } from './shared/presentation/pipes/validation.pipe';

@Module({
  imports: [
    ConfigModule.forRoot(configModuleOptions),
    // En memoria: vale para una instancia. Con varias réplicas o Lambda necesita un
    // almacenamiento compartido (spike COPAYNI-11).
    ThrottlerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: AppConfigService) =>
        rateLimitOptions({
          ttl: config.get('RATE_LIMIT_TTL', { infer: true }),
          max: config.get('RATE_LIMIT_MAX', { infer: true }),
          adminTtl: config.get('ADMIN_RATE_LIMIT_TTL', { infer: true }),
          adminMax: config.get('ADMIN_RATE_LIMIT_MAX', { infer: true }),
        }),
    }),
    ClockModule,
    CurrencyModule,
    DatabaseModule,
    StaffAccessModule,
    HealthModule,
    // Exporta ACCESS_TOKEN_VERIFIER, que usa BearerAuthGuard.
    AuthModule,
    CirclesModule,
    PayoutsModule,
    PaymentsModule,
    ReferralsModule,
    SavingsModule,
    DocumentsModule,
    AgreementsModule,
    NotificationsModule,
    HelpModule,
    HomeModule,
    ParametersModule,
  ],
  providers: [
    TelemetryShutdown,
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_PIPE, useFactory: createValidationPipe },
    // Orden: primero el rate limit (también protege las rutas públicas), luego la autenticación.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: BearerAuthGuard },
    { provide: APP_INTERCEPTOR, useClass: TimeoutInterceptor },
    { provide: APP_INTERCEPTOR, useClass: ResponseEnvelopeInterceptor },
  ],
})
export class AppModule {}
