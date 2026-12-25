# Setup and Deployment

## Local demo and account mode

Use Node.js 24+, copy `.env.example` to `.env`, then run `npm start`. Demo mode binds to localhost by default and uses `data/scheduling.sqlite`. Select a fictional profile and open Asistente to try the fixture interpreter.

To exercise authentic login on localhost, set `APP_MODE=local`, `OWNER_LOGIN` and `OWNER_PASSWORD` (at least 12 characters). This mode uses a separate `data/accounts.sqlite` by default. The owner credentials bootstrap the first owner only. Use Equipo to create an employee and generate their one-use activation code. Share the code and username privately. The employee sets their password via Activar mi cuenta. Generating an invitation for an existing login also supports account recovery. Completing activation revokes that account's sessions and WhatsApp links.

## Run Scheduler and n8n with Docker Compose

Use Docker with the Compose plugin. From the repository root:

```sh
docker compose up --build -d
docker compose ps
```

Open Scheduler at [localhost:3000](http://localhost:3000) and the n8n editor at [localhost:5678](http://localhost:5678). Create the n8n owner account in the editor on first use. Both services bind to loopback on the host and persist their data in separate volumes. This stack uses fictional Scheduler profiles. It is designed for local development and does not receive external WhatsApp callbacks. Use `docker compose down` to stop it and keep the volumes.

When the n8n workflow is active, copy `.env.example` to `.env.local-stack` and set the two Scheduler variables below. Store the OpenRouter key directly in n8n's credential store. The n8n webhook secret is a different value.

```dotenv
N8N_WEBHOOK_URL=http://n8n:5678/webhook/scheduler-interpret
N8N_WEBHOOK_SECRET=
```

Apply the settings with `docker compose --env-file .env.local-stack up -d scheduler`. Inside the Scheduler container, `n8n` is the Compose service name. If Scheduler runs with `npm start` on the host, use `http://localhost:5678/webhook/scheduler-interpret` instead. Keep `.env.local-stack` and all live credential values out of Git. Optional Compose overrides include `SCHEDULER_PORT`, `N8N_PORT` and `N8N_VERSION`.

On Linux, `npm run check:n8n` runs an isolated integration check on the n8n image using the actual workflow and a local OpenRouter fixture. It creates temporary fixture credentials and deletes the temporary container and data when done. To use an existing n8n executable on the same machine, set `SCHEDULER_N8N_BIN` to its path.

## Connect n8n and OpenRouter

1. Import [the workflow](../n8n/interpretation.json) in n8n.
2. In **Interpretation webhook**, select a Header Auth credential named `x-scheduler-secret` with a long random value. Configure the same value as `N8N_WEBHOOK_SECRET` in Scheduler.
3. In **Interpret with DeepSeek**, select a separate Header Auth credential. Set its name to `Authorization` and value to `Bearer <OpenRouter API key>`. Select a DeepSeek model with tool calling available to your OpenRouter account in that node's JSON body. The workflow ships with `deepseek/deepseek-v3.2`.
4. Activate the workflow. Set `N8N_WEBHOOK_URL` to the active workflow URL ending in `/webhook/scheduler-interpret`. Restart Scheduler and test the assistant from the PWA.
5. Review your OpenRouter provider settings, retention and data-sharing terms before sending staff messages. The workflow is configured to avoid saving execution payloads. Validate the n8n instance's retention settings as well.

## Connect WhatsApp Cloud API

1. Configure a WhatsApp-enabled Meta app and business phone number. Set `MESSAGING_PROVIDER=whatsapp`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` and a Graph version supported by your Meta app in `WHATSAPP_GRAPH_VERSION`.
2. Register `https://<scheduler-host>/api/webhooks/whatsapp` as the callback. Use the configured verify token for Meta's challenge and subscribe to the `messages` field. Ensure the server can reach Meta Graph API and n8n.
3. The signed-in user chooses **Vincular WhatsApp** in Scheduler and sends the generated `VINCULAR <code>` to the bakery number. The one-use code expires after 10 minutes.
4. With a test sender, ask for a schedule, propose a change, confirm it, and verify the draft in Scheduler. Publish and verify the employee's personal view. Use Meta's test phone and test recipient setup for the first live validation.
5. Incoming text events for the configured number are supported. Scheduler replies in the user-initiated conversation window. If Meta reports delivery errors, review Graph account access and the sender/recipient configuration. Business-initiated templates are outside this integration.

## Host the PWA

Use one persistent Node process or the included Dockerfile. Configure `APP_MODE=production`, `HOST=0.0.0.0`, `PORT=3000`, an exact HTTPS `APP_ORIGIN`, a database path on a persistent volume, and bootstrap credentials on the first run. Put the process behind a TLS reverse proxy and restrict direct access to its HTTP listener. The browser uses the configured origin for change requests. PWA installation requires HTTPS or localhost.

```sh
docker build -t miga-turnos .
docker volume create miga-data
docker run --name miga-turnos --restart unless-stopped \
  --env-file .env.production -p 127.0.0.1:3000:3000 \
  -v miga-data:/app/data miga-turnos
```

Use a secret manager or an untracked environment file, and make the SQLite directory writable by the app user. Reserve the local-mode and production-mode files for real accounts. Do not reuse a demo database. Back up using SQLite's online backup or stop the process before copying the database and its WAL-related files. Verify restoration and volume permissions before switching the deployment to live data. The application blocks access to the data path from HTTP.

The Meta handler currently processes text events and attempts the reply during the webhook request. Repeated delivery reuses the stored operation result. External reply delivery may repeat if Meta receives a reply just before a network failure. A high-volume installation should move reply delivery to a durable worker and monitor failures separately. The sample deployment targets a single bakery and a single app instance.
