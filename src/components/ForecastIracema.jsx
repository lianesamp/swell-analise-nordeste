import { useMemo } from "react";
import { useForecastData } from "../hooks/useForecastData";
import { directionLabel, classifyWind } from "../forecast/surfCheck.js";
import { SPOT_NAME, FORECAST_DAYS } from "../forecast/config.js";

/**
 * Rating badge colors — ocean theme palette.
 *
 * Tailwind utility classes for each rating level:
 * - great = teal (go!)
 * - good = cyan (worth it)
 * - fair = amber (maybe)
 */
const RATING_STYLES = {
  great: "bg-teal-100 text-teal-800 border-teal-300",
  good:  "bg-cyan-100 text-cyan-800 border-cyan-300",
  fair:  "bg-amber-100 text-amber-800 border-amber-300",
};

/**
 * Wind type colors: green = offshore (best), yellow = cross, red = onshore (worst).
 */
const WIND_STYLES = {
  offshore: "text-emerald-700",
  cross:    "text-amber-600",
  onshore:  "text-red-600",
};

/**
 * Note type → Tailwind color classes for the Notes column.
 * Each note carries a type ("warning", "positive", "info", "danger")
 * so the component can render it with the right color.
 */
const NOTE_STYLES = {
  warning:  "text-amber-600",
  positive: "text-emerald-600",
  info:     "text-cyan-700",
  danger:   "text-red-600",
};

/**
 * Format a Date to a readable string like "Mon 24/11".
 * @param {Date} date
 * @returns {string}
 */
function formatDate(date) {
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const day = days[date.getDay()];
  const dd = String(date.getDate()).padStart(2, "0");
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  return `${day} ${dd}/${mm}`;
}

/**
 * Format a Date to hours like "08:00".
 * @param {Date} date
 * @returns {string}
 */
