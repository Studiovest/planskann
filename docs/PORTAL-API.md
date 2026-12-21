# Portal API

Planskann can connect to any portal that offers these endpoints over HTTPS under `/api/v1/`. The included server is a complete example, and can also run as a separate service that sends finished files to your own portal.

All calls except `pair` use `Authorization: Bearer <key>`. Errors are returned as `{"error": "message"}`.

| Call | Purpose |
| --- | --- |
| `POST pair` `{code, device}` | Swaps a one-time code for `{key, organisation}` |
| `GET me` | `{organisation, api}` |
| `GET projects?q=` | List of projects |
| `POST projects` `{id?, ref?, address, postcode, city, unit, first_floor, style}` | Creates or updates. The same `ref` never creates a duplicate |
| `GET projects/:id` | Project with `plan`, `rev` and `files` |
| `PUT projects/:id/plan` `{plan, rev, style}` | Returns `{rev}`. Returns 409 if `rev` is not the newest |
| `PUT projects/:id/files/:name` | Raw file as the body (`image/jpeg`, `application/pdf`, `image/svg+xml`, `application/json`) |
| `GET projects/:id/files/:fileId` | Downloads a file |
| `POST projects/:id/deliver` | Marks as delivered and calls the webhook |
| `GET styles`, `PUT styles`, `DELETE styles/:id` | Floor plan styles |
| `POST pairing-code` | `{code, minutes}` for connecting an iPhone |

A project has `id, ref, address, postcode, city, unit, first_floor, style, status, rev`. Status is `new`, `draft` or `delivered`.

## Start a scan from a portal

Show this link on the project page: `planskann://scan?host=portal.example.no&project=<id>`

The iPhone must be connected to that portal first. Connect with a code, or with `planskann://connect?host=portal.example.no&code=<code>`.

## Webhook

On delivery the server posts `{event: "floorplan.delivered", project: {id, ref, address, style, rev}, files: [{name, mime, size, url}]}`. Verify `X-Planskann-Signature`, which is `sha256=` plus HMAC-SHA256 of the raw body with the client's webhook secret. File URLs need the API key. Set `PLANSKANN_URL` to the server's public address.

## Embed the editor

Load `studio.html?embed=1&parent=https://portal.example.no` in an iframe and add that origin to `PLANSKANN_ORIGINS`. The editor posts `{planskann: 1, type: "ready"}`. Reply with `{planskann: 1, type: "load", project: {address, firstFloor}, plan, styles, styleId, host: {deliver: true}}`. It then posts `save`, `styles` and `export` messages. `server/public/index.html` shows the whole exchange.
