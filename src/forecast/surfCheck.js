/**
 * Surf check orchestration — combines swell, tide and rules.
 *
 * JS port of forecast/surf_check.py.
 *
 * This is the "brain" that takes raw API data + tide events,
 * evaluates every hour with the Iracema rules, and groups
 * consecutive surfable hours into windows.
 *
 * Compare with Laravel: this is like a Service class — it
 * coordinates multiple data sources and returns a clean result.
 */

import {
  OFFSHORE_LAT,
  OFFSHORE_LON,
  FORECAST_DAYS,
  OPEN_METEO_MARINE_URL,
  OPEN_METEO_WEATHER_URL,
  DAYLIGHT_START_HOUR,
  DAYLIGHT_END_HOUR,
  BEACH_NORMAL_DEG,
  WIND_ANGLE_TOLERANCE,
  WIND_SPEED_LIGHT,
  WIND_SPEED_MODERATE,
  SPOT_LAT,
  SPOT_LON,
  MIN_WINDOW_HOURS,
  NOTES_THRESHOLDS,
  BEGINNER_TAG_ENABLED,
} from "./config.js";
import { isSurfable, rateConditions, waveEnergy, wavePower, getWarnings, localSizeLabel } from "./rules.js";
import { interpolateTideHeight, getTidePhase, findBracketingTides } from "./tides.js";

/**
 * Fetch swell forecast from the Open-Meteo Marine API.
 *
 * Open-Meteo is free, no API key, supports CORS — so we can call
 * it directly from the browser with fetch(). This replaces the
 * Python version that used urllib.
 *
 * We fetch swell-only variables (swell_wave_height, swell_wave_period,
 * swell_wave_direction) rather than total wave_height. Fortaleza has
 * constant ~1.4m trade-wind chop from ESE that inflates total height
 * but doesn't produce surfable waves at north-facing Iracema. Using
 * swell-only isolates the N/NE swell signal that actually reaches
 * the beach — matching what SurfGuru shows for this spot.
 *
 * The API returns parallel arrays (one for time, one per variable),
 * which we zip into objects — same pattern as the Python version.
 *
 * @returns {Promise<Array<{ time: Date, height: number, direction: number, period: number }>>}
 */
export async function fetchSwell() {
  const params = new URLSearchParams({
    latitude: OFFSHORE_LAT,
    longitude: OFFSHORE_LON,
    hourly: "swell_wave_height,swell_wave_period,swell_wave_direction",
    forecast_days: FORECAST_DAYS,
    timezone: "America/Fortaleza",
  });

  const response = await fetch(`${OPEN_METEO_MARINE_URL}?${params}`);
  if (!response.ok) {
    throw new Error(`Open-Meteo API error: ${response.status}`);
  }

  const data = await response.json();
  const hourly = data.hourly || {};
  const times = hourly.time || [];
  const heights = hourly.swell_wave_height || [];
  const directions = hourly.swell_wave_direction || [];
  const periods = hourly.swell_wave_period || [];

  if (!times.length) {
    throw new Error("Open-Meteo returned empty forecast data");
  }

  // Zip parallel arrays into objects, skipping nulls
  const result = [];
  for (let i = 0; i < times.length; i++) {
    if (heights[i] == null || directions[i] == null || periods[i] == null) {
      continue;
    }
    result.push({
      time: new Date(times[i]),
      height: heights[i],
      direction: directions[i],
      period: periods[i],
    });
  }

  return result;
}

/**
 * Fetch wind forecast from the Open-Meteo Weather API.
 *
 * The Marine API only has wave data — wind_speed_10m and wind_direction_10m
 * come from the standard Weather API. We query the spot coordinates (not the
 * offshore point) because wind at the beach is what matters for surf quality.
 *
 * Wind direction uses "FROM" convention (same as swell): 0 = from North.
 *
 * @returns {Promise<Array<{ time: Date, speed: number, direction: number }>>}
 */
export async function fetchWind() {
  const params = new URLSearchParams({
    latitude: SPOT_LAT,
    longitude: SPOT_LON,
    hourly: "wind_speed_10m,wind_direction_10m",
    forecast_days: FORECAST_DAYS,
    timezone: "America/Fortaleza",
  });

  const response = await fetch(`${OPEN_METEO_WEATHER_URL}?${params}`);
  if (!response.ok) {
    throw new Error(`Open-Meteo Weather API error: ${response.status}`);
  }

  const data = await response.json();
  const hourly = data.hourly || {};
  const times = hourly.time || [];
  const speeds = hourly.wind_speed_10m || [];
  const directions = hourly.wind_direction_10m || [];

  const result = [];
  for (let i = 0; i < times.length; i++) {
    if (speeds[i] == null || directions[i] == null) continue;
    result.push({
      time: new Date(times[i]),
      speed: speeds[i],       // km/h
      direction: directions[i], // degrees, FROM convention
    });
  }

  return result;
}

