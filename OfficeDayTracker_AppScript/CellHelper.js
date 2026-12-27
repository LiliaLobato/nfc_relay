/**
 * CellHelper.js
 * Cell address calculation, day-cell reads from a bundle, and day-cell writes.
 */


/**
 * Calculates the sheet cell address for a given day and week slot.
 * Column D = Monday (WEEK.Mon=0), column H = Friday (WEEK.Fri=4).
 *
 * @param {number} dayOfWeek ISO day index (WEEK.Mon=0 .. WEEK.Fri=4)
 * @param {number} workWeek week slot (1 = sheet row 13, see DateHelper.js)
 * @returns {string} cell address e.g. "D16"
 */
function CalculateCurrentDayCell(dayOfWeek, workWeek) {
  const col = String.fromCharCode('D'.charCodeAt(0) + dayOfWeek);
  const row = workWeek + MEGARANGE.rowOffset;
  return col + row;
}


/**
 * Returns the raw value of a day cell from the bundle.
 *
 * @param {SheetBundle} bundle
 * @param {number} dayOfWeek ISO day index (WEEK.Mon=0 .. WEEK.Fri=4)
 * @param {number} weekNumber week slot
 * @returns {*}
 */
function GetDayCellValue(bundle, dayOfWeek, weekNumber) {
  return bundle.main[weekRowIndex(weekNumber)][dayOfWeek];
}


/**
 * Writes a weekday's cell in every year tab that holds it: its own year's tab, plus the
 * neighbour tab when the date sits in an overlapping New Year row (see DateHelper.js).
 * A missing neighbour tab is skipped; a missing own-year tab is an error.
 *
 * @param {Date} date a weekday
 * @param {*} value value to write ('' clears)
 * @throws {Error} if the date's own year tab does not exist
 */
function WriteDayCell(date, value) {
  const book = ss || SpreadsheetApp.getActiveSpreadsheet();
  const dow  = (date.getDay() + 6) % 7;
  WeekSlotsForDate(date).forEach(({ year, slot }) => {
    const tab = book.getSheetByName(String(year));
    if (!tab) {
      if (year === date.getFullYear()) throw new Error(`Sheet ${year} not found`);
      return;
    }
    tab.getRange(CalculateCurrentDayCell(dow, slot)).setValue(value);
  });
}


/**
 * Resolves status fields from a raw day-cell value.
 * Used on the Home path and in GetFreshData to avoid duplicating this logic.
 *
 * @param {*} cellValue raw cell value from GetDayCellValue
 * @returns {{ status: string, statusLabel: string, alreadyLogged: boolean }}
 */
function _resolveStatusFromCell(cellValue) {
  if (!cellValue) return { status: 'home', statusLabel: 'Home Day', alreadyLogged: false, alreadyLoggedMessage: '' };
  const loggedType = cheatSheet[NormalizeCellKey(cellValue)] || 'Home';
  const status     = CellTypeFromValue(cellValue);
  return {
    status,
    statusLabel:          loggedType === 'Office' ? 'Office Day' : loggedType,
    alreadyLogged:        true,
    alreadyLoggedMessage: ALREADY_LOGGED_MSGS[status] || 'Already logged',
  };
}


/**
 * Maps a raw cell value to a CSS type string via cheatSheet.
 * Lowercases the label and strips spaces.
 *
 * @param {*} value raw cell value from getValues()
 * @returns {string} CSS class name, or 'home' if no match found
 */
function CellTypeFromValue(value) {
  if (!value && value !== 0) return 'home';
  const label = cheatSheet[NormalizeCellKey(value)];
  if (!label) return 'home';
  return label.toLowerCase().replace(/\s+/g, '');
}
