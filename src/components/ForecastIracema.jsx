import { useMemo } from "react";
import { useForecastData } from "../hooks/useForecastData";
import { directionLabel, classifyWind, windStrength } from "../forecast/surfCheck.js";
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
 * Wind direction arrow — rotated Unicode arrow.
 * The arrow points in the direction the wind is GOING TO (opposite of FROM).
 * @param {number} fromDeg - Wind direction in FROM convention
 * @returns {string} CSS transform rotation
 */
function windArrowRotation(fromDeg) {
  // Arrow pointing down = wind FROM north (0°). Rotate by fromDeg.
  return `rotate(${fromDeg}deg)`;
}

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

const ForecastIracema = () => {
  const { surfWindows, loading, error } = useForecastData();

  // Group windows by date key
  const windowsByDate = useMemo(() => {
    const grouped = {};
    for (const win of surfWindows) {
      const dateKey = formatDate(win.start);
      if (!grouped[dateKey]) grouped[dateKey] = [];
      grouped[dateKey].push(win);
    }
    return grouped;
  }, [surfWindows]);

  // All 7 forecast days (including flat ones)
  const forecastDays = useMemo(() => buildForecastDays(), []);

  // Check if any window has warnings (to conditionally show column)
  const anyWarnings = useMemo(
    () => surfWindows.some((w) => w.warnings.length > 0),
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

  // Find the best window overall
  const ratingOrder = { great: 3, good: 2, fair: 1 };
  const bestWindow = hasWindows
    ? surfWindows.reduce((a, b) =>
        (ratingOrder[b.rating] || 0) > (ratingOrder[a.rating] || 0) ? b : a
      )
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
              {" "}(up to {bestWindow.swellHeightMax}m)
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
              {anyWarnings && <th className="py-2">Alerts</th>}
            </tr>
          </thead>
          <tbody>
            {forecastDays.map((day) => {
              const windows = windowsByDate[day.dateKey];

              // No surf windows for this day — show flat row
              if (!windows || windows.length === 0) {
                return (
                  <tr
                    key={day.dateKey}
                    className="border-b border-slate-100"
                  >
                    <td className="py-2 pr-3 font-medium text-slate-400">
                      {day.dateKey}
                    </td>
                    <td
                      colSpan={anyWarnings ? 6 : 5}
                      className="py-2 text-slate-400 italic"
                    >
                      Flat — no surfable conditions
                    </td>
                  </tr>
                );
              }

              // Render each surf window for this day
              return windows.map((win, i) => {
                const windClass = classifyWind(win.windDirAvg);
                const strength = windStrength(win.windSpeedAvg);

                return (
                  <tr
                    key={`${day.dateKey}-${i}`}
                    className="border-b border-slate-100 hover:bg-cyan-50/40 transition-colors duration-150"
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
                    <td className="py-2 pr-3 text-slate-600">
                      up to {win.swellHeightMax}m @ {win.swellPeriodAvg}s
                    </td>
                    <td className="py-2 pr-3 text-slate-600">
                      {directionLabel(win.swellDirAvg)}
                    </td>
                    <td className={`py-2 pr-3 ${WIND_STYLES[windClass.type]}`}>
                      <span
                        className="inline-block mr-1"
                        style={{ transform: windArrowRotation(win.windDirAvg) }}
                        title={`From ${directionLabel(win.windDirAvg)}`}
                      >
                        ↓
                      </span>
                      {windClass.label} {win.windSpeedAvg}km/h
                      {strength !== "light" && (
                        <span className="text-xs ml-1">({strength})</span>
                      )}
                    </td>
                    <td className="py-2 pr-3 text-slate-600">
                      {win.tideHeightAtPeak}m
                      {win.tideLabel && (
                        <span className="text-xs text-slate-400 ml-1">
                          · {win.tideLabel}
                        </span>
                      )}
                    </td>
                    {anyWarnings && (
                      <td className="py-2 text-xs text-amber-600">
                        {win.warnings.join("; ")}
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
