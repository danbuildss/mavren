# Automatic running and Telegram (M6, D-020)

Mavren runs on GitHub Actions: `.github/workflows/mavren.yml`. It is free for public repositories on standard runners.

## What it sends, and when

| When | What |
|---|---|
| Every hour | **One alert message**, only when something notable is new: a big price move, a large holder selling, wallets buying 1% of supply or more (grouped into one line), a thinner pool, a fee claim. Each item is sent once, and again only after 24 hours if it is still notable. |
| Every hour | **System notice (not market news):** if the report is DEGRADED or FAILED, why, in plain words. Repeated every 6 hours while the problem lasts, plus one "all good again" when it ends. |
| Once a day, from 08:00 UTC (09:00 UTC+1) | **The daily brief:** a one-line summary, price, trading, liquidity, holders, creator fees, and "what it means". It replaces that run's alerts. |
| Mondays, from 08:00 UTC (09:00 UTC+1) | **The weekly review** (D-028): the week at a glance, the biggest one-hour moves and who pushed them, who traded, depth, holders, creator tax, and the second-pool watch. Sent after the daily brief. If that run is missed, it is still sent within 24 hours. The full review is in the run's `daily-report` download as `weekly-<last day>.md` and `.json`. |
| Whenever a run fails | **System notice** that the run did not finish, with a link to its log (no preview). GitHub also emails the repository owner. |

Messages are written from fixed rules in `src/notify/messages.ts`: every number comes from the report, and no AI writes any text (D-010, D-021). Times are shown in the time zone set in `config/notify.json` (`timeZone`, now UTC+1).

### Alert levels (D-026)
A wallet's move becomes an hourly alert only from **2% of all tokens**. Moves from 1% still appear in the daily brief. To change the level, edit `alertHolderChangePercentOfSupply` in `config/notify.json`; it takes effect from the next run after the change is merged.

### Daily-report archive (D-026)
The run that sends the daily brief also saves that day's full report (`<date>.json` and `<date>.md`) as a download called **daily-report** on the run's page in GitHub (Actions → the run → Artifacts). GitHub keeps it for 90 days. Other runs save nothing.

## What starts each run (D-021)

- **cron-job.org** (free) sends GitHub's "Run workflow" request every hour: `POST https://api.github.com/repos/danbuildss/mavren/actions/workflows/mavren.yml/dispatches` with body `{"ref":"main","inputs":{"task":"run"}}` and headers `Authorization: Bearer <key>`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`, `Content-Type: application/json`. GitHub answers 204.
- **The key** is a fine-grained GitHub token limited to the mavren repository and the **Actions: Read and write** permission. It lives only at cron-job.org. It can start or stop runs and read or delete run logs; it cannot change code or read secrets. It expires on 2027-12-21: create a new one before then and paste it into the cron-job.org job.
- **GitHub's own schedule** (:07 every hour) stays on as a backup. If both fire, the runs wait for each other, and nothing is sent twice.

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

- **Read-only:** the workflow can only read the repository (`permissions: contents: read`) and its own run downloads (`actions: read`, D-029, to fetch the history backup). It has no wallet and no keys other than the bot's.
- **Bot key:** it is part of every Telegram request address, so Mavren never prints it: errors carry only Telegram's status and description, with the key removed. GitHub also masks secrets in logs.
- **Send-only:** the bot only sends. It ignores messages, except that the one-time connect step reads who messaged it.
- **Who can run it:** the workflow runs only from `main`. Pull requests from other people's copies of the repository never receive the secrets.
- **Locked versions:** the actions it uses (checkout, setup-node, cache) are pinned to exact commits.

## History backup (D-029)

- **Once a week** the run saves a checked copy of the database and of what was already sent, as the download **mavren-backup** (kept 90 days, about 7 MB). It holds public chain data only; no secret is in it.
- **When it is used:** only when a run starts without its saved database. The restore checks every file's fingerprint, that the copy is KELD's and at the recorded block, and the history checks. If anything is wrong, it is not used.
- **Restore drill (optional, safe):** **Actions** → **Mavren** → **Run workflow** → under "What to do" choose **restore-drill** → **Run workflow**. It restores the latest backup into a spare copy, fills that copy in from Base, and checks that it ends up the same as the saved database. It never touches the saved database and sends nothing to Telegram. A green tick means the backup works.
- **Spare copy for yourself:** any run that made a backup has **mavren-backup** under **Artifacts**; download it to keep one.

## Known limits, and what to do

- **Late or skipped runs:** GitHub's own schedule started only 1 of about 8 runs on its first night, which is why cron-job.org now starts the runs (D-021). If cron-job.org fails, it emails its account owner; GitHub's schedule still runs when it can. The next run always catches up.
- **A brief network problem with Telegram:** Mavren tries again twice, 3 seconds apart, before giving up on that run (D-024). Anything not sent is sent by the next run. Rarely, a message may then arrive twice.
- **cron-job.org shows 401:** the key has expired or was revoked. Create a new one (mavren only, Actions: Read and write) and paste it into the job's `Authorization` header.
- **Schedule switched off:** GitHub switches off schedules in public repositories after 60 days without any repository activity. It emails a warning first. To turn it back on: **Actions** → **Mavren** → **Enable workflow**.
- **Saved database lost:** if GitHub drops it (a cache unused for 7 days is removed), the next run restores the latest weekly backup (D-029), checks it, and downloads only the blocks after it. If there is no usable backup, it downloads the full history again, which works only while the free history provider still has KELD's first blocks (until about April 2027). No action needed.
- **No daily report by 10:00 UTC:** open **Actions** → **Mavren** and look at the latest run.
