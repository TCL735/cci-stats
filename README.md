# CCI.Vegas: Color Comin' In

Honest, session-by-session Craps win/loss tracking for [Casino Tears](https://www.casinotears.vegas/).
Each **persona**, called a **tracker** on the site (a person, one of someone's alter egos, or a kind
of play such as "Ferret Club"), has a public page per season with a running win/loss chart in its
own colors, season stats, and every session logged. Sessions are entered in the
[admin portal](#admin-portal) at `cci.vegas/admin`.

Live at **https://cci.vegas**.

## How it fits together

```
 Browser ──► cci.vegas (Cloudflare)
              ├── /*            React app (static files, served free from Cloudflare's edge)
              ├── /admin/*      the same app's admin portal, behind Cloudflare Access sign-in
              └── /api/*        Cloudflare Worker (worker/)
                    ├── public:  read-only, edge-cached, returns only public data
                    ├── admin:   create/edit/delete, behind Cloudflare Access sign-in
                    └── D1 database (SQLite): personas, sessions, venues, media list
 Browser ──► DreamObjects bucket (DreamHost)   session photos and videos:
              ├── PUT parts     uploads, only through links the Worker signed
              └── files/*       the finished files
```

| Piece        | Choice                                                                    |
| ------------ | ------------------------------------------------------------------------- |
| Frontend     | React 19, TypeScript 7, Vite 8, Tailwind CSS 4, React Router 8, ECharts 6 |
| API          | Cloudflare Worker with [Hono](https://hono.dev)                           |
| Database     | Cloudflare D1 (SQLite), plain SQL migrations in `migrations/`             |
| Validation   | Zod schemas in `shared/schema.ts`, used by both the API and the frontend  |
| Sign-in      | Cloudflare Access (one-time code by email). The app stores no passwords.  |
| Tests / lint | Vitest, Testing Library, Biome                                            |
| Hosting cost | $0 on Cloudflare's free plan (see [Costs](#costs))                        |

## Project layout

```
shared/       Code used by both sides: API schemas, money/date helpers, season math
worker/       The API: routes/, db/ (SQL queries), auth.ts, cache.ts, test/
src/          The React app: pages/, features/season/ (chart, table, summary), components/,
              admin/ (the admin portal, loaded only when someone opens /admin)
migrations/   Database schema and data changes, applied in order
public/       Static files: icons, images, _headers (security headers)
fake-s3/      A stand-in for the photo and video storage, for local dev and tests
scripts/      media-setup.ts: sets up the storage bucket and checks it end to end
```

## Working on it locally

Requires Node 24 (`nvm use`). Node 24 ships npm 11, which this repo uses.

```sh
npm ci
cp .dev.vars.example .dev.vars     # local admin settings; never committed
npm run db:migrate:local           # creates a local database with the 2024–2025 data
npm run dev                        # http://localhost:5173: app and API together
```

For photo and video uploads, also run the stand-in storage (`.dev.vars.example` has the
settings that point the local API at it):

```sh
npm run media:dev                  # http://localhost:8790/cci-media, files in .wrangler/media-dev
```

`npm run dev` runs the API inside the real Workers runtime against the local database.
On localhost, `DEV_AUTH_EMAIL` in `.dev.vars` signs you into the admin API without Cloudflare
Access.

| Script                | What it does                                                                 |
| --------------------- | ---------------------------------------------------------------------------- |
| `npm run check`       | Everything CI runs: type-check, lint, tests, build                           |
| `npm test`            | Unit, component and API tests (the API tests use a real local D1 database)   |
| `npm run lint:fix`    | Format and fix lint issues                                                   |
| `npm run preview`     | Production build served locally, with production headers                     |
| `npm run cf-typegen`  | Regenerate `worker-configuration.d.ts` after changing `wrangler.jsonc`       |
| `npm run media:dev`   | Stand-in storage for local photo and video uploads                           |
| `npm run media:setup` | Set up the storage bucket and check it; `-- --put` stores the key as secrets |

**Changing the database:** add a new file `migrations/000N_description.sql` (never edit an
applied one), then run `npm run db:migrate:local`. CI applies it to production before
deploying.

## Data model

- **personas** (trackers): who or what is tracked. `slug` is the URL (`cci.vegas/ten-ton`).
  `win_color` / `loss_color` color its chart line (`#rrggbb`; empty means the site's neon
  green and pink). `sort_order` orders the home page.
- **persona_managers**: which emails may manage a persona. A person can manage their own
  persona, or one person can manage several alter egos. Admins (`ADMIN_EMAILS`) manage everything.
- **venues**: casinos and their rewards programs.
- **site_text**: text admins edit in the portal; for now the home page's introduction.
- **sessions**: one sitting: date, venue, game, buy-in, color-up and optional details (table
  number, feature bet, hours, crew, dealer and floor grades, bonus, notes). Win/loss is always
  computed as color-up minus buy-in. The code calls all of a persona's sessions on one date a
  **trip** (one point on the chart); the site itself only talks about sessions and days.
- **session_media**: a session's photos and videos (up to 10), as proof. The files are in the
  storage bucket; each row has the file's random id, type, size, when it was taken and its order.
  A session can't be deleted while it has rows here (the foreign key refuses), so no delete
  can leave files behind. See [Photos and videos](#photos-and-videos).
- Money is stored as integer cents. Dates are `YYYY-MM-DD`.

### Visibility (what the public sees)

Everything is public by default, and hiding is a data change, never a code change:

| To hide…                | Set                                       |
| ----------------------- | ----------------------------------------- |
| a whole persona         | `personas.is_public = 0`                  |
| one season of a persona | a row in `hidden_seasons` (persona, year) |
| a single session        | `sessions.is_public = 0`                  |

The public API filters all of these in SQL, so hidden data never leaves the database.
The site shows whatever the public API returns. A session's photos and videos follow the
session: hide it (or its season, or its persona) and they're hidden too. Only finished uploads
are listed, and never who uploaded them.

## API

Public (cached at the edge; any change to the data refreshes the cache immediately):

```
GET /api/home                             the home page: its introduction and public personas
GET /api/personas                         public personas with per-season totals
GET /api/personas/:slug                   one persona
GET /api/personas/:slug/seasons/:year     a season's sessions, each with its photos and videos
GET /api/health
```

Admin (requires Cloudflare Access sign-in; JSON bodies; managers may only touch their personas):

```
GET    /api/admin/me                           who's signed in, and their trackers with season totals
GET    /api/admin/personas                     POST (admin)
GET    /api/admin/personas/:id                 PATCH, DELETE (admin; only if it has no sessions)
PUT    /api/admin/personas/:id/managers        (admin) { "emails": [...] }
PUT    /api/admin/personas/:id/seasons/:year/visibility   { "isPublic": false }
GET    /api/admin/personas/:id/sessions?year=  POST one session
POST   /api/admin/personas/:id/sessions/import { "sessions": [...] } up to 500, all-or-nothing;
                                               add "replaceYear": 2025 to swap out that season
GET    /api/admin/sessions/:id                 PATCH, DELETE (its photos and videos go to the trash)
GET    /api/admin/venues                       POST, PATCH /:id (admin)
GET    /api/admin/home-text                    the home page's introduction; PUT { "intro" } (admin)

GET    /api/admin/sessions/:id/media           a session's photos and videos
POST   /api/admin/sessions/:id/media           { "contentType", "bytes", ... } → pending item + part upload links
PUT    /api/admin/sessions/:id/media/order     { "ids": [...] } every item, in the new order
GET    /api/admin/media/:id/upload             fresh links for the missing parts, to resume
POST   /api/admin/media/:id/complete           checks the whole file arrived → ready
DELETE /api/admin/media/:id                    moves the file to the trash (kept 7 days)
GET    /api/admin/media/trash                  (admin) what's in the trash
POST   /api/admin/media/restore                (admin) { "fileName" } undo a delete
```

Request and response shapes are the Zod schemas in [`shared/schema.ts`](shared/schema.ts).
Example session: `{ "date": "2025-03-10", "venue": "Palms", "game": "$15 Craps",
"buyInCents": 700000, "colorUpCents": 1823000, "notes": "shot 5x" }`. Unknown venues are
added automatically.

With `replaceYear`, the tracker's sessions in that year are deleted and the new ones saved in
the same transaction, and every imported session must be in that year. A season with photos
or videos can't be replaced (409); delete them first.

From a terminal, sign in with [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
and call the admin API as yourself:

```sh
cloudflared access login https://cci.vegas
cloudflared access curl https://cci.vegas/api/admin/me
```

## Admin portal

`cci.vegas/admin` is where trackers are kept up to date. It's built for a phone at the table:

- **Log a session**: pick the tracker, date (today by default), location (with a warning for
  likely typos like "Ceasars"), game, table number (optional: "252" or "corner table"),
  buy-in and color-up in dollars. Optional details are
  folded away. Photos or videos can be added as proof; they upload once the session is saved.
  After saving it shows that day's and the season's totals. What's typed is kept on the device
  until it's saved, so an expired sign-in never loses an entry (picked files must be picked
  again).
- **Trackers**: each tracker's seasons and sessions, with edit, delete, hide/show for a session
  or a whole season, and CSV download (a season, or everything) for backups. A session's edit
  page also manages its photos and videos: add, remove, reorder.
- **Tracker settings**: name, description, web address, chart colors, order on the home page,
  visibility and (admins) managers. Admins can create trackers.
- **Import**: upload a CSV (Google Sheets: File → Download → Comma-separated values) or paste
  cells copied from a sheet. Every row is checked and previewed first; rows already saved are
  skipped, or a whole season can be replaced at once. A downloadable template shows the columns.
- **Locations**: casinos and rewards programs. Admins can fix a name for every session at once.
- **Home page** (admins): the text under the home page's heading. Made for editing on a phone:
  a big box that grows with the text (up to 2,000 characters), a live preview in the site's
  capitals, and a Save bar pinned to the bottom of the screen, above the keyboard. A blank line
  starts a new paragraph. It asks before leaving with unsaved changes.

**Who can sign in.** Cloudflare Access lets in the emails on its policy (one-time code by email;
no passwords). The Worker then decides what each person may do: emails in the `ADMIN_EMAILS`
secret manage everything; anyone else manages only trackers that list them as managers. Keep
the two lists in step: adding an email to `ADMIN_EMAILS` doesn't let it past Access, and
allowing it in Access alone gives it no trackers. Emails are never committed to this repo.

**Signed out?** Access only checks full page loads, so the header's Admin link and the portal's
"Sign in" button reload the page rather than navigating inside the app. API calls don't follow
Access's login redirect; the portal shows "Your sign-in has expired" with a link that signs in
again and comes back to the same page.

**Undoing a mistake.** Edits are live on the public site immediately. D1 keeps 7 days of
history: `npx wrangler d1 time-travel restore cci-stats --timestamp=<ISO time before the mistake>`.
Photos and videos: see [Undoing a delete](#undoing-a-delete) below.

## Photos and videos

Proof for a session: a photo of the rack, a short video of the color-up. Up to 10 per session,
photos and videos mixed. Photos are shrunk in the browser to about 1 MB; videos can be up to
250 MB (about a minute of 4K). Before upload, the portal removes the location (GPS) the phone
stored in the file and keeps the time it was taken. The portal shows the upload screens only
once uploads are set up (`MEDIA_BUCKET_URL` and the storage key). The bucket is
`cci-vegas-media` on DreamObjects (`https://s3.us-east-005.dream.io/cci-vegas-media`).

**On the public site,** a season's sessions table gets a **Session pics** column ("1 photo and
1 video") whenever a session has any. It opens them full screen, one at a time, with when each
was taken; Escape, the Close button or a tap outside closes it
(`src/features/season/MediaViewer.tsx`).

**In the browser, before upload** (`src/admin/media/`):

- Photos are drawn onto a canvas at no more than 2560 px on the long side and saved as JPEG.
  Only the pixels survive, so the EXIF data, GPS included, is gone. The capture time is read
  from the EXIF first (`exif.ts`) and saved with the item.
- Videos keep every frame as recorded. Their location metadata (iPhone's
  `com.apple.quicktime.location.*` keys, Android's `©xyz`) is overwritten with spaces in place,
  so nothing in the file moves (`quicktime.ts`), and their creation date is read.
- Files go up one at a time, in 8 MB parts, with a progress bar. A dropped connection is
  retried three times, resending only the part that failed; after that the item offers
  "Try again", which sends only the parts storage doesn't have yet.

**Where the files live.** In a DreamObjects bucket: DreamHost's S3-compatible object storage,
on the site owner's DreamHost account (a separate service from their web hosting, whose terms
don't allow serving files to a site hosted elsewhere). Visitors load files straight from the
bucket; their bytes never pass through Cloudflare. The bucket holds `files/<name>` (the names
are 22 random characters) and `trash/<name>`. **Everything in it is private**: DreamObjects
refuses both public-read ACLs and bucket policies. Pages show a file through a presigned
viewing link the Worker puts in the API response (`fileUrls` in `worker/media/host.ts`): signed
as of the start of the UTC day and valid for 7 days, so a link stays the same all day (browsers
cache the file) and has at least 6 days left when handed out. Public responses are cached per
day to match. Only visible media get links, so hiding a session stops new links at once; a
link already handed out keeps working until it expires.

**How an upload works** (`worker/media/host.ts`, S3 calls in `worker/media/s3.ts`).

1. The portal asks the API to add a file (`POST /api/admin/sessions/:id/media`). The Worker
   checks who's signed in, that they manage the tracker, and the limits, saves a _pending_
   row, starts a multipart upload in the bucket, and hands back a signed link for each part.
2. The browser PUTs each part straight to the bucket with its link. Each link works for that
   one part of that one file, for 6 hours. To resume later, `GET /api/admin/media/:id/upload`
   gives fresh links for just the parts the bucket doesn't have.
3. `POST /api/admin/media/:id/complete`: the Worker checks every part arrived at the right
   size, has the bucket put the file together, checks its first bytes really are a JPEG, MP4
   or QuickTime file, and marks the row _ready_. A file that fails the check is deleted.

**The storage key** stays with the Worker (secrets `MEDIA_S3_ACCESS_KEY_ID` and
`MEDIA_S3_SECRET_ACCESS_KEY`). Browsers only ever get the signed links.

**Deleting.** Deleting a photo, a video or a whole session moves the files to the trash
(cancelling any upload still in progress). Every night at 11:17 UTC the Worker's cron trigger
(`worker/media/cleanup.ts`) empties trash older than 7 days, the same window as D1 Time
Travel, and cancels uploads started over a day earlier and never finished.

### Undoing a delete

Within 7 days. There's no button yet; call the API as an admin (see [API](#api) for
`cloudflared`):

- **One photo or video deleted:** `GET /api/admin/media/trash` lists the trash with each
  file's details; `POST /api/admin/media/restore` with `{ "fileName": "<name>" }` puts the file
  and its row back.
- **A whole session deleted:** restore the database with D1 Time Travel to just before the
  delete, which brings the session and its media rows back; then restore each file the same
  way (the rows already exist, so only the files move).

### Setting up the storage (one time)

1. **DreamHost** (whoever manages the account): turn on DreamObjects, then create a
   DreamObjects user and its access key. Note the cluster's S3 endpoint shown in the panel
   (e.g. `https://s3.us-east-005.dream.io`).
2. **Bucket and key:** in your own terminal, run
   `npm run media:setup -- --bucket-url <endpoint>/<bucket name> --put` and type in the key
   when asked (the secret part is hidden). It creates the bucket, lets the admin portal upload
   from `https://cci.vegas`, checks the bucket is private, then checks a real upload, viewing
   it through a signed link (and being refused without one) and the trash end to end, and
   stores the key as the Worker's secrets.
3. **Turn it on:** set `MEDIA_BUCKET_URL` in `wrangler.jsonc` to the bucket URL, allow its
   host in the content security policy (`img-src`, `media-src`, `connect-src` in
   `public/_headers`), and merge. Until then the media API answers 503 and the cron job does
   nothing.

## Deploying

### One-time setup

1. **Domain.** `cci.vegas` is registered at DreamHost by the site owner. Its nameservers
   must point to our Cloudflare account. Cloudflare's free plan needs that to serve the app
   on the bare domain. Ask DreamHost to turn off DNSSEC for the domain and to keep
   auto-renew and the registrar lock on.
2. **Cloudflare account.** Create one, choose _Add a domain_, enter `cci.vegas` and pick the
   _Free_ plan. Send the two assigned nameservers to whoever manages the DreamHost account.
   Then:
   - Add a `www` record (proxied, `AAAA` `100::`), and a _Redirect Rule_ sending `www.cci.vegas/*`
     to `https://cci.vegas/${1}` (301).
3. **Database.** `npx wrangler login`, then `npx wrangler d1 create cci-stats` and put the
   printed `database_id` into `wrangler.jsonc`.
4. **Admin sign-in (Cloudflare Access)**, Zero Trust dashboard, free for up to 50 people:
   - Create **one** _self-hosted application_ with two destinations, `cci.vegas/admin` (the
     portal's pages) and `cci.vegas/api/admin` (its API), and a policy that allows the admins'
     and managers' emails, using the one-time PIN login method. One application means one
     _AUD tag_, which is what the Worker checks.
   - Put the team domain (`<team>.cloudflareaccess.com`) and the application's _AUD tag_
     into `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` in `wrangler.jsonc`.
   - `npx wrangler secret put ADMIN_EMAILS` (comma-separated), typed in your own terminal.
5. **GitHub.** Add repository secrets `CLOUDFLARE_API_TOKEN` (create it from the "Edit
   Cloudflare Workers" template and add _D1: Edit_) and `CLOUDFLARE_ACCOUNT_ID`. Then
   set the repository variable `DEPLOY_ENABLED` to `true`.
6. **Analytics.** Cloudflare Web Analytics (cookie-free visitor stats) is on with automatic
   setup. Cloudflare injects its beacon script, and `public/_headers` allows it. Stats are in
   the dashboard under _Analytics & Logs → Web Analytics_.
7. **Monitoring (optional).** An uptime monitor such as UptimeRobot's free plan, pointed at
   `https://cci.vegas/api/health`, emails you when the site goes down. Analytics doesn't
   alert anyone; the old site's outage went unnoticed because nothing was watching.

### Every deploy

Merge to `main`. CI checks everything, applies new migrations, and deploys.
`npm run deploy` does the same from a laptop (without migrations).

## Costs

| Item                                 | Cost                                                                                       |
| ------------------------------------ | ------------------------------------------------------------------------------------------ |
| Static site requests                 | Free and unlimited (Workers static assets)                                                 |
| API requests                         | Free up to 100,000/day                                                                     |
| D1 database                          | Free up to 5M rows read and 100k written per day, 500 MB. The edge cache keeps reads tiny. |
| Cloudflare Access                    | Free up to 50 people                                                                       |
| Cloudflare Web Analytics             | Free                                                                                       |
| DNS, TLS certificates, redirect rule | Free                                                                                       |
| `cci.vegas` domain                   | Renewed yearly at DreamHost                                                                |
| Photo and video storage              | DreamObjects on the site owner's DreamHost account: about 2.5¢/GB a month, 5¢/GB viewed    |
| Daily media cleanup (cron trigger)   | Free                                                                                       |

If usage ever outgrows the free plan, Workers Paid is about $5/month.

## Security notes

- Admin API: Cloudflare Access in front; the Worker also verifies the Access token itself
  (signature, issuer, audience, expiry) and fails closed if Access isn't configured.
  No `*.workers.dev` or preview URLs exist that could bypass it.
- Photo and video storage: the bucket is private; nothing can be listed or read without the
  key or a link the Worker signed. Uploads use links for one part of one file name the Worker
  chose, for 6 hours; viewing links last a week. The Worker checks each finished file's size
  and its type by its first bytes, and storage serves it with a fixed media type from a
  different site than cci.vegas, so nothing uploaded can run as a script there. Only
  `https://cci.vegas` may upload from a browser (the bucket's CORS rule).
- All SQL uses bound parameters. Input is validated with Zod (lengths, real dates, whole cents).
  Writes require `Content-Type: application/json`, which blocks cross-site form posts.
- Strict Content-Security-Policy: no inline scripts, and the only third-party script is
  Cloudflare's own Web Analytics beacon (see `public/_headers`). User text is never inserted
  as HTML (the chart tooltip escapes it).
- GitHub Actions are pinned to commit SHAs. npm 11's `allowScripts` (in `package.json`) lists
  the only packages allowed to run install scripts. Approve new versions with
  `npm install-scripts approve <pkg>` after a dependency update.
