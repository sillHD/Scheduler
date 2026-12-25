# Miga Turnos

Miga Turnos is a Spanish scheduling PWA for small bakeries. Owners plan and publish weekly shifts. Employees see their published schedules and next shift. A scheduling assistant can query the same data and propose changes through the web app or WhatsApp.

## Run the fictional demo

Requires Node.js 24 or newer. There are no npm dependencies.

```sh
cp .env.example .env
npm start
```

Open [localhost:3000](http://localhost:3000). In the demo, choose Administración, add or edit a shift, publish the week, and switch to that employee. The Asistente button opens a simulated Spanish chat. For example, ask “Asigna a Carlos el viernes en refuerzo”. The assistant shows the actual date and times before asking for confirmation.

```sh
npm test
```

## Local n8n stack

Run `docker compose up --build -d` to start the fictional Scheduler demo and n8n on localhost. See the [local stack instructions](docs/setup-and-deployment.md#run-scheduler-and-n8n-with-docker-compose) for connecting them and testing the workflow.

## Status

- **Implemented and tested locally.** Weekly draft and publication snapshots, shift edits and removal, custom hours, overlap checks, totals, employee management, invited accounts, role enforcement, audit history, and PWA shell.
- **Simulated locally.** Fictional profile switching and a scripted Spanish interpreter. App, assistant, confirmations and database operations still run through the real backend.
- **Available with configuration.** Import the n8n workflow for DeepSeek via OpenRouter, then configure the signed WhatsApp Cloud API webhook. Integration fixtures cover both boundaries. Live Meta and OpenRouter accounts were not used.
- **Initial release scope.** Manual scheduling and assistant requests. Overlap checks are scheduling rules. They do not assess labor compliance.

## Documentation

- [Product requirements and milestones](docs/product-requirements.md)
- [Architecture and data model](docs/architecture.md)
- [API contracts](docs/api-contracts.md)
- [Assistant behavior and safeguards](docs/agent-design.md)
- [Setup, WhatsApp and deployment](docs/setup-and-deployment.md)
- [Testing and agent evaluation](docs/testing-and-evaluation.md)
- [Portfolio case study](docs/case-study.md)
