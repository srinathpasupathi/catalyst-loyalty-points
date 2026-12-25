'use strict';
const fs = require('node:fs/promises');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { startApp, isInsert, hold, TILL_KEY, STAFF_KEY, START, DAY, TABLES } = require('./helpers');
const { newState, apply } = require('../functions/loyalty_points/lib/replay');
const { createHandler } = require('../functions/loyalty_points/lib/app');

const times = (count, work) => Promise.all(Array.from({ length: count }, (_, i) => work(i)));
const count = (answers, status) => answers.filter((a) => a.status === status).length;
const errors = (answers) => [...new Set(answers.filter((a) => a.status >= 400).map((a) => a.body.error))];

async function withPoints(t, points, options) {
  const app = await startApp(t, options);
  assert.equal((await app.open('ana')).status, 201);
  if (points) assert.equal((await app.earn('ana', 'first', points)).status, 201);
  return app;
}
const addsUp = async (app) => assert.deepEqual((await app.check()).differences, []);

test('earn, redeem, look at the balance', async (t) => {
  const app = await withPoints(t, 120);
  const { status, body } = await app.redeem('ANA ', 'Order-2', 50, { note: ' Free coffee ' });
  assert.equal(status, 201);
  assert.deepEqual(body, {
    created: true,
    entry: { customer: 'ana', entry: 3, kind: 'redeemed', points: 50, change: -50, expired: 0, balanceAfter: 70, order: 'order-2', undoes: null, note: 'Free coffee', at: '2027-01-01T09:00:00.000Z', expires: null },
    balance: 70,
    nextExpiry: { points: 70, at: '2028-01-01T09:00:00.000Z' },
  });
  const over = await app.redeem('ana', 'o3', 71);
  assert.deepEqual([over.status, over.body.error, over.body.balance], [409, 'not_enough', 70]);
  assert.equal((await app.redeem('ana', 'o3', 70)).body.balance, 0, 'a refused order can be sent again');
  await addsUp(app);
});

test('race: 20 redemptions at once never take more than there is', async (t) => {
  for (let round = 0; round < 3; round++) {
    const app = await withPoints(t, 100);
    app.fake.intercept = hold(isInsert, 20);
    const answers = await times(20, (i) => app.redeem('ana', `o${i}`, 30));
    assert.deepEqual([count(answers, 201), count(answers, 409)], [3, 17]);
    assert.deepEqual(errors(answers), ['not_enough']);
    assert.equal(await app.balance('ana'), 10);
    assert.deepEqual(app.rows.map((r) => Number(r.entry_no)).sort((a, b) => a - b), [1, 2, 3, 4, 5], 'no number is shared or left out');
    assert.ok(app.rows.every((r) => Number(r.balance_after) >= 0));
    await addsUp(app);
  }
});

test('race: 20 customers at once do not get in the way of each other', async (t) => {
  const app = await startApp(t);
  await times(20, async (i) => {
    await app.open(`card-${i}`);
    await app.earn(`card-${i}`, `e${i}`, 10);
    assert.equal((await app.redeem(`card-${i}`, `r${i}`, 10)).status, 201);
  });
  assert.equal((await app.check()).entries, 60);
  await addsUp(app);
});

test('race: the same order at once counts one time, for earning and for redeeming', async (t) => {
  const app = await withPoints(t, 100);
  app.fake.intercept = hold(isInsert, 12);
  const earned = await times(12, () => app.earn('ana', 'o2', 40));
  assert.deepEqual([count(earned, 201), count(earned, 200)], [1, 11]);
  assert.equal(new Set(earned.map((a) => a.body.entry.entry)).size, 1, 'everybody hears about the same entry');
  app.fake.intercept = hold(isInsert, 12);
  const redeemed = await times(12, () => app.redeem('ana', 'o2', 140));
  assert.deepEqual([count(redeemed, 201), count(redeemed, 200)], [1, 11], 'nobody is told "not enough" for an order that went through');
  assert.equal(await app.balance('ana'), 0);
  await addsUp(app);
});

