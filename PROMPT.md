# Prompt

Paste this into your coding agent, in an empty folder.

```text
Set up this points ledger in my Catalyst by Zoho project:
https://github.com/srinathpasupathi/catalyst-loyalty-points

1. Clone the repo. Read AGENTS.md and README.md before you change anything.
2. Check that Node is version 22 or later, then run "npm run setup" and "npm test". Stop if a test fails.
3. Ask me whether this is for points or for gift cards, what the balance is called, and after how many days it expires, if at all. Put that into points.json. For gift cards, remind me that this is not a payment system and that the rules differ by country, and do not decide them for me.
4. Check that the Catalyst CLI is installed and that I am logged in. If not, tell me what to run. Do not ask me for passwords.
5. Show me my Catalyst projects and ask which one to use. Do not pick one yourself. Warn me if the project already has a web client, because this deploy replaces it.
6. Walk me through README step 1 in the console: one table with every column, Is Unique on the two columns marked there, and no table permissions for App User. Create it for me only if you have a tool for it, and show me the list first.
7. Copy catalyst-config.example.json to catalyst-config.json and put two different random keys of at least 24 characters in it. Do not print them and do not commit the file. Tell me where to find them.
8. Run "catalyst init" for the project I chose. Keep the catalyst.json from the repo.
9. Show me what you are about to deploy and wait for my yes. Then run "catalyst deploy".
10. Ask me before you run "npm run race" against the deployed address, because it writes test customers into my table. Tell me the result.
11. Give me the address of the staff page, and show me how my till should repeat a request when it gets no answer.

Keep the unique columns, the numbering of the entries and the pinned @zcatalyst versions as they are.

Changes I want: (none)
```
