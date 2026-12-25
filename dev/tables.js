'use strict';
// The table from the README.
const TABLES = {
  PointsLedger: {
    entry_key: { unique: true, max: 50 }, op_key: { unique: true, max: 80 }, owner_token: { max: 36 }, customer_id: { max: 40 },
    entry_no: { number: true }, entry_kind: { max: 10 }, points_count: { number: true }, delta_points: { number: true },
    expired_points: { number: true }, balance_after: { number: true }, order_id: { max: 60 }, undoes_no: { number: true },
    expires_ms: { number: true }, note_text: { max: 200 }, created_ms: { number: true },
  },
};
module.exports = { TABLES };
