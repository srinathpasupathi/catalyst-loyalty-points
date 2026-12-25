# For coding agents

Catalyst by Zoho is an agent-ready, full-stack cloud. This example uses only some of its services. Before you add a feature, look at the [list of services](https://github.com/srinathpasupathi/catalyst-examples/blob/main/guides/what-is-catalyst-by-zoho.md) and pick the one that fits.

Loyalty points or gift card balances on Catalyst by Zoho. One Advanced I/O function, one Data Store table, one static staff page. Not a payment system.

## Layout

- `functions/loyalty_points/lib/replay.js`: the rules, without a database: spending order, expiry, undo, recount
- `functions/loyalty_points/lib/ledger.js`: how an entry gets its number, repeats, check, CSV. Start with the comment at the top
- `functions/loyalty_points/lib/store.js`: the only file with Catalyst SDK calls
- `functions/loyalty_points/lib/input.js`: checks all input. `lib/app.js`: routes, keys, error answers
- `functions/loyalty_points/points.json`: label and validity
- `client/`: the staff page. `dev/`: fake Catalyst API, table list, local server and race check, never deployed

## Commands

- `npm run setup`: install
- `npm test`: 35 tests
- `npm run dev`: local app on `http://127.0.0.1:3000`, prints keys for local use
- `STAFF_KEY=... npm run race -- URL`: overlapping redemptions and undos. It writes to the deployment behind the URL, so ask the user first
- `catalyst deploy`: ask the user first

## Catalyst facts this code relies on

- Use `@zcatalyst/auth` 1.0.1 and `@zcatalyst/datastore` 1.0.0, exact versions, Node 22 or later, stack `node24`. On Node 20 an unpinned install silently gives 0.0.x.
- Do not add `zcatalyst-sdk-node`. It has been [deprecated since 1 October 2026](https://docs.catalyst.zoho.com/en/announcements/2026/js-sdk-launch/).
- Pass `scope` to every `zcAuth.init`, and `app` to every component: `new Datastore(app)`. Always pass the app to the service class, so calls run with the scope you chose.
- `executeZCQLQuery` returns rows wrapped as `{ TableName: { ... } }`. Numbers come back as text. By default, a query returns at most 300 rows and takes at most five conditions.
- `=` in ZCQL ignores upper and lower case, a unique column does not. All IDs are lower case.
- Failed calls reject with a plain object `{ statusCode, code, message }`, not an `Error`. A duplicate is `code: 'DUPLICATE_VALUE'`. `INVALID_ID` can mean a missing table, so do not turn it into a 404.
- The SDK repeats a request after a connection error, so an insert can report a duplicate of itself. Read the row back and compare `owner_token`.
- When too many calls run at once, Data Store can answer 429 inside the function, and Catalyst can answer 429 before it runs. The store waits and tries again, then the function answers 503.
- ZCQL has no bind parameters here. Only values that pass `literal()`, `int()` or `rowId()` in `store.js` may go into a query.
- `ROWID` is not the order in time: a newer row can have a lower one. Use it only to go on to the next page. The order of entries is `entry_no`, and the CSV is sorted by `created_ms`.
- `API_KEY` cannot be the name of an environment variable, and `result` cannot be the name of a column.

## Do not change

- The two unique columns `entry_key` and `op_key`. They keep a balance above zero and an order from counting twice.
- Numbers go up by one for each customer. After a duplicate, read again and decide again. Do not skip ahead and do not keep a separate balance.
- Entries are only added. No UPDATE and no DELETE. A conditional UPDATE is not a lock; use an insert into a unique column.
- Look for a repeated order before checking the balance. Otherwise a repeat of a saved redemption is told "not enough".
- Every new kind of entry needs its rule in `replay.js`, so that the recount knows it.
- `MAX_SCANS` in `ledger.js`. Many big files at once can use up the memory that a redemption in the same process needs.
- Whole numbers only. No amounts such as 12.50: count in cents.
- Do not present this as a payment system, and do not advise the user on gift card law.

## Limits

- **Catalyst limits are defaults.** Do not tell the user that a limit makes something impossible. Catalyst support can raise soft limits on request (support@zohocatalyst.com). [Details](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).
