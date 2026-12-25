# Product Requirements and Acceptance Criteria

## Product goal

Help a bakery owner prepare and publish a clear weekly staff schedule from a phone. Employees need a fast, reliable view of their next shift and personal published schedule. Ease of use is the primary product requirement.

## Roles

### Owner / administrator

- View the full weekly schedule, with people as rows and days as columns on wide screens.
- Create, edit, and remove assignments.
- Manage employee records.
- Prepare a draft and publish it.
- Review assigned hours per employee.

### Employee

- View the next shift and personal published schedule.
- Cannot modify assignments or use administrative operations.

## Scheduling rules

- Bakery timezone is `America/Bogota`.
- Default templates: Mañana 07:00–14:00, Tarde 14:00–22:00, Refuerzo 16:00–22:00.
- Assignments may have custom start and end times; editing an assignment must not change its template.
- Prevent overlapping assignments for the same employee.
- Employee views expose published assignments only.
- The initial release does not claim labor-regulation compliance.

## Assistant requirements

The Spanish assistant will eventually assign, change, remove, and query schedules. It must clarify ambiguous names, dates, or times; resolve relative dates in Bogotá time; and request explicit confirmation of the exact employee, date, and hours before mutations. Model output is never authorization and never executable SQL.

## Acceptance criteria by milestone

### Milestone 1 — vertical slice (implemented)

- Owner can create a standard shift for a fictional employee and date.
- A new assignment is saved into draft state.
- Owner can publish the selected week.
- Employee can see their personal shifts after publication and cannot see another employee’s assignments.
- Owner-only API operations reject employee sessions.
- Interface works in desktop and mobile layouts, and the PWA shell can be installed by a supporting browser.

### Milestone 2 — schedule operations (planned)

- Owner can edit and remove an assignment; each operation writes an audit record.
- Owner can set custom times without modifying shift templates.
- Overlap validation catches all conflicting intervals and returns a useful Spanish message.
- Employee totals and next-shift duration are calculated from assignment times.

### Milestone 3 — shared agent operations (planned)

- App and agent call the same typed backend operations.
- Agent uses DeepSeek through OpenRouter, orchestrated by n8n.
- Ambiguities trigger concise follow-up questions.
- Mutation preview is bound to the exact assignment state and requires confirmation.
- Duplicate confirmations are idempotent; stale confirmations are rejected.

### Milestone 4 — messaging channel (blocked on provider choice)

- Add Telegram or WhatsApp after selecting a provider.
- Bind messaging identities to authenticated application users.
- Keep provider adapters separate from scheduling operations.
- Local app demonstration must not require messaging credentials.

## Out of scope for the initial release

Automatic weekly optimization, payroll, attendance, employee shift swaps, and claims of labor-law compliance.
