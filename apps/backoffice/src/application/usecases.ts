import type { CircleDetail, CirclesPage, PauseAction, PauseResult } from '@/domain/circles/Circle';
import {
  type KycApproval,
  type KycPageUrl,
  type KycRejection,
  type KycReviewDetail,
  type KycReviewsPage,
  REJECTION_REASON_CODES,
} from '@/domain/kyc/Kyc';
import type {
  CirclesFilter,
  CirclesRepositoryPort,
  DevCredentials,
  KycFilter,
  KycRepositoryPort,
  StaffAuthPort,
  UsersRepositoryPort,
  FinanceRepositoryPort,
  InstallmentsFilter,
  PageFilter,
  CycleRunsRepositoryPort,
  ParametersRepositoryPort,
  ApprovalsFilter,
  HelpRepositoryPort,
  HomeContentRepositoryPort,
  DelinquencyFilter,
  DebtWriteOffProposalsFilter,
  RefundReleaseProposalsFilter,
  ExpulsionReversalProposalsFilter,
  LateFeeWaiverProposalsFilter,
} from '@/domain/ports';
import type {
  BusinessParameters,
  ParameterProposal,
  ParameterVersionEntry,
  ProposalStatus,
} from '@/domain/parameters/BusinessParameter';
import type {
  DebtDetail,
  DelinquencyPage,
  DebtWriteOffProposal,
  DebtWriteOffProposalsPage,
  RefundReleaseProposal,
  RefundReleaseProposalsPage,
  LateFeeWaiverProposal,
  LateFeeWaiverProposalsPage,
  WaiverReason,
  WriteOffReason,
  ReleaseReason,
  ExpulsionReversalProposal,
  ExpulsionReversalProposalsPage,
  ReversalReason,
} from '@/domain/finance/Delinquency';
import {
  type HelpContent,
  type HelpInput,
  type HelpLanguage,
  MAX_ANSWER,
  MAX_FAQS,
  MAX_POLICY,
  MAX_QUESTION,
} from '@/domain/help/Help';
import {
  type Approval,
  type ApprovalsPage,
  type FundMovementProposal,
  MAX_MOVEMENT_MINOR,
  parseAmount,
} from '@/domain/finance/Approval';
import {
  contentProblem,
  type ContentInput,
  type ContentItem,
  type ContentKind,
  type HomeContent,
} from '@/domain/content/HomeContent';
import { AppError } from '@/domain/shared/AppError';
import { can, type StaffMember } from '@/domain/staff/Staff';
import {
  type BlockResult,
  isExactUserQuery,
  MAX_NOTE_LENGTH,
  type SupportNote,
  type UserContact,
  type UserDetail,
  type UserSummary,
} from '@/domain/users/User';
import type { CycleRunsPage } from '@/domain/circles/CycleRun';
import {
  isValidCci,
  isValidWalletPhone,
  onlyDigits,
  type PayoutAccount,
  type PayoutAccountForm,
  type PayoutAccounts,
} from '@/domain/payouts/PayoutAccount';
import {
  type GuaranteeFund,
  type InstallmentsPage,
  isPeriod,
  type PayoutsPage,
} from '@/domain/finance/Finance';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** El backend acepta motivos de hasta 500 caracteres. */
export const MAX_REASON_LENGTH = 500;

export class SignInUseCase {
  constructor(private readonly auth: StaffAuthPort) {}

  execute(credentials: DevCredentials): Promise<StaffMember> {
    const email = credentials.email.trim().toLowerCase();
    if (!EMAIL.test(email)) throw new AppError('validation', 'Ingresa un email válido');
    if (credentials.roles.length === 0) throw new AppError('validation', 'Elige al menos un rol');
    return this.auth.signIn({ email, roles: credentials.roles });
  }
}

export class GetCurrentStaffUseCase {
  constructor(private readonly auth: StaffAuthPort) {}

  execute(signal?: AbortSignal): Promise<StaffMember | null> {
    return this.auth.current(signal);
  }
}

export class SignOutUseCase {
  constructor(private readonly auth: StaffAuthPort) {}

