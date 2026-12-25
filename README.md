# Miga Turnos

Miga Turnos is a mobile-first scheduling PWA for a bakery team. The project is being built in milestones. This first vertical slice lets an owner review the week, assign a standard shift, publish the schedule, and lets an employee see only their published personal schedule.

## Current milestone

Implemented:

- Spanish owner and employee views with fictional demo users.
- Weekly schedule navigation using `America/Bogota` dates.
- Assignment of the `Mañana`, `Tarde`, and `Refuerzo` shift templates.
- Draft and published states; publishing makes assignments visible to employees.
- Server-enforced owner-only assignment and publish operations.
- Persistent SQLite storage, demo sessions, and audit records for assignment creation and publication.
- Responsive employee-by-day schedule cards and a PWA shell.

Not implemented yet:

- Real sign-in, employee administration, editing/removing shifts, custom assignment hours, overlap handling across custom hours, and comprehensive audit history UI.
- The natural language agent, n8n workflows, Telegram or WhatsApp integration, confirmation/idempotency lifecycle, and production deployment.
- Employee access from a real identity provider. The profile selector is a local demo authentication shortcut.

## Local setup

Requirements: Node.js 24 or newer. There are no npm dependencies.

```sh
cp .env.example .env
npm start
```

Open `http://localhost:3000`. The server creates `data/scheduling.sqlite` and seeds the current Bogotá week with fictional employees. To reset the local demo, stop the server and remove that database file. The default server binds to `0.0.0.0`; set `HOST=127.0.0.1` in `.env` for a local-only run.

Choose a profile from the selector in the top bar. As Administración, tap an empty day, assign a shift, and publish the week. Switch to that employee to see the published shift. The sample profile selector is for local demonstration only and must be replaced with real authentication before deployment.

## Project map

- `server.mjs`: HTTP API, demo sessions, permission checks, SQLite schema, seed data, and static files.
- `index.html`, `app.js`, `styles.css`: Spanish PWA interface.
- `manifest.webmanifest`, `service-worker.js`, `icon.svg`: installable application shell.
- `docs/`: product requirements, architecture, API, agent design, setup, testing, and case study.
- `.env.example`: placeholders for planned integrations; no credentials are required for the demo.

## Verification

Run `npm test` for the automated API integration checks. The suite covers the owner assignment → publish → employee view flow and owner-only mutation permission. It does not claim labor-law compliance or production security readiness.

## Architecture decision

The first slice uses Node.js 24 built-in HTTP and SQLite APIs with a small, dependency-free browser client. This keeps the demo easy to run and provides persistent data plus one backend boundary for future app and bot operations. See [Architecture and data model](docs/architecture.md) for trade-offs and the planned agent boundary.

## Documentation

- [Product requirements and acceptance criteria](docs/product-requirements.md)
- [Architecture and data model](docs/architecture.md)
- [API contracts](docs/api-contracts.md)
- [Agent tools and confirmation lifecycle](docs/agent-design.md)
- [Local setup and deployment guide](docs/setup-and-deployment.md)
- [Testing and agent evaluation](docs/testing-and-evaluation.md)
- [Portfolio case study](docs/case-study.md)
