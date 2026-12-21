# Planskann

Floor plans from an iPhone scan, in two parts:

- **iPhone app:** address, scanning, history, and sending the scan in.
- **Web app:** projects, floor plan editor, client styles, delivery and settings. Made for a PC.

Each scan is turned into a drawing when it arrives. You correct it in the web app and deliver one JPG per floor.

| Folder | Contents |
| --- | --- |
| `ios/` | iPhone app (RoomPlan, needs LiDAR) |
| `web/` | Web app |
| `studio/` | Floor plan editor used in the web app |
| `engine/` | Scan clean-up, walls, fixtures, styles and drawing |
| `server/` | API, logins, storage and signed webhooks |
| `docs/PORTAL-API.md` | API for other portals |

## Run

Node 22.13 or newer.

    npm install
    npm run build
    npm test
    node server/server.js add-client "Company" name@example.no   # prints a link for the first user
    npm run server                                               # http://127.0.0.1:8080

| Setting | Meaning |
| --- | --- |
| `PLANSKANN_URL` | Public address, such as `https://plan.example.no` |
| `PLANSKANN_DATA` | Folder for the database and files. Back it up |
| `PLANSKANN_PHOTO_DAYS` | Days scan photos are kept after delivery (30) |
| `PORT`, `HOST` | Listening address |

Put the server behind HTTPS. The iPhone app refuses plain HTTP.

## iPhone app

`.github/workflows/check.yml` compiles the app and runs it in a simulator. `codemagic.yaml` sends signed builds to TestFlight. On a Mac: `brew install xcodegen`, `cd ios && xcodegen generate`, open `Planskann.xcodeproj`.

## Known limits

- Not yet tested on a real scan, only on simulated ones with 2 to 3.5 cm noise.
- RoomPlan does not report showers, door swing or sloped ceilings. Add or adjust these in the editor. Photos from the scan show where they are.
- Curved walls are drawn with straight pieces.
- Scan all floors in one go. Floors scanned separately are stacked by outline and should be checked.
- Client styles go in `styles/offices.json`, which is left out of the repository.

Fonts are licensed under the SIL Open Font License 1.1.