  execute(): void {
    this.auth.signOut();
  }
}

/** Solo modo OIDC: inicia el flujo PKCE (redirige el navegador al proveedor). */
export class InitiateOidcFlowUseCase {
  constructor(private readonly auth: StaffAuthPort) {}

  execute(returnTo?: string): void {
    if (!this.auth.initiateFlow) {
      throw new AppError('validation', 'El modo de autenticación actual no admite flujo OIDC');
    }
    this.auth.initiateFlow(returnTo);
  }
}

/** Solo modo OIDC: intercambia el código recibido del proveedor por un token de staff. */
export class HandleOidcCallbackUseCase {
  constructor(private readonly auth: StaffAuthPort) {}

  execute(code: string, state: string): Promise<StaffMember> {
    if (!this.auth.handleCallback) {
      throw new AppError('validation', 'El modo de autenticación actual no admite callback OIDC');
    }
    return this.auth.handleCallback(code, state);
  }
}

export class ListCirclesUseCase {
  constructor(private readonly circles: CirclesRepositoryPort) {}

  execute(filter: CirclesFilter, signal?: AbortSignal): Promise<CirclesPage> {
    return this.circles.list(filter, signal);
  }
}

export class GetCircleUseCase {
  constructor(private readonly circles: CirclesRepositoryPort) {}

  execute(circleId: string, signal?: AbortSignal): Promise<CircleDetail> {
    return this.circles.get(circleId, signal);
  }
}

/**
 * Pausa o reanuda una junta (COPAYNI-61). Solo el admin general, con motivo obligatorio; el
 * backend además exige una autenticación reciente y lo audita.
 */
export class SetCirclePauseUseCase {
  constructor(private readonly circles: CirclesRepositoryPort) {}

  execute(
    staff: StaffMember,
    circleId: string,
    action: PauseAction,
    reason: string,
  ): Promise<PauseResult> {
    if (!can(staff, 'circles.pause')) {
      throw new AppError('forbidden', 'Solo el admin general puede pausar o reanudar juntas');
    }
    const trimmed = reason.trim();
    if (!trimmed) throw new AppError('validation', 'Escribe el motivo');
    if (trimmed.length > MAX_REASON_LENGTH) {
      throw new AppError('validation', `El motivo admite hasta ${MAX_REASON_LENGTH} caracteres`);
    }
    return this.circles.setPause(circleId, action, trimmed);
  }
}

/** Nota interna opcional de la revisión: solo queda en la auditoría del backend. */
function cleanNote(note: string | undefined): string | undefined {
  const trimmed = note?.trim();
  if (!trimmed) return undefined;
  if (trimmed.length > MAX_REASON_LENGTH) {
    throw new AppError('validation', `La nota admite hasta ${MAX_REASON_LENGTH} caracteres`);
  }
  return trimmed;
}

function assertReviewer(staff: StaffMember): void {
  if (!can(staff, 'kyc.review')) {
    throw new AppError('forbidden', 'Solo operaciones y el admin general revisan documentos');
  }
}

export class ListKycReviewsUseCase {
  constructor(private readonly kyc: KycRepositoryPort) {}

  execute(filter: KycFilter, signal?: AbortSignal): Promise<KycReviewsPage> {
    return this.kyc.list(filter, signal);
  }
}

export class GetKycReviewUseCase {
  constructor(private readonly kyc: KycRepositoryPort) {}

  execute(id: string, signal?: AbortSignal): Promise<KycReviewDetail> {
    return this.kyc.get(id, signal);
  }
}

/** Pide la URL de 60 s de una página. Cada pedido queda en la auditoría del backend. */
export class GetKycPageUrlUseCase {
  constructor(private readonly kyc: KycRepositoryPort) {}

  execute(staff: StaffMember, id: string, page: number): Promise<KycPageUrl> {
    assertReviewer(staff);
    return this.kyc.pageUrl(id, page);
  }
}

/**
 * Aprueba un documento en revisión. En un comprobante de ingresos se puede corregir el ingreso con
 * el que figura en el documento; el límite mensual de la persona sale de ese valor.
 */
