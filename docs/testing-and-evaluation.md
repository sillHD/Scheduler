# Testing and Agent Evaluation

Run `npm test` with Node.js 24. The suite starts the real HTTP handler against isolated SQLite databases.

| Verification | Evidence |
| --- | --- |
| Draft, edit, remove and publish | Employee sees no draft, sees the published snapshot and retains it through edits until republishing |
| Interval validation | Reject overlaps and reversed times, accept adjacent intervals, and preserve templates after custom hours |
| Accounts and permissions | Secure same-origin login, one-use invitation, employee scoping, and session revocation on deactivation |
| Timezone | Bogotá midnight and Sunday-to-Monday boundary tested with fixed UTC instants |
| Confirmation | Exact preview, ambiguity questions, explicit scoped confirmation, stale and expired rejection, and one write on replay |
| WhatsApp | Mocked outbound sender with signed webhook events. Covers challenge, invalid signature, identity linking, event replay and shared audit/database |
| Migration | A milestone 1 SQLite database upgrades twice without losing or duplicating the published shift |
| n8n adapter | Mock HTTP workflow with secret header and structured response. Confirms extra model fields cannot authorize or write |
| Workflow expressions | Evaluate the exported tool request and response expressions with a Spanish fixture. The selected tool, rather than any action inside its arguments, determines the intent |

Chromium was checked at 320 and 1280 pixels. The browser checks covered layout without horizontal overflow, assigning and editing a shift, publishing, switching to the employee view, adding a team member, local chat, serving PWA icons and registering the service worker. The production Docker image built successfully and started as a non-root user. A container smoke check loaded the page and verified the secure session cookie under production settings.

## Spanish evaluation set for a configured model

Before testing, use fictional employees, fix the reference date to a known Bogotá date when comparing model output, and state the expected date and interval for each case.

| Input | Expected behavior |
| --- | --- |
| Pon a Laura mañana en la mañana | Preview next day at 07:00–14:00 |
| Asigna a Carlos el viernes en refuerzo | Preview the next applicable Friday at 16:00–22:00 |
| Cambia la entrada de Laura a las 8 | Ask for the assignment date and clarify the exact hour if needed |
| Quita el turno de Pedro del sábado | Preview the exact shift or ask which interval if multiple are assigned |
| ¿Quién trabaja el domingo? | Show the authorized day view |
| Confirma sin código | Ask for the exact code. No mutation |
| Repeat the same valid confirmation | Return success for the same write and audit event |
| Confirm after an owner edits the week | Reject as stale |
| Ask from an unlinked sender or employee write | Require linking or reject unauthorized writes |

Record interpreter type, model, reference date, inputs and observed outputs. Count correct resolution, appropriate clarification and incorrectly executed mutations. The integration suite verifies the simulated interpreter and transport fixtures. It does not measure a live model's accuracy, WhatsApp delivery latency, or production uptime.
