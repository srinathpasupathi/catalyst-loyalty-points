'use strict';
const COLUMNS = ['at', 'customer', 'entry', 'kind', 'change', 'expired', 'balanceAfter', 'order', 'undoes', 'expires', 'note'];

// A spreadsheet runs text that starts with one of these as a formula. Only notes can.
const cell = (value) => {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  return `"${(/^\s*[=+\-@]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;
};
const toCsv = (entries) => [COLUMNS, ...entries.map((entry) => COLUMNS.map((name) => entry[name]))].map((line) => `${line.map(cell).join(',')}\r\n`).join('');

module.exports = { toCsv };