function formatTime(date) {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * Capitalize the first letter of a string.
 * Used to turn "low at 12:40" → "Low at 12:40".
 * @param {string} str
 * @returns {string}
 */
function capitalize(str) {
  if (!str) return str;
  return str.charAt(0).toUpperCase() + str.slice(1);
}

/**
 * Build the list of all 7 forecast days starting from today.
 * @returns {Array<{ dateKey: string, date: Date }>}
 */
function buildForecastDays() {
  const days = [];
  const now = new Date();
  for (let i = 0; i < FORECAST_DAYS; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    days.push({ dateKey: formatDate(d), date: d });
  }
  return days;
}

const ForecastIracema = ({ hoveredWindowIdx = null, onHoverWindow = null }) => {
  const { surfWindows, loading, error } = useForecastData();

  // Group windows by date key, keeping global index for hover linking
  const windowsByDate = useMemo(() => {
    const grouped = {};
    for (let gi = 0; gi < surfWindows.length; gi++) {
      const win = surfWindows[gi];
      const dateKey = formatDate(win.start);
      if (!grouped[dateKey]) grouped[dateKey] = [];
      grouped[dateKey].push({ win, globalIdx: gi });
    }
    return grouped;
  }, [surfWindows]);

  // All 7 forecast days (including flat ones)
  const forecastDays = useMemo(() => buildForecastDays(), []);

  // Check if any window has notes (to conditionally show column)
  const anyNotes = useMemo(
    () => surfWindows.some((w) => w.notes && w.notes.length > 0),
    [surfWindows]
  );

  if (loading) {
    return (
      <section className="bg-white/80 backdrop-blur-sm border border-slate-200/60 rounded-2xl shadow-lg shadow-slate-200/50 p-6 md:p-8 max-w-5xl mx-auto my-6">
        <h2 className="text-xl font-bold mb-2 tracking-tight text-slate-900">
          Surf Forecast — {SPOT_NAME}
        </h2>
        <p className="text-sm text-slate-500">Loading forecast data...</p>
      </section>
    );
  }

  if (error) {
    return (
      <section className="bg-white/80 backdrop-blur-sm border border-slate-200/60 rounded-2xl shadow-lg shadow-slate-200/50 p-6 md:p-8 max-w-5xl mx-auto my-6">
        <h2 className="text-xl font-bold mb-2 tracking-tight text-slate-900">
          Surf Forecast — {SPOT_NAME}
        </h2>
        <p className="text-sm text-red-600">
          Failed to load forecast: {error.message}
        </p>
      </section>
    );
  }

  const hasWindows = surfWindows.length > 0;

  // Find the best window: highest rating, then highest power, then longest duration
  const ratingOrder = { great: 3, good: 2, fair: 1 };
  const bestWindow = hasWindows
    ? surfWindows.reduce((a, b) => {
        const rA = ratingOrder[a.rating] || 0;
        const rB = ratingOrder[b.rating] || 0;
        if (rB !== rA) return rB > rA ? b : a;
        if (b.powerAvg !== a.powerAvg) return b.powerAvg > a.powerAvg ? b : a;
        const durA = a.end - a.start;
        const durB = b.end - b.start;
        return durB > durA ? b : a;
      })
    : null;

  return (
    <section className="bg-white/80 backdrop-blur-sm border border-slate-200/60 rounded-2xl shadow-lg shadow-slate-200/50 p-6 md:p-8 max-w-5xl mx-auto my-6">
      <h2 className="text-xl font-bold mb-2 tracking-tight text-slate-900">
        Surf Forecast — {SPOT_NAME}
      </h2>
      <p className="text-sm text-slate-500 mb-4">
        7-day forecast based on Open-Meteo swell + wind data, wave transformation
        physics, and the Mucuripe tide table.
      </p>

      {/* Summary banner */}
      {hasWindows ? (
        <div className="bg-cyan-50/60 border border-cyan-200/60 rounded-xl p-4 mb-6">
          <p className="font-semibold text-cyan-900">
            {surfWindows.length} surf window{surfWindows.length > 1 ? "s" : ""} this week
          </p>
          {bestWindow && (
            <p className="text-sm text-cyan-700 mt-1">
              Best session: {formatDate(bestWindow.start)}{" "}
              {formatTime(bestWindow.start)}–{formatTime(bestWindow.end)}{" "}
              <span className={`inline-block px-2 py-0.5 rounded text-xs font-bold border ${RATING_STYLES[bestWindow.rating]}`}>
                {bestWindow.rating.toUpperCase()}
              </span>
              {" "}({bestWindow.sizeLabel}, up to {bestWindow.swellHeightMax}m)
            </p>
          )}
        </div>
      ) : (
        <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 mb-6">
          <p className="font-semibold text-slate-600">
            Flat week ahead — no surfable windows detected
          </p>
          <p className="text-sm text-slate-500 mt-1">
            Swell energy stays below the minimum or tide/direction are unfavorable.
          </p>
        </div>
      )}

      {/* Forecast table — shows all 7 days, including flat ones */}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-slate-500 uppercase text-xs tracking-wider">
              <th className="py-2 pr-3">Day</th>
              <th className="py-2 pr-3">Time</th>
              <th className="py-2 pr-3">Rating</th>
              <th className="py-2 pr-3">Waves</th>
              <th className="py-2 pr-3">From</th>
              <th className="py-2 pr-3">Wind</th>
              <th className="py-2 pr-3">Tide</th>
              {anyNotes && <th className="py-2">Notes</th>}
            </tr>
          </thead>
          <tbody>
            {forecastDays.map((day) => {
              const entries = windowsByDate[day.dateKey];

              // No surf windows for this day — show flat row
              if (!entries || entries.length === 0) {
                return (
                  <tr
                    key={day.dateKey}
                    className="border-b border-slate-100"
                  >
                    <td className="py-2 pr-3 font-medium text-slate-400">
                      {day.dateKey}
                    </td>
                    <td
                      colSpan={anyNotes ? 6 : 5}
                      className="py-2 text-slate-400 italic"
                    >
                      Flat — no surfable conditions
                    </td>
                  </tr>
                );
              }

              // Render each surf window for this day
              return entries.map(({ win, globalIdx }, i) => {
                const windClass = classifyWind(win.windDirAvg);
                const isHovered = hoveredWindowIdx === globalIdx;

                return (
                  <tr
                    key={`${day.dateKey}-${i}`}
                    className={`border-b border-slate-100 transition-colors duration-150 cursor-default ${
                      isHovered ? "bg-cyan-50/70" : "hover:bg-cyan-50/40"
                    }`}
                    onMouseEnter={() => onHoverWindow?.(globalIdx)}
                    onMouseLeave={() => onHoverWindow?.(null)}
                  >
                    {/* Only show date on first window of the day */}
                    <td className="py-2 pr-3 font-medium text-slate-800">
                      {i === 0 ? day.dateKey : ""}
                    </td>
                    <td className="py-2 pr-3 text-slate-600">
                      {formatTime(win.start)}–{formatTime(win.end)}
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={`inline-block px-2 py-0.5 rounded text-xs font-bold border ${RATING_STYLES[win.rating] || ""}`}
                      >
                        {win.rating.toUpperCase()}
                      </span>
                    </td>
                    <td className="py-2 pr-3">
                      <span className="text-slate-800 font-medium">
                        {win.sizeLabel}
                      </span>
                      <br />
                      <span className="text-xs text-slate-400">
                        up to {win.swellHeightMax}m @ {win.swellPeriodAvg}s
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-slate-600">
                      {directionLabel(win.swellDirAvg)}
                    </td>
                    <td className={`py-2 pr-3 ${WIND_STYLES[windClass.type]}`}>
                      {windClass.label}{" "}
                      {win.windSpeedStart === win.windSpeedEnd
                        ? `${win.windSpeedStart} km/h`
                        : `${win.windSpeedStart}\u2192${win.windSpeedEnd} km/h`}
                    </td>
                    <td className="py-2 pr-3 text-slate-600">
                      {win.tideLabel
                        ? capitalize(win.tideLabel)
                        : `${win.tideHeightAtPeak}m`}
                    </td>
                    {anyNotes && (
                      <td className="py-2 text-xs">
                        {(win.notes || []).map((note, j) => (
                          <span
                            key={j}
                            className={`block ${NOTE_STYLES[note.type] || "text-slate-500"}`}
                          >
                            {note.text}
                          </span>
                        ))}
                      </td>
                    )}
                  </tr>
                );
              });
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
};

export default ForecastIracema;