export class ApproveKycUseCase {
  constructor(private readonly kyc: KycRepositoryPort) {}

  execute(staff: StaffMember, id: string, approval: KycApproval): Promise<KycReviewDetail> {
    assertReviewer(staff);
    const { monthlyIncome } = approval;
    if (
      monthlyIncome !== undefined &&
      (!Number.isSafeInteger(monthlyIncome) || monthlyIncome <= 0)
    ) {
      throw new AppError('validation', 'El ingreso debe ser mayor que 0');
    }
    const note = cleanNote(approval.note);
    return this.kyc.approve(id, {
      ...(monthlyIncome !== undefined && { monthlyIncome }),
      ...(note && { note }),
    });
  }
}

/** Rechaza con un motivo del catálogo: es el texto que verá la persona para corregir. */
export class RejectKycUseCase {
  constructor(private readonly kyc: KycRepositoryPort) {}

  execute(staff: StaffMember, id: string, rejection: KycRejection): Promise<KycReviewDetail> {
    assertReviewer(staff);
    if (!REJECTION_REASON_CODES.includes(rejection.reason)) {
      throw new AppError('validation', 'Elige el motivo del rechazo');
    }
    const note = cleanNote(rejection.note);
    return this.kyc.reject(id, { reason: rejection.reason, ...(note && { note }) });
  }
}

/**
 * Busca una persona por email completo, teléfono con código de país o id. El backend no busca por
 * partes y audita cada búsqueda.
 */
export class SearchUsersUseCase {
  constructor(private readonly users: UsersRepositoryPort) {}

  execute(query: string, signal?: AbortSignal): Promise<UserSummary[]> {
    const trimmed = query.trim();
    if (!isExactUserQuery(trimmed)) {
      throw new AppError(
        'validation',
        'Escribe el email completo, el teléfono con código de país (+51…) o el id',
      );
    }
    return this.users.search(trimmed, signal);
  }
}

export class GetUserUseCase {
  constructor(private readonly users: UsersRepositoryPort) {}

  execute(userId: string, signal?: AbortSignal): Promise<UserDetail> {
    return this.users.get(userId, signal);
  }
}

/** Cuotas por estado y mes. El mes, si viene, va como `AAAA-MM`. */
export class ListInstallmentsUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(filter: InstallmentsFilter, signal?: AbortSignal): Promise<InstallmentsPage> {
    if (filter.period !== undefined && !isPeriod(filter.period)) {
      throw new AppError('validation', 'El mes debe tener la forma AAAA-MM');
    }
    return this.finance.installments(filter, signal);
  }
}

export class ListPayoutsUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(filter: PageFilter, signal?: AbortSignal): Promise<PayoutsPage> {
    return this.finance.payouts(filter, signal);
  }
}

export class GetGuaranteeFundUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(filter: PageFilter, signal?: AbortSignal): Promise<GuaranteeFund> {
    return this.finance.guaranteeFund(filter, signal);
  }
}

/** Motivo obligatorio de una acción de soporte: queda en la auditoría del backend. */
function cleanReason(reason: string): string {
  const trimmed = reason.trim();
  if (!trimmed) throw new AppError('validation', 'Escribe el motivo');
  if (trimmed.length > MAX_REASON_LENGTH) {
    throw new AppError('validation', `El motivo admite hasta ${MAX_REASON_LENGTH} caracteres`);
  }
  return trimmed;
}

function assertCan(
  staff: StaffMember,
  permission:
    | 'users.support'
    | 'users.reveal'
    | 'payouts.register'
    | 'finance.operate'
    | 'delinquency.waive'
    | 'delinquency.write_off'
    | 'delinquency.release_refund'
    | 'delinquency.revert_expulsion'
    | 'help.edit',
): void {
  if (!can(staff, permission)) throw new AppError('forbidden', 'Tu rol no permite esta acción');
}

