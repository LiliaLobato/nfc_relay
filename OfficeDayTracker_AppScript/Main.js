/**
 * Main.js
 * Entry point for page data assembly.
 *
 * First call of the day hits the sheet (6–7 API calls).
 * Subsequent calls serve from PropertiesService cache (0 sheet calls).
 * Soft reload (GetFreshData) always bypasses and refreshes the cache.
 * Office path bypasses cache when alreadyLogged=false — a write may be needed.
 */

//////// Global state ////////
const rawDate = new Date();
var ss;
var sheet;
var cheatSheet;


/**
 * Builds the full page data object for the HTML template.
 * Serves from cache when valid; falls through to sheet otherwise.
 *
 * @param {string} key 'Office' or 'Home'
 * @returns {Object} full DATA contract, or { status: 'fatal', errorMessage } on failure.
 */
function BuildPageData(key) {
  const data = {};

  // ---- Cache check (no sheet calls on hit) ----
  const cached = readCache();
  if (isCacheValid(cached, key)) {
    console.log('Cache hit for', key, '— skipping sheet reads');
    return buildPageDataFromCache(cached, key);
  }

  // ---- Setup ----
  // slot = today's row in the year tab; data.weekNumber = the work week label shown on the page.
  let slot;
  try {
    sheet           = GetCurrentSheet();
    slot            = GetCurrentWeek();
    data.weekNumber = WorkWeekForDate(rawDate).week;
  } catch(e) {
    console.log('Setup error:', e.message);
    return { status: 'fatal', errorMessage: e.message };
  }

  const bundle   = LoadSheetBundle(sheet, ss, rawDate.getFullYear(), slot);
  cheatSheet     = ParseCheatSheet(bundle);

  const year     = rawDate.getFullYear();
  const monthIdx = rawDate.getMonth();

  data.date = Utilities.formatDate(rawDate, Session.getScriptTimeZone(), "EEEE, dd/MMM/yyyy");
  data.time = Utilities.formatDate(rawDate, Session.getScriptTimeZone(), "h:mm a");

  // ---- Weekend check ----
  let dayOfWeek;
  try {
    dayOfWeek = GetCurrentDayOfWeek();
  } catch(e) {
    console.log('Weekend:', e.message);
    data.status               = 'weekend';
    data.statusLabel          = 'Weekend';
    data.alreadyLogged        = false;
    data.alreadyLoggedMessage = '';
    Object.assign(data, BuildStatsData(bundle, slot, WEEK.Fri, year, monthIdx));
    writeCache(buildCacheEntry(data));
    return data;
  }

  // ---- Status resolution ----
  if (key === 'Office') {
    const cellAddress    = CalculateCurrentDayCell(dayOfWeek, slot);
    const existingValue  = GetDayCellValue(bundle, dayOfWeek, slot);
    const wasAlreadyLogged = !!existingValue;
    if (!wasAlreadyLogged) {
      const officeCode = Object.keys(cheatSheet).find(k => cheatSheet[k] === 'Office');
      WriteDayCell(rawDate, officeCode);
      // Patch bundle in memory so calendar/stats see the write without a second sheet read
      bundle.main[weekRowIndex(slot)][dayOfWeek] = officeCode;
      console.log('Marked as Office:', cellAddress);
    } else {
      console.log('Already logged:', cellAddress);
    }
    data.alreadyLogged        = wasAlreadyLogged;
    data.alreadyLoggedMessage = wasAlreadyLogged ? (ALREADY_LOGGED_MSGS.office || 'Already logged') : '';
    data.status               = 'office';
    data.statusLabel          = 'Office Day';
  } else {
    const cellValue = GetDayCellValue(bundle, dayOfWeek, slot);
    Object.assign(data, _resolveStatusFromCell(cellValue));
    // Home is read-only — alreadyLogged only applies when a write is attempted
    data.alreadyLogged        = false;
    data.alreadyLoggedMessage = '';
    console.log('Home day, no write. Cell:', cellValue || 'empty');
  }

  Object.assign(data, BuildStatsData(bundle, slot, dayOfWeek, year, monthIdx));
  writeCache(buildCacheEntry(data));
  return data;
}

