# Product Requirements and Acceptance Criteria

The bakery owner should be able to publish a weekly schedule from a phone. Employees should be able to open their personal schedule and immediately see their next published shift. The interface and assistant use Spanish. Documentation and code use English.

| Milestone | Acceptance criteria | Status |
| --- | --- | --- |
| 1. Publish a first week | Owner assigns a shift, publishes, and employee sees only their personal published shifts | Implemented, verified against the HTTP API and Chromium |
| 2. Manage schedules | Owner adds and manages employees, updates or removes shifts, sets custom hours, sees totals, and can review audit records. Conflicts are rejected by the server | Implemented, verified locally |
| 3. Account access and assistant | Real mode requires credentials. Employees activate with a single-use invite. The Spanish assistant clarifies incomplete requests and previews exact changes. Confirmation rejects stale state and repeated writes | Implemented with a simulated local interpreter and an optional n8n integration |
| 4. WhatsApp | Verified webhook accepts a linked identity and uses shared scheduling operations. Local demo has no messaging credentials | WhatsApp selected and adapter implemented. Signed event fixture passed. Live launch requires Meta and OpenRouter configuration |
| 5. Verification and delivery | Cover roles, drafts, overlap, Bogotá time boundaries, idempotency, and app/bot consistency. Document runbook, limits, and measured evidence | Automated and browser checks executed. Deployment assets and runbook included |

## Scheduling policy

- Weeks start on Monday. Times and relative dates use `America/Bogota`.
- Mañana is 07:00–14:00, Tarde is 14:00–22:00, and Refuerzo is 16:00–22:00.
- Assignments can override both times independently. Custom shifts can also use the Personalizado label. This release supports intervals within a single day.
- Adjacent shifts are allowed. Overlapping assignments for the same employee are rejected.
- Once published, employees see that snapshot until the owner republishes. Edits, removals and assistant changes affect the draft.
- An inactive employee cannot sign in, use a previously issued session, or receive new shifts. Their historical assignments remain available to the owner.

## Scope

Automatic weekly optimization, payroll, attendance, employee shift swaps and labor compliance assessment are outside the initial release. Employee activation codes are handed over by the owner. Automated delivery of credentials is outside this release.
