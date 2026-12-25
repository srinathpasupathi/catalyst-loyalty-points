'use strict';
// The real handler and the real @zcatalyst packages, against a fake Catalyst API.
const http = require('node:http');
const { createFakeCatalyst, catalystHeaders } = require('../dev/fake-catalyst');
const { TABLES } = require('../dev/tables');
const { createHandler } = require('../functions/loyalty_points/lib/app');

const STORE = require.resolve('../functions/loyalty_points/lib/store');
const TILL_KEY = 'test-till-key-with-32-characters';
const STAFF_KEY = 'test-staff-key-with-32-character';
const START = Date.parse('2027-01-01T09:00:00Z');
const DAY = 86_400_000;

async function startApp(t, { tables = structuredClone(TABLES), tillKey = TILL_KEY, staffKey = STAFF_KEY, settings = { label: 'points', validDays: 365 } } = {}) {
  const fake = createFakeCatalyst({ tables });
  await fake.start();
  delete require.cache[STORE]; // It remembers that the unique columns were checked.
  const app = { fake, clock: START, logged: [], rows: fake.rows.PointsLedger };
  const handler = createHandler({
    getStore: require(STORE).getStore, settings, tillKey, staffKey, now: () => app.clock, log: { error: (line) => app.logged.push(line) },
  });
  const server = http.createServer((req, res) => {
    Object.assign(req.headers, catalystHeaders);
    handler(req, res);
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
    await fake.stop();
  });

  app.call = async (method, route, body, headers = { 'x-shop-key': STAFF_KEY }) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${route}`, {
      method,
      headers: { ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
      body: typeof body === 'string' ? body : body && JSON.stringify(body),
    });
    const text = await response.text();
    return { status: response.status, headers: response.headers, body: /json/.test(response.headers.get('content-type')) ? JSON.parse(text) : text };
  };
  const post = (route) => (customer, more) => app.call('POST', route, { customer, ...more });
  app.open = post('/customers');
  app.earn = (customer, order, points, more) => post('/earn')(customer, { order, points, ...more });
  app.redeem = (customer, order, points, more) => post('/redeem')(customer, { order, points, ...more });
  app.undo = (customer, entry) => post('/undo')(customer, { entry });
  app.balance = async (customer) => (await post('/balance')(customer)).body.balance;
  app.history = async (customer) => (await post('/staff/history')(customer)).body;
  app.check = async () => (await app.call('POST', '/staff/check', {})).body;
  return app;
}

const isInsert = ({ method, path }) => method === 'POST' && path === '/table/PointsLedger/row';
// Holds back matching calls until `count` of them are waiting, so that they really overlap.
function hold(matches, count) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let waiting = 0;
  return async (call) => { if (matches(call)) { if (++waiting >= count) release(); await gate; } };
}

module.exports = { startApp, isInsert, hold, TILL_KEY, STAFF_KEY, START, DAY, TABLES };