test('race: one order for two customers counts for one of them', async (t) => {
  const app = await withPoints(t, 0);
  await app.open('ben');
  app.fake.intercept = hold(isInsert, 2);
  const answers = await Promise.all([app.earn('ana', 'o1', 10), app.earn('ben', 'O1', 10)]);
  assert.deepEqual([count(answers, 201), errors(answers)], [1, ['order_used']]);
  assert.equal((await app.balance('ana')) + (await app.balance('ben')), 10);
  await addsUp(app);
});

test('the same order with other points, another customer or in capitals', async (t) => {
  const app = await withPoints(t, 10);
  await app.open('ben');
  assert.equal((await app.earn('ana', 'FIRST', 10)).status, 200);
  assert.equal((await app.earn('ana', 'first', 11)).body.error, 'order_used');
  const other = await app.earn('ben', 'first', 10);
  assert.equal(other.body.error, 'order_used');
  assert.ok(!JSON.stringify(other.body).includes('ana'), 'the other customer is not named');
  assert.equal(await app.balance('ana'), 10);
});

test('a repeat shows the balance of now, not the one from then', async (t) => {
  const app = await withPoints(t, 100);
  await app.redeem('ana', 'o1', 60);
  const { status, body } = await app.earn('ana', 'first', 100);
  assert.deepEqual([status, body.created, body.entry.balanceAfter, body.balance], [200, false, 100, 40]);
});

test('undo is a new entry, happens once, and gives the points back', async (t) => {
  const app = await withPoints(t, 100);
  await app.redeem('ana', 'o1', 60);
  const before = structuredClone(app.rows);
  const answers = await times(8, () => app.undo('ana', 3));
  assert.deepEqual([count(answers, 201), count(answers, 200)], [1, 7]);
  assert.deepEqual(app.rows.slice(0, 3), before, 'no old row was changed');
  assert.equal(app.rows.length, 4);
  assert.equal(await app.balance('ana'), 100);
  const again = await app.redeem('ana', 'o1', 60);
  assert.deepEqual([again.status, again.body.error], [409, 'already_undone'], 'a repeat is not told that the points were taken');
  for (const entry of [1, 4, 99]) assert.equal((await app.undo('ana', entry)).body.error, 'cannot_undo');
  assert.deepEqual((await app.history('ana')).entries.map((e) => e.undone), [false, true, false, false]);
  await addsUp(app);
});

test('an earning that is spent cannot be undone', async (t) => {
  const app = await withPoints(t, 100);
  await app.redeem('ana', 'o1', 30);
  const refused = await app.undo('ana', 2);
  assert.deepEqual([refused.status, refused.body.error, refused.body.balance, refused.body.needed], [409, 'already_spent', 70, 100]);
  await app.earn('ana', 'o2', 50);
  const done = await app.undo('ana', 2);
  assert.deepEqual([done.status, done.body.balance], [201, 20], 'the rest comes from other points');
  await addsUp(app);
});

test('race: undo an earning while its points are spent', async (t) => {
  for (let round = 0; round < 6; round++) {
    const app = await withPoints(t, 50);
    app.fake.intercept = hold(isInsert, 2);
    const answers = await Promise.all([app.undo('ana', 2), app.redeem('ana', 'o1', 50)]);
    assert.deepEqual([count(answers, 201), count(answers, 409)], [1, 1]);
    assert.equal(await app.balance('ana'), 0);
    await addsUp(app);
  }
});

test('points expire, and the oldest are used first', async (t) => {
  const app = await withPoints(t, 100); // valid until day 365
  app.clock = START + 100 * DAY;
  await app.earn('ana', 'o2', 50); // valid until day 465
  await app.redeem('ana', 'o3', 80); // 20 of the old ones are left
  app.clock = START + 365 * DAY - 1;
  assert.equal(await app.balance('ana'), 70);
  app.clock += 1;
  assert.equal(await app.balance('ana'), 50, 'only the 20 old ones are gone');
  assert.equal(app.rows.length, 4, 'reading does not write');
  const over = await app.redeem('ana', 'o4', 51);
  assert.deepEqual([over.body.error, over.body.balance], ['not_enough', 50]);
  const { body } = await app.redeem('ana', 'o4', 10);
  assert.deepEqual([body.entry.expired, body.entry.balanceAfter], [20, 40], 'the next entry says what had expired');
  app.clock = START + 465 * DAY;
  assert.equal(await app.balance('ana'), 0);
  await addsUp(app);
});

