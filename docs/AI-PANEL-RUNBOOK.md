# AI Panel Runbook

How to turn on the AI panel for the Fan 360 generic demo. Without a proxy URL the demo is unchanged and needs no network.

## Read this first: keep the API key out of your shell profile

Do not export ANTHROPIC_API_KEY in a shell profile such as .zshrc. Claude Code also reads that variable, and it will bill the API key instead of your subscription. Pass the key for a single command, pulled from Keychain, like this:

    ANTHROPIC_API_KEY=$(security find-generic-password -s anthropic-fan360 -w) npm run insights

Store the key once with `security add-generic-password -s anthropic-fan360 -a "$USER" -w` (it prompts for the value, so nothing lands in your shell history).

## Deploy steps, in order

1. Install the Cloudflare CLI and sign in: `npm i -g wrangler`, then `wrangler login`.
2. Create the database: `wrangler d1 create fan360-ai`. Paste the printed database id into `worker/wrangler.toml` in place of REPLACE_WITH_D1_DATABASE_ID.
3. Create the tables. Run this from the `worker` folder: `wrangler d1 execute fan360-ai --file schema.sql --remote`.
4. Create the Anthropic key at platform.claude.com. Make it in its own workspace and set a monthly spend limit on that workspace before you use the key. Save the key to Keychain as described above.
5. Store the secrets in the Worker. Run these from the `worker` folder: `wrangler secret put ANTHROPIC_API_KEY` (paste the key when prompted) and `wrangler secret put IP_SALT` (paste any long random string; the Worker needs it to hash IPs safely).
6. Deploy: run `wrangler deploy` in `worker/`. Note the Worker URL it prints.
7. Generate the insight cards if `src/insights.json` is not committed yet: `ANTHROPIC_API_KEY=$(security find-generic-password -s anthropic-fan360 -w) npm run insights`. Read the diff of `src/insights.json` and approve the wording before you commit it.
8. Run the tests: `npm test`. For the release gate use `INSIGHTS_REQUIRED=1 RESERVED_FIGURES_FILE=../fan-360-leakcheck/figures.txt npm test`. Note that `npm test` rebuilds `index.html` without a proxy URL, so the proxy build must come after it (step 10).
9. Run the leak check: `bash ../fan-360-leakcheck/leakcheck.sh .`
10. Build the demo with the proxy URL, last: `AI_PROXY_URL=<worker url> npm run build`. Open `index.html` and confirm the line `<meta name="ai-proxy" content="...">` holds your Worker URL, not an empty value. Do not run `npm test` or `npm run build` again before you push, or the URL is lost.
11. Push.

## Reading what prospects asked

Run `npm run questions` to print the latest logged questions and answers (add `-- --limit 100` for more, or `-- --local` for the local database). Rows older than 90 days are deleted automatically. Only a salted hash of the IP is stored.

## Testing locally

1. Copy `worker/.dev.vars.example` to `worker/.dev.vars` and fill in the values there. That file is gitignored.
2. In `worker/`, create the local tables once with `wrangler d1 execute fan360-ai --file schema.sql --local`, then start the Worker with `wrangler dev` (it listens on http://127.0.0.1:8787).
3. Build with `AI_PROXY_URL=http://127.0.0.1:8787 npm run build` and serve the folder with `python3 -m http.server 8000` so the origin matches the allowlist.

## Limits worth knowing

The Worker caps questions at 500 characters, allows 20 chat requests per IP per 10 minutes and 5 segment analyses, and stops answering after 400 requests per UTC day (the panel then shows "AI assistant unavailable right now"). All numbers live in `worker/src/limits.js`. The monthly spend limit on the Anthropic workspace is the backstop.
