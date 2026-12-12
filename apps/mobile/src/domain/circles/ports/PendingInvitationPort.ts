/**
 * El código de una invitación abierta desde un enlace que todavía no se ha mirado con sesión.
 *
 * Existe porque entrar a una junta abre un pagaré a nombre de una persona, así que la invitación
 * solo se mira con sesión abierta (COPAYNI-162): quien abre el enlace sin haber entrado tiene que
 * poder iniciar sesión —o registrarse— y encontrarse la invitación esperándole, en lugar de
 * perderla y tener que pedir otra. No es un dato sensible: es un código de ocho caracteres que
 * esa persona recibió por WhatsApp.
 */
export interface PendingInvitationPort {
  get(): Promise<string | null>;
  save(code: string): Promise<void>;
  clear(): Promise<void>;
}
