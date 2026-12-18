// Secrets embarqués, chiffrés avec AES-256-GCM.
// Clé = sha256(DISCORD_CLIENT_SECRET) — présente uniquement dans l'environnement Render.
import crypto from 'node:crypto';

const DATA_KEY = crypto
  .createHash('sha256')
  .update(process.env.DISCORD_CLIENT_SECRET || '')
  .digest();

const GH_TOKEN_ENC = 'cFVJFvWAyMoIiOGEGWocJvk19jgh2CaXAdmS40HnLYe60tY7iXm6a/dfQDe2DfXAzrkjAvR2zHaWD954vwMz84wvy1Y=';
const WEBHOOK_ENC = 'jDIO91W14dlhg1oejoDB5FuBp2845WCOqDA7SvOIlV4XFxvn8KgqgxJVnjPFyLRxwTnpTwzYNc8gWtNeb1Ysac6WDyyVqjv1r2HG20GMwtE1crCtHXWfY5eH3p8EJco8cGKlxD3QuqKlK25LF+Q6NUn/FhNS7zPnt+opnsgmj9a/LYDym0OG0pwqTmCleVwOUa2vw4Y=';

export const GH_REPO = 'moumnbrt/CORTEZ-SHOP';
export const GH_BRANCH = 'store-data';
export const GH_PATH = 'data/store.enc';

export function encryptText(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', DATA_KEY, iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

export function decryptText(encoded) {
  const raw = Buffer.from(encoded, 'base64');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const body = raw.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', DATA_KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

export const getGithubToken = () => process.env.CORTEZ_GH_TOKEN || decryptText(GH_TOKEN_ENC);
export const getWebhookUrl = () => process.env.CORTEZ_ORDER_WEBHOOK || decryptText(WEBHOOK_ENC);
