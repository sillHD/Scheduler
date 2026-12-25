# Assistant Tools and Confirmation

The assistant interprets four intents in Spanish. The web app and WhatsApp use the same handler. In live mode Scheduler sends the current Bogotá date, the request and recent clarification turns to the n8n workflow. n8n asks DeepSeek through OpenRouter to select an intent tool and supply its arguments. The workflow maps that tool call to a JSON intent. The local fixture interpreter works without either service. Sample instructions are in the evaluation guide.

| Intent | Inputs Scheduler resolves |
| --- | --- |
| Query a day | Date and optional person. Employees can query their own published shifts |
| Assign a shift | Person, date, template or explicit start and end |
| Change an assignment | Person, date, optional existing start to disambiguate, and a new date, hours or template |
| Remove an assignment | Person, date and optional existing start to disambiguate |

n8n returns only typed fields. The server chooses database records from those fields and the authenticated actor. Unsupported response fields do not affect authorization or writes. ISO dates and relative terms such as “mañana” resolve in Bogotá. A weekday without a date resolves to its next occurrence, including today. The server asks for missing person, date, hour, or candidate shift information before preview. Clarification state expires after five minutes.

## Confirmation lifecycle

1. Scheduler validates the operation without writing an assignment. It shows the exact employee, date and hours, and the old and proposed intervals for an edit.
2. The response includes a random code valid for five minutes. The code is scoped to the account and conversation channel. A new preview replaces the outstanding one. `CANCELAR` clears it.
3. Only the literal `CONFIRMAR <code>` enters the commit path. The model cannot call this path.
4. The server rechecks role, relevant week revisions, assignment version, employee identity and overlap in one write transaction. It commits the draft mutation and audit record together and stores the result.
5. Repetition returns the stored result within the retention window. Stale or expired previews prompt a new request. The owner must publish the draft from the PWA to update employee views.

The local interpreter is a fixture for the supported sample language, including clarifications. It will not cover free-form Spanish with the same range as a live model. An owner can always use manual scheduling regardless of model availability.
