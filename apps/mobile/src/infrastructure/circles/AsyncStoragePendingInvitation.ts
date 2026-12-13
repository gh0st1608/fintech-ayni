import AsyncStorage from '@react-native-async-storage/async-storage';

import type { PendingInvitationPort } from '@/domain/circles/ports/PendingInvitationPort';

const KEY = 'circleInvitation.pendingCode';

/** Clave propia, distinta de la del referido: son dos códigos con dos destinos. */
export class AsyncStoragePendingInvitation implements PendingInvitationPort {
  get(): Promise<string | null> {
    return AsyncStorage.getItem(KEY);
  }

  save(code: string): Promise<void> {
    return AsyncStorage.setItem(KEY, code);
  }

  clear(): Promise<void> {
    return AsyncStorage.removeItem(KEY);
  }
}
