#!/usr/bin/env node
/**
 * Snapshot tool — captures model predictions for a past observation window.
 *
 * Usage: npm run snapshot -- 2026-12-11 10:00 12:00
 *
 * Fetches Open-Meteo marine + weather data for the given date/time range,
 * transforms offshore → nearshore using the bathymetry transect, and
 * outputs a JSON block you can paste into the "model" field of
 * observations.json.
 *
 * Open-Meteo supports `past_days` for recent historical data, so this
 * works for dates up to ~7 days in the past. For older dates, the API
 * returns empty data and you'll need to fill the model block manually.
 */

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// Pure functions from the forecast modules — these work in Node
// because they only depend on config.js (no browser APIs).
import { transformWave } from "../src/forecast/waveTransform.js";
import {
  isSurfable,
  rateConditions,
  wavePower,
  waveEnergy,
  localSizeLabel,
} from "../src/forecast/rules.js";
import { classifyWind } from "../src/forecast/surfCheck.js";
import { interpolateTideHeight, getTidePhase } from "../src/forecast/tides.js";
import {
  OFFSHORE_LAT,
  OFFSHORE_LON,
  SPOT_LAT,
  SPOT_LON,
  OPEN_METEO_MARINE_URL,
  OPEN_METEO_WEATHER_URL,
} from "../src/forecast/config.js";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ─── Parse CLI arguments ────────────────────────────────────────

const args = process.argv.slice(2);
if (args.length < 3) {
  console.error("Usage: npm run snapshot -- YYYY-MM-DD HH:MM HH:MM");
  console.error("Example: npm run snapshot -- 2026-12-11 10:00 12:00");
  process.exit(1);
}

const [dateStr, startTime, endTime] = args;
const startDate = new Date(`${dateStr}T${startTime}:00-03:00`); // America/Fortaleza = UTC-3
const endDate = new Date(`${dateStr}T${endTime}:00-03:00`);

if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
  console.error("Invalid date/time. Use YYYY-MM-DD HH:MM HH:MM format.");
  process.exit(1);
}

console.error(`Snapshot for ${dateStr} ${startTime}–${endTime} (Fortaleza time)`);

// ─── Load static data from disk (not browser fetch) ─────────────

const bathymetryPath = resolve(__dirname, "../public/data/bathymetry_iracema.json");
const bathymetryRaw = JSON.parse(readFileSync(bathymetryPath, "utf-8"));
const transect = bathymetryRaw.transect;

const tidePath = resolve(__dirname, "../public/data/tide_mucuripe_2026.json");
const tideRaw = JSON.parse(readFileSync(tidePath, "utf-8"));
const tideData = tideRaw.map((e) => ({
  time: new Date(e.time),
  height: e.height,
  type: e.type,
}));

// ─── Fetch swell data from Open-Meteo ──────────────────────────

// Calculate past_days: how many days ago was the target date?
const now = new Date();
const daysDiff = Math.ceil((now - startDate) / 86400000);
const pastDays = Math.max(0, daysDiff + 1); // +1 for safety margin

const swellParams = new URLSearchParams({
  latitude: OFFSHORE_LAT,
  longitude: OFFSHORE_LON,
  hourly: "swell_wave_height,swell_wave_period,swell_wave_direction",
  timezone: "America/Fortaleza",
  ...(pastDays > 0 ? { past_days: pastDays, forecast_days: 1 } : { forecast_days: 7 }),
});

const windParams = new URLSearchParams({
  latitude: SPOT_LAT,
  longitude: SPOT_LON,
  hourly: "wind_speed_10m,wind_direction_10m",
  timezone: "America/Fortaleza",
  ...(pastDays > 0 ? { past_days: pastDays, forecast_days: 1 } : { forecast_days: 7 }),
});

console.error(`Fetching swell data (past_days=${pastDays})...`);

