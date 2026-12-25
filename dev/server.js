'use strict';
// npm run dev: the page and the function on this computer, with a fake Catalyst behind
// them. Data is in memory. It only listens on 127.0.0.1.
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createFakeCatalyst, catalystHeaders } = require('./fake-catalyst');
const { TABLES } = require('./tables');

const PORT = Number(process.env.PORT || 3000);
const CLIENT = path.join(__dirname, '..', 'client');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const TILL_KEY = 'till-only-for-npm-run-dev-1234';
const STAFF_KEY = 'staff-only-for-npm-run-dev-1234';

async function main() {
  const fake = createFakeCatalyst({ tables: TABLES });
  await fake.start();
  Object.assign(process.env, { TILL_KEY, STAFF_KEY });
  const api = require('../functions/loyalty_points');

  const server = http.createServer(async (req, res) => {
    const { pathname } = new URL(req.url, 'http://local');
    if (pathname.startsWith('/server/loyalty_points')) {
      req.url = req.url.slice('/server/loyalty_points'.length) || '/';
      Object.assign(req.headers, catalystHeaders);
      return api(req, res);
    }
    if (pathname === '/') return res.writeHead(302, { Location: '/app/index.html' }).end();
    const file = path.join(CLIENT, path.normalize(pathname.replace(/^\/app/, '')));
    try {
      if (!file.startsWith(CLIENT + path.sep)) throw new Error('outside client');
      const data = await fs.readFile(file);
      return res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' }).end(data);
    } catch {
      return res.writeHead(404).end('Not found');
    }
  });
  await new Promise((resolve) => { server.listen(PORT, '127.0.0.1', resolve); });

  const base = `http://127.0.0.1:${PORT}`;
  const post = (route, body) => fetch(`${base}/server/loyalty_points${route}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-shop-key': TILL_KEY }, body: JSON.stringify({ customer: 'demo-1', ...body }),
  });
  await post('/customers', {});
  await post('/earn', { order: 'demo-1001', points: 120 });
  await post('/redeem', { order: 'demo-1002', points: 50, note: 'Free coffee' });
  console.log(`Staff page: ${base}/app/index.html   customer: demo-1\nStaff key:  ${STAFF_KEY}\nTill key:   ${TILL_KEY}`);
}

main();