test('own expiry dates: the first to expire is used first, null never expires', async (t) => {
  const app = await withPoints(t, 0);
  await app.earn('ana', 'gift', 10, { expires: null });
  await app.earn('ana', 'long', 10);
  await app.earn('ana', 'short', 10, { expires: '2027-02-01T00:00:00Z' });
  assert.deepEqual((await app.history('ana')).nextExpiry, { points: 10, at: '2027-02-01T00:00:00.000Z' });
  await app.redeem('ana', 'o1', 15);
  app.clock = START + 3000 * DAY;
  assert.equal(await app.balance('ana'), 10);
  assert.equal((await app.earn('ana', 'late', 1, { expires: '2027-02-01T00:00:00Z' })).body.error, 'invalid_expires');
  assert.equal((await app.earn('ana', 'gift', 10, { expires: null })).status, 200);
  assert.equal((await app.earn('ana', 'gift', 10, { expires: '2099-01-01T00:00:00Z' })).body.error, 'order_used');
  await addsUp(app);
});

test('undo and expiry together', async (t) => {
  const app = await withPoints(t, 100);
  await app.redeem('ana', 'o1', 60);
  app.clock = START + 366 * DAY;
  const back = await app.undo('ana', 3);
  assert.deepEqual([back.body.entry.change, back.body.entry.expired, back.body.balance], [60, 100, 0], 'points past their date do not come back to life');
  const gone = await app.undo('ana', 2);
  assert.deepEqual([gone.status, gone.body.entry.change, gone.body.balance], [201, 0, 0], 'expired points are not taken twice');
  await addsUp(app);
});

test('validDays null means that nothing expires', async (t) => {
  const app = await withPoints(t, 5000, { settings: { label: 'cents', validDays: null } });
  app.clock = START + 9000 * DAY;
  assert.equal(await app.balance('ana'), 5000);
  assert.equal((await app.call('GET', '/settings')).body.label, 'cents');
});

test('a clock that is behind cannot turn back time', async (t) => {
  const app = await withPoints(t, 10);
  app.clock = START - 60_000;
  assert.equal((await app.redeem('ana', 'o1', 4)).status, 201);
  assert.equal(await app.balance('ana'), 6);
  await addsUp(app);
});

test('random days, compared with a separate count', async (t) => {
  const app = await withPoints(t, 0);
  let seed = 7;
  const random = (max) => { seed = (seed * 48271) % 2147483647; return seed % max; };
  let lots = []; // One item per point: the simplest count there can be.
  const spentBy = new Map();
  let entry = 1;
  for (let i = 0; i < 120; i++) {
    app.clock += random(40) * DAY;
    lots = lots.filter((p) => p.until > app.clock);
    const points = 1 + random(30);
    const what = random(5);
    if (what < 2) {
      assert.equal((await app.earn('ana', `e${i}`, points)).status, 201);
      entry += 1;
      for (let p = 0; p < points; p++) lots.push({ until: app.clock + 365 * DAY });
    } else if (what < 4) {
      const { status } = await app.redeem('ana', `r${i}`, points);
      assert.equal(status, points <= lots.length ? 201 : 409);
      if (status === 201) spentBy.set(entry += 1, lots.splice(0, points));
    } else if (spentBy.size) {
      const target = [...spentBy.keys()][random(spentBy.size)];
      assert.equal((await app.undo('ana', target)).status, 201);
      entry += 1;
      lots = [...lots, ...spentBy.get(target)].filter((p) => p.until > app.clock).sort((a, b) => a.until - b.until);
      spentBy.delete(target);
    }
    assert.equal(await app.balance('ana'), lots.length, `step ${i}`);
  }
  assert.ok(app.rows.some((r) => Number(r.expired_points) > 0) && app.rows.some((r) => r.entry_kind === 'undone'), 'the walk covers expiry and undo');
  await addsUp(app);
});

