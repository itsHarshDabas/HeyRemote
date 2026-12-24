// The two things the app uses of expo-crypto, from Node.
import { createHash, randomBytes } from 'node:crypto';

export const CryptoDigestAlgorithm = { SHA256: 'SHA-256' };
export const getRandomBytes = (n: number) => new Uint8Array(randomBytes(n));
export const digest = async (_: string, data: Uint8Array) => new Uint8Array(createHash('sha256').update(data).digest()).buffer;
