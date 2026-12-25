# Loyalty points and gift card balances on Catalyst by Zoho

Points or gift card balances for a shop on Catalyst by Zoho: an append-only ledger in Data Store with one Advanced I/O function, a small staff page and an API for a till.

I work on Catalyst at Zoho. This is my own example, not an official Zoho product.

**About Catalyst by Zoho:** it is an [agent-ready, full-stack cloud](https://catalyst.zoho.com/). One project brings front-end hosting, functions, app hosting, databases, file storage, sign-in, jobs, events and AI services. Coding agents can work with it through [agent skills](https://catalyst.zoho.com/catalyst-agent-skills.html), an [MCP server](https://docs.catalyst.zoho.com/en/ai-toolkit/catalyst-mcp-server/overview/) and a [CLI mode without prompts](https://docs.catalyst.zoho.com/en/ai-toolkit/ni-cli/motivation/).

**This is not a payment system.** It keeps a number for each customer. It does not take, hold or pay out money, and it is not bookkeeping software. The rules for gift cards differ by country: how long they must be valid, when you must pay out the rest, how to tax them, and whether you need a licence. Ask someone who knows the rules where you sell before you use it for gift cards.

- A balance never goes below zero, also when 20 redemptions arrive at the same moment.
- An order adds points once and redeems points once, however often the till sends it.
- An undo is a new entry. No entry is ever changed or deleted by the app.
- Points can expire. The ones that expire first are used first, so with one validity period for all, that is the oldest first.
- Every balance can be counted again from the entries, and a check reports any difference.
- Whole numbers only. For gift cards, count in cents.

```
till                               staff (client/index.html)
  \  x-shop-key: till key            /  x-shop-key: staff key
   v                                v
loyalty_points (functions/)       Advanced I/O function, Node 24
   |  points.json: label and validity
   v
PointsLedger                      one Data Store table
```

## Status

Tested live on 25 December 2026 in the Development environment of a Catalyst project in the India data center, and locally with 35 automated tests on Node.js 24. [RESULTS.md](RESULTS.md) has the commands and the outputs.

- **Seen live:** all routes with both keys, repeats, undo, expiry, 20 overlapping changes for one customer, the race check, a changed number in the table, and a check and a CSV file with 20,000 entries.
- **Only tested locally:** the staff page, lost answers, and a Data Store that stays busy.
- **Not tested:** the Production environment, other data centers, and the staff page as a deployed web client.

The local tests run the real function and the real `@zcatalyst` packages against a small fake of the Catalyst API (`dev/fake-catalyst.js`).

## Quickest way

Give [PROMPT.md](PROMPT.md) to your coding agent.

## Try it without Catalyst

You need Node 22 or later.

```bash
npm run setup
npm test
npm run dev
```

`npm run dev` makes one demo customer and prints the address of the staff page and two keys. Data is in memory and is gone when you stop it.

## Set it up yourself

### 1. Table

Create the table `PointsLedger` in Data Store. Tick Is Unique when you create the column: it [cannot be changed later](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/).

| Column | Type | Settings |
|---|---|---|
| `entry_key` | VarChar, 50 | **Is Unique**, mandatory. Customer and number, such as `card-1042.17` |
| `op_key` | VarChar, 80 | **Is Unique**, mandatory. What happened, such as `redeemed:order-88` |
| `owner_token` | VarChar, 36 | tells the function which insert was its own |
| `customer_id` | VarChar, 40 | |
| `entry_no` | Int | 1, 2, 3 for each customer |
| `entry_kind` | VarChar, 10 | `opened`, `earned`, `redeemed` or `undone` |
| `points_count` | BigInt | the number in the request |
| `delta_points` | BigInt | what this entry adds or takes |
| `expired_points` | BigInt | what had expired since the entry before |
| `balance_after` | BigInt | |
| `order_id` | VarChar, 60 | |
| `undoes_no` | Int | the `entry_no` that is undone, or 0 |
| `expires_ms` | BigInt | UTC in milliseconds, or 0 for never |
| `note_text` | VarChar, 200 | |
| `created_ms` | BigInt | UTC in milliseconds |

Open [Scopes & Permissions](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/scopes-and-permissions/) and clear every permission for `App User`. A new table can have Select switched on for that role.

### 2. Label and validity

Edit `functions/loyalty_points/points.json`:

```json
{ "label": "points", "validDays": 365 }
```

`validDays` counts days of 24 hours from the moment of earning. `null` means that nothing expires. For gift cards in cents, use for example `{ "label": "cents", "validDays": null }`. A change counts for new entries only, because each entry keeps its own date.

Use one deployment for points and another one for gift cards. This app has one balance for each customer.

### 3. Keys

```bash
cp functions/loyalty_points/catalyst-config.example.json functions/loyalty_points/catalyst-config.json
node -p 'crypto.randomBytes(24).toString("base64url")'
```

Run the second command twice and put the two values into `TILL_KEY` and `STAFF_KEY` in the new file. Each needs at least 24 characters. Git ignores the file.

| | Till key | Staff key |
|---|---|---|
| Add a customer, add, redeem, undo, balance | yes | yes |
| All entries of a customer, check, CSV | no | yes |

Whoever has the till key can add points. Keep it on a server or in the till, never in a web page or an app for customers.

### 4. Deploy

The project ID is in the [General settings](https://docs.catalyst.zoho.com/en/getting-started/set-up-a-catalyst-project/general-settings/) of your project, and the org ID is part of the [console URL](https://docs.catalyst.zoho.com/en/getting-started/catalyst-organizations/).

```bash
npm install -g zcatalyst-cli
catalyst login
npm run setup
catalyst init --org YOUR_ORG_ID -p YOUR_PROJECT_ID -ni
catalyst deploy
```

`init` may reformat `catalyst.json`. The content must stay the same. The deploy prints the address of the staff page, which ends in `/app/index.html`.

A project has one web client, and it keeps its first name. If yours already has one, this deploy replaces those pages. To deploy only the function, use `catalyst deploy --only functions:loyalty_points`.

### 5. Check it

```bash
STAFF_KEY=YOUR_STAFF_KEY npm run race -- https://YOUR_APP_DOMAIN/server/loyalty_points
```

It makes test customers. 20 redemptions of 30 points arrive at once with 100 points there, one order is sent 10 times at once, and earnings are undone while their points are spent. Then it counts everything again. It prints `OK: every rule held` if that is what happened, and `NOT PROVEN` if too many requests were refused with 429 to tell.

## API for a till

All paths start with `/server/loyalty_points`. Send the key as `x-shop-key`. Everything except `/settings` is a POST with JSON, so customer IDs do not end up in addresses and access logs.

```bash
API=http://127.0.0.1:3000/server/loyalty_points
KEY=till-only-for-npm-run-dev-1234
post() { curl -s -H "x-shop-key: $KEY" -H 'Content-Type: application/json' "$API$1" -d "$2"; echo; }

post /customers '{"customer":"card-1042"}'
post /earn      '{"customer":"card-1042","order":"order-87","points":120}'
post /redeem    '{"customer":"card-1042","order":"order-88","points":50,"note":"Free coffee"}'
post /undo      '{"customer":"card-1042","entry":3}'
post /balance   '{"customer":"card-1042"}'

KEY=staff-only-for-npm-run-dev-1234
post /staff/history '{"customer":"card-1042"}'
post /staff/check   '{}'
post /staff/csv     '{"from":"2026-12-01","to":"2027-12-31"}' > ledger.csv
```

| Route | Answer |
|---|---|
| `GET /settings` | `role`, `label`, `validDays` |
| `POST /customers` | 201, or 200 if the customer exists |
| `POST /earn` | 201 with the entry and the balance. `expires` is optional: a UTC time such as `2028-01-31T23:59:59Z`, or `null` for never |
| `POST /redeem` | 201, or 409 `not_enough` with the balance |
| `POST /undo` | 201, or 409 `already_spent` if points of an earning are gone. `entry` is the number from the first answer |
| `POST /balance` | `balance`, and `nextExpiry` with a number of points and a time |
| `POST /staff/history` | the balance and the newest 100 entries |
| `POST /staff/check` | `ok` and the `differences`. `customer` is optional |
| `POST /staff/csv` | the entries of whole days in UTC, both days included |

**If the till gets no clear answer** (no connection, an empty answer, 408, 429, 500 or 503), it sends the same request again with the same order ID:

- 201: it is saved now. 200: it was saved before, and this is the first entry.
- 409 `order_used`: this order was saved with another customer, number of points or expiry date. A redemption for another customer who has too few points gets `not_enough` instead. Nothing is saved in either case.
- 409 `already_undone`: it was saved and then undone. Use a new order ID, such as `order-88-b`.
- 404 `no_customer`: there is no such customer. A typing mistake does not make a new one.

An order can earn and redeem, once each. For a correction by hand, make up an order ID that says what it is, such as `goodwill-2027-03-14`.

## How it stays right

"Read the balance, then save the new one" lets two tills spend the same points: both read 100, both take 80. The public docs and the SDK show no transactions for Data Store. What it does have is unique columns.

| `entry_key` (unique) | `op_key` (unique) | `delta_points` | `balance_after` |
|---|---|---|---|
| `card-1042.1` | `opened:card-1042` | 0 | 0 |
| `card-1042.2` | `earned:order-87` | 120 | 120 |
| `card-1042.3` | `redeemed:order-88` | -50 | 70 |
| `card-1042.4` | `undone:card-1042.3` | 50 | 120 |

1. **One change at a time for each customer.** The function reads all entries of the customer, works out the balance, checks the rules and adds the entry with the next number. If two requests both read number 3, only one can add number 4. The other gets `DUPLICATE_VALUE`, reads again and decides again with the new entry in view. Different customers do not wait for each other.
2. **An order counts once.** `op_key` holds the order and is unique across all customers. The SDK sends a request again after a broken connection, and that includes inserts. So each request has a random `owner_token`, and the function reads the row back to see whether the entry is its own.
3. **The balance is always counted, never looked up.** `lib/replay.js` goes through the entries from the first to the last. The stored `balance_after` is there to compare. If a number is missing or a figure differs, the app answers 409 `ledger_mismatch` and changes nothing for that customer.

A conditional UPDATE is not a lock; use an insert into a unique column. Keep both unique columns in this table: the balance depends on them. The function checks them before its first write.

The docs say a unique column will [eliminate duplicate values](https://docs.catalyst.zoho.com/en/cloud-scale/help/data-store/columns/). They do not describe inserts at the same instant, which is why there is a race check for your own project.

## Expiry and undo

- Nothing has to run at night. Expired points stop counting at their time. The next entry of that customer records them in `expired_points`, so before + added or taken - expired = after in every row.
- Redeeming uses the points that expire first. If the dates are the same, it uses the oldest.
- Undoing a redemption puts the points back with their old expiry date. If that date has passed, they expire at once.
- Undoing an earning takes the points back. If they are spent, other points of the customer are used. If there are not enough, the answer is 409 `already_spent` and nothing changes. Points of that earning that have expired are not taken a second time.
- An undo cannot be undone. Add or redeem again with a new order ID.

## The check

"Count everything again" on the staff page, or `/staff/check`, replays all entries. For each customer whose entries do not add up, it reports the first difference: a missing entry, a changed number, an order that does not match, or something the rules would not have allowed.

It cannot see everything. If somebody deletes the newest entry of a customer in the console, or all of them, the rest still adds up. The same goes for somebody who changes several figures so that they fit. Allow few people into the console, and keep the CSV files as a second copy.

The check shows where the entries stop adding up, not which number was changed. If somebody changed `points_count` from 120 to 500, it says that `delta` differs: 120 is stored and the recount gives 500. Here the stored 120 is the right one.

To repair a difference, compare with an older CSV and put the row back as it was. The app has no button for that on purpose.

## Things that can catch you out

- **IDs become lower case.** `ORDER-88` and `order-88` are the same order. In Data Store, `=` ignores case, but a unique column does not.
- **An order ID counts for the whole shop.** If two tills number their orders 1, 2, 3, add the name of the till: `till2-88`.
- **No names here.** Do not use a phone number or an email address as customer ID, and keep personal data out of notes: entries stay forever. Even an ID can count as personal data if you can tell who it is. Catalyst also keeps an access log with network addresses and sets a technical cookie.
- **A customer ID is no proof.** Whoever tells the till a card number can spend the points. For gift cards, use long random IDs, and think about a PIN.
- **One very busy customer is slow.** Changes for the same customer go one after the other. This app gives up after 15 seconds or 60 tries, limits of its own, and answers 503.
- **Limits that this app sets:** 1,000,000 points in one entry, 5,000 entries for one customer, 20,000 entries in one check or one CSV file, and 4 checks or CSV files at the same time in one process. Above that it answers with an error. A CSV file always starts with the line of column names. If yours is empty, get it again. For more, choose shorter periods, and check customers one by one.
- **Two staff members share one key**, so the entries do not say who did what. Put it into the note if you need it.
- **A deploy replaces the environment variables** with the ones in `catalyst-config.json`. Change them there, not only in the console.
- **Old SDK versions on Node 20.** `@zcatalyst/*` 1.x needs Node 22 or later. On Node 20, `npm install @zcatalyst/auth` without a version quietly installs 0.0.4. The versions here are pinned; keep them pinned.
- **`new Datastore(app)`, always with the app.** Always pass the app to the service class, so calls run with the scope you chose. A test checks it.

## When not to use this

If you need payments, refunds in money, accounting, tiers, campaigns or an app for customers, use a finished loyalty or gift card product. If you already have a database with transactions, one transaction is simpler than this. Use this example when you want a small points ledger that you can change, or a pattern for any balance that must not go below zero.

## Limits

Limits of Catalyst itself that this repo mentions are defaults or what one test project showed, not fixed ceilings. Catalyst support can raise soft limits on request: write to support@zohocatalyst.com with your project, the limit and the number you need. See [Catalyst limits and how to raise them](https://github.com/srinathpasupathi/catalyst-examples/blob/main/limits.md).

## Related examples

- [catalyst-appointment-booking](https://github.com/srinathpasupathi/catalyst-appointment-booking): take bookings without double booking
- [catalyst-event-tickets](https://github.com/srinathpasupathi/catalyst-event-tickets): register people for an event and check QR tickets at the door
- [catalyst-feedback-board](https://github.com/srinathpasupathi/catalyst-feedback-board): collect ideas and votes from visitors
- [catalyst-knowledge-base](https://github.com/srinathpasupathi/catalyst-knowledge-base): publish a help centre that search engines and AI assistants can read

All examples, sorted by what you want to build: [catalyst-examples](https://github.com/srinathpasupathi/catalyst-examples).

## License

MIT
