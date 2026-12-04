const { createPublicKey, verify } = require('node:crypto');

function decodePublicKey(der) {
  const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
  if (key.asymmetricKeyType !== 'slh-dsa-sha2-128s' || !key.export({ format: 'der', type: 'spki' }).equals(der)) {
    throw new Error('INVALID_PQ_PUBLIC_KEY');
  }
  return key;
}

const verifyPqBytes = (message, key, signature) => verify(null, message, key, signature);
module.exports = { decodePublicKey, verifyPqBytes };
