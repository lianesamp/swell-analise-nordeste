import { useMemo, useState } from "react";
import {
  ResponsiveContainer,
  LineChart,
  BarChart,
  Bar,
  Cell,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ReferenceLine,
  ReferenceArea,
} from "recharts";
import { useForecastData } from "../hooks/useForecastData";
import { waveEnergy, wavePower, localSizeLabel } from "../forecast/rules.js";
import { interpolateTideHeight, findBracketingTides } from "../forecast/tides.js";
import { classifyWind } from "../forecast/surfCheck.js";
import {
  ENERGY_SURFABLE,
  DAYLIGHT_START_HOUR,
  DAYLIGHT_END_HOUR,
} from "../forecast/config.js";

/**
 * Minimum surfable height — derived from the energy gate (200 J/m2).
 * Hs = sqrt(E * 16 / (rho * g)) ≈ 0.56m.
 * The rating system uses wave power (not energy) but this height
 * threshold remains valid as the isSurfable() pre-filter.
 */
const MIN_SURFABLE_HEIGHT = Math.sqrt(
  (ENERGY_SURFABLE * 16) / (1025 * 9.81)
);

/** Rating → translucent fill for surf window bands (default / hovered). */
const WINDOW_FILLS = {
  great: "rgba(20, 184, 166, 0.14)",
  good: "rgba(8, 145, 178, 0.14)",
  fair: "rgba(245, 158, 11, 0.10)",
};
const WINDOW_FILLS_HOVER = {
  great: "rgba(20, 184, 166, 0.35)",
  good: "rgba(8, 145, 178, 0.35)",
  fair: "rgba(245, 158, 11, 0.28)",
};
const WINDOW_FILLS_DIM = {
  great: "rgba(20, 184, 166, 0.06)",
  good: "rgba(8, 145, 178, 0.06)",
  fair: "rgba(245, 158, 11, 0.04)",
};