/**
 * Soft reload: always reads from sheet, determines status from live cell data,
 * and writes a fully fresh cache entry. Never touches the existing cache for reads.
 * Called by the client refresh button via google.script.run.
 *
 * @returns {{ rings, days, calendar, charts }}
 */
function GetFreshData() {
  sheet = GetCurrentSheet();
  const weekNumber = GetCurrentWeek();
  const bundle     = LoadSheetBundle(sheet, ss, rawDate.getFullYear(), weekNumber);
  cheatSheet       = ParseCheatSheet(bundle);
  const year       = rawDate.getFullYear();
  const monthIdx   = rawDate.getMonth();

  let dayOfWeek;
  let isWeekend = false;
  try {
    dayOfWeek = GetCurrentDayOfWeek();
  } catch(e) {
    dayOfWeek = WEEK.Fri;
    isWeekend = true;
  }

  const stats = BuildStatsData(bundle, weekNumber, dayOfWeek, year, monthIdx);

  // Determine current status fresh from the bundle — never from the old cache
  let status, statusLabel, alreadyLogged, alreadyLoggedMessage;

  if (isWeekend) {
    status = 'weekend'; statusLabel = 'Weekend'; alreadyLogged = false; alreadyLoggedMessage = '';
  } else {
    const cellValue = GetDayCellValue(bundle, dayOfWeek, weekNumber);
    ({ status, statusLabel, alreadyLogged, alreadyLoggedMessage } = _resolveStatusFromCell(cellValue));
  }

  writeCache(buildCacheEntry({ alreadyLogged, status, statusLabel, alreadyLoggedMessage, ...stats }));
  // Return status fields so applyRefresh can update the title card.
  // alreadyLogged is always false here — the banner only fires on a write attempt at page load.
  return { ...stats, status, statusLabel, alreadyLogged: false, alreadyLoggedMessage: '' };
}

/**
 * Client-callable: returns the calendar data for one month, for the calendar < > navigation.
 * Reads the sheet(s) only on demand — the page load never pays for other months.
 *
 * @param {number} year
 * @param {number} monthIdx zero-based (0=Jan, 11=Dec)
 * @returns {Object} { ok: true, calendar } on success, or { ok: false, error } on failure
 */
function GetCalendarMonth(year, monthIdx) {
  try {
    return { ok: true, calendar: _buildNavCalendar(year, monthIdx) };
  } catch (e) {
    console.log('GetCalendarMonth error:', e.message);
    return { ok: false, error: e.message };
  }
}

/**
 * Validates that a month is within CALENDAR_NAV_MONTHS of the current month and builds it.
 *
 * @param {number} year
 * @param {number} monthIdx zero-based
 * @returns {Object} calendar data
 * @throws {Error} on a bad or out-of-range month
 */
function _buildNavCalendar(year, monthIdx) {
  const offset = (year - rawDate.getFullYear()) * 12 + monthIdx - rawDate.getMonth();
  if (!Number.isInteger(offset) || monthIdx < 0 || monthIdx > 11 || Math.abs(offset) > CALENDAR_NAV_MONTHS) {
    throw new Error(`Month out of range: ${year}-${monthIdx + 1}`);
  }
  return BuildCalendarMonth(year, monthIdx);
}

/**
 * Client-callable: sets (or clears) a single weekday cell in the current or an adjacent
 * year's sheet, then returns fresh page data so the dashboard updates without a reload.
 *
 * Backs the calendar hover menu — lets you backfill a day when the phone tap was missed,
 * or plan an absence on a future day (future days can't be set to Office).
 * 'home' clears the cell; every other type writes its cheatSheet code. GetFreshData()
 * re-reads the sheet afterwards, so the returned stats already reflect the write.
 * The cell is written in every year tab that holds the date (see WriteDayCell), so the
 * New Year week rows of both tabs stay in step.
 *
 * @param {string} dateISO 'YYYY-MM-DD' — a weekday in the current or an adjacent year
 * @param {string} typeKey CSS type string ('office'|'home'|'vacation'|'holiday'|'oncalloff')
 * @param {number=} viewYear optional month the calendar is showing; when given, the
 * @param {number=} viewMonthIdx  response also carries its rebuilt data as viewCalendar
 * @returns {Object} { ok: true, ...freshStats, viewCalendar? } on success, or { ok: false, error } on failure
 */