/** Cierra las sesiones de la persona (p. ej. por un teléfono robado). Puede volver a entrar. */
export class RevokeUserSessionsUseCase {
  constructor(private readonly users: UsersRepositoryPort) {}

  execute(
    staff: StaffMember,
    userId: string,
    reason: string,
  ): Promise<{ revokedSessions: number }> {
    assertCan(staff, 'users.support');
    return this.users.revokeSessions(userId, cleanReason(reason));
  }
}

/** Bloquea (cierra sus sesiones y no puede volver a entrar) o desbloquea. Desbloquear exige step-up. */
export class SetUserBlockedUseCase {
  constructor(private readonly users: UsersRepositoryPort) {}

  execute(
    staff: StaffMember,
    userId: string,
    action: 'block' | 'unblock',
    reason: string,
  ): Promise<BlockResult> {
    assertCan(staff, 'users.support');
    return this.users.setBlocked(userId, action, cleanReason(reason));
  }
}

/** Revela el dato completo. Solo operaciones y el admin general; el backend lo audita. */
export class RevealUserContactUseCase {
  constructor(private readonly users: UsersRepositoryPort) {}

  execute(staff: StaffMember, userId: string, reason: string): Promise<UserContact> {
    assertCan(staff, 'users.reveal');
    return this.users.revealContact(userId, cleanReason(reason));
  }
}

export class ListSupportNotesUseCase {
  constructor(private readonly users: UsersRepositoryPort) {}

  execute(userId: string, signal?: AbortSignal): Promise<SupportNote[]> {
    return this.users.notes(userId, signal);
  }
}

/** Agrega una nota al historial de atención. Las notas no se editan ni se borran. */
export class AddSupportNoteUseCase {
  constructor(private readonly users: UsersRepositoryPort) {}

  execute(staff: StaffMember, userId: string, body: string): Promise<SupportNote> {
    assertCan(staff, 'users.support');
    const trimmed = body.trim();
    if (!trimmed) throw new AppError('validation', 'Escribe la nota');
    if (trimmed.length > MAX_NOTE_LENGTH) {
      throw new AppError('validation', `La nota admite hasta ${MAX_NOTE_LENGTH} caracteres`);
    }
    return this.users.addNote(userId, trimmed);
  }
}

export class GetPayoutAccountsUseCase {
  constructor(private readonly users: UsersRepositoryPort) {}

  execute(userId: string, signal?: AbortSignal): Promise<PayoutAccounts> {
    return this.users.payoutAccounts(userId, signal);
  }
}

/**
 * Registra la cuenta de cobro (COPAYNI-81): solo Operaciones y el admin general, con motivo. Valida
 * el CCI o el celular antes de enviar; el backend comprueba además el titular y el mes de cobro.
 */
export class RegisterPayoutAccountUseCase {
  constructor(private readonly users: UsersRepositoryPort) {}

  execute(
    staff: StaffMember,
    userId: string,
    form: PayoutAccountForm,
    reason: string,
  ): Promise<PayoutAccount> {
    assertCan(staff, 'payouts.register');
    const holderName = form.holderName.trim().replace(/\s+/g, ' ');
    if (holderName.split(' ').length < 2) {
      throw new AppError('validation', 'Escribe el nombre completo del titular');
    }
    if (form.kind === 'bank_account') {
      if (!form.bankCode) throw new AppError('validation', 'Elige el banco');
      const cci = onlyDigits(form.cci);
      if (!isValidCci(cci)) {
        throw new AppError('validation', 'El CCI no es válido: revisa los 20 dígitos');
      }
      if (!cci.startsWith(form.bankCode)) {
        throw new AppError('validation', 'El CCI no es del banco elegido');
      }
      return this.users.registerPayoutAccount(
        userId,
        { ...form, cci, holderName },
        cleanReason(reason),
      );
    }
    if (!isValidWalletPhone(form.phone)) {
      throw new AppError('validation', 'El celular debe tener 9 dígitos y empezar con 9');
    }
    return this.users.registerPayoutAccount(
      userId,
      { ...form, phone: onlyDigits(form.phone), holderName },
      cleanReason(reason),
    );
  }
}