test('the check finds changed, missing and invented entries', async (t) => {
  const cases = [
    [(rows) => { rows[1].points_count = '1000'; }, 2, 'delta differs'],
    [(rows) => { rows[2].balance_after = '95'; }, 3, 'balance differs'],
    [(rows) => { rows[2].expired_points = '5'; }, 3, 'expired differs'],
    [(rows) => { rows.splice(1, 1); }, 2, 'an entry is missing'],
    [(rows) => { rows.splice(0, 1); }, 1, 'an entry is missing'],
    [(rows) => { rows[2].order_id = 'other'; }, 3, 'the keys do not match the entry'],
    [(rows) => { rows[2].created_ms = '5'; }, 3, 'the time is earlier than in the entry before'],
    [(rows) => { Object.assign(rows[2], { points_count: '500', delta_points: '-500', balance_after: '-400' }); }, 3, 'the rules do not allow it: not_enough'],
    [(rows) => { rows[1].points_count = '10.5'; }, 2, 'a number is not a whole number'],
  ];
  for (const [damage, entry, reason] of cases) {
    const app = await withPoints(t, 100);
    await app.redeem('ana', 'o1', 10);
    await app.open('ben');
    assert.deepEqual(await app.check(), { ok: true, customers: 2, entries: 4, differences: [] });
    damage(app.rows);
    const { ok, differences: [found, ...others] } = await app.check();
    assert.deepEqual([ok, found.customer, found.entry, found.reason, others.length], [false, 'ana', entry, reason, 0]);
    // Nobody can spend from entries that do not add up.
    const refused = await app.redeem('ana', 'o2', 1);
    assert.deepEqual([refused.status, refused.body.error], [409, 'ledger_mismatch']);
    const { balance, problem } = await app.history('ana');
    assert.deepEqual([balance, problem.entry], [null, entry]);
    assert.equal((await app.earn('ben', 'o3', 1)).status, 201, 'other customers go on');
  }
});

test('the check tells what is stored and what is right', async (t) => {
  const app = await withPoints(t, 100);
  app.rows[1].balance_after = '900';
  assert.deepEqual((await app.check()).differences, [{ customer: 'ana', entry: 2, reason: 'balance differs', stored: 900, recounted: 100 }]);
});

test('an entry that is added during the check is not a difference', async (t) => {
  const app = await withPoints(t, 100);
  // The scan misses entry 2, as it can when rows are added while it reads.
  const [missing] = app.rows.splice(1, 1);
  app.fake.intercept = async ({ body }) => { if (body?.query?.includes('customer_id')) app.rows.splice(1, 0, ...(app.rows.includes(missing) ? [] : [missing])); };
  app.rows.push({ ...missing, entry_key: 'ana.3', op_key: 'redeemed:o9', order_id: 'o9', entry_no: '3', entry_kind: 'redeemed', points_count: '1', delta_points: '-1', balance_after: '99', expires_ms: '0', ROWID: '99999999999999' });
  assert.equal((await app.check()).ok, true);
});

test('more than 300 entries are read page by page', async (t) => {
  const app = await withPoints(t, 0);
  for (let no = 2; no <= 650; no++) {
    app.rows.push({ ...app.rows[0], ROWID: String(1e13 + ((no * 7919) % 100003)), entry_key: `ana.${no}`, op_key: `earned:e${no}`, order_id: `e${no}`, entry_no: String(no), entry_kind: 'earned', points_count: '1', delta_points: '1', balance_after: String(no - 1), expires_ms: '0' });
  }
  assert.equal((await app.redeem('ana', 'o1', 649)).body.balance, 0);
  const history = await app.history('ana');
  assert.deepEqual([history.total, history.entries.length, history.entries[0].entry], [651, 100, 651]);
  assert.deepEqual(await app.check(), { ok: true, customers: 1, entries: 651, differences: [] });
  const { body } = await app.call('POST', '/staff/csv', { from: '2027-01-01', to: '2027-01-01' });
  assert.equal(body.trim().split('\r\n').length, 652);
});

