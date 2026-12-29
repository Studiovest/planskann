# API

The iPhone app, the web app and other portals use these endpoints over HTTPS under `/api/v1/`. A client portal (for example Studiovest's own) creates projects with an API key, lets the photographer start the scan from its project page, and receives status changes and finished files through the webhook.

All calls except `pair`, `share` and `tick` use `Authorization: Bearer <key>`. Create keys under Innstillinger → Telefoner og nøkler. Hosts that block `PUT` and `DELETE` also accept `POST` with `X-HTTP-Method-Override`. Errors are returned as `{"error": "message"}`.

## The workflow

1. **Project.** Created in the web app, in a client portal through the API, or on the phone. Status `new`.
2. **Scan.** The iPhone scans room by room with LiDAR and takes about one photo per second, with the camera's position and direction. It sends the scan and up to ten photos per room. Status `scanned`.
3. **Drawing.** The phone makes the drawing itself with the same engine as the web app. If that fails, the web app makes it the next time it is open.
4. **Claude.** If Claude is turned on, status becomes `processing`. Room by room, Claude looks at the photos, adds fixed interior the scanner cannot see (showers, worktops, heat pumps …), corrects room types and notes what looks wrong. Then Claude reviews the whole drawing and lists errors. Every item Claude adds is marked in the editor.
5. **Final check.** Status `review`. A person goes through Claude's list in the editor and fixes what is needed. Editing sets status `draft`. An edit also stops Claude, who never changes a drawing a person has edited.
6. **Delivery.** The files in the project's order formats (JPG, PNG, PDF, SVG) are made and stored. Status `delivered`. A share link lets the end customer download them without logging in.

## Calls

| Call | Purpose |
| --- | --- |
| `POST pair` `{code, device}` | Swaps a one-time code for `{key, organisation}` |
| `GET me` | `{organisation, api, ai, formats, user}` |
| `GET projects?q=` | List of projects |
| `POST projects` `{id?, ref?, address, postcode, city, unit, first_floor, style, formats, note}` | Creates or updates. The same `ref` never creates a duplicate, so a portal can use its own project id as `ref` |
| `GET projects/:id` | Project with `plan`, `rev`, `files`, `photos`, `ai`, `formats`, `scan_link` and `share` |
| `PUT projects/:id/scan` `{scan}` | Stores a scan and sets `needs_draw`. An edited plan is never replaced: `scan_new` is set to 1 instead |
| `PUT projects/:id/photos/:room/:name` | JPEG from the scan |
| `PUT projects/:id/drawing` `{plan, scan_at}` | The drawing made from the scan. Ignored if a newer scan or an edit came first. Starts Claude's checks |
| `POST projects/:id/ai` | Lets Claude work for up to 40 seconds. Returns `{status, ai_state, total, left, error, next}`. Call again while `ai_state` is `rooms` or `review`. `{action: "restart"}` checks an unedited drawing again |
| `POST projects/:id/rebuild` | Asks for a new drawing from the newest scan |
| `PUT projects/:id/plan` `{plan, rev, style}` | Returns `{rev}`. Returns 409 if `rev` is not the newest |
| `PUT projects/:id/files/:name` | Raw file as the body (`image/jpeg`, `image/png`, `application/pdf`, `image/svg+xml`, `application/json`) |
| `GET projects/:id/files/:fileId` | Downloads a finished file |
| `POST projects/:id/deliver` | Marks as delivered and calls the webhook |
| `POST projects/:id/share`, `DELETE …` | Makes or removes the end customer's download link |
| `GET share/:token`, `GET share/:token/files/:fileId` | The end customer's download page, without login |
| `GET styles`, `PUT styles`, `DELETE styles/:id` | Floor plan styles |
| `POST pairing-code` | `{code, minutes}` for connecting an iPhone |
| `GET tick?key=` | For a scheduled call every few minutes: keeps Claude's checks going when no phone or browser is open. The address is under Innstillinger → Claude |

A project has `id, ref, address, postcode, city, unit, first_floor, style, status, rev, formats, note, ai_state`. Status is `new`, `scanned`, `processing`, `review`, `draft` or `delivered`. `ai_state` is empty, `rooms`, `review`, `done`, `stopped`, `failed` or `off`.

`ai` holds `summary`, `issues` and `notes`. Each item has `level` (`error`, `check`, `added` or `info`), `text` in Norwegian and, where it belongs to one, `room` and `fixture`.

## Start a scan from a portal

Each project has `scan_link`, for example `planskann://scan?host=plan.studiovest.no&project=<id>`. On a phone the link opens the app on that project. On a PC, show it as a QR code to scan with the iPhone. Projects with status `new` also appear under «Skal skannes» in the app.

The iPhone must be connected to the Planskann server first. Connect with a code, or with `planskann://connect?host=plan.studiovest.no&code=<code>`.

## Webhook

Set the address under Innstillinger. The server posts JSON with header `X-Planskann-Event` and these events:

- `project.created` when a project is made
- `project.status` when the status changes (scanned, Claude started, ready for the final check)
- `floorplan.delivered` with `files: [{id, name, mime, size, url}]`

Every body has `project: {id, ref, address, status, style, rev, scan_link}`. Verify `X-Planskann-Signature`, which is `sha256=` plus HMAC-SHA256 of the raw body with the webhook secret shown in the settings. File URLs need the API key. The webhook must use HTTPS and can never reach private network addresses.

## Roles

Administrators manage settings, keys, users, Claude and formats. «Skanner og tegner» can scan, edit and deliver, but not change settings.

## Claude

Turn on under Innstillinger with a key from console.anthropic.com. The key is stored encrypted, with the encryption key in a file outside the database, and is never shown again. The cost per project is shown on the project page and the month's total in the settings.
