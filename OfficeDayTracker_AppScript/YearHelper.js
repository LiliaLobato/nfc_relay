/**
 * YearHelper.js
 * YTD stats counting and chart data for the year tab — last 12 calendar months.
 */


/**
 * Returns prior year data arrays, or null if no prior year sheet exists.
 *
 * @param {SheetBundle} bundle
 * @returns {{ weekData: Array[][], beltData: Array[][], monthly: Array[][] }|null}
 */
function GetPriorYearData(bundle) {
  if (!bundle.prior) return null;
  return {
    weekData:    bundle.prior.main.map(row => row.slice(MEGARANGE.colDailyStart, MEGARANGE.colDailyEnd)),
    beltData:    bundle.prior.main.map(row => row.slice(MEGARANGE.colBeltStart,  MEGARANGE.colBeltEnd)),
    monthly:     bundle.prior.monthly.slice(3),
    weeksInYear: bundle.prior.weeksInYear,
  };
}

/**
 * Counts YTD occurrences of each day type from raw weekly cell data.
 * Skips Dec days in WW1 before Jan 1 using startColWW1.
 * Stops at dayOfWeek on the current week so future days are not counted.
 * Unrecognised cells count as 'home'.
 *
 * @param {Array[][]} allWeekData allWeekData[i] is [Mon..Fri] for WW(i+1)
 * @param {number} weekNumber counting stops here (inclusive)
 * @param {number} startColWW1 column index of Jan 1 within WW1 (0=Mon, 4=Fri)
 * @param {number} dayOfWeek ISO day index of today (WEEK.Mon=0 .. WEEK.Fri=4)
 * @returns {Object} e.g. { home: 40, office: 32, vacation: 3, holiday: 1, oncalloff: 2 }
 */
function CountYTDStats(allWeekData, weekNumber, startColWW1, dayOfWeek) {
  const totals = { home: 0 };
  for (let ww = 1; ww <= weekNumber; ww++) {
    const row = allWeekData[ww - 1];
    if (!row) continue;
    const startCol = (ww === 1) ? startColWW1 : 0;
    const endCol   = (ww === weekNumber) ? dayOfWeek : WEEK.Fri;
    for (let col = startCol; col <= endCol; col++) {
      const label = cheatSheet[NormalizeCellKey(row[col])];
      if (label) totals[label.toLowerCase()] = (totals[label.toLowerCase()] || 0) + 1;
      else        totals.home++;
    }
  }
  return totals;
}


/**
 * Builds chart data for the year tab — last 12 calendar months.
 *
 * @param {Object} context shared context from BuildChartsData
 * @returns {{
 *   labels: string[], barLabels: string[], barData: Array,
 *   line1: Array, line2: Array, line3: Array,
 *   paceActual: Array, paceGoal: Array,
 *   ytd: Object,
 *   bestWorst: { best: { label: string, value: number }, worst: { label: string, value: number } }|null
 * }}
 */
/**
 * Returns the last 12 calendar months ending with the current one, oldest first.
 *
 * @param {number} year current year
 * @param {number} monthIdx zero-based current month index
 * @returns {{ mIdx: number, yr: number }[]}
 */
function _chartYearMonths(year, monthIdx) {
  const yearMonths = [];
  for (let i = MONTH_NAMES.length - 1; i >= 0; i--) {
    const mIdx = monthIdx - i;
    yearMonths.push(mIdx < 0
      ? { mIdx: mIdx + 12, yr: year - 1 }
      : { mIdx, yr: year }
    );
  }
  return yearMonths;
}

/**
 * True while the current month is too young (fewer than
 * CHART_LOOKBACK.monthlyThresholdDays working days so far) to rank as best or worst month.
 *
 * @param {number} year current year
 * @param {number} monthIdx zero-based current month index
 * @param {number} weekNumber current ISO week
 * @param {number} dayOfWeek ISO day index of today (WEEK.Mon=0 .. WEEK.Fri=4)
 * @returns {boolean}
 */
function _isCurrentMonthTooShort(year, monthIdx, weekNumber, dayOfWeek) {
  const todayDate = _addDays(WeekSlotMonday(weekNumber, year), dayOfWeek);
  let workingDays = 0;
  for (let d = new Date(year, monthIdx, 1); d <= todayDate; d.setDate(d.getDate() + 1)) {
    const dow = d.getDay();
    if (dow !== 0 && dow !== 6) workingDays++;
  }
  return workingDays < CHART_LOOKBACK.monthlyThresholdDays;
}

function _buildChartYearTab(context) {
  const { weekNumber, weekGoal, monthly, year, monthIdx, priorYearData, beltData, dayOfWeek } = context;

  const yearMonths = _chartYearMonths(year, monthIdx);

  const monthlyRows = yearMonths.map(m => _getChartMonthlyRow(m, monthly, year, priorYearData));

  const labels    = yearMonths.map(m => _chartMonthLabel(m.mIdx, m.yr, year));
  const barLabels = yearMonths.slice(-CHART_LOOKBACK.barCount).map(m => _chartMonthLabel(m.mIdx, m.yr, year));
  const barData   = monthlyRows.slice(-CHART_LOOKBACK.barCount).map(row => row ? (row[MONTHLY.officeDays] || 0) : null);

  // BELT averages per month: snapshot at the week holding the month's last day.
  // Current (incomplete) month uses today's week. Dec uses the 28th as anchor to
  // stay out of the shared New Year week.
  // Prior-year weeks are offset by weeksInYear so _getChartBeltRow routes them correctly.
  const beltRows = yearMonths.map(m => {
    let ww;
    if (m.yr === year && m.mIdx === monthIdx) {
      ww = weekNumber;
    } else {
      const anchor = m.mIdx === 11 ? new Date(m.yr, 11, 28) : new Date(m.yr, m.mIdx + 1, 0);
      ww = GetWeekForDate(anchor);
      if (m.yr < year) ww -= GetWeeksInYear(m.yr);
    }
    return _getChartBeltRow(ww, beltData, priorYearData);
  });

  const line1 = beltRows.map(r => r ? r[0] : null);
  const line2 = beltRows.map(r => r ? r[1] : null);
  const line3 = beltRows.map(r => r ? r[2] : null);

  let cumOff = 0, cumGoal = 0;
  const paceActual = monthlyRows.map(row => {
    if (!row) return null;
    cumOff += row[MONTHLY.officeDays] || 0;
    return cumOff;
  });
  const paceGoal = monthlyRows.map(row => {
    if (!row) return null;
    cumGoal += row[MONTHLY.goal] || 0;
    return cumGoal;
  });

  const ytd = _countChartTypesInRange(weekNumber - (CHART_LOOKBACK.yearWeeks - 1), weekNumber, context);

  // Exclude current month from best/worst unless ≥ 12 working days have elapsed
  const currentTooShort = _isCurrentMonthTooShort(year, monthIdx, weekNumber, dayOfWeek);
  const bestWorst = _bestWorstReduce(yearMonths, (m, i) => {
    if (m.yr === year && m.mIdx === monthIdx && currentTooShort) return null;
    const row = monthlyRows[i];
    return row ? (row[MONTHLY.officeDays] || 0) : null;
  });

  return {
    labels, barLabels, barData,
    line1, line2, line3,
    paceActual, paceGoal, ytd,
    bestWorst: bestWorst ? {
      best:  { label: MONTH_NAMES[bestWorst.best.item.mIdx],  value: bestWorst.best.value  },
      worst: { label: MONTH_NAMES[bestWorst.worst.item.mIdx], value: bestWorst.worst.value },
    } : null,
  };
}
