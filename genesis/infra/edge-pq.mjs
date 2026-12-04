import { slh_dsa_sha2_128s } from '@noble/post-quantum/slh-dsa.js';

const spkiPrefix = Buffer.from('3030300b0609608648016503040314032100', 'hex');

export function decodePublicKey(der) {
  if (der.length !== spkiPrefix.length + 32 || !der.subarray(0, spkiPrefix.length).equals(spkiPrefix)) {
    throw new Error('INVALID_PQ_PUBLIC_KEY');
  }
  return der.subarray(spkiPrefix.length);
}

export function verifyPqBytes(message, key, signature) {
  return slh_dsa_sha2_128s.verify(signature, message, key);
}