export class ListApprovalsUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(filter: ApprovalsFilter, signal?: AbortSignal): Promise<ApprovalsPage> {
    return this.finance.approvals(filter, signal);
  }
}

/**
 * Propone un movimiento del fondo (COPAYNI-73). El monto llega como lo escribe la persona
 * ("1500.50") y se envía en unidades menores; el capital semilla siempre es positivo.
 */
export class ProposeFundMovementUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(
    staff: StaffMember,
    input: Omit<FundMovementProposal, 'amount'> & { amount: string },
  ): Promise<Approval> {
    assertCan(staff, 'finance.operate');
    const amount = parseAmount(input.amount);
    if (amount === null || amount === 0 || Math.abs(amount) > MAX_MOVEMENT_MINOR) {
      throw new AppError('validation', 'Escribe un monto válido, con hasta 2 decimales');
    }
    if (input.kind === 'seed_capital' && amount < 0) {
      throw new AppError('validation', 'El capital semilla siempre entra al fondo');
    }
    return this.finance.proposeFundMovement({
      kind: input.kind,
      amount,
      currency: input.currency,
      reason: cleanReason(input.reason),
    });
  }
}

/** Aprueba o rechaza una propuesta de otra persona. Rechazar exige motivo. */
export class DecideApprovalUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(
    staff: StaffMember,
    approvalId: string,
    decision: { action: 'approve' } | { action: 'reject'; reason: string },
  ): Promise<Approval> {
    assertCan(staff, 'finance.operate');
    return decision.action === 'approve'
      ? this.finance.approve(approvalId)
      : this.finance.reject(approvalId, cleanReason(decision.reason));
  }
}

/** Mora, solo lectura (COPAYNI-94). */
export class ListDelinquencyUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(filter: DelinquencyFilter, signal?: AbortSignal): Promise<DelinquencyPage> {
    return this.finance.delinquency(filter, signal);
  }
}

/**
 * De qué se compone una deuda (COPAYNI-142), para poder explicarle la cifra a la persona.
 *
 * El total no cambia: es el que ya mostraba la lista. Esto solo lo descompone.
 */
export class GetDebtDetailUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(expulsionId: string, signal?: AbortSignal): Promise<DebtDetail> {
    return this.finance.debt(expulsionId, signal);
  }
}

/** Las propuestas de condonación del cargo por mora (COPAYNI-143). */
export class ListLateFeeWaiverProposalsUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(
    filter: LateFeeWaiverProposalsFilter,
    signal?: AbortSignal,
  ): Promise<LateFeeWaiverProposalsPage> {
    return this.finance.waiverProposals(filter, signal);
  }
}

/**
 * Propone condonar el cargo por mora (COPAYNI-143). No cambia la deuda: deja una propuesta.
 *
 * El importe llega como lo escribe la persona («15.50») y se envía en unidades menores. El techo
 * —no más que el cargo aplicado— lo comprueba el backend contra lo ya condonado, que es el único
 * sitio donde ese dato está al día; aquí solo se ataja lo que no es un monto.
 */
export class ProposeLateFeeWaiverUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(
    staff: StaffMember,
    input: { expulsionId: string; amount: string; reasonCode: WaiverReason; note: string },
  ): Promise<LateFeeWaiverProposal> {
    assertCan(staff, 'delinquency.waive');
    const amount = parseAmount(input.amount);
    if (amount === null || amount <= 0) {
      throw new AppError('validation', 'Escribe un importe válido, con hasta 2 decimales');
    }
    const note = input.note.trim();
    if (note.length > MAX_REASON_LENGTH) {
      throw new AppError('validation', `La nota admite hasta ${MAX_REASON_LENGTH} caracteres`);
    }
    return this.finance.proposeLateFeeWaiver({
      expulsionId: input.expulsionId,
      amount,
      reasonCode: input.reasonCode,
      note: note || null,
    });
  }
}

