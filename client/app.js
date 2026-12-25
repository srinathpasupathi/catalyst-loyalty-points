const API = '/server/loyalty_points';
const $ = (id) => document.getElementById(id);
let key = ''; // Only in memory: closing or reloading the page forgets it.
let label = 'points';
let current = '';
const number = (n) => n.toLocaleString();
const day = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function notice(message, isBad = false) {
  $('notice').textContent = message;
  $('notice').classList.toggle('bad', isBad);
}

async function call(path, body) {
  let response;
  for (let attempt = 1; ; attempt++) {
    try {
      response = await fetch(API + path, {
        method: body ? 'POST' : 'GET',
        headers: { 'x-shop-key': key, ...(body && { 'Content-Type': 'application/json' }) },
        body: body && JSON.stringify(body),
      });
    } catch {
      throw new Error('No connection. Press the same button again: an order counts only once.');
    }
    // Catalyst answers 429 before the function runs, so nothing has happened yet.
    if (response.status !== 429 || attempt === 5) break;
    await new Promise((resolve) => { setTimeout(resolve, attempt * (300 + Math.random() * 500)); });
  }
  if (response.ok && response.headers.get('content-type')?.startsWith('text/csv')) {
    const file = await response.blob();
    // Even a period without entries has the line with the column names.
    if (!file.size) throw new Error('The file arrived empty. Try again, or choose a shorter period.');
    return file;
  }
  const data = await response.json().catch(() => null);
  if (!data || !response.ok) throw Object.assign(new Error(data?.message || 'No clear answer. Press the same button again: an order counts only once.'), { data });
  return data;
}

// Runs one thing at a time, so that a second click cannot start it again.
const attempt = (work) => async (event) => {
  event?.preventDefault();
  if (document.body.ariaBusy === 'true') return;
  document.body.ariaBusy = 'true';
  notice('');
  try {
    await work(event);
  } catch (err) {
    const { balance } = err.data || {};
    notice(`${err.message.replace(/\.$/, '')}.${Number.isInteger(balance) ? ` Balance: ${number(balance)}.` : ''}`, true);
  } finally {
    document.body.ariaBusy = 'false';
  }
};

async function show(customer) {
  $('customer').hidden = true;
  const data = await call('/staff/history', { customer });
  current = data.customer;
  $('customer-title').textContent = data.customer;
  $('balance-number').textContent = data.balance === null ? 'Unknown' : number(data.balance);
  $('balance-label').textContent = data.balance === null ? '' : label;
  const next = data.nextExpiry;
  $('expiry').textContent = next ? `${number(next.points)} expire on ${day(next.at)}` : '';
  $('problem').hidden = !data.problem;
  $('problem').textContent = data.problem ? `The entries do not add up. ${describe(data.problem)} Nothing can be added until this is repaired.` : '';
  $('change').hidden = Boolean(data.problem);
  $('shown').textContent = data.total > data.entries.length ? `The newest ${data.entries.length} of ${number(data.total)}. The CSV has all of them.` : '';
  $('entries').replaceChildren(...data.entries.map((entry) => showEntry(entry, data.problem)));
  $('customer').hidden = false;
}

const describe = ({ entry, reason, stored, recounted }) => `Entry ${entry}: ${reason}${stored === undefined ? '' : `, ${number(stored)} is stored, the recount gives ${number(recounted)}`}.`;

function showEntry(entry, problem) {
  const row = document.createElement('li');
  const text = document.createElement('div');
  const title = document.createElement('strong');
  title.textContent = entry.kind === 'opened' ? 'Opened' : `${entry.change > 0 ? '+' : ''}${number(entry.change)}`;
  const what = {
    opened: '', earned: `added, order ${entry.order}`, redeemed: `redeemed, order ${entry.order}`, undone: `entry ${entry.undoes} undone`,
  }[entry.kind];
  const parts = [
    `No. ${entry.entry}, ${day(entry.at)}`,
    entry.expired ? `${number(entry.expired)} had expired` : '',
    `balance ${number(entry.balanceAfter)}`,
    entry.expires ? `valid until ${day(entry.expires)}` : '',
  ].filter(Boolean).join(', ');
  text.append(title, ` ${what}${entry.undone ? ' (undone)' : ''}`, document.createElement('br'), parts);
  if (entry.note) text.append(document.createElement('br'), entry.note);
  row.append(text);
  if (['earned', 'redeemed'].includes(entry.kind) && !entry.undone && !problem) {
    const button = Object.assign(document.createElement('button'), { type: 'button', className: 'plain', textContent: 'Undo' });
    button.setAttribute('aria-label', `Undo entry ${entry.entry}`);
    button.onclick = attempt(async () => {
      if (!confirm(`Undo entry ${entry.entry}, ${entry.change} ${label}? This adds a new entry and cannot be undone itself.`)) return;
      await call('/undo', { customer: current, entry: entry.entry });
      await show(current);
      notice(`Entry ${entry.entry} is undone.`);
    });
    row.append(button);
  }
  return row;
}

$('login').onsubmit = attempt(async () => {
  key = $('login').elements.key.value.trim();
  const settings = await call('/settings');
  if (settings.role !== 'staff') throw new Error('This is the key of a till. This page needs the staff key.');
  label = settings.label;
  $('points-label').textContent = `Amount in ${label}`;
  $('login').hidden = true;
  $('desk').hidden = false;
  $('find').elements.customer.focus();
});
$('find').onsubmit = attempt(() => show($('find').elements.customer.value));
$('create').onclick = attempt(async () => {
  if (!$('find').reportValidity()) return;
  const { created, entry } = await call('/customers', { customer: $('find').elements.customer.value });
  await show(entry.customer);
  notice(created ? 'The customer is added.' : 'This customer exists already.');
});
// The Enter key would press the first button, so it must not add or redeem anything.
$('change').onsubmit = attempt(() => notice('Press Add or Redeem.'));
const change = (what) => attempt(async () => {
  if (!$('change').reportValidity()) return;
  const { order, points, note } = $('change').elements;
  const done = await call(`/${what}`, { customer: current, order: order.value, points: Number(points.value), note: note.value });
  $('change').reset();
  await show(current);
  notice(done.created ? `Saved. The balance is ${number(done.balance)} ${label}.` : 'This order was saved before. It counts only once.');
});
$('add').onclick = change('earn');
$('redeem').onclick = change('redeem');
$('check').onclick = attempt(async () => {
  $('check-answer').textContent = 'Counting...';
  try {
    const { ok, customers, entries, differences } = await call('/staff/check', {});
    const list = document.createElement('ul');
    list.append(...differences.map((d) => Object.assign(document.createElement('li'), { textContent: `${d.customer}: ${describe(d)}` })));
    $('check-answer').replaceChildren(ok ? `All ${number(entries)} entries of ${number(customers)} customers add up.` : `${differences.length} of ${number(customers)} customers do not add up.`, list);
  } catch (err) {
    $('check-answer').textContent = '';
    throw err;
  }
});
$('export').onsubmit = attempt(async () => {
  const { from, to } = Object.fromEntries(new FormData($('export')));
  const link = document.createElement('a');
  link.href = URL.createObjectURL(await call('/staff/csv', { from, to }));
  link.download = `ledger-${from}-${to}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
});
const today = new Date().toISOString().slice(0, 10);
$('export').elements.from.defaultValue = `${today.slice(0, 8)}01`;
$('export').elements.to.defaultValue = today;
