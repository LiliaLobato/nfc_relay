/**
 * PiApi.js
 * JSON API for the Pi bridge (CYD dashboard).
 *
 *   GET  /exec?mode=json&token=<TOKEN_PI>   ->  Office JSON (see CydHelper.js), read only
 *   POST /exec  {"mode":"json","token":..,"action":"set_day","date":..,"type":..}  ->  write, then Office JSON
 *
 * The token is the TOKEN_PI script property. It is separate from the NFC tokens and is
 * never accepted by the HTML path (GetTokens does not return it), so it can be rotated alone.
 * GET never writes the sheet; neither path touches the NFC page cache (the bridge caches).
 * Apps Script cannot set HTTP status codes, so every reply is 200 with ok: true or false.
 */

const PI_TOKEN_PROPERTY = 'TOKEN_PI';


/**
 * Handles a JSON request from doGet.
 *
 * @param {GoogleAppsScript.Events.DoGet} e
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function HandleJsonRequest(e) {
  if (!_isPiTokenValid(e.parameter.token)) {
    console.log('PiApi: unauth');
    return _jsonOutput({ ok: false, error: 'unauth' });
  }
  try {
    return _jsonOutput(BuildOfficeJson());
  } catch (err) {
    console.log('PiApi error:', err.message);
    return _jsonOutput({ ok: false, error: err.message });
  }
}

/**
 * Apps Script HTTP POST handler: the Pi bridge's write path (CYD day type dialog).
 *
 *   POST /exec  body {"mode":"json","token":<TOKEN_PI>,"action":"set_day","date":"YYYY-MM-DD","type":"vacation"}
 *     -> the full Office JSON after the write, or { ok: false, error }
 *
 * Same rules as the web page's calendar edit (ApplyDayType): weekdays only, the current year
 * and one either side, no Office on a future day, 'home' clears the day.
 *
 * @param {GoogleAppsScript.Events.DoPost} e
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function doPost(e) {
  let body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (_) {
    return _jsonOutput({ ok: false, error: 'bad request' });
  }
  if (body.mode !== 'json' || !_isPiTokenValid(body.token)) {
    console.log('PiApi doPost: unauth');
    return _jsonOutput({ ok: false, error: 'unauth' });
  }
  try {
    if (body.action !== 'set_day') throw new Error('Unknown action');
    ApplyDayType(String(body.date), String(body.type));
    // The web page serves a daily cache: drop it now and rebuild it in the background.
    ClearPageCache();
    ScheduleCacheRebuild();
    return _jsonOutput(BuildOfficeJson());
  } catch (err) {
    console.log('PiApi doPost error:', err.message);
    return _jsonOutput({ ok: false, error: err.message });
  }
}

/**
 * True when the token matches the TOKEN_PI script property (and that property is set).
 *
 * @param {string} token
 * @returns {boolean}
 */
function _isPiTokenValid(token) {
  const expected = PropertiesService.getScriptProperties().getProperty(PI_TOKEN_PROPERTY);
  return !!expected && token === expected;
}

/**
 * Serializes a body as an application/json response.
 *
 * @param {Object} body
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function _jsonOutput(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

/**
 * Reads the sheet(s) once and builds the Office JSON. Always live data (no page cache).
 * Sheet reads: the current year (2), the prior year while the 52-week window reaches it (2),
 * and an adjacent year tab only when the calendar months cross into it (1).
 *
 * @returns {Object} response body (see AssembleOfficeJson)
 */
function BuildOfficeJson() {
  sheet = GetCurrentSheet();
  const year       = rawDate.getFullYear();
  const monthIdx   = rawDate.getMonth();
  const weekNumber = GetCurrentWeek();
  const bundle     = LoadSheetBundle(sheet, ss, year, weekNumber);
  cheatSheet       = ParseCheatSheet(bundle);

  let dayOfWeek, isWeekend = false;
  try {
    dayOfWeek = GetCurrentDayOfWeek();
  } catch (_) {
    dayOfWeek = WEEK.Fri;
    isWeekend = true;
  }

  const allWeekData   = GetDailyDataRange(bundle, 1, bundle.main.length - weekRowIndex(1));
  const priorYearData = GetPriorYearData(bundle);

  return AssembleOfficeJson({
    year, monthIdx, weekNumber, dayOfWeek, isWeekend,
    todayValue:    isWeekend ? null : GetDayCellValue(bundle, dayOfWeek, weekNumber),
    stats:         BuildStatsData(bundle, weekNumber, dayOfWeek, year, monthIdx),
    allWeekData,
    beltData:      GetBeltAveragesRange(bundle, 1, weekNumber),
    monthly:       GetMonthlyBreakdown(bundle),
    priorYearData,
    weekDataByYear: _loadWeekDataByYear(CydCalendarYears(year, monthIdx), year, allWeekData, priorYearData),
  });
}

/**
 * [Mon..Fri] rows for each year tab asked for. Reuses what the bundle already holds and
 * reads any other year tab once; a missing tab just leaves that year without data.
 *
 * @param {number[]} years year tabs needed
 * @param {number} year current year
 * @param {Array[][]} allWeekData current-year rows
 * @param {Object|null} priorYearData from GetPriorYearData
 * @returns {Object.<number, Array[][]>}
 */
function _loadWeekDataByYear(years, year, allWeekData, priorYearData) {
  const out = { [year]: allWeekData };
  if (priorYearData) out[year - 1] = priorYearData.weekData;
  years.forEach(y => {
    if (out[y]) return;
    const yearSheet = ss.getSheetByName(String(y));
    if (!yearSheet) return;
    out[y] = yearSheet.getRange(DATALOCATION.priorMegaRange).getValues()
      .map(row => row.slice(MEGARANGE.colDailyStart, MEGARANGE.colDailyEnd));
  });
  return out;
}
