# Planskann

Floor plans from an iPhone scan, in two parts:

- **iPhone app:** address, scanning, history, and sending the scan in.
- **Web app:** projects, floor plan editor, client styles, delivery and settings. Made for a PC.

Each scan is turned into a drawing the first time the web app sees it. You correct it in the web app and deliver one JPG per floor.

| Folder | Contents |
| --- | --- |
| `ios/` | iPhone app (RoomPlan, needs LiDAR) |
| `web/` | Web app |
| `studio/` | Floor plan editor used in the web app |
| `engine/` | Scan clean-up, walls, fixtures, styles and drawing |
| `server/` | API, logins, storage and signed webhooks |
| `docs/PORTAL-API.md` | API for other portals |

## How a floor plan is made

1. A project is created in the web app, in a client portal through the API, or on the phone.
2. The iPhone scans room by room with LiDAR and takes about one photo per second, with where the camera stood and which way it looked.
3. The phone sends the scan and photos, makes the drawing itself with the same engine as the web app, and sends it.
4. Claude checks the drawing room by room against the photos: adds showers, worktops, heat pumps and other fixed interior the scanner cannot see, corrects room types and notes what looks wrong. Then Claude reviews the whole drawing.
5. A person goes through Claude's list in the editor, fixes what is needed and delivers. Files are made in the formats ordered (JPG, PNG, PDF, SVG), and a link lets the end customer download them.

Claude needs a key from console.anthropic.com, entered under Innstillinger. Claude works while the app or the web app is open. To keep going otherwise, put the address shown under Innstillinger → Claude in the repository secret `PLANSKANN_TICK`; `.github/workflows/tick.yml` then calls it every ten minutes.

See `docs/PORTAL-API.md` for connecting another portal.

## Run locally

Node 22 to build, PHP 8.0 or newer to serve.

    npm install
    npm run build
    npm test
    PLANSKANN_DB_DRIVER=sqlite npm run server      # http://127.0.0.1:8080

The tests use SQLite. Set `PLANSKANN_DB_HOST`, `PLANSKANN_DB_NAME`, `PLANSKANN_DB_USER` and `PLANSKANN_DB_PASSWORD` to run them on an empty MariaDB database.

## Put it on a web host

Plain hosting with Apache, PHP 8.0 or newer and MariaDB is enough. Nothing runs in the background.

1. `npm run build`, then upload everything in `dist/site/`, including the `.htaccess` files, to the folder of the subdomain.
2. Copy `server/config.sample.php` to `api/config.php` on the host and fill it in. Tables start with `ps_` and are created on the first visit.
3. Open the site. The setup page asks for the database password and creates the first user. If the password is in `config.php`, it asks for `SETUP_KEY` instead.
4. More companies are added over SSH: `php api/cli.php add-client "Company" name@example.no`

Back up the database and `DATA_DIR` together. The iPhone app refuses plain HTTP.

## iPhone app

`.github/workflows/check.yml` compiles the app and runs it in a simulator. `codemagic.yaml` sends signed builds to TestFlight. On a Mac: `brew install xcodegen`, `cd ios && xcodegen generate`, open `Planskann.xcodeproj`.

## Known limits

- Not yet tested on a real scan, only on simulated ones with 2 to 3.5 cm noise.
- RoomPlan does not report showers, door swing or sloped ceilings. Add or adjust these in the editor. Photos from the scan show where they are.
- Curved walls are drawn with straight pieces.
- Scan all floors in one go. Floors scanned separately are stacked by outline and should be checked.
- Client styles go in `styles/offices.json`, which is left out of the repository. They are loaded into the first company at setup and are only visible after sign-in.

Fonts are licensed under the SIL Open Font License 1.1.
