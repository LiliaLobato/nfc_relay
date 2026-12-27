/**
 * CydHelper.js
 * Turns a SheetBundle into the read-only JSON the CYD dashboard (via the Pi bridge) shows.
 * Pure assembly: no sheet calls here. PiApi.js does auth, sheet reads and the response.
 *
 * Raw data out: numbers, ISO dates, type keys and 1-based months. The bridge and the CYD
 * do every label and format. Type keys are the tracker's own (CellTypeFromValue):
 * 'office' | 'home' | 'vacation' | 'holiday' | 'oncalloff'. In the calendars and the heatmap,
 * 'future' is a day after today with nothing planned; in the heatmap '' is a day outside the year.
 */


/**
 * Work week label of a week slot (WW1 = the week holding Jan 1, see DateHelper.js).
 *
 * @param {number} ww week slot of the current year tab; <= 0 means a week of the prior year
 * @param {number} year current year
 * @returns {{ year: number, week: number }} the work week and the year it belongs to
 */
function _cydWeekRef(ww, year) {
  return WorkWeekOfSlot(ww, year);
}

/**
 * Formats a date as 'YYYY-MM-DD' in the script time zone.
 *
 * @param {Date} date
 * @returns {string}
 */
function _cydIsoDate(date) {
  return Utilities.formatDate(date, Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

/**
 * Office days in each of the last CHART_LOOKBACK.barCount weeks, oldest first.
 *
 * @param {Object} ctx see AssembleOfficeJson
 * @returns {{ year: number, week: number, office: number }[]}
 */
function _cydRecentWeeks(ctx) {
  const out = [];
  for (let i = CHART_LOOKBACK.barCount - 1; i >= 0; i--) {
    const ww = ctx.weekNumber - i;
    out.push({ ..._cydWeekRef(ww, ctx.year), office: _officeCount(_getChartWeekRow(ww, ctx.allWeekData, ctx.priorYearData)) });
  }
  return out;
}

/**
 * The three BELT averages for each of the last CHART_LOOKBACK.monthWeeks weeks, plus the
 * weekday with the most and the fewest office days in that window. The current week only
 * counts toward the weekdays from Wednesday on (same rule as the web page).
 *
 * @param {Object} ctx see AssembleOfficeJson
 * @returns {{ weeks: Object[], bestWeekday: Object, worstWeekday: Object }}
 *   weekday objects are { dow: 0..4 (Mon..Fri), office: number }
 */
function _cydBelt(ctx) {
  const { weekNumber, dayOfWeek, year, allWeekData, beltData, priorYearData } = ctx;
  const firstWW = weekNumber - (CHART_LOOKBACK.monthWeeks - 1);

  const weeks = [];
  for (let ww = firstWW; ww <= weekNumber; ww++) {
    const r = _getChartBeltRow(ww, beltData, priorYearData);
    weeks.push({ ..._cydWeekRef(ww, year),
      best10of12: r ? r[0] : null, best8of12: r ? r[1] : null, best8of10: r ? r[2] : null });
  }

  const lastWW    = dayOfWeek < WEEK.Wed ? weekNumber - 1 : weekNumber;
  const dowCounts = [0, 0, 0, 0, 0];
  for (let ww = firstWW; ww <= lastWW; ww++) {
    const row = _getChartWeekRow(ww, allWeekData, priorYearData);
    if (!row) continue;
    const endCol = ww === weekNumber ? dayOfWeek : WEEK.Fri;
    for (let col = WEEK.Mon; col <= endCol; col++) {
      if (CellTypeFromValue(row[col]) === 'office') dowCounts[col]++;
    }
  }
  const best  = dowCounts.indexOf(Math.max(...dowCounts));
  const worst = dowCounts.indexOf(Math.min(...dowCounts));

  return {
    weeks,
    bestWeekday:  { dow: best,  office: dowCounts[best]  },
    worstWeekday: { dow: worst, office: dowCounts[worst] },
  };
}

/**
 * Cumulative office days against the cumulative monthly goal for the last 12 months, and
 * the best and worst month by their average office days per week (sheet avg column).
 * The current month only ranks once it has CHART_LOOKBACK.monthlyThresholdDays working days.
 *
 * @param {Object} ctx see AssembleOfficeJson
 * @returns {{ months: Object[], bestMonth: Object|null, worstMonth: Object|null, average: number|null }}
 *   months are { year, month (1-12), officeTotal, goalTotal }, both running totals;
 *   average is the 12 month average: the mean of those months' weekly averages (sheet avg
 *   column), the same method as the YTD average
 */
function _cydPace(ctx) {
  const { year, monthIdx, weekNumber, dayOfWeek, monthly, priorYearData } = ctx;
  const yearMonths = _chartYearMonths(year, monthIdx);
  const rows       = yearMonths.map(m => _getChartMonthlyRow(m, monthly, year, priorYearData));

  let officeTotal = 0, goalTotal = 0;
  const months = yearMonths.map((m, i) => {
    const row = rows[i];
    if (row) { officeTotal += row[MONTHLY.officeDays] || 0; goalTotal += row[MONTHLY.goal] || 0; }
    return { year: m.yr, month: m.mIdx + 1, officeTotal: row ? officeTotal : null, goalTotal: row ? goalTotal : null };
  });

  const currentTooShort = _isCurrentMonthTooShort(year, monthIdx, weekNumber, dayOfWeek);
  const ranked = _bestWorstReduce(yearMonths, (m, i) => {
    if (m.yr === year && m.mIdx === monthIdx && currentTooShort) return null;
    const avg = rows[i] ? rows[i][MONTHLY.avg] : null;
    return typeof avg === 'number' ? avg : null;
  });
  const pick = r => r ? { year: r.item.yr, month: r.item.mIdx + 1, average: round1dp(r.value) } : null;

  const avgs    = rows.map(r => r ? r[MONTHLY.avg] : null).filter(v => typeof v === 'number' && v);
  const average = avgs.length ? round1dp(avgs.reduce((a, b) => a + b, 0) / avgs.length) : null;

  return { months, bestMonth: pick(ranked && ranked.best), worstMonth: pick(ranked && ranked.worst), average };
}

/**
 * Day type of every weekday in the last CHART_LOOKBACK.yearWeeks weeks, oldest first: the
 * window the 12 month split counts. Days after today in the current week are ''.
 *
 * @param {Object} ctx see AssembleOfficeJson
 * @returns {{ year: number, week: number, monday: string, days: string[] }[]}
 */
function _cydLastWeeks(ctx) {
  const { weekNumber, dayOfWeek, year, allWeekData, priorYearData } = ctx;
  const out = [];
  for (let ww = weekNumber - (CHART_LOOKBACK.yearWeeks - 1); ww <= weekNumber; ww++) {
    const ref = _cydWeekRef(ww, year);
    const row = _getChartWeekRow(ww, allWeekData, priorYearData) || [];
    const days = [WEEK.Mon, WEEK.Tue, WEEK.Wed, WEEK.Thu, WEEK.Fri].map(col =>
      ww === weekNumber && col > dayOfWeek ? '' : CellTypeFromValue(row[col]));
    out.push({ ...ref, monday: _cydIsoDate(WeekSlotMonday(ww, year)), days });
  }
  return out;
}

/**
 * The heatmap: every week of the current calendar year, slot 1 (the week holding Jan 1) to the
 * shared New Year week. Days after today show their planned type, or 'future' when nothing is
 * planned; days outside the year are ''.
 *
 * @param {Object} ctx see AssembleOfficeJson
 * @returns {{ year: number, week: number, monday: string, days: string[] }[]}
 */
function _cydHeatmap(ctx) {
  const { year, allWeekData } = ctx;
  const today = new Date(rawDate.getFullYear(), rawDate.getMonth(), rawDate.getDate());
  const out = [];
  for (let ww = 1; ww <= GetWeeksInYear(year) + 1; ww++) {
    const monday = WeekSlotMonday(ww, year);
    const row    = allWeekData[ww - 1] || [];
    const days = [WEEK.Mon, WEEK.Tue, WEEK.Wed, WEEK.Thu, WEEK.Fri].map(col => {
      const date = _addDays(monday, col);
      if (date.getFullYear() !== year) return '';
      const value = row[col];
      if (date > today && (!value && value !== 0)) return 'future';
      return CellTypeFromValue(value);
    });
    out.push({ ...WorkWeekOfSlot(ww, year), monday: _cydIsoDate(monday), days });
  }
  return out;
}

/**
 * Counts each day type over the last 52 weeks (the 12 month split).
 *
 * @param {{ days: string[] }[]} heatmap from _cydLastWeeks
 * @returns {{ counts: Object.<string, number>, workDays: number }}
 */
function _cydSplit(heatmap) {
  const counts = { office: 0, home: 0, vacation: 0, holiday: 0, oncalloff: 0 };
  let workDays = 0;
  heatmap.forEach(w => w.days.forEach(t => {
    if (!t) return;
    counts[t] = (counts[t] || 0) + 1;
    workDays++;
  }));
  return { counts, workDays };
}

/**
 * Office days this calendar year divided by the weeks so far, with no weeks dropped
 * (unlike BELT, which keeps only the best weeks).
 *
 * @param {Object} ctx see AssembleOfficeJson
 * @returns {number|null}
 */
function _cydRawWeeklyAverage(ctx) {
  const { startColWW1, workDaysElapsedYTD } = YtdWindow(ctx.year, ctx.weekNumber, ctx.dayOfWeek);
  if (workDaysElapsedYTD <= 0) return null;
  const ytd = CountYTDStats(ctx.allWeekData, ctx.weekNumber, startColWW1, ctx.dayOfWeek);
  return round1dp((ytd.office || 0) / (workDaysElapsedYTD / 5));
}

/**
 * Calendar months from CALENDAR_NAV_MONTHS before to CALENDAR_NAV_MONTHS after the current
 * one (the range the CYD's month buttons can reach). Weekdays only, with their work week.
 * Future days with no planned type are 'future'.
 *
 * @param {Object} ctx see AssembleOfficeJson; ctx.weekDataByYear covers every year tab needed
 * @returns {{ year, month, today, lastPastDay, days: { day, week, type }[] }[]}
 */
function _cydCalendars(ctx) {
  const valueAt = CalLookupFromYears(ctx.weekDataByYear);
  const out = [];
  for (let off = -CALENDAR_NAV_MONTHS; off <= CALENDAR_NAV_MONTHS; off++) {
    const first = new Date(ctx.year, ctx.monthIdx + off, 1);
    const cal   = BuildCalendarData(valueAt, first.getFullYear(), first.getMonth());
    const days  = [];
    for (let d = 1; d <= cal.daysInMonth; d++) {
      if (cal.types[d] === 'weekend-day') continue;
      days.push({ day: d, week: WorkWeekForDate(new Date(cal.year, first.getMonth(), d)).week, type: cal.types[d] });
    }
    out.push({ year: cal.year, month: first.getMonth() + 1, today: cal.today, lastPastDay: cal.lastPastDay, days });
  }
  return out;
}

/**
 * Year tabs the calendar months (see _cydCalendars) read from.
 *
 * @param {number} year current year
 * @param {number} monthIdx zero-based current month index
 * @returns {number[]}
 */
function CydCalendarYears(year, monthIdx) {
  const years = new Set();
  for (let off = -CALENDAR_NAV_MONTHS; off <= CALENDAR_NAV_MONTHS; off++) {
    years.add(GetWeekYearForDate(new Date(year, monthIdx + off, 1)));
  }
  return [...years];
}

/**
 * Builds the full Office JSON for the CYD from already loaded data.
 *
 * @param {Object} ctx
 * @param {number} ctx.year current year
 * @param {number} ctx.monthIdx zero-based current month
 * @param {number} ctx.weekNumber current week slot
 * @param {number} ctx.dayOfWeek ISO day index (WEEK.Fri on weekends)
 * @param {boolean} ctx.isWeekend
 * @param {*} ctx.todayValue raw cell value of today (ignored on weekends)
 * @param {Object} ctx.stats output of BuildStatsData ({ rings, days, ... })
 * @param {Array[][]} ctx.allWeekData current-year [Mon..Fri] rows, slot 1 first
 * @param {Array[][]} ctx.beltData current-year BELT rows, slot 1 first
 * @param {Array[][]} ctx.monthly current-year monthly breakdown
 * @param {Object|null} ctx.priorYearData from GetPriorYearData
 * @param {Object.<number, Array[][]>} ctx.weekDataByYear [Mon..Fri] rows per year tab
 * @returns {Object} the response body (ok: true)
 */
function AssembleOfficeJson(ctx) {
  const { rings, days } = ctx.stats;
  const pace    = _cydPace(ctx);
  const today   = new Date(rawDate.getFullYear(), rawDate.getMonth(), rawDate.getDate());

  return {
    ok:          true,
    version:     CYD_JSON_VERSION,
    generatedAt: rawDate.toISOString(),
    today: {
      date: _cydIsoDate(today),
      week: WorkWeekForDate(today).week,
      type: ctx.isWeekend ? 'weekend' : CellTypeFromValue(ctx.todayValue),
    },
    weekGoal: rings.weekGoal,
    daysNeeded: {
      shiftedForward: ctx.dayOfWeek === WEEK.Fri,    // Friday and weekends: next week + week after
      first:  { week: days.thisWeekNumber, days: days.thisWeek },
      second: { week: days.nextWeekNumber, days: days.nextWeek },
    },
    belt: {
      lowest: rings.lowestAverage,
      best10of12: rings.best10of12, best8of12: rings.best8of12, best8of10: rings.best8of10,
    },
    ytdAverage:       rings.yearToDateAverage,
    twelveMonthAverage: pace.average,
    rawWeeklyAverage: _cydRawWeeklyAverage(ctx),
    recentWeeks:      _cydRecentWeeks(ctx),
    beltHistory:      _cydBelt(ctx),
    pace,
    heatmap:          _cydHeatmap(ctx),
    split:            _cydSplit(_cydLastWeeks(ctx)),
    calendars:        _cydCalendars(ctx),
  };
}
