/**
 * DataAssembler.js
 * Creates one full stats object from a pre-fetched SheetBundle.
 * No sheet API calls — all reads are array lookups via SheetHelper parsers.
 */


/**
 * @param {SheetBundle} bundle pre-fetched sheet data
 * @param {number} weekNumber current ISO week
 * @param {number} dayOfWeek ISO day index (WEEK.Mon=0 .. WEEK.Fri=4); pass WEEK.Fri on weekends
 * @param {number} year current calendar year
 * @param {number} monthIdx zero-based current month index
 * @returns {{ rings: Object, days: Object, calendar: Object, charts: Object }}
 */
function BuildStatsData(bundle, weekNumber, dayOfWeek, year, monthIdx) {
  const beltData          = GetBeltAveragesRange(bundle, 1, weekNumber);
  const beltRow           = beltData[weekNumber - 1];
  const stats             = { best10of12: beltRow[0], best8of12: beltRow[1], best8of10: beltRow[2] };
  const shiftPillsForward = dayOfWeek === WEEK.Fri;
  const baseWW            = shiftPillsForward ? weekNumber + 1 : weekNumber;
  const needed            = GetDaysNeeded(bundle, baseWW, weekNumber, dayOfWeek);

  const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
  const calLast     = GetWeekForDate(new Date(year, monthIdx, daysInMonth));

  // Extend range to cover both pill weeks (baseWW and baseWW+1)
  const allWeekData = GetDailyDataRange(bundle, 1, Math.max(calLast, baseWW + 1));

  const { startColWW1, workDaysElapsedYTD } = YtdWindow(year, weekNumber, dayOfWeek);

  const ytd           = CountYTDStats(allWeekData, weekNumber, startColWW1, dayOfWeek);
  const weekGoal      = GetWeekGoal(bundle);
  const monthly       = GetMonthlyBreakdown(bundle);
  const priorYearData = GetPriorYearData(bundle);

  // Include Vacation, Holiday, OnCallOff in work day count — not just Office+Home.
  const workDaysInCurrentMonth = monthly[monthIdx][MONTHLY.workDays] || 0;
  const monthlyGoal            = monthly[monthIdx][MONTHLY.goal]     || 0;

  let goalTarget = 0, annualTarget = 0, ytdAvgSum = 0, ytdAvgCount = 0;
  for (let m = 0; m < 12; m++) {
    const g = monthly[m][MONTHLY.goal] || 0;
    annualTarget += g;
    if (m <= monthIdx) {
      goalTarget += g;
      const v = monthly[m][MONTHLY.avg];
      if (v) { ytdAvgSum += v; ytdAvgCount++; }
    }
  }
  const yearToDateAverage = ytdAvgCount > 0 ? round1dp(ytdAvgSum / ytdAvgCount) : null;

  // The year's last slot is the shared New Year week (GetWeeksInYear + 1); it still holds this year's days.
  const weeksRemaining = Math.max(1, GetWeeksInYear(year) + 1 - weekNumber);

  // Count absences only for the two weeks shown in the pills
  const _absenceCount = (ww, type) => {
    const row = allWeekData[ww - 1];
    return row ? row.filter(cell => CellTypeFromValue(cell) === type).length : 0;
  };
  const pillAbsence = {
    vacation:  _absenceCount(baseWW, 'vacation')  + _absenceCount(baseWW + 1, 'vacation'),
    oncalloff: _absenceCount(baseWW, 'oncalloff') + _absenceCount(baseWW + 1, 'oncalloff'),
    holiday:   _absenceCount(baseWW, 'holiday')   + _absenceCount(baseWW + 1, 'holiday'),
  };

  const rings    = BuildRingsData(stats, ytd, workDaysElapsedYTD, workDaysInCurrentMonth, goalTarget, weekGoal, yearToDateAverage, monthlyGoal);
  const days     = BuildDaysData(needed, weekNumber, ytd, annualTarget, weeksRemaining, monthIdx, year, shiftPillsForward, pillAbsence);
  const calendar = BuildCalendarData(CalLookupFromWeekData(allWeekData, year), year, monthIdx);
  const charts   = BuildChartsData(allWeekData, weekNumber, dayOfWeek, weekGoal, beltData, monthly, year, monthIdx, startColWW1, priorYearData);

  return { rings, days, calendar, charts };
}

/**
 * Where the calendar year starts inside week slot 1 and how many weekdays of it have passed.
 * Slot 1 is the week holding Dec 31 of the prior year, so its first days are December
 * (e.g. Dec 29-31); those days are not counted. When Jan 1 is a Saturday, Sunday or Monday
 * no weekday of slot 1 is in January, so counting starts past Friday.
 *
 * @param {number} year current calendar year
 * @param {number} weekNumber current week slot
 * @param {number} dayOfWeek ISO day index (WEEK.Mon=0 .. WEEK.Fri=4); WEEK.Fri on weekends
 * @returns {{ startColWW1: number, workDaysElapsedYTD: number }}
 *   startColWW1 = column of Jan 1 within slot 1 (0=Mon .. 4=Fri, 5 = none);
 *   workDaysElapsedYTD includes today
 */
function YtdWindow(year, weekNumber, dayOfWeek) {
  const decDays     = Math.round((new Date(year, 0, 1) - SheetWeekAnchor(year)) / MS_PER_DAY);
  const startColWW1 = Math.min(decDays, WEEK.Sat);
  return {
    startColWW1,
    workDaysElapsedYTD: (weekNumber - 1) * 5 + dayOfWeek + 1 - startColWW1,
  };
}
