# Architecture and Data Model

The server uses Node.js built-in HTTP and SQLite. The PWA uses browser APIs, a responsive layout and a service worker. The stack keeps local setup small and supports a single persistent app instance. A deployment that needs multiple writers or multiple app replicas should first move the shared storage and operation coordination to infrastructure designed for that topology.

```mermaid
flowchart LR
    PWA[Spanish PWA] --> API[Node HTTP API]
    WA[WhatsApp Cloud API] --> Hook[Signed webhook]
    Hook --> Chat[Assistant]
    API --> Chat
    Chat --> N8N[n8n interpretation webhook]
    N8N --> DS[DeepSeek via OpenRouter]
    API --> S[Scheduling service]
    Chat --> S
    S --> DB[(SQLite)]
```

## Storage

| Records | Purpose |
| --- | --- |
| `employees`, `users`, `credentials`, `sessions` | Employee records, role binding, scrypt password hashes and expiring session token digests |
| `schedules`, `assignments` | Monday week state and editable intervals. Assignments carry optimistic versions. Weeks carry revisions |
| `published_assignments` | Atomic publication snapshots scoped to the authenticated employee |
| `audit_log` | Actor, source, timestamps and before/after payloads |
| `grants`, `bot_identities` | Expiring, single-use activation and messaging link grants and provider identity bindings |
| `conversations`, `confirmations` | Short clarification context, pending operation, expected state and stored result |
| `message_receipts`, `whatsapp_deliveries` | Replayed incoming message protection and WhatsApp reply delivery state |
| `migrations` | Applied schema changes and one-time fictional seeding |

The first database migration retains existing assignments and copies any previously published schedules into snapshots. The demo and real account modes use separate database files by default. A legacy fictional database is rejected in real-account mode.

SQLite uses WAL mode, foreign keys and a write transaction for each schedule mutation, publication and confirmation. The interval rule is `existing.start < proposed.end && proposed.start < existing.end`. Role checks and validation are shared by browser and bot. Week revisions detect any schedule change since a preview. Assignment versions prevent stale edits. An audit write occurs in the same transaction as the related mutation.

The app stores civil dates and `HH:mm` in the bakery timezone. The next shift query scans future published shifts independently of the week selected in the UI. The service worker caches only static files. Authentication and scheduling responses stay out of the cache.

## External boundaries

Meta webhook verification uses its challenge token and validates the HMAC over the original request bytes. Incoming WhatsApp senders resolve through a database identity binding. Web users resolve through the session cookie. A deployment uses an HTTPS origin for secure cookies and origin checks.

n8n executes the OpenRouter request and returns structured intent. Scheduler owns tools that read and write business data. n8n and the model have no database access. They cannot select the actor, confirm a write, or execute SQL. The application sends the request text and bounded conversation context to the model through n8n when configured.
