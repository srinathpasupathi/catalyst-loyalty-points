'use strict';
// How a new entry gets into the ledger.
//
// Every entry of a customer has the next number: 1, 2, 3. The number is in a unique
// column, so of two requests that read the same last entry only one can add the next.
// The other one reads again and decides again, with the new entry in view. That is why
// a balance cannot go below zero. A second unique column holds the order, so an order
// cannot count twice.
const crypto = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { AppError, isDuplicate } = require('./errors');
const { apply, recount, balanceAt, entryKey, opKey, NEVER } = require('./replay');
const input = require('./input');
const { toCsv } = require('./csv');

// Limits of this app, not of Catalyst.
const GIVE_UP_MS = 15_000;
const MAX_TRIES = 60;
const MAX_ENTRIES = 5_000; // of one customer: all of them are read for each change
const MAX_SCAN = 20_000; // rows in one CSV file or one check
const MAX_SCANS = 4; // checks and CSV files at the same time in one process
const SHOWN = 100;
const DAY = 86_400_000;

let scans = 0;
// A big file and a till can share one process and its memory, so only a few run at once.
async function fewAtOnce(work) {
  if (scans >= MAX_SCANS) throw new AppError(503, 'busy', 'Other checks or CSV files are running. Try again in a moment.');
  scans += 1;
  try {
    return await work();
  } finally {
    scans -= 1;
  }
}

