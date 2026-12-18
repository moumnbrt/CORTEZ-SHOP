import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { GH_REPO, GH_BRANCH, GH_PATH, encryptText, decryptText, getGithubToken } from './secure.js';

const dataDir = path.resolve('data');
const dataFile = path.join(dataDir, 'store.json');

const empty = () => ({ products: [], orders: [], users: [], activity: [] });

const seedFile = path.join(dataDir, 'seed.json');

function normalize(parsed) {
  return {
    products: Array.isArray(parsed.products) ? parsed.products : [],
    orders: Array.isArray(parsed.orders) ? parsed.orders : [],
    users: Array.isArray(parsed.users) ? parsed.users : [],
    activity: Array.isArray(parsed.activity) ? parsed.activity : [],
  };
}

function load() {
  try {
    return normalize(JSON.parse(fs.readFileSync(dataFile, 'utf8')));
  } catch {
    try {
      return normalize(JSON.parse(fs.readFileSync(seedFile, 'utf8')));
    } catch {
      return empty();
    }
  }
}

let db = load();

function persist() {
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    const temp = `${dataFile}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(db, null, 2), 'utf8');
    fs.renameSync(temp, dataFile);
  } catch (error) {
    console.error('تعذر الحفظ المحلي:', error.message);
  }
  schedulePersist();
}

// ── المخزن الدائم (GitHub، مشفّر) ─────────────────────
// قرص Render مؤقت: كل إعادة تشغيل تمحو data/store.json.
// نحفظ نسخة مشفّرة في فرع store-data داخل المستودع (لا يطلق أي deploy).
const ghHeaders = (token) => ({
  Authorization: `Bearer ${token}`,
  Accept: 'application/vnd.github+json',
  'User-Agent': 'CortezShop',
  'Content-Type': 'application/json',
});

export const storeRemote = { enabled: true, backend: 'github' };
let remoteBackend = 'local';

async function remoteGet() {
  const token = getGithubToken();
  if (!token) throw new Error('لا يوجد مفتاح GitHub');
  const url = `https://api.github.com/repos/${GH_REPO}/contents/${GH_PATH}?ref=${GH_BRANCH}`;
  const res = await fetch(url, { headers: ghHeaders(token), signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  const data = await res.json();
  const raw = Buffer.from(data.content, 'base64').toString('utf8');
  return JSON.parse(decryptText(raw));
}

async function remotePut(attempt = 0) {
  const token = getGithubToken();
  if (!token) throw new Error('لا يوجد مفتاح GitHub');
  const url = `https://api.github.com/repos/${GH_REPO}/contents/${GH_PATH}`;
  let sha;
  const head = await fetch(`${url}?ref=${GH_BRANCH}`, {
    headers: ghHeaders(token),
    signal: AbortSignal.timeout(15000),
  });
  if (head.ok) sha = (await head.json()).sha;

  const body = {
    message: `store: ${new Date().toISOString()}`,
    content: Buffer.from(encryptText(JSON.stringify(db)), 'utf8').toString('base64'),
    branch: GH_BRANCH,
    ...(sha ? { sha } : {}),
  };
  const res = await fetch(url, {
    method: 'PUT',
    headers: ghHeaders(token),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  if (res.status === 409 && attempt < 1) {
    await new Promise((r) => setTimeout(r, 600));
    return remotePut(attempt + 1);
  }
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  remoteBackend = 'github';
}

let persistTimer = null;

function schedulePersist(delay = 1500) {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    remotePut().catch((error) => console.error('تعذر الحفظ الدائم:', error.message));
  }, delay);
}

export const getStoreBackend = () => remoteBackend;

export async function initStore() {
  try {
    const blob = await remoteGet();
    if (blob && Array.isArray(blob.products)) {
      db = normalize(blob);
      remoteBackend = 'github';
      console.log(`✓ بيانات دائمة محمّلة من GitHub (${db.products.length} منتج، ${db.orders.length} طلب)`);
      return;
    }
    await remotePut();
    console.log('✓ أُنشئ المخزن الدائم من البيانات المحلية');
  } catch (error) {
    console.error('تعذر الوصول للمخزن الدائم:', error.message);
  }
}

export async function flushStore() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  try {
    await remotePut();
  } catch (error) {
    console.error('تعذر حفظ البيانات قبل الإطفاء:', error.message);
  }
}


const cleanText = (value, max = 300) =>
  String(value ?? '').trim().slice(0, max);

const cleanNumber = (value, fallback = 0) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
};