test('only a few checks and CSV files run at once, and a till is not held up', async (t) => {
  const app = await withPoints(t, 100);
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let waiting = 0;
  app.fake.intercept = async ({ body }) => { if (JSON.stringify(body || '').includes('ROWID >')) { waiting += 1; await gate; } };
  const running = Array.from({ length: 4 }, () => app.call('POST', '/staff/check', {}));
  while (waiting < 4) await new Promise((resolve) => { setTimeout(resolve, 5); });
  const fifth = await app.call('POST', '/staff/csv', { from: '2027-01-01', to: '2027-01-01' });
  assert.deepEqual([fifth.status, fifth.body.error, fifth.headers.get('retry-after')], [503, 'busy', '2']);
  assert.equal((await app.redeem('ana', 'o1', 10)).status, 201);
  release();
  for (const answer of await Promise.all(running)) assert.equal(answer.status, 200);
  assert.equal((await app.check()).ok, true);
});

test('the limits of this app give an error and never half a file', async (t) => {
  const app = await withPoints(t, 0);
  const [opened] = app.rows;
  const earned = (no) => ({ ...opened, ROWID: String(2e13 + no), entry_key: `ana.${no}`, op_key: `earned:e${no}`, order_id: `e${no}`, entry_no: String(no), entry_kind: 'earned', points_count: '1', delta_points: '1', balance_after: String(no - 1) });
  for (let no = 2; no <= 5000; no++) app.rows.push(earned(no));
  assert.equal((await app.redeem('ana', 'o1', 1)).body.error, 'ledger_full');
  for (let no = 5001; no <= 20_000; no++) app.rows.push(earned(no));
  const period = { from: '2027-01-01', to: '2027-01-01' };
  assert.equal((await app.call('POST', '/staff/csv', period)).body.trim().split('\r\n').length, 20_001);
  app.rows.push(earned(20_001));
  for (const [route, body] of [['/staff/csv', period], ['/staff/check', {}]]) {
    const answer = await app.call('POST', route, body);
    assert.deepEqual([answer.status, answer.body.error], [413, 'too_many_rows']);
  }
});

test('CSV: whole days, sorted, no formulas, and the changes add up', async (t) => {
  const app = await withPoints(t, 100);
  await app.redeem('ana', 'o1', 30, { note: '=1+1, "quoted"' });
  app.clock = Date.parse('2027-01-01T23:59:59.999Z');
  await app.redeem('ana', 'o2', 5);
  app.clock += 1;
  await app.redeem('ana', 'o3', 5);
  const { status, headers, body } = await app.call('POST', '/staff/csv', { from: '2027-01-01', to: '2027-01-01' });
  assert.deepEqual([status, headers.get('content-type')], [200, 'text/csv; charset=utf-8']);
  assert.equal(body, [
    '"at","customer","entry","kind","change","expired","balanceAfter","order","undoes","expires","note"',
    '"2027-01-01T09:00:00.000Z","ana",1,"opened",0,0,0,,,,',
    '"2027-01-01T09:00:00.000Z","ana",2,"earned",100,0,100,"first",,"2028-01-01T09:00:00.000Z",',
    '"2027-01-01T09:00:00.000Z","ana",3,"redeemed",-30,0,70,"o1",,,"\'=1+1, ""quoted"""',
    '"2027-01-01T23:59:59.999Z","ana",4,"redeemed",-5,0,65,"o2",,,', '',
  ].join('\r\n'));
  assert.equal((await app.call('POST', '/staff/csv', { from: '2027-01-02', to: '2027-01-02' })).body.trim().split('\r\n').length, 2);
  for (const period of [{}, { from: '2027-02-30', to: '2027-03-01' }, { from: '2027-02-02', to: '2027-02-01' }]) {
    assert.equal((await app.call('POST', '/staff/csv', period)).status, 400);
  }
});

