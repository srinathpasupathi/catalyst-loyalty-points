'use strict';
// STAFF_KEY=... npm run race -- https://YOUR_APP_DOMAIN/server/loyalty_points
// Makes test customers on your deployment and tries to break the ledger:
// 1. 20 redemptions of 30 points at the same moment, with 100 points. 3 may go through.
// 2. One order is redeemed 10 times at the same moment. It may count once.
// 3. An earning is undone while its points are spent. One of the two may happen.
// 4. At the end, all entries of these customers are counted again.
// The test customers and their entries stay in your table.
const crypto = require('node:crypto');

const base = (process.argv[2] || '').replace(/\/+$/, '');
const key = process.env.STAFF_KEY || '';
const run = `race-${crypto.randomBytes(5).toString('hex')}`;
let orders = 0;
const newOrder = () => `${run}-${++orders}`;

async function call(path, body) {
  const response = await fetch(base + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-shop-key': key }, body: JSON.stringify(body),
  });
  return { status: response.status, body: await response.json().catch(() => ({})) };
}
// 429 comes from Catalyst before the function runs, 503 from the function when it is busy.
const isBusy = (answer) => answer.status === 429 || answer.status === 503;
async function patiently(path, body) {
  for (let attempt = 1; ; attempt++) {
    const answer = await call(path, body);
    if (!isBusy(answer) || attempt === 8) return answer;
    await new Promise((resolve) => { setTimeout(resolve, attempt * 400 * (1 + Math.random())); });
  }
}
async function customerWith(name, points) {
  const customer = `${run}-${name}`;
  const opened = await patiently('/customers', { customer });
  const order = newOrder();
  const earned = await patiently('/earn', { customer, order, points });
  if (opened.status !== 201 || earned.status !== 201) throw new Error(`Could not prepare ${customer}: ${opened.status} ${earned.status} ${earned.body.error || ''}`);
  return { customer, entry: earned.body.entry.entry };
}
const balance = async (customer) => (await patiently('/balance', { customer })).body.balance;
const times = (count, work) => Promise.all(Array.from({ length: count }, (_, i) => work(i)));

async function main() {
  if (!/^https?:\/\//.test(base) || !key) throw new Error('Usage: STAFF_KEY=... npm run race -- https://YOUR_APP_DOMAIN/server/loyalty_points');
  const customers = [];

  const { customer: a } = await customerWith('a', 100);
  customers.push(a);
  const requests = Array.from({ length: 20 }, () => ({ customer: a, order: newOrder(), points: 30 }));
  const first = await Promise.all(requests.map((body) => call('/redeem', body)));
  const busy = first.filter(isBusy).length;
  // Whoever got no clear answer sends the same request again, as a till should.
  const final = await Promise.all(first.map((answer, i) => (isBusy(answer) || answer.status >= 500 ? patiently('/redeem', requests[i]) : answer)));
  const spent = final.filter((r) => r.status === 201 || r.status === 200).length;
  const left = await balance(a);
  console.log(`20 redemptions of 30 with 100 points: ${20 - busy} answered at once, ${busy} busy and sent again, ${spent} went through, ${left} points left`);

  const { customer: b } = await customerWith('b', 100);
  customers.push(b);
  const same = { customer: b, order: newOrder(), points: 10 };
  const repeats = await times(10, () => call('/redeem', same));
  await patiently('/redeem', same);
  const answered = repeats.filter((r) => r.status < 300).length;
  const leftB = await balance(b);
  console.log(`one order of 10 points sent 10 times at once: ${answered} clear answers, ${100 - leftB} points taken`);

  let both = 0;
  let clear = 0;
  for (let round = 0; round < 6; round++) {
    const { customer, entry } = await customerWith(`c${round}`, 50);
    customers.push(customer);
    const pair = await Promise.all([call('/undo', { customer, entry }), call('/redeem', { customer, order: newOrder(), points: 50 })]);
    const statuses = pair.map((r) => r.status).sort().join();
    if (statuses === '201,201') both += 1;
    if (statuses === '201,409') clear += 1;
  }
  console.log(`undo against redeem, 6 times: ${clear} clear, ${both} both happened`);

  const checks = [];
  for (const customer of customers) checks.push((await patiently('/staff/check', { customer })).body);
  const differences = checks.flatMap((c) => c.differences || []);
  const checked = checks.filter((c) => c.ok).length;
  console.log(`counted again: ${checked} of ${customers.length} customers add up`);

  const broken = spent > 3 || left < 0 || leftB < 90 || both > 0 || differences.length > 0;
  // Only requests that reached the function took part in the race.
  const proven = spent === 3 && left === 10 && 20 - busy >= 2 && leftB === 90 && answered >= 2 && clear >= 1 && checked === customers.length;
  console.log(broken ? 'PROBLEM: the ledger was broken' : proven ? 'OK: every rule held' : 'NOT PROVEN: too few clear answers, run it again');
  console.log(`The test customers start with ${run}. Delete all of their rows together when you no longer need them.`);
  process.exitCode = proven && !broken ? 0 : 1;
}

main().catch((err) => { console.error(err.message); process.exitCode = 1; });
