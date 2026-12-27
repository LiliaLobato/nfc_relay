/**
 * DateHelper.js
 * Week utilities. Two related ideas, kept apart on purpose:
 *
 *  - Week slot (storage). Each year tab has one row per Mon-Fri week, rows 13..66 = slots
 *    1..54. Slot 1 (row 13) is the Mon-Sun week holding Dec 31 of the prior year, the same
 *    rule as the sheet's own calendar formulas (R28 minus 7) and column C labels. So the week
 *    that spans New Year sits in both tabs: slot GetWeeksInYear(Y) + 1 of year Y and slot 1
 *    of year Y+1 (and the old tab's next row repeats the new year's slot 2). The user keeps
 *    those overlapping rows in step; WriteDayCell writes every tab that holds the date.
 *    Reads use the tab of the date's calendar year. Slots <= 0 mean prior-year weeks.
 *
 *  - Work week (labels). WW1 is the Sunday-to-Saturday week that contains Jan 1, so the
 *    New Year week is WW1 of the new year. Display only (WorkWeekForDate).
 */

/**
 * Returns a copy of the date at local midnight, moved by a number of days.
 *
 * @param {Date} date
 * @param {number} days may be negative
 * @returns {Date}
 */
function _addDays(date, days) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

/**
 * Whole weeks between two midnights (DST safe).
 *
 * @param {Date} from
 * @param {Date} to
 * @returns {number}
 */
function _weeksBetween(from, to) {
  return Math.round((to - from) / (7 * MS_PER_DAY));
}

/**
 * Returns the Monday (local midnight) of the Mon-Sun week holding a date.
 *
 * @param {Date} date
 * @returns {Date}
 */
function MondayOfDate(date) {
  return _addDays(date, -((date.getDay() + 6) % 7));
}

/**
 * Monday of slot 1 (sheet row 13) of a year tab: the Monday of the week holding Dec 31 of
 * the prior year. When Jan 1 is a Monday this week is all December and Jan 1 is in slot 2.
 *
 * @param {number} year
 * @returns {Date}
 */
function SheetWeekAnchor(year) {
  return MondayOfDate(new Date(year, 0, 0));
}

/**
 * Week slots of a date in every year tab whose rows 13..66 hold it (its own year, and the
 * neighbour tab when the date is in an overlapping New Year row).
 *
 * @param {Date} date
 * @returns {{ year: number, slot: number }[]} own calendar year first
 */
function WeekSlotsForDate(date) {
  const own = date.getFullYear();
  return [own, own + 1, own - 1]
    .map(year => ({ year, slot: _weeksBetween(SheetWeekAnchor(year), MondayOfDate(date)) + 1 }))
    .filter(s => s.slot >= 1 && s.slot <= MEGARANGE.lastWeekSlot);
}

/**
 * Returns the Monday of a week slot of a year tab. Slots <= 0 count back into the prior year.
 *
 * @param {number} slot week slot (1 = sheet row 13); may be <= 0
 * @param {number} year year tab the slot is counted in
 * @returns {Date} midnight local time on that Monday
 */
function WeekSlotMonday(slot, year) {
  return _addDays(SheetWeekAnchor(year), (slot - 1) * 7);
}

/**
 * Number of slots a year owns before the New Year week it shares with the next tab
 * (52 or 53). Slot (this + 1) of a year is slot 1 of the next year; it is also the step used
 * to turn a slot <= 0 into the prior year's slot (slot + GetWeeksInYear(year - 1)).
 *
 * @param {number} year
 * @returns {number} 52 or 53
 */
function GetWeeksInYear(year) {
  return _weeksBetween(SheetWeekAnchor(year), SheetWeekAnchor(year + 1));
}

/**
 * Returns the week slot of a date in the tab of its calendar year.
 *
 * @param {Date} date
 * @returns {number} 1..53
 */
function GetWeekForDate(date) {
  return _weeksBetween(SheetWeekAnchor(date.getFullYear()), MondayOfDate(date)) + 1;
}

/**
 * Returns the year tab a date is stored in: its calendar year.
 *
 * @param {Date} date
 * @returns {number}
 */
function GetWeekYearForDate(date) {
  return date.getFullYear();
}

/**
 * Returns the work week label of a date: WW1 is the Sunday-to-Saturday week containing Jan 1.
 *
 * @param {Date} date
 * @returns {{ year: number, week: number }} the work week and the year it belongs to
 */
function WorkWeekForDate(date) {
  const sunday = _addDays(date, -date.getDay());
  const year   = _addDays(sunday, 6).getFullYear();     // a week holding Jan 1 belongs to the new year
  const jan1   = new Date(year, 0, 1);
  return { year, week: _weeksBetween(_addDays(jan1, -jan1.getDay()), sunday) + 1 };
}

/**
 * Work week label of a week slot (see WorkWeekForDate).
 *
 * @param {number} slot week slot; may be <= 0 for prior-year weeks
 * @param {number} year year tab the slot is counted in
 * @returns {{ year: number, week: number }}
 */
function WorkWeekOfSlot(slot, year) {
  return WorkWeekForDate(WeekSlotMonday(slot, year));
}

/**
 * Returns the ISO weekday index for today (WEEK.Mon=0 .. WEEK.Fri=4).
 * Throws on weekends as a control flow signal;
 * caught by BuildPageData to trigger the weekend view.
 *
 * @returns {number} WEEK.Mon (0) to WEEK.Fri (4)
 * @throws {Error} on weekends; message is logged for debugging only
 */
function GetCurrentDayOfWeek(){
  const isoDay = (rawDate.getDay() + 6) % 7;
  if (isoDay > WEEK.Fri) {
    throw new Error(`It's ${Utilities.formatDate(rawDate, Session.getScriptTimeZone(), "EEEE, MMM d")} — what are you doing in the office?`);
  }
  return isoDay;
}

/**
 * Returns today's week slot in the current year tab. Validates it is a row the tab has.
 *
 * @returns {number} week slot
 * @throws {Error} if the calculated slot is out of range (should not happen in practice)
 */
function GetCurrentWeek(){
  const slot = GetWeekForDate(rawDate);
  if (isNaN(slot) || slot < 1 || slot > MEGARANGE.lastWeekSlot) {
    throw new Error('Calculated week slot '+ slot + ' for date ' +
    Utilities.formatDate(rawDate, Session.getScriptTimeZone(), "dd/MMM/yyyy") +
    ' is out of range 1-' + MEGARANGE.lastWeekSlot);
  }
  return slot;
}
