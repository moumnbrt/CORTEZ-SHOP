import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

const API = 'https://discord.com/api/v10';
const { discord } = config;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// وسيط Base44: نستعملوه كي يحجب ديسكورد IP تاع Render
const PROXY_URL =
  'https://base44.app/api/apps/6afb88f462dac6fa53fc9fe9/functions/discordProxy';
const PROXY_KEY = process.env.CORTEZ_STORE_KEY || process.env.DISCORD_CLIENT_SECRET || '';

// قاطع دائرة: إذا حجبنا ديسكورد لا نعيد الضرب عليه بلا فائدة
let blockedUntil = 0;

function rateLimitError(retryAfter = 30) {
  const error = new Error('ديسكورد مشغول حالياً وتجاوزنا الحد المسموح. عاود المحاولة بعد دقيقة.');
  error.status = 429;
  error.retryAfter = retryAfter;
  return error;
}

async function directRequest(path, options = {}) {
  const response = await fetch(`${API}${path}`, {
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
      ...(options.bot ? { Authorization: `Bot ${options.bot}` } : {}),
      ...options.headers,
    },
  });

  if (response.status === 429) {
    let retryAfter = 1;
    try {
      const body = await response.json();
      retryAfter = Number(body?.retry_after) || 1;
    } catch {
      /* ignore */
    }
    throw rateLimitError(retryAfter);
  }

  if (!response.ok) {
    let detail = '';
    try {
      const body = await response.json();
      detail = body?.message ? ` (${body.message})` : '';
    } catch {
      /* ignore */
    }
    const error = new Error(`Discord API ${response.status}${detail}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function proxyRequest(path, options = {}) {
  if (!PROXY_KEY) throw rateLimitError();

  const response = await fetch(PROXY_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-proxy-key': PROXY_KEY },
    body: JSON.stringify({
      path,
      method: options.method || 'GET',
      contentType: options.body ? 'application/x-www-form-urlencoded' : null,
      authorization: options.token
        ? `Bearer ${options.token}`
        : options.bot
          ? `Bot ${options.bot}`
          : null,
      body: options.body ? String(options.body) : null,
    }),
    signal: AbortSignal.timeout(20_000),
  });

  if (!response.ok) {
    const error = new Error(`Discord API (وسيط) ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

// نحاول مباشرة، وإذا حجب ديسكورد الـIP نمرّرو الطلب عبر وسيط Base44
async function request(path, options = {}) {
  if (Date.now() < blockedUntil) {
    return proxyRequest(path, options);
  }
  try {
    return await directRequest(path, options);
  } catch (error) {
    if (error.status === 429) {
      blockedUntil = Date.now() + 60_000;
      console.warn('ديسكورد حجب IP السيرفر — نمرّرو الطلبات عبر الوسيط.');
      try {
        return await proxyRequest(path, options);
      } catch (proxyError) {
        throw rateLimitError(error.retryAfter);
      }
    }
    throw error;
  }
}

export function authorizationUrl(state) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: discord.clientId,
    redirect_uri: discord.redirectUri,
    scope: 'identify guilds guilds.members.read',
    state,
    prompt: 'consent',
  });
  return `https://discord.com/oauth2/authorize?${params}`;
}

export function exchangeCode(code) {
  const body = new URLSearchParams({
    client_id: discord.clientId,
    client_secret: discord.clientSecret,
    grant_type: 'authorization_code',
    code,
    redirect_uri: discord.redirectUri,
  });
  return request('/oauth2/token', { method: 'POST', body });
}

export function fetchUser(token) {
  return request('/users/@me', { token });
}

async function fetchGuildMember(token, guildId) {
  if (!guildId) return null;
  try {
    return await request(`/users/@me/guilds/${guildId}/member`, { token });
  } catch (error) {
    if (error.status === 404 || error.status === 403) return null;
    throw error;
  }
}

// أسماء مقبولة لرول المتجر (بالعربية أو باللاتينية) حتى لا يتعطّل الدخول بسبب الاسم
export const SHOP_ROLE_ALIASES = ['shop', 'شوب', 'شوپ', 'متجر', 'المتجر'];

function normalizeRoleName(value) {
  return String(value || '').trim().toLocaleLowerCase('ar').replace(/\s+/g, ' ');
}

// نخزّن قائمة الرولات مؤقتاً حتى لا نضرب ديسكورد في كل دخول
const ROLES_TTL_MS = 10 * 60 * 1000;
const rolesCacheFile = path.resolve('data', 'roles-cache.json');

function readRolesCache() {
  try {
    const parsed = JSON.parse(fs.readFileSync(rolesCacheFile, 'utf8'));
    if (Array.isArray(parsed?.ids) && parsed.ids.length) return parsed;
  } catch {
    /* ignore */
  }
  return null;
}

function saveRolesCache(cache) {
  try {
    fs.mkdirSync(path.dirname(rolesCacheFile), { recursive: true });
    fs.writeFileSync(rolesCacheFile, JSON.stringify(cache), 'utf8');
  } catch {
    /* ignore */
  }
}

let rolesCache = readRolesCache() || { ids: [], names: [], at: 0 };

async function resolveShopRoleIds() {
  if (discord.shopRoleIds.length) return discord.shopRoleIds;
  if (!discord.botToken || !discord.guildId) {
    throw new Error(
      'لم يتم ضبط معرّف رول المتجر. أضف DISCORD_SHOP_ROLE_IDS أو DISCORD_BOT_TOKEN مع DISCORD_GUILD_ID.'
    );
  }

  if (rolesCache.ids.length && Date.now() - rolesCache.at < ROLES_TTL_MS) {
    return rolesCache.ids;
  }

  try {
    const roles = await request(`/guilds/${discord.guildId}/roles`, { bot: discord.botToken });
    const wanted = new Set(
      [discord.shopRoleName, ...SHOP_ROLE_ALIASES].map(normalizeRoleName).filter(Boolean)
    );
    const ids = roles
      .filter((role) => wanted.has(normalizeRoleName(role.name)))
      .map((role) => role.id);
    rolesCache = { ids, names: roles.map((role) => role.name), at: Date.now() };
    saveRolesCache(rolesCache);
    if (!ids.length) {
      console.warn('⚠ رول المتجر غير موجود. الأسماء المتاحة في السيرفر:', rolesCache.names.join(' | '));
    }
    return ids;
  } catch (error) {
    if (rolesCache.ids.length) {
      console.warn('استعملنا قائمة الرولات المخزّنة:', error.message);
      return rolesCache.ids;
    }
    throw error;
  }
}

export async function checkAccess(token, user) {
  if (!discord.guildId) {
    throw new Error('لم يتم ضبط DISCORD_GUILD_ID.');
  }
  const member = await fetchGuildMember(token, discord.guildId);
  if (!member) {
    return { hasShopRole: false, adminByRole: false, reason: 'لست عضواً في سيرفر العائلة.' };
  }
  const roleIds = await resolveShopRoleIds();
  const memberRoles = new Set(member.roles || []);
  const hasShopRole = roleIds.some((id) => memberRoles.has(id));
  const adminByRole = discord.adminRoleIds.some((id) => memberRoles.has(id));
  return {
    hasShopRole,
    adminByRole,
    reason: hasShopRole ? '' : `لا تملك رول «${discord.shopRoleName}» في السيرفر.`,
  };
}

export function isAdmin(userId) {
  return discord.adminIds.includes(String(userId));
}