function SetDayType(dateISO, typeKey, viewYear, viewMonthIdx) {
  try {
    ApplyDayType(dateISO, typeKey);
    const result = { ok: true, ...GetFreshData() };
    if (viewYear != null && viewMonthIdx != null) result.viewCalendar = _buildNavCalendar(viewYear, viewMonthIdx);
    return result;
  } catch (e) {
    console.log('SetDayType error:', e.message);
    return { ok: false, error: e.message };
  }
}

/**
 * Saves one day's type and nothing else: the web calendar calls this once per pick, so a
 * run of edits never waits for the stats. The page cache is dropped and rebuilt in the
 * background (ScheduleCacheRebuild), so the edit holds even if the browser closes.
 *
 * @param {string} dateISO 'YYYY-MM-DD', a weekday in the current or an adjacent year
 * @param {string} typeKey 'office'|'home'|'vacation'|'holiday'|'oncalloff'
 * @returns {{ ok: boolean, error?: string }}
 */
function SaveDayType(dateISO, typeKey) {
  try {
    ApplyDayType(dateISO, typeKey);
    ClearPageCache();
    ScheduleCacheRebuild();
    return { ok: true };
  } catch (e) {
    console.log('SaveDayType error:', e.message);
    return { ok: false, error: e.message };
  }
}

/**
 * Fresh stats after a run of calendar edits (one call, after the last SaveDayType).
 *
 * @param {number=} viewYear optional month the calendar is showing; when given, the
 * @param {number=} viewMonthIdx  response also carries its rebuilt data as viewCalendar
 * @returns {Object} { ok: true, ...freshStats, viewCalendar? } or { ok: false, error }
 */
function GetFreshDataForView(viewYear, viewMonthIdx) {
  try {
    const result = { ok: true, ...GetFreshData() };
    if (viewYear != null && viewMonthIdx != null) result.viewCalendar = _buildNavCalendar(viewYear, viewMonthIdx);
    return result;
  } catch (e) {
    console.log('GetFreshDataForView error:', e.message);
    return { ok: false, error: e.message };
  }
}

/**
 * Validates and writes one weekday's type (shared by SetDayType, SaveDayType and the Pi bridge's doPost).
 * Sets the globals sheet and cheatSheet as a side effect.
 *
 * @param {string} dateISO 'YYYY-MM-DD', a weekday in the current or an adjacent year
 * @param {string} typeKey 'office'|'home'|'vacation'|'holiday'|'oncalloff'; 'home' clears the day
 * @throws {Error} on a bad date, a weekend, an out of range year, Office on a future day or an unknown type
 */
function ApplyDayType(dateISO, typeKey) {
  const m = String(dateISO).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) throw new Error('Bad date: ' + dateISO);
  const date   = new Date(+m[1], +m[2] - 1, +m[3]);
  if (date.getMonth() !== +m[2] - 1 || date.getDate() !== +m[3]) throw new Error('Bad date: ' + dateISO);
  const isoDay = (date.getDay() + 6) % 7;
  const curYr  = rawDate.getFullYear();

  if (isoDay > WEEK.Fri) throw new Error('Weekends are not tracked');
  if (Math.abs(date.getFullYear() - curYr) > 1) throw new Error('Only the current and adjacent years can be edited');
  const todayDate = new Date(rawDate.getFullYear(), rawDate.getMonth(), rawDate.getDate());
  if (typeKey === 'office' && date > todayDate) throw new Error('Future days cannot be marked as Office');

  sheet      = GetCurrentSheet();
  cheatSheet = ParseCheatSheet({ main: sheet.getRange(DATALOCATION.megaRange).getValues() });

  // 'home' is the empty cell; any other type resolves its code via the cheatSheet.
  let value = '';
  if (typeKey !== 'home') {
    value = Object.keys(cheatSheet).find(k => CellTypeFromValue(k) === typeKey);
    if (!value) throw new Error('Unknown day type: ' + typeKey);
  }

  WriteDayCell(date, value);
  console.log('ApplyDayType', dateISO, '→', typeKey, '(', value || 'cleared', ')');
}