test('whole numbers only, and other bad input is refused before anything is read', async (t) => {
  const app = await withPoints(t, 10);
  const calls = app.fake.log.length;
  for (const points of [0, -1, 1.5, 1e6 + 1, '5', null, undefined, true, 1e300, [5]]) {
    assert.equal((await app.earn('ana', 'x', points)).body.error, 'invalid_points', String(points));
    assert.equal((await app.redeem('ana', 'x', points)).body.error, 'invalid_points', String(points));
  }
  for (const customer of ['ab', 'a.b.c', "ana' OR 1=1", 'x'.repeat(41), 5, undefined, 'añb']) assert.equal((await app.earn(customer, 'x', 1)).body.error, 'invalid_customer');
  for (const order of ['', 'a b', "x'", 'x'.repeat(61), 7, 'a:b']) assert.equal((await app.earn('ana', order, 1)).body.error, 'invalid_order');
  for (const note of ['x'.repeat(201), 'a\nb', 5]) assert.equal((await app.earn('ana', 'x', 1, { note })).body.error, 'invalid_note');
  for (const expires of ['2028-01-01', '2028-02-30T00:00:00Z', 5, '', '2028-01-01T00:00:00+02:00']) assert.equal((await app.earn('ana', 'x', 1, { expires })).body.error, 'invalid_expires', String(expires));
  for (const entry of [0, 1.5, '3', undefined]) assert.equal((await app.undo('ana', entry)).body.error, 'invalid_entry');
  assert.equal(app.fake.log.length, calls);
  assert.equal((await app.earn('ana', 'x', 1, { note: 'é'.repeat(200) })).status, 201);
});

test('an unknown customer is not made by a typing mistake', async (t) => {
  const app = await withPoints(t, 10);
  for (const answer of [await app.earn('anna', 'x', 1), await app.redeem('anna', 'x', 1), await app.undo('anna', 1), await app.call('POST', '/balance', { customer: 'anna' })]) {
    assert.deepEqual([answer.status, answer.body.error], [404, 'no_customer']);
  }
  assert.equal(app.rows.length, 2);
  assert.equal((await app.open('ana')).status, 200);
  const together = await times(6, () => app.open('eve'));
  assert.deepEqual([count(together, 201), count(together, 200)], [1, 5]);
});

test('two keys: the till cannot read the books, a wrong key can do nothing', async (t) => {
  const app = await withPoints(t, 10);
  const calls = app.fake.log.length;
  const routes = ['/customers', '/earn', '/redeem', '/undo', '/balance', '/staff/history', '/staff/check', '/staff/csv', '/nothing'];
  for (const headers of [{}, { 'x-shop-key': '' }, { 'x-shop-key': `${STAFF_KEY}x` }]) {
    for (const route of routes) assert.equal((await app.call('POST', route, { customer: 'ana' }, headers)).status, 401, route);
    assert.equal((await app.call('GET', '/settings', undefined, headers)).status, 401);
  }
  const till = { 'x-shop-key': TILL_KEY };
  for (const route of ['/staff/history', '/staff/check', '/staff/csv', '/staff']) assert.equal((await app.call('POST', route, { customer: 'ana' }, till)).status, 403);
  assert.equal(app.fake.log.length, calls, 'nothing was read');
  assert.equal((await app.call('POST', '/redeem', { customer: 'ana', order: 'o1', points: 3 }, till)).status, 201);
  assert.equal((await app.call('POST', '/undo', { customer: 'ana', entry: 3 }, till)).status, 201);
  assert.equal((await app.call('POST', '/balance', { customer: 'ana' }, till)).body.balance, 10);
  assert.equal((await app.call('GET', '/settings', undefined, till)).body.role, 'till');
});

test('missing, short or equal keys stop everything', async (t) => {
  for (const keys of [{ staffKey: null }, { tillKey: 'short' }, { tillKey: STAFF_KEY }]) {
    const app = await startApp(t, keys);
    assert.equal((await app.open('ana')).status, 500);
    assert.match(app.logged[0], /KEY/);
    assert.ok(!app.logged[0].includes(STAFF_KEY));
  }
});

test('nothing is saved if a unique column is missing', async (t) => {
  for (const name of ['entry_key', 'op_key']) {
    const tables = structuredClone(TABLES);
    tables.PointsLedger[name].unique = false;
    const app = await startApp(t, { tables });
    assert.equal((await app.open('ana')).status, 500);
    assert.match(app.logged[0], new RegExp(`${name} must exist and have "Is Unique"`));
    assert.equal(app.rows.length, 0);
  }
});

