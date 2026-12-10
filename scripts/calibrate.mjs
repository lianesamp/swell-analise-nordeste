#!/usr/bin/env node
/**
 * Calibration tool — compares model predictions to real observations.
 *
 * Usage: npm run calibrate
 *
 * Reads observations.json, compares predicted vs observed size/rating/gate,
 * and prints a report with suggestions. Weights observations by reliability:
 *   in_water (3) > from_shore (2) > expert_read (1)
 *
 * This script SUGGESTS new config values — it never changes config
 * automatically. You review and apply changes by hand.
 */

import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ─── Load observations ──────────────────────────────────────────

const obsPath = resolve(__dirname, "../public/data/observations.json");
let observations;
try {
  observations = JSON.parse(readFileSync(obsPath, "utf-8"));
} catch (err) {
  console.error("Could not read observations.json:", err.message);
  process.exit(1);
}

if (!observations.length) {
  console.log("No observations found. Add entries to public/data/observations.json first.");
  process.exit(0);
}

// ─── Source weights ─────────────────────────────────────────────

const SOURCE_WEIGHT = {
  in_water: 3,
  from_shore: 2,
  expert_read: 1,
};

// ─── Size Labels ────────────────────────────────────────────────

const SIZE_ORDER = ["Flat", "Small", "Fun", "Solid", "Big"];
const QUALITY_ORDER = ["flat", "poor", "fair", "good", "great"];

// ─── Report ─────────────────────────────────────────────────────

console.log("═══════════════════════════════════════════════════");
console.log("  CALIBRATION REPORT");
console.log(`  ${observations.length} observations loaded`);
console.log("═══════════════════════════════════════════════════\n");

// --- 1. Size: predicted vs observed ───────────────────────────

console.log("1. SIZE COMPARISON (predicted → observed)");
console.log("─────────────────────────────────────────");

const sizeEntries = observations.filter(
  (o) => o.model && o.model.predictedSize && o.observedSize
);

if (sizeEntries.length === 0) {
  console.log("   No observations have model snapshots with predictedSize.");
  console.log("   Run: npm run snapshot -- YYYY-MM-DD HH:MM HH:MM\n");
} else {
  // Confusion matrix
  const sizeMatrix = {};
  for (const label of SIZE_ORDER) {
    sizeMatrix[label] = {};
    for (const obs of SIZE_ORDER) sizeMatrix[label][obs] = 0;
  }

  let sizeMatch = 0;
  let sizeTotal = 0;

  for (const o of sizeEntries) {
    const pred = o.model.predictedSize;
    const obs = o.observedSize;
    const weight = SOURCE_WEIGHT[o.source] || 1;

    if (sizeMatrix[pred] && sizeMatrix[pred][obs] !== undefined) {
      sizeMatrix[pred][obs] += weight;
    }
    sizeTotal += weight;
    if (pred === obs) sizeMatch += weight;
  }

  // Print matrix header
  const colWidth = 8;
  const header = "Pred\\Obs".padEnd(10) + SIZE_ORDER.map((s) => s.padStart(colWidth)).join("");
  console.log(`\n   ${header}`);
  for (const pred of SIZE_ORDER) {
    const row = pred.padEnd(10) + SIZE_ORDER.map((obs) => {
      const val = sizeMatrix[pred][obs];
      return (val > 0 ? String(val) : "·").padStart(colWidth);
    }).join("");
    console.log(`   ${row}`);
  }

  const accuracy = sizeTotal > 0 ? ((sizeMatch / sizeTotal) * 100).toFixed(0) : "N/A";
  console.log(`\n   Weighted accuracy: ${accuracy}% (${sizeEntries.length} entries)`);

  if (sizeEntries.length < 10) {
    console.log("   ⚠ Low confidence — fewer than 10 observations.");
  }

  // Suggest cutoffs: group observations by observed size, show height ranges
  console.log("\n   Height ranges per observed size:");
  for (const label of SIZE_ORDER) {
    const matching = sizeEntries.filter((o) => o.observedSize === label && o.model.nearshoreH);
    if (matching.length === 0) continue;
    const heights = matching.map((o) => o.model.nearshoreH);
    const min = Math.min(...heights).toFixed(2);
    const max = Math.max(...heights).toFixed(2);
    console.log(`   ${label.padEnd(8)}: ${min}m – ${max}m (n=${matching.length})`);
  }
  console.log();
}