/** Wind type → bar color for the wind strip. */
const WIND_COLORS = {
  offshore: "#059669",
  cross: "#d97706",
  onshore: "#dc2626",
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * Format a Date to "Mon 14 · 08:00" for the tooltip header.
 */
function fullDateTime(date) {
  const hh = String(date.getHours()).padStart(2, "0");
  return `${DAYS[date.getDay()]} ${date.getDate()} · ${hh}:00`;
}

/**
 * Check if an hour falls within daylight (uses fractional hours).
 */
function isDaylightHour(date) {
  const h = date.getHours() + date.getMinutes() / 60;
  return h >= DAYLIGHT_START_HOUR && h < DAYLIGHT_END_HOUR;
}

// ─── Shared X-axis tick formatter ────────────────────────────────
// Shows "Mon 14" at midnight, "06"/"12"/"18" at other 6h marks.

function xTickFormatter(index, chartData) {
  if (!chartData[index]) return "";
  const date = chartData[index].date;
  const hour = date.getHours();
  if (hour === 0) return `${DAYS[date.getDay()]} ${date.getDate()}`;
  return String(hour).padStart(2, "0");
}

// ─── Tooltip ─────────────────────────────────────────────────────

const ChartTooltip = ({ active, payload, technical }) => {
  if (!active || !payload || !payload.length) return null;
  const d = payload[0].payload;
  if (!d.date) return null;

  const sizeLabel = d.swellHeight > 0 ? localSizeLabel(d.swellHeight) : "Flat";
  const windLabel = d.windDir != null
    ? `${classifyWind(d.windDir).label} ${Math.round(d.windSpeed)} km/h`
    : "—";

  return (
    <div className="bg-slate-900 border border-slate-700 rounded-xl shadow-lg p-3 text-sm text-white">
      <p className="font-medium">{fullDateTime(d.date)}</p>
      <p className="text-cyan-400">
        Waves: {sizeLabel} ({d.swellHeight.toFixed(2)}m @ {d.swellPeriod.toFixed(1)}s)
      </p>
      {technical && (
        <p className="text-slate-400 text-xs">
          Offshore: {d.offshoreHeight.toFixed(2)}m · E: {Math.round(waveEnergy(d.swellHeight))} J/m² · P: {wavePower(d.swellHeight, d.swellPeriod).toFixed(1)} kW/m
        </p>
      )}
      <p className="text-slate-300">Wind: {windLabel}</p>
      <p className="text-teal-400">
        Tide: {d.tideHeight.toFixed(2)}m{d.tideTrend ? `, ${d.tideTrend}` : ""}{d.nextTideLabel ? ` (${d.nextTideLabel})` : ""}
      </p>
    </div>
  );
};

// ─── Component ───────────────────────────────────────────────────

const SwellTideChart = ({ hoveredWindowIdx = null }) => {
  const {
    offshoreData,
    swellData,
    tideData,
    windData,
    surfWindows,
    loading,
    error,
  } = useForecastData();

  const [showTechnical, setShowOffshore] = useState(false);

  // Build hourly chart data (every point, not every 3rd)
  const chartData = useMemo(() => {
    if (!swellData.length) return [];

    // Wind lookup by ISO hour
    const windByHour = new Map();
    for (const w of windData) {
      windByHour.set(w.time.toISOString().slice(0, 13), w);
    }

    return swellData.map((swell, i) => {
      const offshore = offshoreData[i] || swell;
      const wind = windByHour.get(swell.time.toISOString().slice(0, 13));
      const tideH = interpolateTideHeight(swell.time, tideData);

      // Tide trend for tooltip: "rising"/"falling" + next event label
      let tideTrend = "";
      let nextTideLabel = "";
      const { before, after } = findBracketingTides(swell.time, tideData);
      if (before && after) {
        tideTrend = before.type === "high" ? "falling" : "rising";
        const symbol = after.type === "high" ? "▲" : "▼";
        const hh = String(after.time.getHours()).padStart(2, "0");
        const mm = String(after.time.getMinutes()).padStart(2, "0");
        nextTideLabel = `${symbol} ${hh}:${mm}`;
      }

      return {
        idx: i,
        date: swell.time,
        swellHeight: swell.height,
        swellPeriod: swell.period,
        offshoreHeight: offshore.height,
        tideHeight: tideH,
        tideTrend,
        nextTideLabel,
        windSpeed: wind ? wind.speed : null,
        windDir: wind ? wind.direction : null,
        // Wind bar: always 1 for uniform height; color comes from Cell
        windBar: wind ? 1 : 0,
        isNight: !isDaylightHour(swell.time),
      };
    });
  }, [offshoreData, swellData, tideData, windData]);

  // X-axis ticks at every 6-hour mark
  const sixHourTicks = useMemo(() => {
    const ticks = [];
    for (let i = 0; i < chartData.length; i++) {
      if (chartData[i].date.getHours() % 6 === 0) ticks.push(i);
    }
    return ticks;
  }, [chartData]);

  // Surf window bands: find start/end indices in chartData
  const windowBands = useMemo(() => {
    if (!chartData.length || !surfWindows.length) return [];

    return surfWindows.map((win) => {
      const startMs = win.start.getTime();
      const endMs = win.end.getTime();
      let startIdx = chartData.findIndex((d) => d.date.getTime() >= startMs);
      let endIdx = chartData.findIndex((d) => d.date.getTime() >= endMs);
      if (startIdx < 0) startIdx = 0;
      if (endIdx < 0) endIdx = chartData.length - 1;
      return { x1: startIdx, x2: endIdx, rating: win.rating };
    });
  }, [chartData, surfWindows]);

  // Night bands: group consecutive night hours into ranges
  const nightBands = useMemo(() => {
    if (!chartData.length) return [];
    const bands = [];
    let nightStart = null;
    for (let i = 0; i < chartData.length; i++) {
      if (chartData[i].isNight) {
        if (nightStart === null) nightStart = i;
      } else if (nightStart !== null) {
        bands.push({ x1: nightStart, x2: i });
        nightStart = null;
      }
    }
    if (nightStart !== null) bands.push({ x1: nightStart, x2: chartData.length - 1 });
    return bands;
  }, [chartData]);

  // Tide high/low annotations: find events within the chart range.
  // Skip labels that are too close together (< 4 indices apart) to avoid overlap.
  const tideAnnotations = useMemo(() => {
    if (!chartData.length || !tideData.length) return [];
    const chartStart = chartData[0].date.getTime();
    const chartEnd = chartData[chartData.length - 1].date.getTime();

    const all = tideData
      .filter((t) => {
        const ms = t.time.getTime();
        return ms >= chartStart && ms <= chartEnd;
      })
      .map((t) => {
        const ms = t.time.getTime();
        let closest = 0;
        let minDist = Infinity;
        for (let i = 0; i < chartData.length; i++) {
          const dist = Math.abs(chartData[i].date.getTime() - ms);
          if (dist < minDist) { minDist = dist; closest = i; }
        }
        const hh = String(t.time.getHours()).padStart(2, "0");
        const mm = String(t.time.getMinutes()).padStart(2, "0");
        const symbol = t.type === "high" ? "▲" : "▼";
        return {
          idx: closest,
          label: `${symbol} ${hh}:${mm} ${t.height.toFixed(1)}m`,
          type: t.type,
        };
      });

    // Drop labels that would overlap: keep only if ≥ 4 indices from previous
    const filtered = [];
    for (const a of all) {
      if (filtered.length === 0 || a.idx - filtered[filtered.length - 1].idx >= 4) {
        filtered.push(a);
      }
    }
    return filtered;
  }, [chartData, tideData]);

  if (loading || error || !chartData.length) return null;

  // Shared margin so all panels align horizontally
  const margin = { top: 5, right: 20, left: 0, bottom: 0 };

  return (
    <section className="bg-white/80 backdrop-blur-sm border border-slate-200/60 rounded-2xl shadow-lg shadow-slate-200/50 p-6 md:p-8 max-w-5xl mx-auto my-6">
      <div className="flex items-center justify-between mb-2">
        <h2 className="text-xl font-bold tracking-tight text-slate-900">
          Forecast Chart — 7 Days
        </h2>
        <button
          onClick={() => setShowOffshore((v) => !v)}
          className={`text-xs px-3 py-1 rounded-full border transition-colors ${
            showTechnical
              ? "bg-slate-100 border-slate-300 text-slate-700"
              : "bg-white border-slate-200 text-slate-400 hover:text-slate-600 hover:border-slate-300"
          }`}
        >
          {showTechnical ? "Hide" : "Show"} technical details
        </button>
      </div>
      <p className="text-sm text-slate-500 mb-4">
        Wave size at the beach, wind and tide for the next 7 days.
      </p>

      {/* ── Swell panel (main) ── */}
      <ResponsiveContainer width="100%" height={220}>
        <LineChart data={chartData} margin={margin}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />

          {/* Night shading — behind everything */}
          {nightBands.map((b, i) => (
            <ReferenceArea
              key={`night-${i}`}
              x1={b.x1}
              x2={b.x2}
              fill="rgba(15,23,42,0.06)"
              strokeOpacity={0}
            />
          ))}

          {/* Surf window shading — colored by rating, brighter when hovered */}
          {windowBands.map((b, i) => {
            let fill = WINDOW_FILLS[b.rating] || "rgba(0,0,0,0.05)";
            if (hoveredWindowIdx != null) {
              fill = i === hoveredWindowIdx
                ? (WINDOW_FILLS_HOVER[b.rating] || fill)
                : (WINDOW_FILLS_DIM[b.rating] || fill);
            }
            return (
              <ReferenceArea
                key={`win-${i}`}
                x1={b.x1}
                x2={b.x2}
                fill={fill}
                strokeOpacity={0}
              />
            );
          })}

          <XAxis
            dataKey="idx"
            tick={{ fontSize: 10 }}
            ticks={sixHourTicks}
            tickFormatter={(idx) => xTickFormatter(idx, chartData)}
            stroke="#94a3b8"
          />

          <YAxis
            tick={{ fontSize: 11 }}
            domain={[0, "auto"]}
            width={45}
            label={{
              value: "Waves (m)",
              angle: -90,
              position: "insideLeft",
              style: { fontSize: 10, fill: "#64748b" },
            }}
            stroke="#94a3b8"
          />

          <Tooltip content={<ChartTooltip technical={showTechnical} />} />

          {/* Min surfable threshold */}
          <ReferenceLine
            y={MIN_SURFABLE_HEIGHT}
            stroke="#f59e0b"
            strokeDasharray="6 4"
            label={{
              value: "Min. surfable",
              position: "right",
              style: { fontSize: 9, fill: "#f59e0b" },
            }}
          />

          {/* Offshore (gray dashed) — toggled via "Show offshore" */}
          {showTechnical && (
            <Line
              type="monotone"
              dataKey="offshoreHeight"
              stroke="#94a3b8"
              strokeWidth={1}
              strokeDasharray="4 3"
              dot={false}
              name="Offshore"
            />
          )}

          {/* Nearshore (cyan solid) — the main wave line */}
          <Line
            type="monotone"
            dataKey="swellHeight"
            stroke="#0891b2"
            strokeWidth={2}
            dot={false}
            name="Nearshore"
          />
        </LineChart>
      </ResponsiveContainer>

      {/* ── Tide panel ── */}
      <ResponsiveContainer width="100%" height={80}>
        <LineChart data={chartData} margin={margin}>
          {/* Night shading */}
          {nightBands.map((b, i) => (
            <ReferenceArea
              key={`tn-${i}`}
              x1={b.x1}
              x2={b.x2}
              fill="rgba(15,23,42,0.06)"
              strokeOpacity={0}
            />
          ))}

          <XAxis dataKey="idx" hide />

          <YAxis
            tick={{ fontSize: 10 }}
            domain={[0, "auto"]}
            label={{
              value: "Tide",
              angle: -90,
              position: "insideLeft",
              style: { fontSize: 10, fill: "#64748b" },
            }}
            stroke="#94a3b8"
            width={45}
          />

          {/* High/low tide annotations */}
          {tideAnnotations.map((a, i) => (
            <ReferenceLine
              key={`ta-${i}`}
              x={a.idx}
              stroke={a.type === "high" ? "#94a3b8" : "#cbd5e1"}
              strokeDasharray="2 2"
              label={{
                value: a.label,
                position: "top",
                style: {
                  fontSize: 8,
                  fill: a.type === "high" ? "#64748b" : "#94a3b8",
                },
              }}
            />
          ))}

          <Line
            type="monotone"
            dataKey="tideHeight"
            stroke="#14b8a6"
            strokeWidth={1.5}
            dot={false}
          />
        </LineChart>
      </ResponsiveContainer>

      {/* ── Wind strip ── */}
      <ResponsiveContainer width="100%" height={36}>
        <BarChart data={chartData} margin={margin} barCategoryGap="0%" barGap={0}>
          <XAxis dataKey="idx" hide padding={{ left: 0, right: 0 }} />
          <YAxis hide domain={[0, 1]} width={45} />

          <Bar dataKey="windBar" isAnimationActive={false}>
            {chartData.map((d, i) => {
              if (d.windDir == null) {
                return <Cell key={i} fill="transparent" />;
              }
              const wType = classifyWind(d.windDir).type;
              // Stronger wind → more opaque (0.3 to 0.9)
              const speed = d.windSpeed || 0;
              const opacity = Math.min(0.9, 0.3 + (speed / 40) * 0.6);
              const color = WIND_COLORS[wType] || "#94a3b8";
              return (
                <Cell
                  key={i}
                  fill={color}
                  fillOpacity={opacity}
                />
              );
            })}
          </Bar>
        </BarChart>
      </ResponsiveContainer>

      {/* Wind legend */}
      <div className="flex gap-4 justify-center mt-1 text-xs text-slate-500">
        <span className="flex items-center gap-1">
          <span className="inline-block w-3 h-3 rounded" style={{ backgroundColor: WIND_COLORS.offshore, opacity: 0.7 }} />
          Offshore
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block w-3 h-3 rounded" style={{ backgroundColor: WIND_COLORS.cross, opacity: 0.7 }} />
          Cross
        </span>
        <span className="flex items-center gap-1">
          <span className="inline-block w-3 h-3 rounded" style={{ backgroundColor: WIND_COLORS.onshore, opacity: 0.7 }} />
          Onshore
        </span>
        <span className="text-slate-400 ml-2">
          Darker = stronger wind
        </span>
      </div>
    </section>
  );
};

export default SwellTideChart;
