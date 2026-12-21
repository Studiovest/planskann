# API

The iPhone app and other portals use these endpoints over HTTPS under `/api/v1/`. Your own portal can read projects with an API key, and receives finished files through the webhook.

All calls except `pair` use `Authorization: Bearer <key>`. Hosts that block `PUT` and `DELETE` also accept `POST` with `X-HTTP-Method-Override`. Errors are returned as `{"error": "message"}`.

| Call | Purpose |
| --- | --- |
| `POST pair` `{code, device}` | Swaps a one-time code for `{key, organisation}` |
| `GET me` | `{organisation, api}` |
| `GET projects?q=` | List of projects |
| `POST projects` `{id?, ref?, address, postcode, city, unit, first_floor, style}` | Creates or updates. The same `ref` never creates a duplicate |
| `GET projects/:id` | Project with `plan`, `rev` and `files` |
| `PUT projects/:id/scan` `{scan}` | Stores a scan and sets `needs_draw`. The web app draws it the next time it is open. An edited plan is never replaced: `scan_new` is set to 1 instead |
| `POST projects/:id/rebuild` | Asks for a new drawing from the newest scan |
| `PUT projects/:id/photos/:room/:name` | JPEG from the scan, shown in the editor |
| `PUT projects/:id/plan` `{plan, rev, style}` | Returns `{rev}`. Returns 409 if `rev` is not the newest |
| `PUT projects/:id/files/:name` | Raw file as the body (`image/jpeg`, `application/pdf`, `image/svg+xml`, `application/json`) |
| `GET projects/:id/files/:fileId` | Downloads a file |
| `POST projects/:id/deliver` | Marks as delivered and calls the webhook |
| `GET styles`, `PUT styles`, `DELETE styles/:id` | Floor plan styles |
| `POST pairing-code` | `{code, minutes}` for connecting an iPhone |

A project has `id, ref, address, postcode, city, unit, first_floor, style, status, rev`. Status is `new`, `scanned`, `draft` or `delivered`.

## Start a scan from a portal

Show this link on the project page: `planskann://scan?host=portal.example.no&project=<id>`

The iPhone must be connected to that portal first. Connect with a code, or with `planskann://connect?host=portal.example.no&code=<code>`.

## Webhook

On delivery the server posts `{event: "floorplan.delivered", project: {id, ref, address, style, rev}, files: [{name, mime, size, url}]}`. Verify `X-Planskann-Signature`, which is `sha256=` plus HMAC-SHA256 of the raw body with the client's webhook secret. File URLs need the API key. Set `BASE_URL` in the config to the server's public address.
