/**
 * Surf rules for Praia de Iracema.
 *
 * JS port of forecast/rules.py — the domain logic that decides
 * whether conditions are surfable and how good they are.
 *
 * All functions are pure (no side effects, no API calls).
 * They take data in, return a result — easy to test.
 */

import {
  SWELL_DIR_RANGES,
  SWELL_HEIGHT_MIN,
  SWELL_PERIOD_MIN,
  TIDE_MAX_HEIGHT,
  TIDE_ROCKS_WARNING,
  ENERGY_SURFABLE,
  RHO_SEAWATER,
  G,
  POWER_THRESHOLDS,
  WIND_PENALTY_PERIOD_THRESHOLD,
  SIZE_DESCRIPTORS,
} from "./config.js";

/**
 * Calculate wave energy density in J/m2.
 *
 * Formula: E = (1/16) * rho * g * Hs^2
 * Same metric SurfGuru displays on their energy chart.
 *
 * @param {number} height - Significant wave height in meters
 * @returns {number} Energy in J/m2
 */
export function waveEnergy(height) {
  return (1 / 16) * RHO_SEAWATER * G * height ** 2;
}

/**
 * Calculate wave power in kW/m.
 *
 * Formula: P ≈ 0.49 × Hs² × T
 *
 * This is the deep-water wave power approximation. Unlike energy density
 * (E = ρgH²/16), power includes the period — so it distinguishes between
 * a 0.6m @ 4s choppy wave (P ≈ 0.7 kW/m) and a 0.6m @ 10s clean swell
 * (P ≈ 1.8 kW/m). The 0.49 constant comes from (ρg²)/(64π) ≈ 0.49
 * when using Hs in meters and T in seconds.
 *
 * @param {number} height - Significant wave height in meters
 * @param {number} period - Wave period in seconds
 * @returns {number} Power in kW/m
 */
export function wavePower(height, period) {
  return 0.49 * height ** 2 * period;
}

/**
 * Check if swell direction is valid for Iracema.
 *
 * Iracema accepts N (330-360) through E (0-90).
 * The "FROM" convention means 0 = from North, 90 = from East.
 *
 * @param {number} direction - Swell direction in degrees (FROM convention)
 * @returns {boolean}
 */
export function isDirectionValid(direction) {
  return SWELL_DIR_RANGES.some(
    ([start, end]) => direction >= start && direction <= end
  );
}

/**
 * Determine if conditions are surfable at Iracema.
 *
 * Three conditions must all be true:
 * 1. Direction from N to E
 * 2. Wave energy >= 400 J/m2
 * 3. Tide between 0.0m and 1.5m (below 0.6m = rocks warning)
 *
 * @param {{ height: number, direction: number, period: number }} swell
 * @param {number} tideHeight - Meters above chart datum
 * @returns {boolean}
 */
export function isSurfable(swell, tideHeight) {
  if (!isDirectionValid(swell.direction)) return false;
  if (swell.height < SWELL_HEIGHT_MIN) return false;
  if (swell.period < SWELL_PERIOD_MIN) return false;
  if (waveEnergy(swell.height) < ENERGY_SURFABLE) return false;
  if (tideHeight > TIDE_MAX_HEIGHT) return false;
  return true;
}

/**
 * Rate surf quality from "flat" to "great".
 *
 * Uses wave power P ≈ 0.49 × H² × T (kW/m) as the primary metric,
 * which naturally accounts for both height and period. This separates
 * short-period chop from organized swell — something pure energy
 * (E = ρgH²/16, height-only) cannot do.
 *
 * Modifiers:
 * - Short period (< 6s) + cross/onshore wind drops the rating one step
 *
 * Note: draining tide used to upgrade ratings one step, but was removed
 * because the tide already gates window detection (0–1.5m). Nearly every
 * window fell in a draining phase, so the bonus inflated all ratings by
 * one level and made GOOD ≈ GREAT indistinguishable.
 *
 * @param {{ height: number, direction: number, period: number }} swell
 * @param {number} tideHeight
 * @param {string} tidePhase - "draining" | "low" | "filling" | "high" | "unknown"
 * @param {{ type: "offshore"|"onshore"|"cross" }|null} [windClass] - Wind classification
 * @returns {"flat" | "poor" | "fair" | "good" | "great"}
 */
export function rateConditions(swell, tideHeight, tidePhase, windClass = null) {
  if (!isSurfable(swell, tideHeight)) {
    return waveEnergy(swell.height) < ENERGY_SURFABLE ? "flat" : "poor";
  }

  const power = wavePower(swell.height, swell.period);
  const downgrade = { great: "good", good: "fair" };

  // Determine base rating from power thresholds
  let rating = "fair"; // default: passed isSurfable but below GOOD
  if (power >= POWER_THRESHOLDS.great) {
    rating = "great";
  } else if (power >= POWER_THRESHOLDS.good) {
    rating = "good";
  }

  // Modifier: short period + unfavorable wind downgrades one step
  if (
    windClass &&
    swell.period < WIND_PENALTY_PERIOD_THRESHOLD &&
    (windClass.type === "cross" || windClass.type === "onshore")
  ) {
    rating = downgrade[rating] || rating;
  }

  return rating;
}

/**
 * Map nearshore wave height to a surfer-readable size descriptor.
 *
 * Uses the SIZE_DESCRIPTORS config (ordered by maxHeight). Returns the
 * label of the first descriptor whose maxHeight exceeds the given height,
 * or the last descriptor (no maxHeight = catch-all) for very large waves.
 *
 * These are placeholder mappings — to be tuned with real session
 * observations. The model's Hs is a statistical measure, not the
 * "face height" a surfer sees. Local calibration will refine this.
 *
 * @param {number} height - Nearshore significant wave height in meters
 * @returns {string} e.g. "Knee–waist", "Chest–head", "Overhead"
 */
export function localSizeLabel(height) {
  for (const desc of SIZE_DESCRIPTORS) {
    if (desc.maxHeight != null && height <= desc.maxHeight) {
      return desc.label;
    }
  }
  // Last descriptor has no maxHeight — catch-all for large waves
  return SIZE_DESCRIPTORS[SIZE_DESCRIPTORS.length - 1].label;
}

/**
 * Generate safety warnings based on tide conditions.
 *
 * @param {number} tideHeight
 * @param {string} tidePhase
 * @returns {string[]}
 */
export function getWarnings(tideHeight, tidePhase) {
  const warnings = [];
  if (tideHeight < TIDE_ROCKS_WARNING) {
    warnings.push("Rocks exposed! Careful with maneuvers");
  }
  return warnings;
}
