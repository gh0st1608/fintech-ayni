import { Redirect, useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';

import { useContainer } from '@/presentation/providers/ContainerProvider';

/**
 * Enlace de una invitación a una junta privada (`ayni://junta?code=…`, COPAYNI-162).
 *
 * Guarda el código y sigue a la ruta ancla, igual que el enlace de referido: la invitación se mira
 * con sesión abierta, y la zona privada la abre en cuanto la hay. Un código mal formado se ignora
 * sin romper la navegación; quien lo tecleé a mano llega igual por «Entrar con una invitación».
 *
 * El esquema `ayni://` es lo único que existe hoy: los enlaces universales (`https://`) necesitan
 * dominio y ficheros de asociación, que son infraestructura de COPAYNI-12.
 */
export default function PrivateCircleInvitationRoute() {
  const { code } = useLocalSearchParams<{ code?: string | string[] }>();
  const { capturePendingInvitation } = useContainer().circles;
  useEffect(() => {
    void capturePendingInvitation.execute(Array.isArray(code) ? code[0] : code);
  }, [capturePendingInvitation, code]);
  return <Redirect href="/" />;
}
