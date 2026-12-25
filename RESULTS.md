# Results

Measured on 25 December 2026 in the Development environment of a Catalyst project, India data center, Node 24. All customers and orders are made up. `URL` and the keys are placeholders. Times are for this day and this project, not a promise.

## Local tests

```
$ npm run setup && npm test
ℹ tests 35
ℹ pass 35
ℹ fail 0
```

Three rules were broken on purpose, one at a time. Without the balance check 6 tests failed, without the look for a repeated order 8, and with only one page of entries read 2.

## The table

Created as the README lists it, with two unique Var Char columns and all 15 names accepted. The permissions of `App User` were cleared and read back: the list was empty.

## The race check

```
$ STAFF_KEY=YOUR_STAFF_KEY npm run race -- https://YOUR_APP_DOMAIN/server/loyalty_points
20 redemptions of 30 with 100 points: 15 answered at once, 5 busy and sent again, 3 went through, 10 points left
one order of 10 points sent 10 times at once: 10 clear answers, 10 points taken
undo against redeem, 6 times: 6 clear, 0 both happened
counted again: 8 of 8 customers add up
OK: every rule held
```

6 runs, all `OK`. In each run, 4 to 6 of the first 20 requests were refused as busy (429 or 503) and sent again.

## 20 changes at once inside one function

Requests from outside do not all arrive together, and some get 429. So a helper function, which is not part of this repo, started 20 changes for one customer in the same moment with the code from `lib/`. A separate script then read the rows and counted them itself: numbers without a gap, sums that match, no balance below zero, no order twice.

| 20 at once, 8 rounds each | Saved | Slowest |
|---|---|---|
| Redeem 30, with 100 points there | 3, and 17 times `not_enough`. 10 points left | 0.5 s |
| Redeem 5, with 100 points there | all 20. 0 points left | 1.0 s |
| The same order of 10 points | 1, and 19 times the first entry. 90 points left | 0.1 s |
| Earn, redeem and undo mixed | as many entries as answers with 201 | 0.7 s |

In all 32 rounds every rule held. No request came near the 15 seconds after which the app gives up. When 20 different redemptions all went through, up to 107 inserts were needed for 20 entries. The unique columns refused the others.

## Many entries

5,000 entries were stored in mixed order, so that `ROWID` and time did not agree. The check found no difference. The CSV files for a day, a month and an empty month had exactly the expected entries, in order of time.

| | 5,259 entries | 20,000 entries |
|---|---|---|
| Check | 0.5 s | 1.6 s |
| CSV | 1.0 s | 3.4 and 5.1 s |

With 20,001 entries both answered 413 `too_many_rows`, and the CSV for one month still worked (5,926 entries, 1.5 s). For a customer with 1,000 entries, a balance, an earning and a redemption took 0.2 s each.

## Expiry

100 points valid for 75 seconds, 50 points without an end, and then 30 redeemed:

```
kind       change  expired  balance after
opened          0        0              0
earned        100        0            100
earned         50        0            150
redeemed      -30        0            120
                    (the end of the 100 points passes: balance 50)
redeemed      -20       70             30
undone         30       30             30    undo of the first redemption: its points expire at once
undone          0        0             30    undo of the 100 points: nothing is left to take
undone         20        0             50    undo of the second redemption
```

Before the last four entries, a redemption of 60 was refused with `not_enough` and balance 50. An `expires` in the past got 400.

## A changed number in the table

`points_count` of entry 2 was changed from 120 to 500 from outside the app.

```
POST /staff/check
200 {"ok":false,"customers":109,"entries":5413,"differences":[{"customer":"card-...","entry":2,"reason":"delta differs","stored":120,"recounted":500}]}
POST /redeem
409 {"error":"ledger_mismatch","message":"The entries of this customer do not add up. Nothing was changed. Run the check on the staff page.","entry":2}
```

Earn, undo and balance were refused in the same way, and no row was added. Other customers were not affected. After the number was put back, the check was `ok` and the redemption went through.

## Keys, repeats and input

81 checks on the live function, all as expected:

- No key, a wrong key: 401 on every route. Till key on `/staff/...`: 403, also with `//staff/check` and `/x/../staff/check`.
- The same order twice, also in capitals: 201, then 200 with the first entry. With another number of points or another customer: 409 `order_used`, without naming the other customer.
- An undo twice: 201, then 200. The order of an undone redemption: 409 `already_undone`.
- Points of 0, -5, 1.5, `"5"` and 1,000,001, customer IDs with quotes, a note with two lines, broken JSON, another content type: 400 or 415. A body that is too large: 413.
- The CSV arrives as `text/csv;charset=utf-8`. Notes that start with `=`, `+`, `-` or `@` get a `'` in front. Quotes, commas, accents and emoji arrive whole.

The newest 100 log lines of the function were read several times after the tests. They held only the start of each call. No error of the app was among them, so what it writes for an error is only tested locally.

## The staff page

Looked at on the local server with the fake. At 375 pixels nothing is wider than the screen. Adding, a repeated order, a refused redemption, redeeming and an undo gave the right messages. For a customer whose entries do not add up, it shows `Unknown` as the balance, names the entry, and hides the form and the undo buttons. That view was looked at with 1280 pixels in dark and 375 pixels in light colors.

## Found and fixed in this test

- **Many big CSV files at once.** With 25 requests at once for a file of 12,000 entries, some answers were empty or came as 408 or 500. One process now does at most 4 checks or CSV files at the same time and answers 503 to the others. After that, 4 rounds of 25 requests gave only whole files, 503 and 429. The staff page refuses to save an empty file.
- **The message about a difference** said that the recounted number "is right". In the test above it was not: the stored 120 was. It now says what is stored and what the recount gives.
