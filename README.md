# Planskann

Scan a home with an iPhone Pro, correct the plan, apply an office style and deliver one JPG per floor. Works with or without a portal.

| Folder | Contents |
| --- | --- |
| `engine/` | Scan clean-up, walls, fixtures, styles and drawing |
| `studio/` | Touch editor and style designer, used in both the app and the portal |
| `ios/` | iPhone app: RoomPlan scanning, address search, history, portals, export |
| `server/` | Portal with separate clients, history, delivery and signed webhooks |
| `docs/PORTAL-API.md` | How to connect another portal |

## Run

Node 22.13 or newer.

    npm install
    npm run build        # needed before the server or the iPhone app
    npm test
    node server/server.js add-client "Studiovest" https://portal.example.no/webhook
    npm run server       # http://127.0.0.1:8080

Put the server behind HTTPS. The iPhone app refuses plain HTTP. Back up the folder set in `PLANSKANN_DATA`.

## iPhone app

On a Mac: `npm run build`, `brew install xcodegen`, `cd ios && xcodegen generate`, then open `Planskann.xcodeproj`. Without a Mac, `.github/workflows/check.yml` compiles the app, and `codemagic.yaml` sends signed builds to TestFlight.

## Status

- Tested: engine, editor, server, and the app's storage and portal code.
- Not yet compiled: the app's screens and scanning code, which need Apple's SDK.
- Not yet tested: a real scan. The engine has only seen simulated scans with 2–3.5 cm noise.

## Known limits

- RoomPlan does not report showers, door swing or sloped ceilings. Add or adjust these in the editor.
- Curved walls are drawn with straight pieces.
- Scan all floors in one go. Floors scanned separately are stacked by outline and should be checked.
- Client styles go in `styles/offices.json`, which is left out of the repository. The build includes them when the file is present.
