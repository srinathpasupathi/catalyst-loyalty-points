'use strict';
const { AppError } = require('./errors');

const MAX_POINTS = 1_000_000; // in one entry. A limit of this app.
const MAX_NOTE = 200;
const bad = (field, message) => { throw new AppError(400, `invalid_${field}`, message); };

// IDs become lower case. ZCQL finds "A1" when it looks for "a1", but a unique column
// takes both, so two spellings of one order would count twice.
function id(value, field, pattern, rule) {
  const text = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!pattern.test(text)) bad(field, `${field} must be ${rule}`);
  return text;
}
const customer = (body) => id(body.customer, 'customer', /^[a-z0-9][a-z0-9-]{2,39}$/, '3 to 40 of a-z, 0-9 and hyphens');
const order = (body) => id(body.order, 'order', /^[a-z0-9][a-z0-9._-]{0,59}$/, '1 to 60 of a-z, 0-9, dot, hyphen and underscore');

function points({ points: value }) {
  if (!Number.isInteger(value) || value < 1 || value > MAX_POINTS) bad('points', `points must be a whole number from 1 to ${MAX_POINTS}`);
  return value;
}
function entry({ entry: value }) {
  if (!Number.isInteger(value) || value < 1 || value > 1_000_000) bad('entry', 'entry must be the number of an entry');
  return value;
}
function note({ note: value }) {
  if (value === undefined || value === null) return '';
  const text = typeof value === 'string' ? value.normalize('NFC').trim() : null;
  if (text === null || text.length > MAX_NOTE || /\p{Cc}/u.test(text)) bad('note', `note must be one line of up to ${MAX_NOTE} characters`);
  return text;
}
// undefined: use validDays from points.json. null: never.
function expires({ expires: value }) {
  if (value === undefined) return undefined;
  if (value === null) return 0;
  const ms = typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d{1,3})?)?Z$/.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(ms) || !value.startsWith(new Date(ms).toISOString().slice(0, 10))) bad('expires', 'expires must be a UTC time such as 2028-01-31T23:59:59Z, or null for never');
  return ms;
}
// Whole days in UTC, both included.
function period({ from, to }) {
  const day = (value, field) => {
    const ms = typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value) ? Date.parse(value) : NaN;
    if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value) bad(field, `${field} must be a date such as 2027-01-31`);
    return ms;
  };
  const range = { from: day(from, 'from'), to: day(to, 'to') + 86_400_000 };
  if (range.from >= range.to) bad('to', 'to must not be before from');
  return range;
}

function checkSettings({ label, validDays }) {
  if (typeof label !== 'string' || !label || label.length > 30) throw new Error('points.json: label must be a short text');
  if (validDays !== null && !(Number.isInteger(validDays) && validDays >= 1 && validDays <= 36_500)) throw new Error('points.json: validDays must be a whole number of days, or null for never');
}

module.exports = { customer, order, points, entry, note, expires, period, checkSettings };