/** Aprueba o rechaza una condonación propuesta por otra persona. Rechazar exige motivo. */
export class DecideLateFeeWaiverUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(
    staff: StaffMember,
    proposalId: string,
    decision: { action: 'approve' } | { action: 'reject'; reason: string },
  ): Promise<LateFeeWaiverProposal> {
    assertCan(staff, 'delinquency.waive');
    return decision.action === 'approve'
      ? this.finance.approveLateFeeWaiver(proposalId)
      : this.finance.rejectLateFeeWaiver(proposalId, cleanReason(decision.reason));
  }
}

/** Las propuestas de quita de deuda (COPAYNI-144). */
export class ListDebtWriteOffProposalsUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(
    filter: DebtWriteOffProposalsFilter,
    signal?: AbortSignal,
  ): Promise<DebtWriteOffProposalsPage> {
    return this.finance.writeOffProposals(filter, signal);
  }
}

/**
 * Propone quitar la deuda (COPAYNI-144). No cambia el saldo: deja una propuesta.
 *
 * Los dos techos —el saldo pendiente y el piso del 5 % de penalidad— los comprueba el backend, que
 * es el único sitio donde la devolución congelada y lo ya excepcionado están al día; aquí solo se
 * ataja lo que no es un monto.
 */
export class ProposeDebtWriteOffUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(
    staff: StaffMember,
    input: { expulsionId: string; amount: string; reasonCode: WriteOffReason; note: string },
  ): Promise<DebtWriteOffProposal> {
    assertCan(staff, 'delinquency.write_off');
    const amount = parseAmount(input.amount);
    if (amount === null || amount <= 0) {
      throw new AppError('validation', 'Escribe un importe válido, con hasta 2 decimales');
    }
    const note = input.note.trim();
    if (note.length > MAX_REASON_LENGTH) {
      throw new AppError('validation', `La nota admite hasta ${MAX_REASON_LENGTH} caracteres`);
    }
    return this.finance.proposeDebtWriteOff({
      expulsionId: input.expulsionId,
      amount,
      reasonCode: input.reasonCode,
      note: note || null,
    });
  }
}

/** Aprueba o rechaza una quita propuesta por otra persona. Rechazar exige motivo. */
export class DecideDebtWriteOffUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(
    staff: StaffMember,
    proposalId: string,
    decision: { action: 'approve' } | { action: 'reject'; reason: string },
  ): Promise<DebtWriteOffProposal> {
    assertCan(staff, 'delinquency.write_off');
    return decision.action === 'approve'
      ? this.finance.approveDebtWriteOff(proposalId)
      : this.finance.rejectDebtWriteOff(proposalId, cleanReason(decision.reason));
  }
}

/** Las propuestas de liberación de devoluciones retenidas (COPAYNI-145). */
export class ListRefundReleaseProposalsUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(
    filter: RefundReleaseProposalsFilter,
    signal?: AbortSignal,
  ): Promise<RefundReleaseProposalsPage> {
    return this.finance.refundReleaseProposals(filter, signal);
  }
}

/**
 * Propone liberar la devolución retenida (COPAYNI-145). No paga nada: deja una propuesta.
 *
 * **No se pide importe.** Se paga la devolución entera, que ya viene neta de la penalidad: dejar
 * elegir cuánto abriría la puerta a devolver de más, y partir una transferencia no significa nada.
 * Que esté retenida —junta cerrada, devolución sin pagar— lo comprueba el backend, que es donde se
 * sabe; aquí solo se ataja la nota.
 */
export class ProposeRefundReleaseUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(
    staff: StaffMember,
    input: { expulsionId: string; reasonCode: ReleaseReason; note: string },
  ): Promise<RefundReleaseProposal> {
    assertCan(staff, 'delinquency.release_refund');
    const note = input.note.trim();
    if (note.length > MAX_REASON_LENGTH) {
      throw new AppError('validation', `La nota admite hasta ${MAX_REASON_LENGTH} caracteres`);
    }
    return this.finance.proposeRefundRelease({
      expulsionId: input.expulsionId,
      reasonCode: input.reasonCode,
      note: note || null,
    });
  }
}