const [swellRes, windRes] = await Promise.all([
  fetch(`${OPEN_METEO_MARINE_URL}?${swellParams}`),
  fetch(`${OPEN_METEO_WEATHER_URL}?${windParams}`),
]);

if (!swellRes.ok) {
  console.error(`Open-Meteo Marine API error: ${swellRes.status}`);
  process.exit(1);
}
if (!windRes.ok) {
  console.error(`Open-Meteo Weather API error: ${windRes.status}`);
  process.exit(1);
}

const swellData = await swellRes.json();
const windData = await windRes.json();

const swellHourly = swellData.hourly || {};
const windHourly = windData.hourly || {};

// ─── Find hours within the requested window ─────────────────────

const times = swellHourly.time || [];
const heights = swellHourly.swell_wave_height || [];
const periods = swellHourly.swell_wave_period || [];
const directions = swellHourly.swell_wave_direction || [];

const windTimes = windHourly.time || [];
const windSpeeds = windHourly.wind_speed_10m || [];
const windDirs = windHourly.wind_direction_10m || [];

// Build wind lookup by ISO hour
const windByHour = new Map();
for (let i = 0; i < windTimes.length; i++) {
  if (windSpeeds[i] != null && windDirs[i] != null) {
    windByHour.set(windTimes[i].slice(0, 13), { speed: windSpeeds[i], direction: windDirs[i] });
  }
}

// Collect hourly data within the window
const windowHours = [];
for (let i = 0; i < times.length; i++) {
  const t = new Date(times[i]);
  if (t >= startDate && t < endDate && heights[i] != null) {
    const wind = windByHour.get(times[i].slice(0, 13));
    windowHours.push({
      time: t,
      offshoreH: heights[i],
      offshoreDir: directions[i],
      period: periods[i],
      windSpeed: wind ? wind.speed : null,
      windDir: wind ? wind.direction : null,
    });
  }
}

if (windowHours.length === 0) {
  console.error("No swell data found for the requested window.");
  console.error("Open-Meteo may not have data this far back (usually ~7 days).");
  console.error("You can fill the model block manually instead.");
  process.exit(1);
}

console.error(`Found ${windowHours.length} hours of data in window.`);

// ─── Transform and compute ──────────────────────────────────────

// Use the hour with max offshore height as the representative point
const peakHour = windowHours.reduce((a, b) => (b.offshoreH > a.offshoreH ? b : a));

const { height: nearshoreH } = transformWave(
  peakHour.offshoreH,
  peakHour.period,
  peakHour.offshoreDir,
  transect
);

const tideH = interpolateTideHeight(peakHour.time, tideData);
const tidePhase = getTidePhase(peakHour.time, tideData);
const energy = waveEnergy(nearshoreH);
const power = wavePower(nearshoreH, peakHour.period);
const windClass = peakHour.windDir != null ? classifyWind(peakHour.windDir) : null;
const surfable = isSurfable(
  { height: nearshoreH, period: peakHour.period, direction: peakHour.offshoreDir },
  tideH
);
const rating = surfable
  ? rateConditions(
      { height: nearshoreH, period: peakHour.period, direction: peakHour.offshoreDir },
      tideH,
      tidePhase,
      windClass
    )
  : "flat";
const sizeLabel = localSizeLabel(nearshoreH);

// ─── Output ─────────────────────────────────────────────────────

const snapshot = {
  nearshoreH: Math.round(nearshoreH * 100) / 100,
  period: peakHour.period,
  offshoreH: peakHour.offshoreH,
  powerKw: Math.round(power * 10) / 10,
  energyJ: Math.round(energy),
  windKmh: peakHour.windSpeed != null ? Math.round(peakHour.windSpeed) : null,
  windType: windClass ? windClass.type : null,
  tide: Math.round(tideH * 100) / 100,
  predictedSize: sizeLabel,
  predictedRating: rating,
  surfable,
};

console.log(JSON.stringify(snapshot, null, 2));
console.error("\nPaste this into the \"model\" field of the observation entry.");