/**
 * Classify wind relative to the beach.
 *
 * "Offshore" (terral) = wind blows FROM land toward the sea. For a north-facing
 * beach, that means wind FROM the south (180°). This is the best for surfing
 * because it holds the wave face up and makes it cleaner.
 *
 * "Onshore" (maral) = wind blows FROM the sea toward land. For Iracema, that's
 * wind FROM the north (0°/360°). This chops up the wave surface.
 *
 * "Cross-shore" = anything in between.
 *
 * @param {number} windDir - Wind direction in degrees (FROM convention)
 * @returns {{ type: "offshore"|"onshore"|"cross", label: string }}
 */
export function classifyWind(windDir) {
  // Offshore wind comes FROM the opposite direction of the beach normal.
  // Beach normal = 0° (north), so offshore = FROM 180° (south).
  const offshoreDir = (BEACH_NORMAL_DEG + 180) % 360;

  // Angular difference (smallest arc)
  let diff = Math.abs(windDir - offshoreDir);
  if (diff > 180) diff = 360 - diff;

  if (diff <= WIND_ANGLE_TOLERANCE) return { type: "offshore", label: "offshore" };

  // Check onshore (FROM the beach normal direction)
  let diffOnshore = Math.abs(windDir - BEACH_NORMAL_DEG);
  if (diffOnshore > 180) diffOnshore = 360 - diffOnshore;

  if (diffOnshore <= WIND_ANGLE_TOLERANCE) return { type: "onshore", label: "onshore" };

  return { type: "cross", label: "cross" };
}

/**
 * Get a human-readable wind strength label.
 *
 * @param {number} speed - Wind speed in km/h
 * @returns {"light"|"moderate"|"strong"}
 */
export function windStrength(speed) {
  if (speed < WIND_SPEED_LIGHT) return "light";
  if (speed < WIND_SPEED_MODERATE) return "moderate";
  return "strong";
}

/**
 * Convert degrees to a compass label (N, NE, E, etc.).
 *
 * @param {number} degrees
 * @returns {string}
 */
export function directionLabel(degrees) {
  const labels = [
    "N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE",
    "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW",
  ];
  const index = Math.round(degrees / 22.5) % 16;
  return labels[index];
}

/**
 * Check if a timestamp falls within Fortaleza daylight hours.
 *
 * Fortaleza is near the equator (~3°S), so sunrise and sunset barely
 * change throughout the year — roughly 05:00 to 18:30. Hours outside
 * this range are too dark to surf safely.
 *
 * We use fractional hours (e.g. 18.5 = 18:30) so the comparison is
 * a simple number check instead of parsing minutes separately.
 *
 * @param {Date} date
 * @returns {boolean}
 */
function isDaylight(date) {
  const hour = date.getHours() + date.getMinutes() / 60;
  return hour >= DAYLIGHT_START_HOUR && hour < DAYLIGHT_END_HOUR;
}

/**
 * Run the full surf check: rate every hour and group into windows.
 *
 * This is the main function the hook calls. It takes raw data
 * (already fetched) and returns surf windows — keeping the
 * "fetch" and "process" steps separate for testability.
 *
 * @param {Array<{ time: Date, height: number, direction: number, period: number }>} swellData
 * @param {Array<{ time: Date, height: number, type: string }>} tideData
 * @param {Array<{ time: Date, speed: number, direction: number }>} [windData]
 * @returns {Array<object>} Surf windows
 */
export function runSurfCheck(swellData, tideData, windData = []) {
  // Build a lookup map for wind data by hour (key = ISO hour string)
  const windByHour = new Map();
  for (const w of windData) {
    const key = w.time.toISOString().slice(0, 13); // "2026-12-10T14"
    windByHour.set(key, w);
  }

  // Rate each hour
  const surfableHours = [];

  for (const swell of swellData) {
    // Skip nighttime hours — no surfing in the dark
    if (!isDaylight(swell.time)) continue;

    const tideH = interpolateTideHeight(swell.time, tideData);
    const tidePhase = getTidePhase(swell.time, tideData);
    const warnings = getWarnings(tideH, tidePhase);

    // Match wind data for this hour
    const hourKey = swell.time.toISOString().slice(0, 13);
    const wind = windByHour.get(hourKey) || null;

    // Classify wind for the rating penalty (short period + bad wind)
    const windClass = wind ? classifyWind(wind.direction) : null;
    const rating = rateConditions(swell, tideH, tidePhase, windClass);

    if (rating === "fair" || rating === "good" || rating === "great") {
      surfableHours.push({
        time: swell.time,
        swell,
        tideHeight: tideH,
        tidePhase,
        warnings,
        rating,
        wind,
      });
    }
  }

  // Group consecutive surfable hours into windows
  return groupIntoWindows(surfableHours, tideData);
}