// --- 2. Rating: predicted vs observed quality ─────────────────

console.log("2. RATING COMPARISON (predicted → observed)");
console.log("────────────────────────────────────────────");

const ratingEntries = observations.filter(
  (o) => o.model && o.model.predictedRating && o.observedQuality
);

if (ratingEntries.length === 0) {
  console.log("   No observations have model snapshots with predictedRating.\n");
} else {
  let ratingMatch = 0;

  for (const o of ratingEntries) {
    const pred = o.model.predictedRating;
    const obs = o.observedQuality;
    const match = pred === obs ? "✓" : "✗";
    const weight = SOURCE_WEIGHT[o.source] || 1;

    if (pred === obs) ratingMatch += weight;

    if (pred !== obs) {
      const H = o.model.nearshoreH?.toFixed(2) ?? "?";
      const T = o.model.period?.toFixed(1) ?? "?";
      const P = o.model.powerKw?.toFixed(1) ?? "?";
      const wind = o.model.windType ?? "?";
      console.log(
        `   ${match} ${o.id}: predicted=${pred}, observed=${obs}` +
        ` (H=${H}m T=${T}s P=${P}kW/m wind=${wind})`
      );
    }
  }

  const totalWeight = ratingEntries.reduce((s, o) => s + (SOURCE_WEIGHT[o.source] || 1), 0);
  const acc = totalWeight > 0 ? ((ratingMatch / totalWeight) * 100).toFixed(0) : "N/A";
  console.log(`\n   Weighted accuracy: ${acc}% (${ratingEntries.length} entries)`);

  if (ratingEntries.length < 10) {
    console.log("   ⚠ Low confidence — fewer than 10 observations.");
  }
  console.log();
}

// --- 3. Gate: isSurfable() vs observed ────────────────────────

console.log("3. SURFABLE GATE COMPARISON");
console.log("───────────────────────────");

const gateEntries = observations.filter(
  (o) => o.model && o.model.surfable !== undefined && o.observedQuality
);

if (gateEntries.length === 0) {
  console.log("   No observations have model snapshots with surfable flag.\n");
} else {
  let gateDisagree = 0;

  for (const o of gateEntries) {
    const modelSurfable = o.model.surfable;
    const obsSurfable = o.observedQuality !== "flat";

    if (modelSurfable !== obsSurfable) {
      gateDisagree++;
      const label = modelSurfable
        ? "Model said SURFABLE, but observed FLAT"
        : "Model said FLAT, but observed SURFABLE";
      console.log(`   ✗ ${o.id}: ${label}`);
    }
  }

  if (gateDisagree === 0) {
    console.log("   All observations agree with isSurfable() gate.");
  }
  console.log(`   ${gateEntries.length - gateDisagree}/${gateEntries.length} agree\n`);
}

// --- 4. Beginner observations ─────────────────────────────────

console.log("4. BEGINNER OBSERVATIONS");
console.log("────────────────────────");

const beginnerEntries = observations.filter((o) => o.beginnerOk != null);

if (beginnerEntries.length === 0) {
  console.log("   No observations have beginnerOk data yet.");
  console.log("   Add beginnerOk: true/false to observations to build this dataset.\n");
} else {
  for (const o of beginnerEntries) {
    const ok = o.beginnerOk ? "YES" : "NO";
    const H = o.model?.nearshoreH?.toFixed(2) ?? "?";
    const T = o.model?.period?.toFixed(1) ?? "?";
    const P = o.model?.powerKw?.toFixed(1) ?? "?";
    const tide = o.model?.tide?.toFixed(2) ?? "?";
    const note = o.beginnerNotes ? ` — "${o.beginnerNotes}"` : "";
    console.log(
      `   ${ok.padEnd(4)} ${o.id}: H=${H}m T=${T}s P=${P}kW/m tide=${tide}m${note}`
    );
  }
  console.log(`\n   ${beginnerEntries.length} observations with beginner data.`);
  if (beginnerEntries.length < 10) {
    console.log("   ⚠ Need more data before setting beginner thresholds.");
  }
  console.log();
}

console.log("═══════════════════════════════════════════════════");
console.log("  Suggestions are only reliable with ≥10 weighted");
console.log("  observations per category. Keep logging sessions!");
console.log("═══════════════════════════════════════════════════");
