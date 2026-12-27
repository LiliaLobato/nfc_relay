/**
 * YearRollover.js
 * Builds next year's tab automatically in the last two weeks of the year.
 *
 * A page load from ROLLOVER_START on (MaybeStartYearRollover) checks whether next year's tab
 * exists. If not, it schedules RunYearRollover as a one-time background trigger, so the page
 * never waits for it. RunYearRollover repeats the manual setup:
 *   1. duplicate the current year tab and name it next year (placed before it)
 *   2. set the year picker (E9) to next year
 *   3. clear the day cells (D13:H66)
 *   4. carry over the shared New Year rows from the old tab (see DateHelper.js)
 *   5. mark public holidays as H, from Nager.Date minus HOLIDAY_SKIP
 *   6. point A2:A12 at the old tab's last 11 own weeks
 * Holidays are fetched first: if the API fails, nothing is created and the next page load
 * tries again.
 */

// First day (month is zero-based) a page load may start the rollover.
const ROLLOVER_START = { month: 11, day: 18 };

// Public holiday source: nationwide US public holidays, already moved to the observed weekday.
const HOLIDAY_API_URL = 'https://date.nager.at/api/v3/PublicHolidays/{year}/US';

// Holidays the API lists that are not days off here. Fixed list, edit by hand.
const HOLIDAY_SKIP = [
  'Juneteenth National Independence Day',
  'Columbus Day',
];

const ROLLOVER_HANDLER = 'RunYearRollover';


/**
 * Called on every page load. Schedules the rollover when it is due and not yet done or
 * scheduled. Never throws: a failure here must not break the page.
 */
function MaybeStartYearRollover() {
  try {
    const start = new Date(rawDate.getFullYear(), ROLLOVER_START.month, ROLLOVER_START.day);
    if (rawDate < start) return;
    const next = String(rawDate.getFullYear() + 1);
    if (SpreadsheetApp.getActiveSpreadsheet().getSheetByName(next)) return;
    if (ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === ROLLOVER_HANDLER)) return;
    ScriptApp.newTrigger(ROLLOVER_HANDLER).timeBased().after(1000).create();
    console.log('Year rollover scheduled for', next);
  } catch (e) {
    console.log('MaybeStartYearRollover error:', e.message);
  }
}


/**
 * Trigger handler: builds next year's tab. Safe to run by hand from the editor too.
 * Removes its own trigger first so a failure is retried by the next page load, not looped.
 */
function RunYearRollover() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === ROLLOVER_HANDLER)
    .forEach(t => ScriptApp.deleteTrigger(t));

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) { console.log('RunYearRollover: busy'); return; }
  try {
    // Normally next year; if run late (January) and this year's tab is still missing, that one.
    const year   = new Date().getFullYear();
    const target = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(String(year)) ? year + 1 : year;
    const msg    = BuildYearTab(target);
    console.log('RunYearRollover:', msg);
  } finally {
    lock.releaseLock();
  }
}


/**
 * Creates the tab for a year from the previous year's tab. Does nothing if it exists.
 *
 * @param {number} newYear year of the tab to create
 * @returns {string} what was done
 * @throws {Error} if the previous year's tab is missing or the holiday API fails
 */
function BuildYearTab(newYear) {
  const book    = SpreadsheetApp.getActiveSpreadsheet();
  const oldYear = newYear - 1;
  if (book.getSheetByName(String(newYear))) return `${newYear} already exists`;
  const src = book.getSheetByName(String(oldYear));
  if (!src) throw new Error(`Sheet ${oldYear} not found`);

  const holidays = FetchHolidays(newYear);   // before any change: a failure leaves the book untouched

  // 1. Duplicate like the Sheets UI does (keeps sheet-scoped named ranges), rename, place it first.
  book.setActiveSheet(src);
  const tab = book.duplicateActiveSheet();
  tab.setName(String(newYear));
  book.setActiveSheet(tab);
  book.moveActiveSheet(src.getIndex());
  // Formulas that named the old tab explicitly now name the new one (A2:A12 are rewritten below).
  tab.createTextFinder(`'${oldYear}'!`).matchFormulaText(true).replaceAllWith(`'${newYear}'!`);

  // 2. Year picker.
  tab.getRange(ROLLOVER_CELLS.yearPicker).setValue(newYear);

  // 3. Day cells.
  tab.getRange(ROLLOVER_CELLS.dayCells).clearContent();

  // 4. Shared New Year rows: new slot n is old slot W + n while the old tab has that row.
  const ownWeeks = GetWeeksInYear(oldYear);
  for (let slot = 1; ownWeeks + slot <= MEGARANGE.lastWeekSlot; slot++) {
    const values = src.getRange(`D${ownWeeks + slot + MEGARANGE.rowOffset}:H${ownWeeks + slot + MEGARANGE.rowOffset}`).getValues();
    tab.getRange(`D${slot + MEGARANGE.rowOffset}:H${slot + MEGARANGE.rowOffset}`).setValues(values);
  }

  // 5. Holidays as the cheat sheet's Holiday code, in every tab that holds the day.
  ss = book;
  cheatSheet = ParseCheatSheet({ main: tab.getRange(DATALOCATION.megaRange).getValues() });
  const code = Object.keys(cheatSheet).find(k => cheatSheet[k] === 'Holiday');
  if (!code) throw new Error('No Holiday code in the cheat sheet');
  holidays.forEach(h => WriteDayCell(h.date, code));

  // 6. A2:A12 = the old tab's last 11 own weeks (slots W-10..W), the 11 weeks before row 13.
  const formulas = [];
  for (let slot = ownWeeks - 10; slot <= ownWeeks; slot++) {
    formulas.push([`='${oldYear}'!A${slot + MEGARANGE.rowOffset}`]);
  }
  tab.getRange(ROLLOVER_CELLS.priorTrail).setFormulas(formulas);

  return `${newYear} created, ${holidays.length} holidays: ${holidays.map(h => h.name).join(', ')}`;
}


/**
 * Weekday public holidays of a year from HOLIDAY_API_URL, minus HOLIDAY_SKIP.
 * Keeps only nationwide public holidays; dates are already the observed weekday.
 *
 * @param {number} year
 * @returns {{ date: Date, name: string }[]}
 * @throws {Error} if the API does not answer with a holiday list
 */
function FetchHolidays(year) {
  const res = UrlFetchApp.fetch(HOLIDAY_API_URL.replace('{year}', year), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw new Error(`Holiday API answered ${res.getResponseCode()}`);
  return ParseHolidays(JSON.parse(res.getContentText()));
}


/**
 * Filters a Nager.Date response to the holidays that become H.
 *
 * @param {Object[]} list API response
 * @returns {{ date: Date, name: string }[]}
 */
function ParseHolidays(list) {
  if (!Array.isArray(list)) throw new Error('Holiday API returned no list');
  const seen = new Set();
  return list
    .filter(h => h.global && (h.types || []).includes('Public') && !HOLIDAY_SKIP.includes(h.name))
    .map(h => {
      const [y, m, d] = h.date.split('-').map(Number);
      return { date: new Date(y, m - 1, d), name: h.name };
    })
    .filter(h => (h.date.getDay() + 6) % 7 <= WEEK.Fri && !seen.has(h.date.getTime()) && seen.add(h.date.getTime()));
}
