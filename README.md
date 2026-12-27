# Office Day Tracker Automation

We are being asked to go to the office 3 days per week measured with a BELT average. 
<div style="text-align: center;">
<img src="assets\smallestViolin.jpg" alt="The smallest violin the world" width="300"/>
</div>
The problem is that my routine is not cut and dry, so I cannot set the same 3 days every week and I forget if I already went that week or not... That's why I created this tracker. 
<br><br>
From there I just went crazy automating it with an NFC tag so I don't need to open Google Sheet, and creating a beautiful dashboard with data and graphs.<br><br>

Is it overkill? **Yes.** <br>Was it fun? **duh** <br>Is it reusable? **Yup**, use it for the gym, school attendance, tracking your habits, etc.

---
<br>

## Architecture

```
   NFC Tag
      │
      ▼
index.html  (GitHub Pages)
  Reads URL query params (?key=Office&token=...)
  Immediately redirects to Apps Script URL
      │
      ▼
Apps Script Web App  (doGet)
  Validates key + token against PropertiesService secrets
  Reads sheet data, builds DATA object, renders HTML template
      │
      ▼
Google Sheet (tab named after current year, e.g. "2026")
  Writes day value into correct WW row x weekday column
  Source of all stats returned to the dashboard
```

`index.html` is a pure redirect with no logic. It just forwards all query params to the hardcoded Apps Script URL. Apps Script does all the work and returns a fully assembled HTML page to the browser.

---
<br>

## How It Works

### NFC Tags

| Tag | URL | Effect |
|-----|-----|--------|
| Office | `https://lilialobato.github.io/nfc_relay/?key=Office&token=<token>` | Writes 1 into today's cell, returns dashboard |
| Home | `https://lilialobato.github.io/nfc_relay/?key=Home&token=<token>` | No write, returns dashboard with days-needed info |