function createLedger({ store, settings, now = Date.now }) {
  // Reads the entries that are not in `rows` yet and counts from the first one.
  async function load(customer, rows) {
    rows.push(...await store.entriesAfter(customer, rows.length ? rows.at(-1).no : 0));
    const { state, problem } = recount(rows);
    if (problem) {
      throw new AppError(409, 'ledger_mismatch', 'The entries of this customer do not add up. Nothing was changed. Run the check on the staff page.', { entry: problem.entry });
    }
    return state;
  }

  async function add(wanted) {
    await store.assertUniqueColumns();
    const token = crypto.randomUUID();
    const op = opKey(wanted);
    const rows = [];
    const started = Date.now();
    for (let attempt = 1; attempt <= MAX_TRIES && Date.now() - started < GIVE_UP_MS; attempt++) {
      const state = await load(wanted.customer, rows);
      // First of all: did this happen before? Otherwise a repeated redemption could be
      // told "not enough points" although it went through.
      const before = rows.find((row) => row.opKey === op);
      if (before) return answer(before, before.token === token, rows, wanted);
      if (!rows.length && wanted.kind !== 'opened') throw new AppError(404, 'no_customer', 'No customer with this ID');
      if (rows.length >= MAX_ENTRIES) throw new AppError(409, 'ledger_full', `This customer has ${MAX_ENTRIES} entries, the most that this app allows`);

      // Clocks of two servers can differ a little. Time in the ledger never goes back.
      const at = Math.max(now(), state.at);
      const entry = { note: '', order: '', target: 0, points: 0, ...wanted, no: state.last + 1, at, expires: expiryOf(wanted, at) };
      const { delta, expired, balance } = apply(state, entry);
      const row = { ...entry, entryKey: entryKey(entry.customer, entry.no), opKey: op, token, delta, expired, balance };
      try {
        await store.insertEntry(row);
        return answer(row, true, [...rows, row], wanted);
      } catch (err) {
        if (!isDuplicate(err)) throw err;
      }
      // Either the order or the number is taken. The order may belong to somebody else,
      // or this very request got in and the SDK sent it again after a broken connection.
      const taken = await store.findByOp(op);
      if (taken && taken.customer !== wanted.customer) return answer(taken, false, [], wanted);
      if (!taken) await sleep(Math.random() * 20 * Math.min(attempt, 10));
    }
    throw new AppError(503, 'busy', 'Too many changes for this customer at once. Send the same request again.');
  }

  function expiryOf(wanted, at) {
    if (wanted.kind !== 'earned') return NEVER;
    if (wanted.expires === undefined) return settings.validDays ? at + settings.validDays * DAY : NEVER;
    if (wanted.expires !== NEVER && wanted.expires <= at) throw new AppError(400, 'invalid_expires', 'expires must be in the future');
    return wanted.expires;
  }

  // A repeat of the same request gets the entry from the first time. Anything else with
  // the same order is refused.
  function answer(row, created, rows, wanted) {
    if (!created) {
      const same = row.customer === wanted.customer && row.points === (wanted.points || 0) && (wanted.expires === undefined || row.expires === wanted.expires);
      // The other customer is not named here.
      if (!same) throw new AppError(409, 'order_used', `This order was already ${row.kind}, for another customer, number of points or expiry date`);
      if (rows.some((r) => r.kind === 'undone' && r.target === row.no)) {
        throw new AppError(409, 'already_undone', 'This order was counted and then undone. Use a new order ID.', { entry: row.no });
      }
    }
    // Counted again up to now, so a repeat shows the balance of today.
    return { created, entry: show(row), ...balanceAt(recount(rows).state, now()) };
  }

  async function scan(from, to) {
    const rows = await store.scan(from, to, MAX_SCAN + 1);
    if (rows.length <= MAX_SCAN) return rows;
    throw new AppError(413, 'too_many_rows', `More than ${MAX_SCAN} entries, the most that this app reads at once. Choose a shorter period or one customer.`);
  }

  return {
    open: (body) => add({ kind: 'opened', customer: input.customer(body) }),
    earn: (body) => add({ kind: 'earned', customer: input.customer(body), order: input.order(body), points: input.points(body), note: input.note(body), expires: input.expires(body) }),
    redeem: (body) => add({ kind: 'redeemed', customer: input.customer(body), order: input.order(body), points: input.points(body), note: input.note(body) }),
    undo: (body) => add({ kind: 'undone', customer: input.customer(body), target: input.entry(body), note: input.note(body) }),

    async balance(body) {
      const customer = input.customer(body);
      const state = await load(customer, []);
      if (!state.last) throw new AppError(404, 'no_customer', 'No customer with this ID');
      return { customer, ...balanceAt(state, now()) };
    },

    // Also works when the entries do not add up, so that staff can see why.
    async history(body) {
      const customer = input.customer(body);
      const rows = await store.entriesAfter(customer, 0);
      if (!rows.length) throw new AppError(404, 'no_customer', 'No customer with this ID');
      const { state, problem } = recount(rows);
      const undone = new Set(rows.filter((r) => r.kind === 'undone').map((r) => r.target));
      const entries = rows.slice(-SHOWN).reverse().map((row) => ({ ...show(row), undone: undone.has(row.no) }));
      return { customer, ...(problem ? { balance: null, nextExpiry: null } : balanceAt(state, now())), problem, total: rows.length, entries };
    },

    check: (body) => fewAtOnce(async () => {
      const one = body.customer === undefined ? null : input.customer(body);
      const rows = one ? await store.entriesAfter(one, 0) : await scan();
      const customers = new Map();
      for (const row of rows) {
        if (!customers.has(row.customer)) customers.set(row.customer, []);
        customers.get(row.customer).push(row);
      }
      const differences = [];
      for (const [customer, own] of customers) {
        if (!recount(own.sort((a, b) => a.no - b.no)).problem) continue;
        // An entry that was added during the scan can be missing from it. Look again.
        const { problem } = recount(await store.entriesAfter(customer, 0));
        if (problem) differences.push({ customer, ...problem });
      }
      return { ok: !differences.length, customers: customers.size, entries: rows.length, differences };
    }),

    csv: (body) => fewAtOnce(async () => {
      const { from, to } = input.period(body);
      const rows = await scan(from, to);
      rows.sort((a, b) => a.at - b.at || (a.customer < b.customer ? -1 : a.customer > b.customer ? 1 : a.no - b.no));
      return toCsv(rows.map(show));
    }),
  };
}

const show = (row) => ({
  customer: row.customer, entry: row.no, kind: row.kind, points: row.points, change: row.delta, expired: row.expired, balanceAfter: row.balance,
  order: row.order || null, undoes: row.target || null, note: row.note || null,
  at: new Date(row.at).toISOString(), expires: row.expires ? new Date(row.expires).toISOString() : null,
});

module.exports = { createLedger };
