import { config } from './config.js';
import { getWebhookUrl } from './secure.js';

const money = (value) =>
  Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });

export async function notifyOrder(order) {
  const url = config.discord.orderWebhookUrl || getWebhookUrl();
  if (!url) return false;

  const lines = Array.isArray(order.items) && order.items.length ? order.items : null;
  const summary = lines
    ? lines.map((line) => `• ${line.name} × ${line.quantity} — ${money(line.total)}`).join('\n')
    : `${order.productName || '—'} × ${order.quantity ?? 0}`;
  const units = lines
    ? lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0)
    : Number(order.quantity || 0);

  const fields = [
    { name: 'الزبون', value: String(order.username || '—'), inline: true },
    { name: 'عدد المنتجات', value: String(lines ? lines.length : 1), inline: true },
    { name: 'مجموع القطع', value: String(units), inline: true },
    { name: 'الإجمالي', value: money(order.total), inline: true },
    { name: 'الحالة', value: String(order.status || 'قيد الانتظار'), inline: true },
  ];
  if (order.note) fields.push({ name: 'ملاحظة', value: String(order.note).slice(0, 300), inline: false });

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'CORTEZ SHOP',
      embeds: [{
        title: '🛒 طلب جديد',
        description: summary.slice(0, 1000),
        color: 0xf107a5,
        fields,
        footer: { text: 'CORTEZ CRIME SYNDICATE • LOS SANTOS' },
        timestamp: order.createdAt || new Date().toISOString(),
      }],
    }),
  });

  if (!response.ok) {
    throw new Error(`Webhook Discord: ${response.status}`);
  }
  return true;
}
