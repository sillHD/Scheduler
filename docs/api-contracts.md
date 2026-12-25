# API Contracts

All API requests and responses use JSON. The local demo uses an `HttpOnly`, `SameSite=Lax` session cookie. Production authentication and CSRF strategy are not implemented.

## `GET /api/session`

Returns `{ "user": null }` or the current demo identity: `{ id, name, role, employeeId }`.

## `POST /api/session`

Demo-only sign-in. Body: `{ "userId": "user-owner" }` or one of the seeded fictional employee IDs. Returns the identity and sets the session cookie.

## `DELETE /api/session`

Revokes the current demo session and clears its cookie.

## `GET /api/employees`

Owner only. Returns active employees with display fields. Employee sessions receive `403`.

## `GET /api/schedule?weekStart=YYYY-MM-DD`

Requires a session. `weekStart` must be a Monday. Owners receive the full schedule and its `draft` / `published` state. Employees receive only their own assignments when published; otherwise the response status is `unpublished` and `assignments` is empty.

Response fields: `weekStart`, `status`, `publishedAt`, `employees`, `assignments`, and `shifts`. Assignment fields include `id`, `employeeId`, `date`, `shiftType`, `start`, `end`, `employeeName`, `initials`, and `color`.

## `POST /api/assignments`

Owner only. Body: `{ "employeeId": "emp-laura", "date": "YYYY-MM-DD", "shiftType": "manana" }`. The server copies the selected default template into the assignment. Returns `201` with the assignment and `scheduleStatus: "draft"`. Invalid input returns `400`; detected collision returns `409`. Creating a shift in a published week reopens it as draft.

## `POST /api/schedules/publish`

Owner only. Body: `{ "weekStart": "YYYY-MM-DD" }`. Returns `{ "weekStart", "status": "published" }`. Repeating publication is safe and does not create a second schedule row.

## Error shape

Errors return `{ "error": "Spanish explanation" }` with a suitable HTTP status. Expected statuses include `400` invalid input, `401` missing session, `403` role denied, `404` unknown resource, `409` conflict, and `500` unexpected failure.

## Planned operation contracts

Milestone 2 will add `PATCH /api/assignments/:id` and `DELETE /api/assignments/:id`. Milestone 3 will add a service-level `previewOperation` and `confirmOperation` contract. Confirmation will include a unique `confirmationId` and expected assignment version so stale previews fail and duplicate submissions return the original result. These routes are not implemented in milestone 1.