/**
 * Group consecutive surfable hours into windows.
 *
 * A 1-hour gap is tolerated (2h between timestamps) to avoid
 * splitting windows that have one marginal hour in the middle.
 * Same logic as the Python version and the historical event detection.
 *
 * @param {Array<object>} ratedHours
 * @param {Array<object>} tideData - Tide events for finding nearest high/low
 * @returns {Array<object>} Surf windows
 */
function groupIntoWindows(ratedHours, tideData) {
  if (!ratedHours.length) return [];

  const windows = [];
  let currentGroup = [ratedHours[0]];

  for (let i = 1; i < ratedHours.length; i++) {
    const prevTime = currentGroup[currentGroup.length - 1].time;
    const gapHours = (ratedHours[i].time - prevTime) / 3600000;

    if (gapHours <= 2) {
      currentGroup.push(ratedHours[i]);
    } else {
      windows.push(groupToWindow(currentGroup, tideData));
      currentGroup = [ratedHours[i]];
    }
  }

  // Don't forget the last group
  windows.push(groupToWindow(currentGroup, tideData));

  // Filter out windows shorter than the minimum duration.
  // A 1-hour window at dawn with weak swell is noise, not a real session.
  return windows.filter((win) => {
    const durationH = (win.end - win.start) / 3600000;
    return durationH >= MIN_WINDOW_HOURS;
  });
}

/**
 * Format time as "HH:MM".
 * @param {Date} date
 * @returns {string}
 */
