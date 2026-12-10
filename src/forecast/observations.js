/**
 * Observation log loader and validation.
 *
 * Fetches session observations from a static JSON file and validates
 * each entry against the expected schema. Invalid entries are skipped
 * with a console.warn — the app never crashes from bad observation data.
 *
 * The observation log is used by the calibration script (npm run calibrate)
 * to compare model predictions with what actually happened at the beach.
 * Over time, this data tunes SIZE_DESCRIPTORS, POWER_THRESHOLDS, and the
 * surfable energy gate.
 */

const VALID_SOURCES = ["in_water", "from_shore", "expert_read"];
const VALID_SIZES = ["Flat", "Small", "Fun", "Solid", "Big"];
const VALID_QUALITIES = ["flat", "poor", "fair", "good", "great"];
const VALID_WIND_TYPES = ["offshore", "cross", "onshore"];
const VALID_WIND_STRENGTHS = ["light", "moderate", "strong"];

/**
 * Validate a single observation entry.
 *
 * Returns null if valid, or an error string describing the first problem.
 *
 * @param {object} entry - Raw observation object from JSON
 * @returns {string|null} Error message or null if valid
 */
function validateObservation(entry) {
  const required = ["id", "date", "start", "end", "source", "observedSize", "observedQuality"];
  for (const field of required) {
    if (entry[field] == null || entry[field] === "") {
      return `Missing required field: ${field}`;
    }
  }

  if (!VALID_SOURCES.includes(entry.source)) {
    return `Invalid source: "${entry.source}" (expected: ${VALID_SOURCES.join(", ")})`;
  }
  if (!VALID_SIZES.includes(entry.observedSize)) {
    return `Invalid observedSize: "${entry.observedSize}" (expected: ${VALID_SIZES.join(", ")})`;
  }
  if (!VALID_QUALITIES.includes(entry.observedQuality)) {
    return `Invalid observedQuality: "${entry.observedQuality}" (expected: ${VALID_QUALITIES.join(", ")})`;
  }

  // Optional wind validation
  if (entry.observedWind) {
    if (entry.observedWind.type && !VALID_WIND_TYPES.includes(entry.observedWind.type)) {
      return `Invalid observedWind.type: "${entry.observedWind.type}"`;
    }
    if (entry.observedWind.strength && !VALID_WIND_STRENGTHS.includes(entry.observedWind.strength)) {
      return `Invalid observedWind.strength: "${entry.observedWind.strength}"`;
    }
  }

  return null;
}

/**
 * Load and validate observations from the static JSON file.
 *
 * Invalid entries are skipped with a warning, so the app never crashes
 * from a typo in the observation log. This is intentional — the log is
 * hand-edited and mistakes should be visible but not fatal.
 *
 * @returns {Promise<Array<object>>} Valid observation entries
 */
export async function loadObservations() {
  let response;
  try {
    response = await fetch("/data/observations.json");
  } catch {
    console.warn("Could not fetch observations.json (network error)");
    return [];
  }

  if (!response.ok) {
    console.warn(`Failed to load observations: HTTP ${response.status}`);
    return [];
  }

  const raw = await response.json();
  if (!Array.isArray(raw)) {
    console.warn("observations.json is not an array");
    return [];
  }

  const valid = [];
  for (const entry of raw) {
    const error = validateObservation(entry);
    if (error) {
      console.warn(`Skipping observation "${entry.id || "unknown"}": ${error}`);
      continue;
    }
    valid.push(entry);
  }

  return valid;
}

// Re-export enums for use by scripts
export { VALID_SOURCES, VALID_SIZES, VALID_QUALITIES, VALID_WIND_TYPES, VALID_WIND_STRENGTHS };
