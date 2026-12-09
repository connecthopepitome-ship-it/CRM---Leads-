/**
 * One-off read-only script: lists payment receipts with a future date (> today) without modifying data.
 * Usage:
 *   node apps/api/scripts/list-future-receipts.mjs [baseUrl] [username] [password]
 */
const baseUrl = process.argv[2] || 'https://crm---leads.connect-hopepitome.workers.dev';
const username = process.argv[3] || 'admin';
const password = process.argv[4] || process.env.ADMIN_PASSWORD || 'SalesSphere#2026!';
const today = new Date().toISOString().slice(0, 10);

const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'SaleSphere' },
  body: JSON.stringify({ username, password }),
});
if (!loginRes.ok) {
  console.error('Login failed:', loginRes.status, await loginRes.text());
  process.exit(1);
}
const { accessToken } = await loginRes.json();

const payRes = await fetch(`${baseUrl}/api/v1/payments`, {
  headers: { Authorization: `Bearer ${accessToken}`, 'X-Requested-With': 'SaleSphere' },
});
if (!payRes.ok) {
  console.error('Failed to fetch payments:', payRes.status, await payRes.text());
  process.exit(1);
}
const { items = [] } = await payRes.json();
const future = items.filter((p) => String(p.date || '') > today);

console.log(`Today (UTC): ${today}`);
console.log(`Total receipts checked: ${items.length}`);
console.log(`Receipts with future date (> ${today}): ${future.length}`);
for (const p of future) {
  console.log(`- ${p.receiptNo} | id=${p.id} | date=${p.date} | status=${p.status} | amount=${p.amount} | customer=${p.customerName}`);
}
