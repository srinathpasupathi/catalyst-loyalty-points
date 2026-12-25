'use strict';
// The rules of the ledger, without any database. Every balance in this app is worked out
// here, by going through the entries of one customer from the first to the last.
//
// Each earning is a "lot" with its own expiry date. Spending takes from the lot that
// expires first, and from the oldest one if the dates are the same.
const { AppError } = require('./errors');

const NEVER = 0;
const refuse = (code, message, details) => { throw new AppError(409, code, message, details); };
const soonestFirst = (a, b) => (a.expires || Infinity) - (b.expires || Infinity) || a.no - b.no;

const newState = () => ({ last: 0, at: 0, balance: 0, lots: [], entries: new Map() });

// Takes away what has expired by the time `at`, and says how much that was.
function expire(state, at) {
  let gone = 0;
  for (const lot of state.lots) {
    if (lot.expires === NEVER || lot.expires > at || !lot.left) continue;
    gone += lot.left;
    lot.expired += lot.left;
    lot.left = 0;
  }
  state.balance -= gone;
  return gone;
}

function take(state, points, lots) {
  const taken = [];
  let open = points;
  for (const lot of lots) {
    const part = Math.min(lot.left, open);
    if (!part) continue;
    lot.left -= part;
    open -= part;
    taken.push({ lot, part });
  }
  if (open) throw new Error('More points taken than there are'); // Checked before, so this is a bug.
  state.balance -= points;
  return taken;
}

function undo(state, { target, at }) {
  const old = state.entries.get(target);
  if (!old || !['earned', 'redeemed'].includes(old.kind)) refuse('cannot_undo', 'Only an earning or a redemption can be undone');
  if (old.undone) refuse('already_undone', 'This entry was undone before');
  if (old.kind === 'redeemed') {
    // Back to where they came from, with the old expiry date.
    for (const { lot, part } of old.taken) lot.left += part;
    state.balance += old.points;
    old.undone = true;
    return old.points;
  }
  // What has expired is gone already, so only the rest is taken back.
  const owed = old.points - old.lot.expired;
  if (state.balance < owed) refuse('already_spent', 'These points are already spent', { balance: state.balance, needed: owed });
  take(state, owed, [old.lot, ...state.lots.filter((lot) => lot !== old.lot).sort(soonestFirst)]);
  old.undone = true;
  return -owed;
}

// Adds one entry to the state. Returns what it changes, or throws if the rules refuse it.
function apply(state, { no, kind, points, expires, target, at }) {
  let expired = expire(state, at);
  let delta = 0;
  const entry = { kind, points, undone: false };
  if (kind === 'earned') {
    entry.lot = { no, left: points, expired: 0, expires };
    state.lots.push(entry.lot);
    state.balance += points;
    delta = points;
  } else if (kind === 'redeemed') {
    if (state.balance < points) refuse('not_enough', 'Not enough points', { balance: state.balance });
    entry.taken = take(state, points, [...state.lots].sort(soonestFirst));
    delta = -points;
  } else if (kind === 'undone') {
    delta = undo(state, { target, at });
  } else if (kind !== 'opened' || no !== 1) {
    refuse('impossible', 'This entry cannot be here');
  }
  expired += expire(state, at); // Points that an undo brings back can be past their date.
  state.entries.set(no, entry);
  state.last = no;
  state.at = at;
  return { delta, expired, balance: state.balance };
}

// Counts everything again and compares it with what each row says. `problem` is the
// first difference. All rows after it depend on it, so there is no point in listing them.
function recount(rows) {
  const state = newState();
  for (const row of rows) {
    const no = state.last + 1;
    const wrong = (reason, more) => ({ state, problem: { entry: no, reason, ...more } });
    if (row.no !== no) return wrong('an entry is missing');
    if (row.entryKey !== entryKey(row.customer, no) || row.opKey !== opKey(row)) return wrong('the keys do not match the entry');
    if (row.at < state.at) return wrong('the time is earlier than in the entry before');
    if (![row.points, row.delta, row.expired, row.balance, row.expires].every(Number.isSafeInteger) || row.points < 0) return wrong('a number is not a whole number');
    let counted;
    try {
      counted = apply(state, row);
    } catch (err) {
      if (!(err instanceof AppError)) throw err;
      return wrong(`the rules do not allow it: ${err.code}`);
    }
    for (const name of ['delta', 'expired', 'balance']) {
      if (counted[name] !== row[name]) return wrong(`${name} differs`, { stored: row[name], recounted: counted[name] });
    }
  }
  return { state, problem: null };
}

// The balance at a moment after the last entry, and what expires next.
function balanceAt(state, now) {
  const at = Math.max(now, state.at);
  expire(state, at);
  const [first] = state.lots.filter((lot) => lot.left && lot.expires !== NEVER).sort(soonestFirst);
  const points = first && state.lots.reduce((sum, lot) => sum + (lot.expires === first.expires ? lot.left : 0), 0);
  return { balance: state.balance, nextExpiry: first ? { points, at: new Date(first.expires).toISOString() } : null };
}

// The two unique columns. One entry per number, and one entry per thing that happened.
const entryKey = (customer, no) => `${customer}.${no}`;
function opKey({ kind, customer, order, target }) {
  if (kind === 'opened') return `opened:${customer}`;
  if (kind === 'undone') return `undone:${customer}.${target}`;
  return `${kind}:${order}`;
}

module.exports = { newState, apply, recount, balanceAt, entryKey, opKey, NEVER };