function productInput(body) {
  return {
    name: cleanText(body.name, 120),
    description: cleanText(body.description, 600),
    category: cleanText(body.category, 60) || 'عام',
    image: cleanText(body.image, 2000),
    imageFit: body.imageFit === 'contain' ? 'contain' : 'cover',
    imagePosX: Math.min(100, Math.max(0, cleanNumber(body.imagePosX, 50))),
    imagePosY: Math.min(100, Math.max(0, cleanNumber(body.imagePosY, 50))),
    imageZoom: Math.min(3, Math.max(1, cleanNumber(body.imageZoom, 1))),
    price: Math.max(0, Math.round(cleanNumber(body.price) * 100) / 100),
    stock: Math.max(0, Math.floor(cleanNumber(body.stock))),
    active: body.active !== false && String(body.active) !== 'false',
  };
}

function orderLabel(order) {
  if (Array.isArray(order.items) && order.items.length) {
    return order.items.map((line) => `${line.name} × ${line.quantity}`).join('، ');
  }
  return order.productName || '—';
}

export const store = {
  products: () => db.products,
  orders: () => db.orders,
  users: () => db.users,
  activity: () => db.activity,
  order: (id) => db.orders.find((order) => order.id === id),
  product: (id) => db.products.find((product) => product.id === id),

  logActivity(type, text, user = '') {
    db.activity.unshift({
      id: randomUUID(),
      type,
      text,
      user: String(user),
      createdAt: new Date().toISOString(),
    });
    db.activity = db.activity.slice(0, 100);
  },

  addProduct(body) {
    const product = {
      id: randomUUID(),
      ...productInput(body),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    db.products.unshift(product);
    store.logActivity('product', `أُضيف منتج: ${product.name}`);
    persist();
    return product;
  },

  updateProduct(id, body) {
    const product = store.product(id);
    if (!product) return null;
    Object.assign(product, productInput({ ...product, ...body }), {
      updatedAt: new Date().toISOString(),
    });
    store.logActivity('product', `حُدّث منتج: ${product.name}`);
    persist();
    return product;
  },

  deleteProduct(id) {
    const index = db.products.findIndex((product) => product.id === id);
    if (index === -1) return false;
    const [removed] = db.products.splice(index, 1);
    store.logActivity('product', `حُذف منتج: ${removed.name}`);
    persist();
    return true;
  },

  addOrder({ items, user, note = '' }) {
    const lines = items.map(({ product, quantity }) => ({
      productId: product.id,
      name: product.name,
      quantity,
      unitPrice: product.price,
      total: Math.round(product.price * quantity * 100) / 100,
    }));
    const total = Math.round(lines.reduce((sum, line) => sum + line.total, 0) * 100) / 100;
    const order = {
      id: randomUUID(),
      items: lines,
      note: cleanText(note, 300),
      total,
      status: 'قيد الانتظار',
      userId: user.uid,
      username: user.username,
      createdAt: new Date().toISOString(),
    };
    for (const line of lines) {
      const product = store.product(line.productId);
      if (product) {
        product.stock = Math.max(0, product.stock - line.quantity);
        product.updatedAt = new Date().toISOString();
      }
    }
    db.orders.unshift(order);
    store.logActivity(
      'order',
      `طلب جديد: ${lines.map((line) => `${line.name} × ${line.quantity}`).join('، ')}`,
      user.username
    );
    persist();
    return order;
  },

  updateOrderStatus(id, status) {
    const order = store.order(id);
    const allowed = ['قيد الانتظار', 'مكتمل', 'ملغي'];
    if (!order || !allowed.includes(status)) return null;
    const lines = Array.isArray(order.items) && order.items.length
      ? order.items
      : [{ productId: order.productId, quantity: order.quantity }];
    if (status === 'ملغي' && order.status !== 'ملغي') {
      for (const line of lines) {
        const product = store.product(line.productId);
        if (product) product.stock += line.quantity;
      }
    } else if (order.status === 'ملغي' && status !== 'ملغي') {
      for (const line of lines) {
        const product = store.product(line.productId);
        if (product) product.stock = Math.max(0, product.stock - line.quantity);
      }
    }
    order.status = status;
    store.logActivity('order', `حالة الطلب: ${order.status} — ${orderLabel(order)}`, order.username);
    persist();
    return order;
  },

  touchUser(user) {
    let existing = db.users.find((item) => item.id === user.uid);
    if (!existing) {
      existing = { id: user.uid, firstSeen: new Date().toISOString() };
      db.users.unshift(existing);
    }
    existing.username = user.username;
    existing.lastSeen = new Date().toISOString();
    store.logActivity('auth', 'دخول إلى المنصة', user.username);
    persist();
  },
};
