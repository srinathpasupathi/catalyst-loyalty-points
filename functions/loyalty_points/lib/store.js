'use strict';
// The only file that talks to Catalyst.
const { zcAuth } = require('@zcatalyst/auth');
const { Datastore } = require('@zcatalyst/datastore');
const { isBusy } = require('./errors');

const LEDGER = 'PointsLedger';
// Both need "Is Unique". entry_key keeps a balance above zero, op_key keeps an order from counting twice.
const UNIQUE_COLUMNS = ['entry_key', 'op_key'];
const PAGE = 300; // The most rows that one ZCQL query returns by default.
let uniqueColumnsChecked = false;

// Data Store refuses calls with 429 when many run at once. Nothing was done then, so
// wait a moment and ask again. The random part keeps a crowd from returning together.
async function patiently(work) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (err) {
      if (!isBusy(err) || attempt === 5) throw err;
      await new Promise((resolve) => { setTimeout(resolve, attempt * (50 + Math.random() * 150)); });
    }
  }
}

async function getStore(req) {
  // Admin scope: a till has a key and no Catalyst account, and the table is closed to
  // everyone else. That makes this function the only guard, see app.js.
  const app = await zcAuth.init(req, { scope: 'admin' });
  // Always pass the app to the service class, so calls run with the scope you chose.
  const datastore = new Datastore(app);
  const query = async (where, order, limit = PAGE) => (await patiently(() => datastore.executeZCQLQuery(
    `SELECT * FROM ${LEDGER} WHERE ${where} ORDER BY ${order} ASC LIMIT ${limit}`,
  ))).map((row) => row[LEDGER]);

  return {
    async assertUniqueColumns() {
      if (uniqueColumnsChecked) return;
      const columns = await patiently(() => datastore.table(LEDGER).getAllColumns());
      for (const name of UNIQUE_COLUMNS) {
        const column = columns.find((c) => c.column_name === name);
        if (!column || String(column.is_unique) !== 'true') throw new Error(`${LEDGER}.${name} must exist and have "Is Unique" ticked`);
      }
      uniqueColumnsChecked = true;
    },

    // Rows are added and never changed or deleted.
    insertEntry: (e) => patiently(() => datastore.table(LEDGER).insertRow({
      entry_key: e.entryKey, op_key: e.opKey, owner_token: e.token, customer_id: e.customer, entry_no: e.no, entry_kind: e.kind,
      points_count: e.points, delta_points: e.delta, expired_points: e.expired, balance_after: e.balance,
      undoes_no: e.target, expires_ms: e.expires, created_ms: e.at,
      ...(e.order && { order_id: e.order }), ...(e.note && { note_text: e.note }),
    })),

    async findByOp(op) {
      const [row] = await query(`op_key = ${literal(op)}`, 'entry_no', 1);
      return row && toEntry(row);
    },

    // The entries of one customer after a number, in order.
    async entriesAfter(customer, no) {
      const found = [];
      for (let after = no; ;) {
        const rows = (await query(`customer_id = ${literal(customer)} AND entry_no > ${int(after)}`, 'entry_no')).map(toEntry);
        found.push(...rows);
        if (rows.length < PAGE) return found;
        after = rows.at(-1).no;
      }
    },

    // The entries of everybody, in no useful order, and not more than `max`.
    async scan(from, to, max) {
      const period = from === undefined ? '' : `created_ms >= ${int(from)} AND created_ms < ${int(to)} AND `;
      const found = [];
      for (let after = '0'; found.length < max;) {
        const rows = await query(`${period}ROWID > ${rowId(after)}`, 'ROWID');
        found.push(...rows.map(toEntry));
        if (rows.length < PAGE) return found;
        after = String(rows.at(-1).ROWID);
      }
      return found;
    },
  };
}

// ZCQL has no bind parameters. Only IDs and numbers are ever put into a query, so refuse
// everything else instead of trying to escape it.
function literal(value) {
  if (typeof value !== 'string' || !/^[a-z0-9:._-]{1,80}$/.test(value)) throw new Error('Unsafe text for a ZCQL query');
  return `'${value}'`;
}
function int(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Unsafe number for a ZCQL query');
  return String(value);
}
// Row IDs are too long for a JavaScript number, so they stay text.
function rowId(value) {
  if (!/^\d{1,20}$/.test(value)) throw new Error('Unsafe row ID for a ZCQL query');
  return value;
}

// Data Store returns numbers as text, so convert them here.
const toEntry = (r) => ({
  entryKey: r.entry_key, opKey: r.op_key, token: r.owner_token, customer: r.customer_id, no: Number(r.entry_no), kind: r.entry_kind,
  points: Number(r.points_count), delta: Number(r.delta_points), expired: Number(r.expired_points), balance: Number(r.balance_after),
  target: Number(r.undoes_no), expires: Number(r.expires_ms), at: Number(r.created_ms), order: r.order_id || '', note: r.note_text || '',
});

module.exports = { getStore };