test('the answer to an insert is lost: the SDK sends it again and it counts once', async (t) => {
  const app = await withPoints(t, 100);
  let dropped = 0;
  app.fake.intercept = async (call) => (isInsert(call) && ++dropped === 1 ? 'drop' : undefined);
  const { status, body } = await app.redeem('ana', 'o1', 60);
  assert.deepEqual([status, body.created, body.balance], [201, true, 40], 'it is not told that somebody else did it');
  assert.ok(dropped >= 2);
  assert.equal(app.rows.length, 3);
});

test('every answer is lost: the caller sends the same order again', async (t) => {
  const app = await withPoints(t, 100);
  app.fake.intercept = async (call) => (isInsert(call) ? 'drop' : undefined);
  const lost = await app.redeem('ana', 'o1', 60);
  assert.ok(lost.status >= 500 || lost.status === 201);
  app.fake.intercept = async () => undefined;
  assert.ok((await app.redeem('ana', 'o1', 60)).status < 300);
  assert.equal(await app.balance('ana'), 40);
});

test('Data Store is busy: wait, then answer 503 and not 500', async (t) => {
  const app = await withPoints(t, 100);
  let refused = 0;
  app.fake.intercept = async (call) => (isInsert(call) && ++refused <= 2 ? { status: 429, code: 'TOO_MANY_REQUESTS' } : undefined);
  assert.equal((await app.redeem('ana', 'o1', 60)).status, 201);
  app.fake.intercept = async () => ({ status: 429, code: 'TOO_MANY_REQUESTS' });
  const { status, headers, body } = await app.redeem('ana', 'o2', 1);
  assert.deepEqual([status, headers.get('retry-after'), body.error], [503, '2', 'busy']);
});

test('errors tell the caller nothing about the inside', async (t) => {
  const app = await withPoints(t, 10);
  app.fake.intercept = async () => ({ status: 400, code: 'INVALID_ID' });
  const { status, body } = await app.redeem('ana', 'o1', 1);
  assert.deepEqual([status, body.error], [500, 'server_error']);
  assert.ok(!/INVALID_ID|Injected/.test(JSON.stringify(body)));
  assert.equal((await app.call('POST', '/earn', '{')).status, 400);
  assert.equal((await app.call('POST', '/earn', '[]')).status, 400);
  assert.equal((await app.call('POST', '/earn', JSON.stringify({ note: 'x'.repeat(9000) }))).status, 413);
  assert.equal((await app.call('POST', '/earn', 'a=1', { 'x-shop-key': STAFF_KEY, 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await app.call('GET', '/earn')).status, 404);
  assert.equal((await app.call('POST', '/constructor', {})).status, 404);
});

test('the replay itself refuses a second undo', () => {
  const state = newState();
  const add = (no, more) => apply(state, { no, points: 0, expires: 0, at: no, ...more });
  add(1, { kind: 'opened' });
  add(2, { kind: 'earned', points: 10 });
  add(3, { kind: 'redeemed', points: 4 });
  assert.equal(add(4, { kind: 'undone', target: 3 }).balance, 10);
  assert.throws(() => add(5, { kind: 'undone', target: 3 }), { code: 'already_undone' });
});

test('the store always passes the scope and the app', async () => {
  const code = await fs.readFile(require.resolve('../functions/loyalty_points/lib/store'), 'utf8');
  assert.deepEqual(code.match(/new Datastore\([^)]*\)/g), ['new Datastore(app)']);
  assert.deepEqual(code.match(/zcAuth\.init\([^)]*\)/g), ["zcAuth.init(req, { scope: 'admin' })"]);
});

test('every call runs with admin scope, and settings are checked at the start', async (t) => {
  const app = await withPoints(t, 10);
  assert.ok(app.fake.log.every((call) => call.auth === 'Zoho-oauthtoken admin'));
  for (const settings of [{ label: 'points' }, { label: 'points', validDays: 0 }, { label: '', validDays: 5 }, { label: 'points', validDays: 1.5 }]) {
    assert.throws(() => createHandler({ settings }), /points\.json/);
  }
});
