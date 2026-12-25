# Agent Tools, Confirmation Lifecycle, and Ambiguity Handling

## Status

The AI agent and n8n integration are planned, not implemented. The app currently proves the shared backend boundary with manual owner operations.

## Planned flow

1. Telegram or WhatsApp adapter receives a message after provider selection.
2. Adapter resolves the messaging identity to an authenticated app user. Unknown identities cannot issue operations.
3. n8n calls DeepSeek through OpenRouter to classify intent and extract structured fields. The model receives no database credentials and cannot generate executable SQL.
4. A deterministic resolver interprets dates in `America/Bogota` and resolves employee names against active records.
5. If required information is missing or multiple matches remain, the agent asks one focused Spanish question and stores the pending context with an expiry.
6. For a mutation, the shared scheduling service validates role, employee, date, time, overlap, and current assignment state. The agent presents an exact preview: person, date, start, end, and operation.
7. A user confirmation is bound to that preview, an idempotency key, and expected assignment version. Changed state rejects the confirmation and asks for a fresh preview.
8. The shared service commits the mutation and audit record atomically. Query operations return only data permitted for the authenticated user.

## Tool contract direction

- `query_schedule({ dateRange, employeeId? })`
- `preview_assign_shift({ employeeId, date, shiftType?, start?, end? })`
- `preview_change_shift({ assignmentId, expectedVersion, changes })`
- `preview_remove_shift({ assignmentId, expectedVersion })`
- `confirm_scheduling_change({ confirmationId, idempotencyKey })`

The eventual schema will be strict, use IDs rather than model-invented names, and reject additional properties. Only the backend chooses the authenticated actor and permissions.

## Ambiguity examples

- “Pon a Laura mañana en la mañana.” Resolve “mañana” as the next calendar date in Bogotá only when the phrase clearly denotes a date; ask whether it means the next day or the morning shift if both interpretations are plausible.
- “Asigna a Carlos el viernes en refuerzo.” Resolve the date to the next upcoming Friday in Bogotá and preview the exact date and 16:00–22:00 block.
- “Cambia la entrada de Laura a las 8.” Ask for the date or assignment if more than one shift matches; do not assume whether the intended time is 08:00 versus 20:00 if context does not make it clear.
- “Quita el turno de Pedro del sábado.” Resolve the next Saturday and require exact assignment confirmation.
- “¿Quién trabaja el domingo?” Answer only from the caller’s authorized schedule scope.

## Provider choice

Telegram versus WhatsApp is undecided. Scheduling operations and confirmation state must not depend on that decision. The local app should continue to run without bot or messaging secrets.
