# Finance Space

Finance Space is a personal finance app for tracking spending, forecasting monthly bills and recording shared expenses. Each user has a separate workspace. The web interface supports Brazilian Portuguese and English, light and dark themes, and seven display currencies.

The frontend uses Vue 3, TypeScript, Pinia and Vite. The NestJS API uses PostgreSQL in production and can run locally with embedded PostgreSQL through PGlite. AI, Telegram and email delivery are optional.

[Run locally](#run-locally) · [Features](#features) · [Deploy](#hosted-deployment) · [AI and Telegram](#ai-and-telegram) · [Backups](#backup-and-recovery) · [Development checks](#validation-and-builds)

## Run locally

Use Node.js 22.12 or newer and npm. Run all commands from the repository root. The examples use PowerShell on Windows. On macOS or Linux, use `npm` in place of `npm.cmd`.

```powershell
npm.cmd ci --include=dev
npm.cmd run dev
```

1. Open [the local app](http://127.0.0.1:5173) and register an account. Passwords must be 10–128 characters long.
2. Create a bank or cash account and enter its opening balance **before** the first month's transactions. Add any cards, categories and people you want to use.
3. Add a transaction and check **Overview** and **My month**. Use the month picker to change the reporting period.

Vite uses port 5173 and forwards `/api` to `127.0.0.1:3000`. Keep both ports available. If you change the API port, update [the Vite proxy](frontend/vite.config.ts) as well.

No Docker, cloud account or `.env` file is required for local use. For custom settings, copy [backend/.env.example](backend/.env.example) to `backend/.env` and restart the API.

**Where the data goes.** Outside production, an unset `DATABASE_URL` selects PGlite. Its default directory is `backend/data/postgres`. Keep this folder across restarts and upgrades. Only one process can open it at a time. Setting `DATABASE_URL` selects another database. To move existing accounts and records, use [backup and recovery](#backup-and-recovery).

## Features

| Area                               | How it works                                                                                                                                               |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Overview                           | Compare expected income, expenses, investments and third-party shares. Select a month in the chart to see its totals.                                      |
| My month                           | Review planned and recorded entries. Posting a forecast replaces that occurrence for the month. Later schedule edits preserve posted amounts.              |
| Calendar                           | Select a day to review cash flows, payments and credit card due dates. Expand a statement to see its charges and outstanding balance.                      |
| Accounts and cards                 | Track cash balances, transfers, card limits, projected invoices and bank-reported totals. Record the invoice payment separately to debit the bank account. |
| Recurring entries and installments | Plan monthly income, subscriptions and installment purchases. A different final installment can absorb rounding differences.                               |
| People and settlements             | Assign a share to a saved person. Record reimbursements separately when money actually changes hands. People are contacts within your workspace.           |
| Reports                            | Compare reporting months and category totals. Sort the tables independently of chart order.                                                                |
| Meal allowance and goals           | [Reconcile a separate benefit balance](#meal-allowance-balance) and [track contributions](#track-a-savings-goal).                                          |
| Optional AI                        | Review weekly or monthly summaries and confirm proposed entries in a private Telegram chat.                                                                |

A transaction's **date** determines when it affects cash. Its **reporting month** determines where it appears in plans and invoices. A planned amount can differ from the amount available in your bank. See [architecture and financial rules](docs/architecture.md) for the calculation details.

### Read the financial calendar

Open **Calendar** and use the month selector at the top. Select a day to filter the agenda, **Today** to return to the current date or **Full month** to clear the selection. The eye button shares the dashboard's privacy setting. Monthly totals include planned and recorded amounts, even when the agenda is filtered.

- **Inflows and direct outflows** follow movement dates and include scheduled entries, investments and signed settlements. Transfers are visible but leave the combined cash total unchanged. Meal allowance and goal contributions stay separate.
- **Statements** group card purchases, subscriptions and installments by card and reporting month. The bank's reported amount takes precedence over the forecast. A payment of 200 on the 5th toward a statement of 800 due on the 18th shows 200 on the 5th and 600 on the 18th. Expand the statement to check the breakdown. Only posted or paid payments reduce the outstanding amount.
- Set **Cards → Due day** to place a statement on the calendar. Short months use their last day when necessary. Statements without a due day and planned installments without a card or date appear under **Undated**.

### Simulate an installment purchase

Open **Simulator** or select **Simulate purchase** under **Installment plans**. Enter the purchase price, first reporting month and number of installments (2–600). Optionally select a card and add a down payment dated no later than the first installment month. Use **Compare another option** to compare two terms and monthly rates for the same purchase.

The preview shows monthly available balances before and after the purchase, negative months, interest and total cost. If you select a card, it also shows projected invoices and flags months above the saved limit. This compares monthly purchases with the limit. Your bank may reserve more credit for future installments.

Leave the rate blank for interest-free payments. A monthly rate uses a fixed-payment annuity on the price remaining after the down payment. The estimate excludes fees and taxes. The last installment absorbs rounding differences.

Only **Confirm installment plan** saves records. It creates one schedule and, if applicable, a separate planned down payment in **Transactions**. Mark that entry paid when the money leaves your account. Editing or deleting the schedule later leaves the separate entry unchanged.

### Language and currency

Choose a language on the login or registration screen. Signing in restores the language saved for that account. Change either preference independently in **Settings** (**Configurações**).

- **Account language** (**Idioma da conta**) controls interface text and date and number formatting. User-entered names and notes keep their original text.
- **Account currency** (**Moeda da conta**) supports BRL, USD, EUR, GBP, CAD, AUD and CHF. **Changing currency keeps the same numeric amounts.** For example, 100.00 BRL becomes 100.00 USD on display. There are no exchange rates or per-entry currencies.

Both preferences are saved on the server and included in encrypted backups. Older backups without these fields default to `pt-BR` and BRL. The selected currency applies to displayed values, CSV amounts, Telegram previews and new AI summaries. Saved reports keep their original text. The theme preference is local to the browser.

### Dashboard privacy and refresh

The eye button reveals or hides dashboard amounts and the chart. They start hidden on page load and after an account change. Descriptions, category names and other screens can still show private information.

**Refresh data** reloads financial records and the selected month's totals while keeping the current filters and sorting. Returning to a visible tab also triggers a refresh, subject to a five-second throttle. Use this after confirming a Telegram entry. The refresh button makes financial read requests only.

### Data entry and exports

Use **Settings → Financial history** to view archived records. The current app has no file import or upload endpoint.

| Format                | Where to get it                                                | Contents                                                                                                                              |
| --------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| CSV                   | Download button on a resource list                             | Visible rows in the current sort order, with localized labels and formatted values.                                                   |
| JSON                  | **Settings → Export my data** or **Reports → Export all data** | All financial records for the signed-in account across all months, including goals and contributions. Amounts use integer hundredths. |
| Encrypted `.fsbackup` | [Administrator command](#backup-and-recovery)                  | All users, financial records, preferences, legacy import metadata and completed AI reports.                                           |

CSV and JSON downloads contain sensitive data in plain text. Neither includes login credentials, integration keys or AI reports. Only `.fsbackup` files work with the restore command.

### Meal allowance balance

The allowance has its own ledger, separate from salary, bank balances, cards and settlements.

- **Previous balance** includes all earlier credits, purchases and signed corrections.
- **Monthly result** equals credits minus purchases plus signed corrections for the selected month.
- **Accumulated balance** equals previous balance plus monthly result.

Search and **All months** affect the table and its footer. The summary cards always use the selected reporting month.

To reconcile a missing purchase or an opening balance, select the month, choose **Correct balance** (**Corrigir saldo**), enter the actual remaining balance and review the difference. Include any credit already recorded. The calculation includes **every movement through that month**, even future-dated ones in the same month. If the balance changes before confirmation, refresh the calculation and review it again.

For example, correcting 500.00 to 120.00 records a −380.00 adjustment. A subsequent 672.00 credit brings the balance to 792.00 before further purchases. A matching balance creates no adjustment. Corrections remain editable and appear in exports. Editing earlier entries can still change later balances.

### Track a savings goal

1. Open **Goals → New goal** (**Metas → Nova meta**). Enter a target and optionally a monthly plan and deadline.
2. Select **Add contribution** whenever you set money aside. A contribution of 100 toward 5,000 gives 2% progress.
3. Use **View history** to edit or remove contributions. Remove all contributions before deleting a goal.

Progress counts all contributions regardless of the selected month. The progress bar stops at 100%, while the saved amount can exceed the target. Monthly plans do not create contributions automatically. Record actual bank movements separately in **Transactions**.

## Hosted deployment

For a single web service, run the following commands from the repository root. The API serves the built Vue application and `/api` on the same origin.

| Setting        | Value                                                                                                  |
| -------------- | ------------------------------------------------------------------------------------------------------ |
| Build command  | `npm ci --include=dev && npm run build`                                                                |
| Start command  | `npm start`                                                                                            |
| Node.js        | 22.12 or newer                                                                                         |
| `NODE_ENV`     | `production`                                                                                           |
| `HOST`         | `0.0.0.0` for a hosted web service                                                                     |
| `PORT`         | Use the port supplied by the host. The fallback is `3000`.                                             |
| `APP_ORIGIN`   | The public HTTPS origin, such as `https://example.com`, without a trailing slash, path or query string |
| `DATABASE_URL` | Private PostgreSQL connection string for the target database                                           |
| `TRUST_PROXY`  | Optional number of trusted proxy hops. Match the actual proxy configuration.                           |

**Database setup.** Production requires PostgreSQL and an HTTPS origin. The API applies migrations at startup. The database principal needs permission to manage the schema and create and grant the `finance_space_runtime` role. Verify those permissions with the chosen provider. No separate authentication service is required.

**TLS.** Configure verified TLS according to the database provider. `DATABASE_SSL=true` passes `rejectUnauthorized: true` to the PostgreSQL driver. [node-postgres documents](https://node-postgres.com/features/ssl) that `sslmode`, `sslcert`, `sslkey` or `sslrootcert` in the connection string can replace that configuration. Check the effective settings and CA requirements before deploying.

**Email recovery.** Configure `SMTP_HOST` and `SMTP_FROM`. The default `SMTP_PORT` is 587. Port 465 uses implicit TLS. Set `SMTP_USER` and `SMTP_PASSWORD` if the relay requires authentication. Without SMTP, password recovery displays a configuration message. With SMTP, the API returns a generic response before looking up the account and sending the email in the background. A response does not confirm delivery. Requests within ten minutes preserve the existing link. Links expire after 30 minutes. A successful password reset revokes existing sessions.

**After deployment**, sign in over HTTPS, create a test record and confirm it survives a service restart. Configure [AI and Telegram](#ai-and-telegram) only if needed. On [Render's free web services](https://render.com/docs/free), the first request after an idle period can take about a minute while the service starts. This also affects bot replies.

### iPhone Home Screen

In Safari, open the deployed HTTPS site, choose **Share → Add to Home Screen** and enable **Open as Web App** if available. The [manifest](frontend/public/manifest.webmanifest) requests standalone display, starts at `/dashboard` and covers paths under `/`. If an older shortcut opens internal pages in Safari, remove it and add it again. External links may still open a browser. Finance Space requires a network connection and does not send push notifications.

## AI and Telegram

Each user supplies their own DeepSeek, OpenRouter or NanoGPT API key. AI insights work without Telegram. For chat entries, the deployment uses one shared bot and each user links a private Telegram account.

For [NanoGPT](https://docs.nano-gpt.com/introduction), copy the exact text model ID from its catalog and choose a model that supports [JSON output](https://docs.nano-gpt.com/api-reference/endpoint/chat-completion). The app uses the key's billing mode. Check the key settings before testing, especially if you want subscription-only usage. Finance Space disables NanoGPT context memory and web search and rejects `:online` model suffixes. Switching providers requires a new key and turns off insights until you enable them again.

### OpenRouter privacy

Choose a text model with JSON support. Remove `:online` from any existing model ID and save again. Finance Space blocks this suffix before sending data and asks OpenRouter to disable the web plugin on every request. Turn off web search in your [OpenRouter plugin settings](https://openrouter.ai/docs/guides/features/plugins) too. An organization can enforce settings that override individual requests.

To restrict routing further, select **Request zero data retention (ZDR)** in **AI integration** and save. The option starts off for existing accounts. When enabled, it applies to connection tests, Telegram and insights. Check [OpenRouter privacy settings](https://openrouter.ai/docs/guides/features/zdr) for safety retention exceptions. Fewer providers may be available. If no route meets your requirements, choose another compatible model. Finance Space never retries with weaker privacy settings.

### Configure the server

Set `INTEGRATION_ENCRYPTION_KEY` on the backend to the base64 encoding of 32 random bytes. Generate it once in a private terminal.

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Store the key in a password manager and keep it stable across deployments. Replacing it makes saved provider keys unreadable. Users would have to enter their keys again. Deploy with this setting alone for insights, or complete the bot setup below.

### Connect a Telegram bot

Use `/newbot` in [BotFather](https://t.me/BotFather). Set the following backend variables in addition to the encryption key.

| Variable                  | Value                                                                                                     |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| `TELEGRAM_BOT_TOKEN`      | HTTP API token issued by BotFather                                                                        |
| `TELEGRAM_BOT_USERNAME`   | Bot username without `@`                                                                                  |
| `TELEGRAM_WEBHOOK_SECRET` | A separate secret you generate yourself. The app requires 32–256 letters, digits, underscores or hyphens. |
| `APP_ORIGIN`              | The public HTTPS origin configured under [Hosted deployment](#hosted-deployment)                          |

Generate the webhook secret independently of the token and encryption key.

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Deploy the configured server first. Then register the [Telegram webhook](https://core.telegram.org/bots/api#setwebhook) from a fresh PowerShell session at the repository root with development dependencies installed. Replace the example origin. Paste secrets **only at the hidden prompts**. Registration needs neither the encryption key nor a shell on the host.

```powershell
$env:APP_ORIGIN = 'https://YOUR-SERVICE.onrender.com'
$telegramBotToken = Read-Host 'Paste the BotFather token' -AsSecureString
$env:TELEGRAM_BOT_TOKEN = [System.Net.NetworkCredential]::new('', $telegramBotToken).Password
$telegramWebhookSecret = Read-Host 'Paste the same webhook secret saved on the server' -AsSecureString
$env:TELEGRAM_WEBHOOK_SECRET = [System.Net.NetworkCredential]::new('', $telegramWebhookSecret).Password
npm.cmd run telegram:webhook -w backend
Remove-Item Env:TELEGRAM_BOT_TOKEN, Env:TELEGRAM_WEBHOOK_SECRET, Env:APP_ORIGIN
Remove-Variable telegramBotToken, telegramWebhookSecret
```

Success prints `Telegram webhook registered. Pending updates were preserved.` The script registers `/api/integrations/telegram/webhook` for messages and callback queries with two connections. The hosted API handles delivery after you close the terminal. Repeat registration if the origin, bot token or webhook secret changes. Use a separate bot for testing to avoid redirecting production messages.

### Connect your account and test

1. Open **Settings → AI integration** (**Configurações → Integração IA**). Select DeepSeek, OpenRouter or NanoGPT, enter a model ID that supports JSON output and supply your provider API key. Review the data-sharing notice, check the consent box and select **Save AI settings**.
2. Select **Test saved settings**. This can consume provider credits. Wait at least ten seconds before sending a test entry.
3. Select **Generate connection link**, then **Open bot in Telegram** and tap **Start**. Keep the link private. It expires in ten minutes.
4. Return to the integration page and select **Refresh connection**. Check the Telegram name and numeric account ID. Select **Confirm my Telegram account** only if both match. Otherwise use **Cancel pending connection**. This links a Telegram identity across devices. Sending `/start` alone does not identify a Finance Space user.
5. Send `Groceries 50 using meal allowance` in the private chat. Review the preview and choose **Cancel / correct** to test without saving an entry. Use `/help` for examples or `/disconnect` to unlink your account.

### Ask questions and simulate purchases in Telegram

Type `/` in the private chat to see [Telegram command suggestions](https://core.telegram.org/bots/features#commands). Tapping a suggestion sends it immediately. Select `/simular` or `/simulate` for instructions, or type the complete simulation to run it. The menu uses English when Telegram is set to English and Portuguese otherwise. Replies follow the Finance Space account language. Both command sets work regardless of language. The link and disconnect actions stay outside the menu to avoid accidental changes.

On production startup, a configured backend publishes the private chat menus via [setMyCommands](https://core.telegram.org/bots/api#setmycommands). This replaces any custom commands for the same scope and languages. Existing deployments need no new secrets or webhook registration. A failed sync logs a warning and retries on the next startup. Manual commands remain available.

Once linked, the private chat can show account figures. Responses remain in Telegram. Send `/disconnect` to end access. Removing an AI key still leaves the shortcuts available. Send `/help` to see examples in your account language.

| Portuguese              | English                      | Result                                                                               |
| ----------------------- | ---------------------------- | ------------------------------------------------------------------------------------ |
| `/resumo`               | `/summary`                   | Monthly forecast, including investments, third-party shares and planned free balance |
| `/saldo`                | `/balance`                   | Recorded account balances and planned monthly free balance                           |
| `/gastos`, `/receitas`  | `/expenses`, `/income`       | Posted and paid transactions by date, compared with the previous period              |
| `/vale`                 | `/allowance`                 | Meal allowance balance, credits, purchases and corrections                           |
| `/faturas`, `/parcelas` | `/invoices`, `/installments` | Card invoices or installment payments for the reporting month                        |
| `/acertos`, `/metas`    | `/settlements`, `/goals`     | Outstanding settlements or lifetime goal progress                                    |
| `/simular 1500 10x`     | `/simulate 1500 10x`         | A purchase of 1500 in ten interest-free installments                                 |

Shortcuts use no AI credits. Append a month such as `/expenses 2027-01` or `/simulate 1500 10x 1.5% 2027-01` for a monthly interest rate and first reporting month. Goals always include all contributions. The default month follows São Paulo time. Current-month spending and income compare through today with the equivalent days last month. Forecasts and meal allowance are separate.

With a provider key, ask a complete question such as `Quanto gastei com alimentação este mês?` or `What if I buy a monitor for 1500 on card Blue with 200 down, comparing 6 interest-free installments with 12 at 1.5% monthly?` The AI interprets the message using the same limited catalog as entries. The backend computes the answer locally without sending account balances, transaction history or simulation results to the provider.

Questions and simulations are read-only. They create no drafts or financial records. Lists show up to ten items. The [purchase simulator](#simulate-an-installment-purchase) calculates both options over their full terms. Telegram shows the first 12 rows, lowest balances and warnings for the whole period. Use the website to review the full schedule and register a purchase.

### Record entries by chat

Send one complete text message of up to 1,500 characters. Replace the example account, card and person names with your own. Use amounts in your account's display currency. Specify the date and reporting month if needed, especially the first invoice month for a card purchase. Check suggested names carefully. For instance, `ML` may suggest a saved Mercado Pago card.

Send up to **six entries** in one message, in a sentence or one per line. For example, `Padaria 12,50 e mercado 70,50, ambos no VA` makes two meal allowance drafts. You can also mix payment methods, as in `Lunch 22 on meal allowance, fuel 80 on card Blue and coffee 7 from Checking`. A shared purchase or installment plan counts as one item.

Check that every item appears once with the right payment method. **Review** opens an individual draft to confirm or cancel. Return to the original preview to handle the others. **Confirm all pending** and **Cancel all pending** skip previously handled items. Very long previews require individual confirmation. If the bot asks for clarification instead of showing buttons, resend the entire corrected list.

| Example message                                                                                    | Result after confirmation                                     |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `Shoes 300 on card Blue`                                                                           | One card purchase                                             |
| `Shoes 300 on card Blue in 3 installments`                                                         | Three installments of 100                                     |
| `Shoes on card Blue, 3 installments of 300`                                                        | A schedule totaling 900                                       |
| `Streaming 30 monthly on card Blue, day 10`                                                        | A monthly expense forecast                                    |
| `Received 20 for a sale into Checking`                                                             | One receipt in a bank account                                 |
| `Salary 3000 monthly into Checking, day 5`                                                         | A monthly income forecast                                     |
| `Mercado 50 no vale alimentação` or `Crédito de 672 no VA`                                         | A purchase or credit in the meal allowance ledger             |
| `ParticipantA, shoes 300 on card Blue`                                                             | A purchase assigned to a registered person                    |
| `Gas 150, me, ParticipantA and ParticipantB on card Blue in 3 installments, ParticipantA pays 50%` | Three schedules totaling 150, with shares of 25%, 50% and 25% |

Review the type, amounts, payment method, dates, category and participants before tapping **Confirm**. Drafts expire after 24 hours. For corrections, cancel and resend a complete message. Each message is independent. The bot cannot process photos, audio, transfers or reimbursements.

- **Installments** require a credit card and 2–600 payments. The last payment absorbs rounding differences. For example, 100 divided by three becomes 33.33, 33.33 and 33.34. Edit the schedule or post and adjust one occurrence in **My month**. A confirmed schedule does not also charge the full purchase price.
- **Monthly entries** create forecasts. Post each occurrence to record the actual amount. Income needs a destination account. Monthly schedules cannot be combined with installment plans.
- **Meal allowance** supports one-time purchases and credits without accounts, cards, categories or participants. Make [balance corrections](#meal-allowance-balance) on the website.
- **Shared purchases** support ordinary expenses and installments. Register contacts under **Settings → People**. Name 2–8 participants and include yourself explicitly if you participate. Omit percentages for equal shares. Otherwise use positive percentages with up to two decimal places. Unspecified participants divide the remainder equally. If every share is specified, the total must be 100%. Fixed-amount splits are unsupported.
- **Confirmation** saves all shares together, one record or schedule per participant. The server allocates cents to preserve each person's total and each month's invoice. No reimbursement is recorded automatically. Editing one share later leaves the others unchanged.

### Weekly and monthly AI insights

Insights start disabled. Under **Settings → AI integration**, review the separate sharing notice, change the checkbox and select **Confirm insights preference**. Only the confirmation saves the change. Disabling insights stops new analyses and preserves completed reports.

Open **AI insights** and choose **Weekly insights** or **Monthly insights**. The first visit to each section for a new period can spend credits. The app uses the previous Monday–Sunday week or previous calendar month in `America/Sao_Paulo`, independently of the global month picker. There is no scheduled generation, automatic backfill or Telegram delivery.

Successful reports are reused across devices and retain their original text. History shows up to 52 recent attempts across both periods. Failed requests can consume credits. To retry, acknowledge the cost and request another attempt. Interrupted attempts become eligible after two minutes. The app makes no automatic paid repair calls.

The provider receives aggregates for the closed period and its comparison period, category totals, third-party shares, meal allowance figures, cash balances, forecasts for the current and next two months and goal progress. The server replaces category and goal names with codes and restores labels locally. The summary omits individual entries, notes and login details. Missing transactions and archived records without reliable dates can limit comparisons. Check the figures before acting on a suggestion.

### Privacy and operating limits

- Provider keys are encrypted with AES-256-GCM and bound to the owner. The API never sends a saved key back to the browser. The server can decrypt it for provider calls.
- Telegram receives chat messages. For interpretation, the AI provider receives the message text, IDs and names of the user's accounts, cards and categories, and IDs and matching name words for people mentioned in the message. The reference limit is 300. Keep unrelated private details out of messages. OpenRouter requests disable provider fallbacks and request providers that disallow data collection. Check the provider's own retention terms.
- Each account can make one AI call per ten seconds and 100 per database day across tests, Telegram and insights. Failed calls also count. The output limit is 800 tokens for tests, queries and simple entries, 3,000 for possible batches (multiple numbers or lines), and 2,200 for insights. Reviewing or confirming drafts uses no AI credits. Set spending limits with the provider.
- Group chats and unlinked users cannot invoke AI. The queue admits up to 20 updates per minute and eight outstanding updates per Telegram identity. The worker runs while the API is awake and stops after six attempts per job. A reply can repeat after a restart. Repeated confirmation of the same draft cannot duplicate the entry.
- Terminal jobs clear private payloads and replies. Update IDs remain for deduplication. The worker removes drafts 30 days after expiry and inactive actor rows after 30 days if no jobs reference them. See [integration architecture](docs/architecture.md#optional-ai-and-telegram-integration) for ownership checks and upgrade behavior.

## Backup and recovery

The administrator CLI creates a password-protected backup of **all users**. It includes password hashes, language and currency preferences, financial records, legacy import metadata and completed insight reports. It excludes sessions, reset tokens, AI credentials and consent settings, Telegram links, drafts and queued updates.

**Check the database before each command.** The CLI reads the current shell environment and `backend/.env`. A local shell does not inherit variables from a hosted service. To back up hosted PostgreSQL, configure its `DATABASE_URL` and TLS settings in the environment running the command. An unset URL in development selects local PGlite. Stop the local API before accessing its PGlite directory.

### Create a backup

Use a fresh PowerShell session. Choose a unique password of at least 16 characters and keep it separately. There is no password recovery for backups.

```powershell
$backupSecret = Read-Host 'New backup password' -AsSecureString
$env:BACKUP_PASSWORD = [System.Net.NetworkCredential]::new('', $backupSecret).Password
npm.cmd run backup -w backend
Remove-Item Env:BACKUP_PASSWORD
Remove-Variable backupSecret
```

The command writes a timestamped `.fsbackup` file under `backups/` at the repository root. It uses scrypt to derive the encryption key and AES-256-GCM to encrypt the contents. Keep a protected copy off-site and regularly test recovery. Configure daily backups separately with the hosting provider or a scheduler. The app includes no automatic backup job.

### Restore to a separate database

1. Configure a **new, empty target database** and check that the shell points to that target. Stop applications writing to it. The CLI runs startup migrations and refuses to restore if any users already exist. It cannot merge accounts.
2. Replace the example filename below with the actual backup filename. Paths are resolved from the `backend` workspace. Use the original backup password.

```powershell
$backupSecret = Read-Host 'Existing backup password' -AsSecureString
$env:BACKUP_PASSWORD = [System.Net.NetworkCredential]::new('', $backupSecret).Password
npm.cmd run backup -w backend -- restore ../backups/your-backup.fsbackup
Remove-Item Env:BACKUP_PASSWORD
Remove-Variable backupSecret
```

3. Start the app against the restored database. Sign in again and verify balances, preferences and history before switching traffic. To resume integrations, re-enter provider keys, reconnect Telegram and opt in to insights again as needed.

## Data protection

Sign-in creates a seven-day server session with an HttpOnly cookie. Signing out or switching users clears other signed-in tabs on the same origin. Protected requests include the account ID expected by the tab. The API checks it against the authenticated session to prevent a stale tab from using a different account.

Finance operations run with a restricted PostgreSQL role and owner-scoped row-level security. The trusted maintenance connection can access data across accounts for authentication, migrations and backups. Administrators with server or database access can read sensitive information. See [security and operations](docs/architecture.md#security-and-operations).

Keep secrets in the server environment. Never put them in `VITE_*` variables, examples, screenshots or commits. Use the ignored `exports/` and `backups/` directories for private files. Arbitrary JSON files elsewhere can still be tracked. Review staged files, Git history and commit author information before publishing.

## Validation and builds

Run checks from the repository root after installing dependencies.

| Command                      | Purpose                                                                                                                                |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `npm.cmd test`               | Build and test the backend, including calculations, authentication, migrations and persistence with PGlite.                            |
| `npm.cmd run test:privacy`   | Check frontend privacy and rendering behavior.                                                                                         |
| `npm.cmd run typecheck`      | Type-check Vue and compile the backend.                                                                                                |
| `npm.cmd run format:check`   | Check formatting. On Windows, append `-- --end-of-line auto` to tolerate checkout line endings.                                        |
| `npm.cmd run audit:security` | Scan source and reachable Git history for common secret patterns and private artifacts.                                                |
| `npm.cmd audit`              | Check installed dependencies against advisories from the configured npm registry.                                                      |
| `npm.cmd run build`          | Build the backend and frontend.                                                                                                        |
| `npm.cmd start`              | Serve the built application at [the local API origin](http://127.0.0.1:3000) with default settings. Stop the development server first. |

For a personal-reference scan, store a JSON array of search terms in an ignored local file. Run `npm.cmd run audit:security -- --private-terms-file backups/private-terms.json`. The scanner checks content, paths and commit messages, ignoring case and accents. A clean scan cannot guarantee the absence of private data.

Tests use mocked AI providers and Telegram delivery. Verify database permissions, HTTPS, email delivery and any enabled integrations in the target environment. Use the [chat test](#connect-your-account-and-test) to check the deployed bot.