Tokens are stored in Apps Script **PropertiesService**, not in code or URLs. See [Security Setup](#security-setup) below.

### Apps Script Logic

1. `doGet` validates the token, [picks a random theme](#theme-system), defaults to light mode (dark only via `?dark=1`), calls `BuildPageData(key)`
2. `BuildPageData` checks the [PropertiesService cache](#cache) first and skips all sheet reads if cache data available. On a cache miss it opens the current year's [sheet](#google-sheet-layout), reads today's date/week; optionally writes the office day, builds the full DATA object, and writes the cache
3. The HTML template is evaluated: `Index.html` includes all component files and injects `DATA` as JSON
4. The browser receives one fully assembled HTML page with no extra requests

### Cache

A [PropertiesService](https://developers.google.com/apps-script/reference/properties/properties-service?hl=es-419) cache is written on the first tap and reused for the rest of that calendar day, avoiding repeated sheet reads:

| Scenario | Cache behaviour | Flow |
|---|---|---|
| Any key, different day | Cache miss | Full sheet read, cache refreshed |
| Office, not yet logged today | Cache miss | Writes the cell, then caches |
| Office, already logged today | Cache hit | 0 sheet reads |
| Home / Weekend, same day | Cache hit | 0 sheet reads |
| Refresh button | Cache ignored | Always bypasses the cache (`GetFreshData`) and overwrites it with live data |
| Calendar edit menu | Cache dropped | Each pick writes/clears one cell at once (`SaveDayType`), drops the cache and asks for a background rebuild (`RebuildPageCache`, a one time trigger about a minute later). With the page open, one `GetFreshDataForView` runs 1.5 s after the last edit and updates the charts in place |
| Calendar `<` `>` month navigation | Cache ignored | `GetCalendarMonth` reads only the year tab(s) that month touches, on first visit; the page keeps visited months in memory |

### Theme System

Four color themes (**Default**, **Matcha**, **Gummy**, **SoftPurple**) are selected randomly on each tap.

<div style="text-align: center;">
<img src="assets\themes.jpg" alt="Four themes and dark mode variants" width="1200"/>
</div>

 <br>
The dashboard loads in **light mode** by default; the 🌙/☀️ button in the top-right toggles dark mode at runtime, and the active theme name is shown as a small label under the corner buttons. Both can also be forced via URL:

```
?theme=Matcha        force Matcha theme
?dark=1              force dark mode
?whoami=1            show what the browser reports about the device (model included on Chrome)
```

**BW (grayscale) theme.** For a phone shown in grayscale, `ThemeBW.html` tells day types apart by shade and pattern instead of hue: Office solid black, OnCall crosshatch, Vacation stripes, Holiday dots, Home white with a rim (inverted in dark mode). It is never picked at random. It is served with `?theme=BW`, or automatically on phones whose model is listed in the `BW_MODELS` script property (comma separated). Chrome only gives the model asynchronously, so the page loads in its random theme and then swaps to BW and recolours the charts in place. An explicit `?theme=` always wins. Use `?whoami=1` on a new phone to read its model name.

### Calendar Edit Menu

When a phone tap gets missed, the day can be backfilled by hand. Hovering (or tapping, on mobile) a past or current weekday in the right-hand calendar pops a small menu with the cheat-sheet day types (Office · Home · Vacation · Holiday · OnCallOff). Picking one recolours the day at once and calls `SaveDayType(dateISO, typeKey)` via `google.script.run`, which writes (or clears, for Home) that day's cell and nothing else, so several picks in a row never wait on each other. A background trigger rebuilds the page cache, so closing the browser right after an edit loses nothing. With the page open, one stats refresh runs 1.5 s after the last edit and updates rings and charts in place without replaying their animation; a cell whose save failed keeps a red mark. In the averages chart, clicking a legend label shows that line alone, and clicking it again shows all three. Scope: weekdays of whichever month the calendar is showing (including last year's tab). Future days can be set to Vacation · Holiday · OnCallOff or back to Home (cleared) to plan ahead, but not to Office. The greyed days of adjacent months are not editable.

### Calendar Month Navigation

The `<` `>` buttons in the calendar header move the calendar up to 4 months back or forward (`CALENDAR_NAV_MONTHS`). Only the calendar changes; the rest of the dashboard stays on the current month. A month is fetched with `GetCalendarMonth(year, monthIdx)` the first time it's shown (reading the previous/next year tab only when the grid reaches it) and kept in memory after that. Future days show their planned type (vacation, holiday, on call day off) when the cell already has one.

### Pi Bridge JSON (CYD dashboard)

`/exec?mode=json&token=<TOKEN_PI>` returns the stats as JSON for the bridge on the Pi, which feeds the CYD desktop dashboard. It has its own token (`TOKEN_PI`), never accepted by the HTML path, so it can be rotated without touching the tags. It is read only: it never writes the sheet and never touches the page cache; it always reads the live sheet (the bridge caches). Apps Script can't set HTTP status codes, so the reply is always 200 with `ok: true`, or `ok: false` and an `error` (`unauth` for a wrong token). Fields: today's type, days needed (the two cards), BELT, YTD and raw weekly averages, the last 5 weeks, 26 weeks of BELT with best and worst weekday, 12 months of pace with best and worst month, a 52-week heatmap with the day type split, and the calendars within `CALENDAR_NAV_MONTHS`. Raw values only (ISO dates, 1-based months, type keys); the bridge and the CYD do all labels. Shape version: `CYD_JSON_VERSION`. Code: `PiApi.js` (auth, reads, response) and `CydHelper.js` (assembly).

Writes from the CYD's day type dialog come through the bridge as `POST /exec` with the JSON body `{"mode":"json","token":<TOKEN_PI>,"action":"set_day","date":"YYYY-MM-DD","type":"vacation"}` (`doPost` in `PiApi.js`). The rules match the web calendar's: weekdays only, the current year and one either side, no Office on a future day, and `home` clears the day. The reply is the full Office JSON after the write, or `{ok:false, error}`.

### Google Sheet Layout
<div style="text-align: center;">
<img src="assets\googleSheet.png" alt="Four themes and dark mode variants" width="800"/>
</div>

| Range | Purpose |
|-------|---------|
| M7:N10 | Cheat sheet: label to cell value (Office=1, Vacation=X, Holiday=H, OnCallOff=OC) |
| D to H, rows 13+ | Weekday cells Mon to Fri, one row per work week |
| K, rows 13+ | Average Best 10/12 |
| L, rows 13+ | Average Best 8/12 |
| M, rows 13+ | Average Best 8/10 |
| N, rows 13+ | Days still needed this week |
| E10 | Week goal (currently 3) |

Cell address formula: Row = week slot + 12, where slot 1 (row 13) is the Monday to Sunday week holding Dec 31 of the prior year, the same rule as the sheet's own calendar and column C labels. Columns: Mon=D, Tue=E, Wed=F, Thu=G, Fri=H.

The New Year week lives in both tabs: the old tab's last row and the new tab's row 13 (and the old tab's row 66 repeats the new year's second week). Reads use the tab of the date's calendar year; writes go to every tab that holds the date, so both copies stay in step. Week labels shown on the page are work weeks: WW1 is the Sunday to Saturday week that contains Jan 1, matching column C.

### New year tab (automatic)

From Dec 18, any page load checks for next year's tab. If it's missing, a one-time background trigger (`RunYearRollover` in `YearRollover.js`) builds it without slowing the page. The trigger duplicates the current tab, sets E9 to the new year, clears D13:H66, carries over the shared New Year rows, and marks public holidays as H. It then points A2:A12 at the old tab's last 11 weeks. Holidays come from [Nager.Date](https://date.nager.at) (nationwide US public holidays, already on the observed weekday) minus the fixed `HOLIDAY_SKIP` list (Juneteenth, Columbus Day). If the holiday API fails, nothing is created and the next page load retries. To build a tab by hand, run `RunYearRollover` from the editor. `TestHolidays` lists next year's holidays without writing anything.

I have included a test data copy under HTML/testData, it needs to be uploaded to google drive. The formulas might show as incorrect when opening it from Excell.

---
<br><br>

## Local Development

### Prerequisites

- Python 3.8+
- Node.js + npm
- [clasp](https://github.com/google/clasp) v3+ (`npm install -g @google/clasp`)
- A Google account with access to an Apps Script project

### Setup

```bash
git clone https://github.com/LiliaLobato/nfc_relay.git
cd nfc_relay

clasp login

clasp clone <scriptId> --rootDir OfficeDayTracker_AppScript   # scriptId in Useful Links
```

### Dev Workflow

```
STAGE 1  Edit components
    Edit files in OfficeDayTracker_AppScript/ and HTML/TestData/

STAGE 2  Preview locally (no internet needed)
    cd HTML/Helpers
    python stitch.py --theme Default --data Office
    open HTML/HTML_StitchOutput/_preview_default_office.html in browser

STAGE 3  Validate
    python validate.py
    all checks must pass before pushing

STAGE 4  Push to Apps Script
    clasp push --rootDir OfficeDayTracker_AppScript

STAGE 5  Verify with real data
    Open the Apps Script test deployment URL in browser

STAGE 6  Ship it to the NFC tags
    See the Deployment section below. Push alone does NOT update the live URL.
```

### stitch.py

Assembles `Index.html` by resolving `include()` tags, theme, and data. Produces a single HTML file identical in structure to what Apps Script serves.

```bash
python stitch.py --theme Default                    # color variant, no data
python stitch.py --theme Default --data Office      # full Office preview
python stitch.py --theme Matcha  --data Fatal       # Fatal error preview
python stitch.py --all                              # all 4 color variants
python stitch.py --all --data Home                  # all 4 variants with Home data
python stitch.py --dry-run --theme Default --data Office
```

| Flag | Description |
|------|-------------|
| `--theme NAME` | Resolve theme CSS (Default, SoftPurple, Matcha, Gummy) |
| `--data VIEW` | Inject mock data (Office, Home, Weekend, Logged, Fatal, Unauth) |
| `--all` | Generate all 4 theme variants in one pass |
| `--dry-run` | Print line counts without writing files |

Output files land in `HTML/HTML_StitchOutput/` named `_preview_{theme}_{view}.html`

### validate.py

Two-layer validation. Run after every significant change before pushing.

```bash
python validate.py                          # all views, both layers
python validate.py --view Office            # one view only
python validate.py --layer 1                # health check only (no unresolved tags)
python validate.py --verbose                # show detail on failures
```

Exit codes: `0` = pass, `1` = fail (CI-safe).

---
<br>

## Deployment

**Read this before deploying. `clasp push` does _not_ update what the NFC tags hit.**

The NFC tags never point at Apps Script directly. The chain is:

```
NFC tag  →  https://lilialobato.github.io/nfc_relay/   (index.html on GitHub Pages)
         →  https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec   (hardcoded in index.html)
         →  Apps Script web app
```

That `<DEPLOYMENT_ID>` is the one and only deployment the tags reach. The whole point of deploying is to point **that same deployment ID** at your newest code, so the `/exec` URL — and therefore the tags and the GitHub Pages redirect — never have to change.

- `clasp push` only updates the script's **HEAD** (the editable source). It does **not** change what the live `/exec` URL serves.
- A new version + redeploy of the **existing deployment ID** is what makes the live URL serve new code.
- Running a bare `clasp deploy` (no `-i`) creates a **brand-new deployment with a different `/exec` URL**, which would orphan the tags. Don't do that unless you intend to re-write every tag and the GitHub Pages redirect.

### The live deployment

| | |
|---|---|
| Deployment ID | `AKfycbzg6O9J3Lkk1CGgj3pchp9So1DyMvXhPCjrqkf9lcVB3GLsjzVyD9O-k4eECtJiXSbtMg` |
| Referenced in | `index.html` (`SCRIPT_URL` constant at repo root) |
| Access | `ANYONE_ANONYMOUS`, `executeAs: USER_DEPLOYING` (see `appsscript.json`) |

If `index.html`'s `SCRIPT_URL` and this ID ever disagree, `index.html` is the source of truth for which deployment the tags actually use.

### Deploy steps

Run from `OfficeDayTracker_AppScript/`:

```bash
# 1. Push the latest source to the script HEAD
clasp push -f

# 2. Create a new version AND redeploy the SAME deployment ID to it.
#    The -i flag is what keeps the /exec URL identical.
clasp deploy -i AKfycbzg6O9J3Lkk1CGgj3pchp9So1DyMvXhPCjrqkf9lcVB3GLsjzVyD9O-k4eECtJiXSbtMg \
  -d "short note, e.g. the commit subject or hash"

# 3. Verify the deployment moved to a new version number
clasp deployments | grep AKfycbzg6O9
```

Step 3 should show the deployment at a higher `@NN` than before, with your description. Then tap a tag (or open the GitHub Pages URL) and use the dashboard **refresh button** to bypass the daily cache and confirm the new code is live.

### If you need the current deployment list

```bash
clasp deployments
```

The live one is the ID in the table above. The `@HEAD` entry is the dev/latest-source deployment, not the tags' target. Older `@13`–`@17` entries are stale and can be removed with `clasp undeploy <id>` if you want a tidier list (never undeploy the live ID).

---

## Security Setup

Tokens are never hardcoded in source. After deploying the Apps Script project, set them once via the Apps Script editor:

1. Open the project in [script.google.com](https://script.google.com)
2. Go to **Project Settings > Script Properties**
3. Add two properties:

| Key | Value |
|-----|-------|
| `TOKEN_OFFICE` | your office token (any random string) |
| `TOKEN_HOME` | your home token (a different random string) |
| `TOKEN_PI` | the Pi bridge's read key for `mode=json` (a third random string; the same value goes in the bridge `.env`) |

4. Update your NFC tag URLs to use those same token values as query params.

`.clasprc.json` (OAuth tokens) is gitignored. `.clasp.json` (scriptId) is committed since the scriptId is not a secret.

---

## Adding a New Theme

1. Create `OfficeDayTracker_AppScript/ThemeMyTheme.html` with ~30 CSS variable definitions (copy an existing theme file and adjust the values)
2. Add `'MyTheme'` to the `themes` array in `PickTheme()` in `NfcRelay.js`
3. Add it to `THEMES` in `HTML/Helpers/stitch.py`
4. Run `python stitch.py --theme MyTheme --data Office` to preview it locally

---
## Apps Script File Map

| File | Responsibility |
|------|---------------|
| `NfcRelay.js` | `doGet` entry point, auth, theme selection, template rendering; routes `mode=json` to `PiApi.js` |
| `PiApi.js` | Pi bridge JSON API: `TOKEN_PI` check, live sheet reads, JSON response |
| `YearRollover.js` | Builds next year's tab in late December (background trigger, Nager.Date holidays) |
| `CydHelper.js` | Assembles the Pi bridge JSON from a SheetBundle (no sheet calls) |
| `Main.js` | `BuildPageData`, `GetFreshData`, `SetDayType` (manual day edit), `GetCalendarMonth` (calendar navigation); cache check and page data assembly |
| `CacheHelper.js` | PropertiesService-backed daily cache (read, write, validate, rebuild) |
| `DataAssembler.js` | `BuildStatsData` turns a SheetBundle into rings/days/calendar/charts |
| `SheetHelper.js` | Sheet connection, bulk data load (`LoadSheetBundle`), cheat-sheet parsing |
| `CellHelper.js` | Cell address calculation, day-cell read/write, status resolution |
| `DateHelper.js` | Week slot (sheet row) and work week label utilities |
| `CalendarHelper.js` | Calendar month builder (page-load month and on-demand months) |
| `WeekHelper.js` | Week tab chart data and days card |
| `MonthHelper.js` | Month tab chart data |
| `YearHelper.js` | Year tab chart data and YTD stats |
| `ChartsHelper.js` | Shared chart utilities, rings card data, heatmap type counting |
| `HeatmapHelper.js` | Heatmap builder |
| `GlobalConstants.js` | All shared constants and `round1dp()` |
| `Test.js` | Manual test functions (run from the Apps Script editor) |

---
<br>

## Useful Links
- [Original NFC relay concept](https://github.com/mrsannaclarke/nfc-relay)
