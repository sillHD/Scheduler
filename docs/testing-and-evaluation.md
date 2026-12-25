# Testing and Agent Evaluation

## Automated app checks

Run `npm test`. The integration suite starts the actual HTTP server against a disposable SQLite file and verifies:

- Owner demo session can assign a shift and the schedule moves to draft.
- Owner can publish the week.
- Employee sees their published shift and not another employee’s assignment.
- Employee session cannot call an owner-only mutation.

These checks cover the milestone 1 vertical slice only. Later milestones must add edit/delete, overlap, custom-time, timezone-boundary, idempotency, stale confirmation, audit, and channel-consistency cases.

## Manual review checklist

- Switch between owner and each fictional employee profile.
- Navigate weeks and confirm Monday-starting week labels.
- Assign a standard shift, publish, then switch to that employee.
- Check the employee view before publication to ensure draft shifts are hidden.
- Check a 320 px viewport, keyboard focus, dialog close behavior, and readable shift labels.
- Confirm the schedule uses Bogotá local dates and that employee queries are scoped to their linked identity.

## Agent evaluation plan (planned)

No agent measurements exist yet. When the agent is implemented, create a fixed Spanish evaluation set covering assign, change, remove, query, ambiguous employee, ambiguous relative date, ambiguous hour, overlap, unauthorized actor, repeated confirmation, stale assignment, and Bogotá midnight/week boundaries.

Record observed task success, correct clarification behavior, authorization failures, duplicate writes, stale-confirmation rejection, and response latency from actual runs. Report sample size and method; do not fabricate metrics. Golden expected results must be defined using fictional employees and a frozen test clock.
