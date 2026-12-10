/**
 * Configuration for the Praia de Iracema surf forecast.
 *
 * Uses swell-only variables from Open-Meteo (swell_wave_height, not total
 * wave_height) to avoid false positives from trade-wind chop (~1.4m ESE
 * wind sea that doesn't reach north-facing Iracema).
 *
 * Energy thresholds are calibrated to swell-only heights: ~200 J/m2 minimum
 * (≈0.56m swell). The wave transformation module (waveTransform.js) converts
 * offshore swell to nearshore values using shoaling + refraction physics
 * along a GEBCO bathymetry transect.
 */

// --- Spot definition ---
export const SPOT_NAME = "Praia de Iracema";
export const SPOT_LAT = -3.7217;
export const SPOT_LON = -38.5133;

// Open-Meteo uses a 28km grid — we query the nearest offshore point
export const OFFSHORE_LAT = -3.5;
export const OFFSHORE_LON = -38.5;

// --- Surfability rules ---
// Direction: N through E (FROM convention, wraps around 0)
export const SWELL_DIR_RANGES = [
  [330.0, 360.0],
  [0.0, 90.0],
];

export const SWELL_HEIGHT_MIN = 0.5;   // meters — below this, flat (swell-only)
export const SWELL_PERIOD_MIN = 4.0;   // seconds — low bar; energy is what matters
export const TIDE_MAX_HEIGHT = 1.5;    // above this, too deep
export const TIDE_ROCKS_WARNING = 0.6; // below this, rocks exposed

// Wave energy threshold (J/m2) — calibrated to swell-only heights
// 200 J/m2 ≈ 0.56m swell height — minimum for waves to break at Iracema
export const ENERGY_SURFABLE = 200;

// Physical constants
export const RHO_SEAWATER = 1025; // kg/m3
export const G = 9.81;            // m/s2

// --- Rating thresholds (power-based) ---
// Wave power P ≈ 0.49 × H² × T (kW/m) accounts for both height AND period.
// Unlike energy density E = ρgH²/16 (which ignores period), power naturally
// separates organized long-period swell from choppy short-period waves.
//
// Examples at Iracema (nearshore):
//   1.03m @ 10.7s → P ≈ 5.4 kW/m (GREAT: clean, long-period swell)
//   0.68m @ 7.7s  → P ≈ 1.7 kW/m (GOOD: moderate swell)
//   0.64m @ 4.6s  → P ≈ 0.9 kW/m (FAIR: short-period, choppy)
//
// The isSurfable() gate still uses energy (200 J/m² ≈ 0.56m) as a cheap
// pre-filter. Power is for quality ratings only.
export const POWER_THRESHOLDS = {
  great: 3.5,  // kW/m — well-organized, powerful swell
  good:  1.5,  // kW/m — solid conditions
  // below good = FAIR (already past the energy gate)
};

// Wind/period penalty: if period < this AND wind is cross or onshore,
// drop the rating by one level. Short-period waves break poorly in
// unfavorable wind — a surfer feels the difference immediately.
export const WIND_PENALTY_PERIOD_THRESHOLD = 6.0; // seconds

// Minimum window duration (hours). Windows shorter than this are dropped
// from the forecast — a 1-hour window at dawn with weak swell is noise.
// Calibrated against Dec 15 (Tue): 05:00–06:00 at 0.6m @ 4.8s was flagged
// as FAIR but is not a real surf session for this spot.
export const MIN_WINDOW_HOURS = 2;

// --- Local size descriptors ---
// Spot-specific labels for Praia de Iracema, replacing generic body-scale
// (Ankle–knee, Waist–chest). Tuned so ~1.0m @ 10s reads "Fun" — the
// classic Iracema session. "Solid" and "Big" are set above current maxes
// so they don't fire until confirmed by the observation log.
// Ordered by maxHeight ascending; first match wins.
export const SIZE_DESCRIPTORS = [
  { maxHeight: 0.4, label: "Flat" },
  { maxHeight: 0.7, label: "Small" },
  { maxHeight: 1.3, label: "Fun" },
  { maxHeight: 1.8, label: "Solid" },
  { label: "Big" },
];

// --- Notes thresholds ---
// Controls contextual notes in the forecast table.
// Beginner tag is behind a flag (default OFF) until we have observation data.
// Solid/Big thresholds raised above this week's max (~5.6 kW/m) so they
// only fire for genuinely large conditions.
export const BEGINNER_TAG_ENABLED = false;

export const NOTES_THRESHOLDS = {
  beginnerFriendly: { maxPower: 2.0, minPeriod: 6.0, maxWindSpeed: 15 },
  solidSwell: { minPower: 7.0 },
  bigSwell: { minPower: 10.0 },
  longPeriod: { minPeriod: 12.0 },
  crowdLabels: ["Solid", "Big"],
};

// Legacy energy-based thresholds — kept for the old rateConditions path
// and for reference. Will be removed once power is fully validated.
export const RATING_THRESHOLDS = {
  great: { energyMin: 500, periodMin: 6.0 },
  good:  { energyMin: 300, periodMin: 4.5 },
  fair:  { energyMin: 200, periodMin: 4.0 },
};

// --- Wave transformation ---
// Breaking index: waves break when height > BREAKING_INDEX × depth
// 0.78 is the standard value from linear wave theory (McCowan, 1894)
export const BREAKING_INDEX = 0.78;

// --- Open-Meteo APIs ---
export const OPEN_METEO_MARINE_URL = "https://marine-api.open-meteo.com/v1/marine";
export const OPEN_METEO_WEATHER_URL = "https://api.open-meteo.com/v1/forecast";
export const FORECAST_DAYS = 7;

// --- Wind classification ---
// Iracema faces roughly north (beach normal ≈ 0°).
// Wind blowing FROM the same direction as the beach normal = offshore (terral).
// Wind blowing FROM the opposite direction = onshore (maral).
export const BEACH_NORMAL_DEG = 0;
// Angle tolerance: ±60° from offshore = still "offshore", ±60° from onshore = "onshore",
// everything else = "cross-shore"
export const WIND_ANGLE_TOLERANCE = 60;
// Speed thresholds in km/h
export const WIND_SPEED_LIGHT = 12;   // below = "light"
export const WIND_SPEED_MODERATE = 25; // below = "moderate", above = "strong"

// --- Daylight hours (Fortaleza, near the equator — sunrise/sunset barely changes) ---
export const DAYLIGHT_START_HOUR = 5;    // 05:00 — first light
export const DAYLIGHT_END_HOUR = 18.5;   // 18:30 — last usable light

// --- Tide reference ---
export const TIDE_STATION = "Porto de Mucuripe";
export const TIDE_TIMEZONE = "America/Fortaleza";
