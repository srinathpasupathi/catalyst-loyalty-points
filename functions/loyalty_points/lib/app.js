'use strict';
const crypto = require('node:crypto');
const { createLedger } = require('./ledger');
const { checkSettings } = require('./input');
const { AppError, isBusy } = require('./errors');

const MAX_BODY_BYTES = 8 * 1024; // A limit of this app.
const sha256 = (text) => crypto.createHash('sha256').update(text).digest();

function createHandler({ getStore, settings, tillKey, staffKey, now, log = console }) {
  checkSettings(settings);
  const open = async (req) => createLedger({ store: await getStore(req), settings, now });

  // Two keys: the one in the till cannot read the history of everybody.
  function whoIs(req) {
    for (const [name, key] of [['TILL_KEY', tillKey], ['STAFF_KEY', staffKey]]) {
      if (typeof key !== 'string' || key.length < 24) throw new Error(`${name} is missing or shorter than 24 characters`);
    }
    if (tillKey === staffKey) throw new Error('TILL_KEY and STAFF_KEY must be different');
    const given = sha256(String(req.headers['x-shop-key'] || ''));
    if (crypto.timingSafeEqual(given, sha256(staffKey))) return 'staff';
    if (crypto.timingSafeEqual(given, sha256(tillKey))) return 'till';
    throw new AppError(401, 'wrong_key', 'Wrong key');
  }

  // Customer IDs travel in the body, because addresses end up in access logs.
  const CHANGES = { '/customers': 'open', '/earn': 'earn', '/redeem': 'redeem', '/undo': 'undo' };
  const STAFF_READS = { '/staff/history': 'history', '/staff/check': 'check', '/staff/csv': 'csv' };

  async function route(req) {
    const path = new URL(req.url, 'http://local').pathname.replace(/\/+$/, '');
    const role = whoIs(req);
    if (path.startsWith('/staff') && role !== 'staff') throw new AppError(403, 'staff_only', 'This needs the staff key');
    if (req.method === 'GET' && path === '/settings') return [200, { role, label: settings.label, validDays: settings.validDays }];
    if (req.method === 'POST') {
      if (Object.hasOwn(CHANGES, path)) {
        const body = await readJson(req);
        const done = await (await open(req))[CHANGES[path]](body);
        return [done.created ? 201 : 200, done];
      }
      if (path === '/balance') return [200, await (await open(req)).balance(await readJson(req))];
      if (Object.hasOwn(STAFF_READS, path)) return [200, await (await open(req))[STAFF_READS[path]](await readJson(req))];
    }
    throw new AppError(404, 'not_found', 'No such route');
  }

  return async (req, res) => {
    try {
      const [status, body] = await route(req);
      return send(res, status, body);
    } catch (err) {
      if (err instanceof AppError) {
        if (err.status === 503) res.setHeader('Retry-After', '2');
        return send(res, err.status, { error: err.code, message: err.message, ...err.details });
      }
      // The SDK rejects with plain objects that can hold request headers. Log chosen fields
      // only. For an answer it could not parse, the message can be that answer.
      const code = String((err && err.code) || '');
      log.error(`loyalty_points failed: ${(err && err.statusCode) || ''} ${code} ${/UNPARSABLE/.test(code) ? '' : err && err.message}`);
      if (isBusy(err)) {
        res.setHeader('Retry-After', '2');
        return send(res, 503, { error: 'busy', message: 'Too many requests at once. Send the same request again.' });
      }
      return send(res, 500, { error: 'server_error', message: 'Something went wrong. Send the same request again to find out whether it was saved.' });
    }
  };
}

async function readJson(req) {
  // A form on another site cannot send this content type without a CORS preflight.
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    throw new AppError(415, 'not_json', 'Send Content-Type: application/json');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) throw new AppError(413, 'too_large', 'Body is too large');
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new AppError(400, 'invalid_json', 'Body is not valid JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AppError(400, 'invalid_json', 'Body must be a JSON object');
  return body;
}

function send(res, status, body) {
  const isCsv = typeof body === 'string';
  res.writeHead(status, {
    'Content-Type': isCsv ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
  });
  res.end(isCsv ? body : JSON.stringify(body));
}

module.exports = { createHandler };
