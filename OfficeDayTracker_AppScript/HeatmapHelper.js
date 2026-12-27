/**
 * HeatmapHelper.js
 * Builds the year-to-date heatmap data.
 */

/**
 * Builds the heatmap object for all week slots from 1 to the current week.
 * Each week is keyed by its work week label ('WWn', or 'WWn/yy' for a week of another
 * year, see _chartWwLabel) with an array of 5 type strings (Mon-Fri).
 * Future days in the current week get ''.
 *
 * @param {Object} context shared context from BuildChartsData
 * @returns {Object.<string, string[]>} heatmap data for the HTML template
 */
function _buildChartHeatmap(context) {
  const { allWeekData, weekNumber, dayOfWeek, year } = context;

  const heatmap = {};
  for (let ww = 1; ww <= weekNumber; ww++) {
    const row = allWeekData[ww - 1];
    if (!row) continue;
    heatmap[_chartWwLabel(ww, year)] = row.map((cell, colIdx) =>
      (ww === weekNumber && colIdx > dayOfWeek) ? '' : CellTypeFromValue(cell)
    );
  }
  return heatmap;
}