function fmtTime(date) {
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/**
 * Find the nearest tide event (high or low) to a time window.
 *
 * Returns a human-readable string like "low at 12:40" so the surfer
 * knows when the tide turns without reading raw numbers.
 *
 * @param {Date} windowStart
 * @param {Date} windowEnd
 * @param {Array<object>} tideData
 * @returns {string}
 */
function nearestTideLabel(windowStart, windowEnd, tideData) {
  if (!tideData.length) return "";

  // Find the tide event closest to the window midpoint
  const midTime = new Date((windowStart.getTime() + windowEnd.getTime()) / 2);
  let closest = null;
  let minDist = Infinity;

  for (const tide of tideData) {
    const dist = Math.abs(tide.time - midTime);
    // Only consider events within 3 hours of the window edges
    const withinRange =
      tide.time >= new Date(windowStart.getTime() - 3 * 3600000) &&
      tide.time <= new Date(windowEnd.getTime() + 3 * 3600000);
    if (withinRange && dist < minDist) {
      minDist = dist;
      closest = tide;
    }
  }

  if (!closest) return "";
  const typeLabel = closest.type === "high" ? "high" : "low";
  return `${typeLabel} at ${fmtTime(closest.time)}`;
}

/**
 * Convert a group of consecutive rated hours into a surf window object.
 *
 * Uses circular mean for direction averaging (you can't just average
 * 350 and 10 degrees — that gives 180, which is wrong).
 *
 * @param {Array<object>} group
 * @param {Array<object>} tideData - Tide events for finding nearest high/low
 * @returns {object} Surf window
 */
function groupToWindow(group, tideData) {
  const n = group.length;
  const avgHeight = group.reduce((s, h) => s + h.swell.height, 0) / n;
  const maxHeight = Math.max(...group.map((h) => h.swell.height));
  const avgPeriod = group.reduce((s, h) => s + h.swell.period, 0) / n;
  const avgEnergy = group.reduce((s, h) => s + waveEnergy(h.swell.height), 0) / n;
  const avgPower = group.reduce((s, h) => s + wavePower(h.swell.height, h.swell.period), 0) / n;

  // Circular mean for swell direction
  const sinSum = group.reduce(
    (s, h) => s + Math.sin((h.swell.direction * Math.PI) / 180), 0
  );
  const cosSum = group.reduce(
    (s, h) => s + Math.cos((h.swell.direction * Math.PI) / 180), 0
  );
  const avgDir = (((Math.atan2(sinSum / n, cosSum / n) * 180) / Math.PI) + 360) % 360;

  // Wind: circular mean direction + start/end speed for trend display
  const windHours = group.filter((h) => h.wind);
  let windSpeedAvg = 0;
  let windDirAvg = 0;
  let windSpeedStart = 0;
  let windSpeedEnd = 0;
  if (windHours.length > 0) {
    windSpeedAvg = windHours.reduce((s, h) => s + h.wind.speed, 0) / windHours.length;
    windSpeedStart = windHours[0].wind.speed;
    windSpeedEnd = windHours[windHours.length - 1].wind.speed;
    const wSin = windHours.reduce(
      (s, h) => s + Math.sin((h.wind.direction * Math.PI) / 180), 0
    );
    const wCos = windHours.reduce(
      (s, h) => s + Math.cos((h.wind.direction * Math.PI) / 180), 0
    );
    windDirAvg = (((Math.atan2(wSin / windHours.length, wCos / windHours.length) * 180) / Math.PI) + 360) % 360;
  }

  // Best rating determines the window rating
  const ratingOrder = { great: 3, good: 2, fair: 1 };
  const best = group.reduce((a, b) =>
    (ratingOrder[b.rating] || 0) > (ratingOrder[a.rating] || 0) ? b : a
  );

  // End time is 1 hour after the last hour in the group
  const endTime = new Date(group[group.length - 1].time.getTime() + 3600000);

  // Human-readable tide info: "Low at 12:40"
  const tideLabel = nearestTideLabel(group[0].time, endTime, tideData);

  // Local size descriptor from nearshore max height
  const sizeLabel = localSizeLabel(maxHeight);

  // Build notes array: { text, type } objects for color-coded display.
  // Replaces the old plain-string "warnings" array with richer context.
  const notes = [];

  // 1. Safety warnings from individual hours (rocks, etc.)
  for (const h of group) {
    for (const w of h.warnings) {
      if (!notes.some((n) => n.text === w)) {
        notes.push({ text: w, type: "warning" });
      }
    }
  }

  // 2. Duration-based warnings
  const durationHours = (endTime - group[0].time) / 3600000;
  if (durationHours <= 1) {
    notes.push({ text: "Very short window", type: "warning" });
  }
  if (group[0].time.getHours() < 6) {
    notes.push({ text: "Starts at dawn", type: "warning" });
  }

  // 3. Level-based tags (from config thresholds)
  const roundedPower = Math.round(avgPower * 10) / 10;

  if (roundedPower >= NOTES_THRESHOLDS.bigSwell.minPower) {
    notes.push({ text: "Big swell — experienced only", type: "danger" });
  } else if (roundedPower >= NOTES_THRESHOLDS.solidSwell.minPower) {
    notes.push({ text: "Solid swell — intermediate+", type: "info" });
  } else if (
    BEGINNER_TAG_ENABLED &&
    roundedPower <= NOTES_THRESHOLDS.beginnerFriendly.maxPower &&
    avgPeriod >= NOTES_THRESHOLDS.beginnerFriendly.minPeriod &&
    windSpeedAvg <= NOTES_THRESHOLDS.beginnerFriendly.maxWindSpeed
  ) {
    notes.push({ text: "Beginner-friendly", type: "positive" });
  }

  // 4. Period / tide / crowd notes (configurable thresholds)
  const longPeriodThreshold = NOTES_THRESHOLDS.longPeriod?.minPeriod ?? 12;

  if (avgPeriod >= longPeriodThreshold) {
    notes.push({ text: "Long, organized rights", type: "positive" });
  }

  // Check if a low tide event falls within the window
  const windowHasLowTide = tideData.some(
    (t) => t.type === "low" && t.time >= group[0].time && t.time <= endTime
  );

  if (avgPeriod > longPeriodThreshold && windowHasLowTide) {
    notes.push({ text: "Hollower at low tide — harder for beginners", type: "warning" });
  }

  if (
    avgPeriod >= longPeriodThreshold ||
    (NOTES_THRESHOLDS.crowdLabels || []).includes(sizeLabel)
  ) {
    notes.push({ text: "Expect a crowd", type: "info" });
  }

  return {
    start: group[0].time,
    end: endTime,
    rating: best.rating,
    swellHeightMax: Math.round(maxHeight * 100) / 100,
    swellPeriodAvg: Math.round(avgPeriod * 10) / 10,
    swellDirAvg: Math.round(avgDir),
    sizeLabel,
    energyAvg: Math.round(avgEnergy),
    powerAvg: roundedPower, // kW/m, 1 decimal
    tideHeightAtPeak: Math.round(best.tideHeight * 100) / 100,
    tideLabel,
    windSpeedAvg: Math.round(windSpeedAvg),
    windSpeedStart: Math.round(windSpeedStart),
    windSpeedEnd: Math.round(windSpeedEnd),
    windDirAvg: Math.round(windDirAvg),
    notes,
  };
}
