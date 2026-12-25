# Architecture and Data Model

## Decision

The first vertical slice uses Node.js 24 built-in HTTP and SQLite APIs and a small browser client with no build step or third-party runtime dependencies. SQLite makes the demo persistent and lets the browser and future messaging agent share one backend. The current local demo is single-process; production concurrency, authentication, backups, and deployment requirements need a separate review.

The HTTP API is the boundary for permission checks and business rules. The browser does not connect directly to SQLite. Future n8n workflows will call the same operations through a secured service interface; the model will only select a tool and provide validated arguments.

## Components

1. PWA client: Spanish responsive interface, schedule navigation, assignment dialog, and employee view.
2. Node HTTP server: static PWA shell, cookie sessions for local demo users, JSON API, and validation.
3. SQLite database: employees, schedules, assignments, users, sessions, and audit records.
4. Planned agent adapter: n8n receives Spanish messages, calls DeepSeek through OpenRouter for interpretation, then invokes shared API operations. Provider adapters remain independent of scheduling logic.
5. Planned messaging adapter: Telegram or WhatsApp; provider choice is intentionally pending.

## Data model

| Table | Purpose | Key fields |
| --- | --- | --- |
| `employees` | Active bakery team members | `id`, `name`, `role`, `initials`, `color`, `active` |
| `users` | Authenticated identities and role binding | `id`, `role`, nullable `employee_id` |
| `sessions` | Local demo session tokens | `token`, `user_id`, `expires_at` |
| `schedules` | Weekly publication state | `week_start`, `status`, `published_at` |
| `assignments` | Individual work blocks | `id`, `week_start`, `employee_id`, `work_date`, `shift_type`, `starts_at`, `ends_at` |
| `audit_log` | Append-only operation history | `actor_id`, `action`, `assignment_id`, JSON `payload`, `created_at` |

Dates are stored as ISO calendar dates and times as `HH:mm` wall-clock values in `America/Bogota`. The current local demo does not store UTC instants because bakery shifts are local civil times. A future multi-timezone version would need an explicit timezone per bakery.

## Permission boundary

- A session resolves to a server-side user record.
- Owner-only routes call backend role checks before mutation or employee listing.
- Employee schedule queries filter by the authenticated user’s linked employee ID and return no draft assignments.
- The profile switcher is deliberately a development convenience; it is not production authentication.
- No model-generated SQL is accepted or executed.

## Key invariants and planned changes

- One schedule row exists per Monday-starting week.
- Publishing is an explicit operation. Creating an assignment in a published week returns that week to draft.
- Shift template values are copied into an assignment at creation time. Later template changes must not retroactively change assignments.
- Planned overlap validation uses interval comparison `existing.start < proposed.end && proposed.start < existing.end`.
- Planned confirmed operations will use a unique idempotency key and an assignment version / expected state to reject stale confirmation.
- App and bot must call the same operation implementation, including audit and validation.

## Trade-offs and risks

- Built-in SQLite APIs reduce setup and dependency surface but require Node 24 and are a local demonstration choice. A production deployment may move to PostgreSQL or managed SQLite after concurrency and hosting needs are known.
- Cookie sessions are randomly generated and `HttpOnly` / `SameSite=Lax`, but the demo profile selector makes them unsuitable for real identity.
- The first milestone supports standard template creation only; editing, deletion, custom hours, and complete overlap rules follow in milestone 2.
- This product does not check local labor regulation.
