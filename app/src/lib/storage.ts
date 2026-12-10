// Keys and paired PCs live in the OS keychain/keystore (expo-secure-store), never in plain storage.
// WHEN_UNLOCKED_THIS_DEVICE_ONLY keeps them out of backups and off other devices.
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { b64d, b64e, fingerprint, Identity, newIdentity, PairInfo } from '../protocol';

const OPTS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

export type SavedPc = {
  id: string;
  name: string;
  hosts: string[];
  port: number;
  serverKey: string;
  fingerprint: string;
  pairedAt: number;
};

// The web build is only for development previews: browsers have no keystore, so it falls back to
// localStorage there. Phones always use the keychain/keystore.
const store = Platform.OS === 'web'
  ? {
      getItemAsync: async (k: string, _o?: unknown) => globalThis.localStorage?.getItem(k) ?? null,
      setItemAsync: async (k: string, v: string, _o?: unknown) => globalThis.localStorage?.setItem(k, v),
    }
  : SecureStore;

let identityCache: Identity | null = null;

export async function getIdentity(): Promise<Identity> {
  if (identityCache) return identityCache;
  const raw = await store.getItemAsync('identity.v1', OPTS);
  if (raw) {
    const { pk, sk } = JSON.parse(raw);
    identityCache = { publicKey: b64d(pk), secretKey: b64d(sk) };
    return identityCache;
  }
  const id = newIdentity();
  await store.setItemAsync('identity.v1', JSON.stringify({ pk: b64e(id.publicKey), sk: b64e(id.secretKey) }), OPTS);
  identityCache = id;
  return id;
}

export async function listPcs(): Promise<SavedPc[]> {
  const raw = await store.getItemAsync('pcs.v1', OPTS);
  try {
    return raw ? (JSON.parse(raw) as SavedPc[]) : [];
  } catch {
    return [];
  }
}

async function savePcs(pcs: SavedPc[]): Promise<void> {
  await store.setItemAsync('pcs.v1', JSON.stringify(pcs), OPTS);
}

export async function addPc(info: PairInfo, name: string): Promise<SavedPc> {
  const pcs = await listPcs();
  const fp = await fingerprint(b64d(info.serverKey));
  const pc: SavedPc = { id: fp, name: name || info.name, hosts: info.hosts, port: info.port,
                        serverKey: info.serverKey, fingerprint: fp, pairedAt: Date.now() };
  await savePcs([pc, ...pcs.filter((p) => p.id !== pc.id)]);
  return pc;
}

export async function updatePc(id: string, patch: Partial<SavedPc>): Promise<void> {
  const pcs = await listPcs();
  await savePcs(pcs.map((p) => (p.id === id ? { ...p, ...patch } : p)));
}

export async function forgetPc(id: string): Promise<void> {
  const pcs = await listPcs();
  await savePcs(pcs.filter((p) => p.id !== id));
}

export async function getPc(id: string): Promise<SavedPc | undefined> {
  return (await listPcs()).find((p) => p.id === id);
}
