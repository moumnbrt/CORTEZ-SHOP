// Secrets embarqués, chiffrés avec AES-256-GCM.
// La clé dérive du DISCORD_CLIENT_SECRET présent uniquement dans Render :
// h = sha256(secret) puis clé = sha256(h).
import crypto from 'node:crypto';

function dataKey() {
  const h = crypto.createHash('sha256').update(process.env.DISCORD_CLIENT_SECRET || '').digest('hex');
  return crypto.createHash('sha256').update(h).digest();
}

const GH_TOKEN_ENC = 'BClW1eExG3VgnHCIMxlXnSldoAgEkXybnzJoJO6AyLHU7mWqWpNjnM5QyMlN75pMGouhIkFPausvl6ODGa7MezJVPgg=';
const WEBHOOK_ENC = 'w7eI6I/MaRqfg007MFzJmSfYSABeCp2SJ4e30gmKCMHx8aU5l4DazUzA1PKw6QCob3jNZA2OxWkYfs08JD6lna+xf1iKtVAre+PIXgVxgxVrfpA8wYbbOZjFqMzaUWL21lp/7JL1PolmWZqUQhc035GD7VOir2yy3SUCNEVGw2bQdYR06TfobITtgAUIhCBYFApUCcM=';

export const GH_REPO = 'moumnbrt/CORTEZ-SHOP';
export const GH_BRANCH = 'store-data';
export const GH_PATH = 'data/store.enc';

export function encryptText(text) {
  const key = dataKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64');
}

export function decryptText(encoded) {
  const key = dataKey();
  const raw = Buffer.from(encoded, 'base64');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const body = raw.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

export const getGithubToken = () => process.env.CORTEZ_GH_TOKEN || decryptText(GH_TOKEN_ENC);
export const getWebhookUrl = () => process.env.CORTEZ_ORDER_WEBHOOK || decryptText(WEBHOOK_ENC);
