# Automatic running and Telegram (M6, D-020)

Mavren runs on GitHub Actions: `.github/workflows/mavren.yml`. It is free for public repositories on standard runners.

## What it sends, and when

| When | What |
|---|---|
| Every hour (at about :07 UTC) | **Alerts:** each new notable item (a big price move, a depth drop, a holder change of 1% of supply or more, a fee claim). Each one is sent once, and again only after 24 hours if it is still notable. |
| Every hour | **Status problems:** if the report is DEGRADED or FAILED, the reasons. This is repeated every 6 hours while the problem lasts, plus one "back to VERIFIED" message when it ends. |
| Once a day, from 08:00 UTC | **The daily report.** If GitHub starts the 08:07 run late, the report goes in the next run that day. |
| Whenever a run fails | **"Mavren run FAILED"**, with a link to the run's log. GitHub also emails the repository owner. |

- **Timing:** `config/notify.json`.
- **Notable thresholds:** `config/report-thresholds.json`.
- **State:** what has already been sent is remembered in `data/notify-state-<market>.json`, which is saved between runs together with the database.

## One-time setup (founder)

You need two GitHub secrets. Never paste either into a chat, an issue or a file.

1. **Save the bot key.**
   1. In Telegram, open **@BotFather** and find your bot (`/mybots`) → **API Token**, and copy the key.
   2. In GitHub, open the `mavren` repository → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**.
   3. **Name:** `TELEGRAM_BOT_TOKEN`. **Secret:** paste the key. Press **Add secret**.
2. **Connect your chat.**
   1. In Telegram, open your bot and send it any message, for example "hi".
   2. In GitHub, open **Actions** → **Mavren** (left) → **Run workflow** → choose **connect-telegram** → **Run workflow**.
   3. Within a minute your bot sends you a message with your chat ID. The ID is never written to the public log.
3. **Save the chat ID:** in the same Secrets page, add a secret named `TELEGRAM_CHAT_ID` with the number from that message.
4. **Test it:**
   1. Run the workflow with **run**. You should get the alerts that are currently due, or nothing if none are due.
   2. Run it with **test-failure**. You should get "Mavren run FAILED".

From then on it runs every hour by itself.

**If someone else messages the bot before you connect,** the connect step refuses to choose and sends nothing. Wait 24 hours, or create a new bot, and try again.

## Safety

- **Read-only:** the workflow can only read the repository (`permissions: contents: read`). It has no wallet and no keys other than the bot's.
- **Bot key:** it is part of every Telegram request address, so Mavren never prints it: errors carry only Telegram's status and description, with the key removed. GitHub also masks secrets in logs.
- **Send-only:** the bot only sends. It ignores messages, except that the one-time connect step reads who messaged it.
- **Who can run it:** the workflow runs only from `main`. Pull requests from other people's copies of the repository never receive the secrets.
- **Locked versions:** the actions it uses (checkout, setup-node, cache) are pinned to exact commits.

## Known limits, and what to do

- **Late or skipped runs:** GitHub may start a scheduled run late at busy times, or very rarely skip one. The next hourly run catches up.
- **Schedule switched off:** GitHub switches off schedules in public repositories after 60 days without any repository activity. It emails a warning first. To turn it back on: **Actions** → **Mavren** → **Enable workflow**.
- **Saved database lost:** if GitHub drops it (a cache unused for 7 days is removed), the next run downloads the full history again. That takes about 8 minutes and needs no action.
- **No daily report by 10:00 UTC:** open **Actions** → **Mavren** and look at the latest run.