/** Aprueba o rechaza una liberación propuesta por otra persona. Rechazar exige motivo. */
export class DecideRefundReleaseUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(
    staff: StaffMember,
    proposalId: string,
    decision: { action: 'approve' } | { action: 'reject'; reason: string },
  ): Promise<RefundReleaseProposal> {
    assertCan(staff, 'delinquency.release_refund');
    return decision.action === 'approve'
      ? this.finance.approveRefundRelease(proposalId)
      : this.finance.rejectRefundRelease(proposalId, cleanReason(decision.reason));
  }
}

/** Las propuestas de reversión de expulsiones (COPAYNI-146). */
export class ListExpulsionReversalProposalsUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(
    filter: ExpulsionReversalProposalsFilter,
    signal?: AbortSignal,
  ): Promise<ExpulsionReversalProposalsPage> {
    return this.finance.expulsionReversalProposals(filter, signal);
  }
}

/**
 * Propone revertir la expulsión (COPAYNI-146). No deshace nada: deja una propuesta.
 *
 * **No se pide nada más que el porqué.** Lo que se deshace —el turno, la cuota, la deuda y la
 * retención— lo determina la expulsión, y si todavía se puede deshacer lo decide el backend: el
 * detalle lo adelanta en `reversible` para no ofrecer un botón que va a fallar.
 */
export class ProposeExpulsionReversalUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(
    staff: StaffMember,
    input: { expulsionId: string; reasonCode: ReversalReason; note: string },
  ): Promise<ExpulsionReversalProposal> {
    assertCan(staff, 'delinquency.revert_expulsion');
    const note = input.note.trim();
    if (note.length > MAX_REASON_LENGTH) {
      throw new AppError('validation', `La nota admite hasta ${MAX_REASON_LENGTH} caracteres`);
    }
    return this.finance.proposeExpulsionReversal({
      expulsionId: input.expulsionId,
      reasonCode: input.reasonCode,
      note: note || null,
    });
  }
}

/** Aprueba o rechaza una reversión propuesta por otra persona. Rechazar exige motivo. */
export class DecideExpulsionReversalUseCase {
  constructor(private readonly finance: FinanceRepositoryPort) {}

  execute(
    staff: StaffMember,
    proposalId: string,
    decision: { action: 'approve' } | { action: 'reject'; reason: string },
  ): Promise<ExpulsionReversalProposal> {
    assertCan(staff, 'delinquency.revert_expulsion');
    return decision.action === 'approve'
      ? this.finance.approveExpulsionReversal(proposalId)
      : this.finance.rejectExpulsionReversal(proposalId, cleanReason(decision.reason));
  }
}

/** Contenido de Home (COPAYNI-25): incluye lo apagado y lo vencido, para poder gestionarlo. */
export class GetHomeContentUseCase {
  constructor(private readonly content: HomeContentRepositoryPort) {}

  execute(signal?: AbortSignal): Promise<HomeContent> {
    return this.content.get(signal);
  }
}

/** Crea o edita una tarjeta de Home; se publica al instante en la app. */
export class SaveHomeContentUseCase {
  constructor(private readonly content: HomeContentRepositoryPort) {}

  execute(
    staff: StaffMember,
    kind: ContentKind,
    id: string | null,
    input: ContentInput,
  ): Promise<ContentItem> {
    assertCan(staff, 'help.edit');
    const problem = contentProblem(kind, input);
    if (problem) throw new AppError('validation', problem);
    return this.content.save(kind, id, input);
  }
}

/** Borra una tarjeta. Apagarla es lo normal; borrar es para lo que ya no va. */
export class RemoveHomeContentUseCase {
  constructor(private readonly content: HomeContentRepositoryPort) {}

  execute(staff: StaffMember, kind: ContentKind, id: string): Promise<void> {
    assertCan(staff, 'help.edit');
    return this.content.remove(kind, id);
  }
}

export class GetHelpUseCase {
  constructor(private readonly help: HelpRepositoryPort) {}

  execute(language: HelpLanguage, signal?: AbortSignal): Promise<HelpContent> {
    return this.help.get(language, signal);
  }
}

