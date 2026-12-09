# Smart Fella

Smart Fella is a mobile-first campus facility map for Handong Global University. Students can find restrooms and water dispensers and read student odor reports. Staff manage facility locations and floor plans. The frontend uses React, TypeScript, and Vite. The same-origin Node API uses Node's built-in SQLite driver.

## Install on a phone

Open the deployed HTTPS URL. In Android Chrome, use **Install app** or **Add to Home screen**. On iPhone, open the site in Safari and choose **Share → Add to Home Screen**. The icon opens Smart Fella in its own window. Campus data and student odor reports load over the network.

## Deploy to Netlify

The Netlify site serves the Vite frontend and runs the API at `/api/*` through a Netlify Function. Turso stores the hosted SQLite data, including uploaded floor plans and transactional vote history. Each new database is initialized with the documented Ohseuk pin on its first API request. Local demo and campus databases stay on your computer.

1. Create a database at [Turso](https://turso.tech/). Copy its database URL and create an app-scoped token with database write access.
2. Push the project directory to your Git repository. In [Netlify](https://app.netlify.com/start), choose **Import a Git repository** and select it. The checked-in `netlify.toml` runs `npm run build`, publishes `dist`, and bundles the API. If the project is in a subfolder, set the Netlify base directory to that subfolder.
3. Add these environment variables in the Netlify dashboard before deploying. Use the Functions scope if your plan exposes scopes. For previews, use separate Turso credentials if you want to test changes without writing to production data.

   | Variable | Value |
   | --- | --- |
   | `TURSO_DATABASE_URL` | Your Turso database URL, for example `libsql://smart-fella-yourteam.turso.io` |
   | `TURSO_AUTH_TOKEN` | Token for that database |
   | `SMART_FELLA_STAFF_PASSWORD` | A strong, private staff password |
   | `SMART_FELLA_DEMO` | Optional. Set to `1` for a demo site or leave unset for production |

4. Deploy, then open `/api/campus` on the Netlify HTTPS URL. It should return the nine buildings as JSON. Open `/floor?building=OH&floor=3` directly and verify that it survives a reload. Sign in under **Staff access** using the configured password. For the demo acceptance flow, use a demo deployment and database.

Keep the token and password in the Netlify dashboard. The hosted editor accepts PNG, JPEG, or WebP floor plans up to 2 MB. Use Netlify's Git import or CLI deployment so the project includes the Function.

## Run locally

Use Node.js 24 or newer.

```sh
npm ci
npm run dev
```

Open [http://127.0.0.1:5173](http://127.0.0.1:5173). To serve a built copy, run `npm run build` followed by `npm start`.

### Demo staff setup

Set `SMART_FELLA_DEMO=1` before starting the server. In PowerShell:

```powershell
$env:SMART_FELLA_DEMO = '1'
npm run dev
```

In Bash:

```bash
SMART_FELLA_DEMO=1 npm run dev
```

Open **Staff access** and enter `smart-fella-demo`. You can set `SMART_FELLA_STAFF_PASSWORD` to override the demo password. When demo mode is off, set that variable to enable staff sign-in. Staff sign-in uses a 12-hour HTTP-only session cookie. Set `SMART_FELLA_SECURE_COOKIE=1` when serving the app over HTTPS.

The default database files are `data/demo.sqlite` and `data/campus.sqlite`. Set `SMART_FELLA_DB` to use another file. The database stores facility records, floor images, device associations, and vote history. The default bind is `127.0.0.1:5173`. `HOST` and `PORT` override it.

### Try the acceptance flow

1. Select **Campus map**, tap Ohseuk, then select **3F** on the right.
2. Open **Staff access**, sign in, select Ohseuk and 3F, and choose **Add facility**. Choose **Water dispenser**, name it **Demo water dispenser**, and keep **Demo facility** checked. Tap the plan and drag or use the position fields to adjust the pin. Publish it.
3. Reload the [student Ohseuk 3F view](http://127.0.0.1:5173/floor?building=OH&floor=3). The pin stays in its saved location. Select it to see today's student odor reports.
4. In the staff **Simulator**, choose that demo dispenser and press red. Open or refresh the student view to compare. Press green once to produce a tie. Open another floor to check isolation.

Run `npm test` for the acceptance tests.

## Maps and seed data

The nine selectable buildings and their 31 floor views use exterior footprints and relative positions from the [DREAMERS festival map](https://handong-festival-guide.netlify.app/#/booths). Floor views show an exterior **Building outline** until staff publish a verified image. The student navigation follows the [Figma building list](https://www.figma.com/design/ESAajlpPSgczYq1cervZZf?node-id=1-2) and [campus map](https://www.figma.com/design/ESAajlpPSgczYq1cervZZf?node-id=1-45).

The first database startup seeds one provisional women's restroom on Ohseuk 3F, based on the supplied description of the [2024 renovation drawing, page 3](https://www.g2b.go.kr/pn/pnp/pnpe/UntyAtchFile/downloadFile.do?bidPbancNo=20240628996&bidPbancOrdNo=000&fileSeq=23&fileType=&prcmBsneSeCd=07#page=3). The download page did not serve the drawing during implementation. The pin is approximate and needs an on-site check. All 31 indoor plans and all other actual facility locations are still unmapped. Demo facilities are labeled and visible in demo mode.

Staff can upload a verified PNG, JPEG, or WebP up to 5 MB locally or 2 MB on Netlify. Reviewers adjust and confirm every current pin against the new image before publication. The image and reviewed coordinates publish in a single transaction. The coordinates are fractions of the displayed map surface, with `(0, 0)` at the top left and `(1, 1)` at the bottom right.

## Device API

1. With a staff session, send `POST /api/staff/devices` with `{"facilityId":"<published-facility-id>"}`. The result includes `deviceId`, `token`, and `facilityId`. The token is returned only at provisioning. The server stores its hash.
2. Send `POST /api/devices/votes` with `Authorization: Bearer <token>`, `Content-Type: application/json`, and the body below. The device association determines the receiving facility.

```json
{"deviceId":"<device-id>","voteId":"<unique-id-generated-at-button-press>","color":"red"}
```

| Color | Meaning |
| --- | --- |
| `green` | No unpleasant smell |
| `yellow` | Slight smell |
| `red` | Strong unpleasant smell |

Use a new vote ID for each button press and reuse it for retries. IDs are unique per device, 1–128 characters long, and accept alphanumerics, underscore, dot, colon, and hyphen. A new vote returns HTTP 201. A matching retry returns HTTP 200 with `duplicate: true`. Reuse of a vote ID with a different color returns HTTP 409. Invalid credentials return HTTP 401. Votes use the server receipt time, so a new vote delivered after midnight counts toward the new Korea date even if the button was pressed before midnight.

```json
{
  "duplicate": false,
  "facilityId": "<facility-id>",
  "report": {
    "day": "2026-12-10",
    "counts": {"green": 0, "yellow": 0, "red": 1},
    "total": 1,
    "status": "red"
  }
}
```

Report status is one of `green`, `yellow`, `red`, `mixed` (tie at the highest count), or `none` (zero votes). Results are for the current day in Asia/Seoul. Previous votes remain in SQLite, including their original receipt timestamps.

The simulator calls the same endpoint with a staff session and `{"simulatorFacilityId":"<published-demo-facility-id>","voteId":"<unique-id>","color":"red"}`. Simulator votes are available in demo mode for published demo facilities only. Physical hardware and firmware are outside this release.
