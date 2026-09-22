import { createSign, createVerify, randomBytes } from 'crypto';

export {
  generateLakalaReqTime,
  camelToSnakeKey,
  businessParamsToSnakeCase,
  buildV3RequestBody,
  v3BodyJsonString,
  buildSignatureString,
  buildAuthorizationHeader,
  buildResponseVerifyString,
} from './lakala-v3-sign-pure';

export function generateNonce32(): string {
  return randomBytes(16).toString('hex');
}

export function signRsaSha256Base64(signatureString: string, privateKeyPem: string): string {
  const sign = createSign('RSA-SHA256');
  sign.update(signatureString, 'utf8');
  sign.end();
  return sign.sign(privateKeyPem, 'base64');
}

export function verifyRsaSha256Base64(
  verifyString: string,
  signatureB64: string,
  publicKeyPem: string
): boolean {
  try {
    const verify = createVerify('RSA-SHA256');
    verify.update(verifyString, 'utf8');
    verify.end();
    return verify.verify(publicKeyPem, signatureB64, 'base64');
  } catch {
    return false;
  }
}