/**
 * Guarda la ayuda de un idioma (COPAYNI-83). Descarta las preguntas vacías del formulario y exige
 * respuesta a las demás; una política en blanco queda sin publicar.
 */
export class SaveHelpUseCase {
  constructor(private readonly help: HelpRepositoryPort) {}

  execute(staff: StaffMember, language: HelpLanguage, input: HelpInput): Promise<HelpContent> {
    assertCan(staff, 'help.edit');
    const faqs = input.faqs
      .map(({ question, answer }) => ({ question: question.trim(), answer: answer.trim() }))
      .filter(({ question, answer }) => question || answer);
    if (faqs.some(({ question, answer }) => !question || !answer)) {
      throw new AppError('validation', 'Cada pregunta necesita su respuesta');
    }
    if (faqs.length > MAX_FAQS) {
      throw new AppError('validation', `Admite hasta ${MAX_FAQS} preguntas`);
    }
    if (
      faqs.some(
        ({ question, answer }) => question.length > MAX_QUESTION || answer.length > MAX_ANSWER,
      )
    ) {
      throw new AppError(
        'validation',
        `Las preguntas admiten ${MAX_QUESTION} caracteres y las respuestas ${MAX_ANSWER}`,
      );
    }
    const policy = input.paymentPolicy?.trim() || null;
    if (policy && policy.length > MAX_POLICY) {
      throw new AppError('validation', `La política admite hasta ${MAX_POLICY} caracteres`);
    }
    return this.help.save(language, { faqs, paymentPolicy: policy });
  }
}

/** Los parámetros de negocio vigentes, su grupo y de dónde sale cada valor (COPAYNI-134). */
export class ListBusinessParametersUseCase {
  constructor(private readonly parameters: ParametersRepositoryPort) {}

  execute(signal?: AbortSignal): Promise<BusinessParameters> {
    return this.parameters.list(signal);
  }
}

/** El impacto y los invariantes de un valor, sin registrar nada (COPAYNI-136). */
export class PreviewParameterChangeUseCase {
  constructor(private readonly parameters: ParametersRepositoryPort) {}

  execute(parameterKey: string, value: string, signal?: AbortSignal) {
    return this.parameters.preview(parameterKey, value, signal);
  }
}

/** Propone un valor nuevo. No publica nada: otra persona tiene que aprobarlo (COPAYNI-136). */
export class ProposeParameterChangeUseCase {
  constructor(private readonly parameters: ParametersRepositoryPort) {}

  execute(
    parameterKey: string,
    input: { value: string; effectiveFrom: string; reason: string },
  ): Promise<ParameterProposal> {
    return this.parameters.propose(parameterKey, input);
  }
}

export class ListParameterProposalsUseCase {
  constructor(private readonly parameters: ParametersRepositoryPort) {}

  execute(filter: { status?: ProposalStatus }, signal?: AbortSignal) {
    return this.parameters.proposals(filter, signal);
  }
}

/** Aprueba o rechaza. Al aprobar, la versión queda publicada (COPAYNI-137). */
export class DecideParameterChangeUseCase {
  constructor(private readonly parameters: ParametersRepositoryPort) {}

  execute(
    proposalId: string,
    decision: { action: 'approve' } | { action: 'reject'; reason: string },
  ): Promise<ParameterProposal> {
    return this.parameters.decide(proposalId, decision);
  }
}

/** El historial de versiones de un parámetro y quién lo cambió (COPAYNI-140). */
export class ListParameterVersionsUseCase {
  constructor(private readonly parameters: ParametersRepositoryPort) {}

  execute(parameterKey: string, signal?: AbortSignal): Promise<ParameterVersionEntry[]> {
    return this.parameters.history(parameterKey, signal);
  }
}

export class ListCycleRunsUseCase {
  constructor(private readonly runs: CycleRunsRepositoryPort) {}

  execute(filter: PageFilter, signal?: AbortSignal): Promise<CycleRunsPage> {
    return this.runs.list(filter, signal);
  }
}
