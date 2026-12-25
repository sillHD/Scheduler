# API Contracts

Browser requests use JSON and a same-origin session cookie. In production, send the configured origin on writes. Error bodies have the form `{"error":"Spanish explanation"}`.

| Method and path | Request | Access and response |
| --- | --- | --- |
| GET `/api/session` | — | Current user or null, assistant and provider flags, and fictional profiles in demo mode |
| POST `/api/session` | `{login,password}` or demo `{userId}` | Creates a session and returns the resolved user |
| DELETE `/api/session` | — | Revokes the current session and clears the cookie |
| POST `/api/activate` | `{code,password}` | Consumes an employee invitation and sets a password |
| GET `/api/schedule?weekStart=YYYY-MM-DD` | Optional Monday date | Owners see draft state, totals in minutes and assignment versions. Employees see their own published snapshot and next published shift |
| POST `/api/assignments` | `{employeeId,date,shiftType,start?,end?}` | Owner. Returns 201 with the saved draft assignment |
| PATCH `/api/assignments/:id` | `{version,employeeId?,date?,shiftType?,start?,end?}` | Owner. Retains omitted values except times reset to defaults when changing the template |
| DELETE `/api/assignments/:id` | `{version}` | Owner. Removes the assignment from the draft |
| POST `/api/schedules/publish` | `{weekStart,revision}` | Owner. Publishes the matching draft revision atomically |
| GET / POST `/api/employees` | POST `{name,role,active?}` | Owner. Lists or adds employees |
| PATCH `/api/employees/:id` | `{name?,role?,active?}` | Owner. Updates the employee record |
| POST `/api/employees/:id/invite` | `{login}` | Owner in real mode. Returns a private, expiring activation code |
| GET `/api/audit` | — | Owner. The 100 most recent audit entries |
| POST `/api/assistant` | `{text}` | Signed-in user. Returns Spanish text and sometimes a pending confirmation ID |
| POST `/api/messaging/link` | — | Signed-in user with WhatsApp enabled. Issues a provider-specific code |
| GET / POST `/api/webhooks/whatsapp` | Meta challenge or signed event envelope | Meta Cloud API. Text events for the configured phone number are acknowledged after processing |

The API uses `200` or `201` on success, `400` for invalid fields, `401` for missing authentication, `403` for denial, `404` for missing resources, `409` for overlap or stale state, and `429` for temporary rate limits. Draft changes to a published week keep its employee snapshot intact until publication.
