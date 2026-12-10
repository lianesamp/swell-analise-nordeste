/**
 * Unit tests for surf rating logic.
 *
 * Tests the power-based rateConditions() function and best-session
 * selection against known cases from Dec 2026 at Praia de Iracema.
 *
 * Run: npm test
 */

import { describe, it, expect } from "vitest";
import { rateConditions, wavePower, waveEnergy, localSizeLabel } from "./rules.js";

// --- Helper: build a swell object ---
function swell(height, period, direction = 10) {
  return { height, period, direction };
}

// Wind classification objects matching classifyWind() output
const CROSS = { type: "cross", label: "cross" };
const OFFSHORE = { type: "offshore", label: "offshore" };
const ONSHORE = { type: "onshore", label: "onshore" };

// Standard good tide conditions (within 0–1.5m range)
const GOOD_TIDE = 0.9;
const GOOD_PHASE = "draining";

describe("wavePower", () => {
  it("returns P ≈ 0.49 × H² × T", () => {
    // Sat: 1.03m @ 10.7s → ~5.6 kW/m
    expect(wavePower(1.03, 10.7)).toBeCloseTo(5.56, 1);
    // Fri: 0.68m @ 7.7s → ~1.7 kW/m
    expect(wavePower(0.68, 7.7)).toBeCloseTo(1.74, 1);
    // Mon: 0.64m @ 4.6s → ~0.9 kW/m
    expect(wavePower(0.64, 4.6)).toBeCloseTo(0.92, 1);
  });
});

describe("rateConditions — power-based ratings", () => {
  it("Sat 1.03m @ 10.7s with cross wind → GREAT", () => {
    // P = 5.6 kW/m, well above GREAT threshold (3.5)
    // Period > 6s so no wind penalty even with cross
    const rating = rateConditions(swell(1.03, 10.7), GOOD_TIDE, GOOD_PHASE, CROSS);
    expect(rating).toBe("great");
  });

  it("Sun 0.89m @ 10.3s with cross wind → GREAT", () => {
    // P = 0.49 × 0.89² × 10.3 ≈ 4.0 kW/m, above GREAT threshold (3.5)
    const rating = rateConditions(swell(0.89, 10.3), GOOD_TIDE, GOOD_PHASE, CROSS);
    expect(rating).toBe("great");
  });

  it("Fri 0.68m @ 7.7s with cross wind → GOOD", () => {
    // P ≈ 1.7 kW/m, above GOOD (1.5), below GREAT (3.5)
    // Period > 6s so no wind penalty
    const rating = rateConditions(swell(0.68, 7.7), GOOD_TIDE, GOOD_PHASE, CROSS);
    expect(rating).toBe("good");
  });

  it("Mon 0.64m @ 4.6s with cross wind → FAIR (wind penalty applied)", () => {
    // P ≈ 0.9 kW/m → base FAIR (below GOOD 1.5)
    // Period 4.6s < 6s AND cross wind → penalty, but already FAIR so stays FAIR
    const rating = rateConditions(swell(0.64, 4.6), GOOD_TIDE, GOOD_PHASE, CROSS);
    expect(rating).toBe("fair");
  });

  it("draining tide does NOT upgrade rating anymore", () => {
    // Fri 0.68m @ 7.7s = GOOD. Draining used to bump to GREAT.
    // Now it should stay GOOD regardless of tide phase.
    const draining = rateConditions(swell(0.68, 7.7), GOOD_TIDE, "draining", CROSS);
    const filling = rateConditions(swell(0.68, 7.7), GOOD_TIDE, "filling", CROSS);
    expect(draining).toBe("good");
    expect(filling).toBe("good");
  });

  it("wind penalty drops GOOD to FAIR when period < 6s + cross", () => {
    // Synthetic case: 0.75m @ 5.5s → P ≈ 1.52 kW/m (just above GOOD 1.5)
    // Period < 6s + cross → penalty drops GOOD to FAIR
    const rating = rateConditions(swell(0.75, 5.5), GOOD_TIDE, GOOD_PHASE, CROSS);
    expect(rating).toBe("fair");
  });

  it("wind penalty drops GOOD to FAIR when period < 6s + onshore", () => {
    const rating = rateConditions(swell(0.75, 5.5), GOOD_TIDE, GOOD_PHASE, ONSHORE);
    expect(rating).toBe("fair");
  });

  it("no wind penalty when period >= 6s even with onshore", () => {
    // 0.68m @ 7.7s = GOOD, onshore wind but period > 6s → stays GOOD
    const rating = rateConditions(swell(0.68, 7.7), GOOD_TIDE, GOOD_PHASE, ONSHORE);
    expect(rating).toBe("good");
  });

  it("no wind penalty with offshore wind regardless of period", () => {
    // 0.64m @ 4.6s = FAIR, offshore wind → no penalty → stays FAIR
    const rating = rateConditions(swell(0.64, 4.6), GOOD_TIDE, GOOD_PHASE, OFFSHORE);
    expect(rating).toBe("fair");
  });

  it("flat when energy below threshold", () => {
    // 0.3m → E ≈ 57 J/m² (< 200) → flat
    const rating = rateConditions(swell(0.3, 8.0), GOOD_TIDE, GOOD_PHASE, null);
    expect(rating).toBe("flat");
  });

  it("poor when surfable criteria not met but energy is enough", () => {
    // 0.6m from wrong direction (200° = from SSW, outside N-E range)
    const rating = rateConditions(
      { height: 0.6, period: 8.0, direction: 200 },
      GOOD_TIDE, GOOD_PHASE, null
    );
    expect(rating).toBe("poor");
  });
});

describe("best session selection", () => {
  // Simulates the reduce logic from ForecastIracema.jsx
  function selectBest(windows) {
    const ratingOrder = { great: 3, good: 2, fair: 1 };
    return windows.reduce((a, b) => {
      const rA = ratingOrder[a.rating] || 0;
      const rB = ratingOrder[b.rating] || 0;
      if (rB !== rA) return rB > rA ? b : a;
      if (b.powerAvg !== a.powerAvg) return b.powerAvg > a.powerAvg ? b : a;
      const durA = a.end - a.start;
      const durB = b.end - b.start;
      return durB > durA ? b : a;
    });
  }

  it("picks highest rating first", () => {
    const windows = [
      { rating: "good", powerAvg: 1.7, start: 0, end: 6, day: "Fri" },
      { rating: "great", powerAvg: 5.6, start: 0, end: 6, day: "Sat" },
      { rating: "fair", powerAvg: 0.9, start: 0, end: 3, day: "Mon" },
    ];
    expect(selectBest(windows).day).toBe("Sat");
  });

  it("breaks rating tie by power", () => {
    const windows = [
      { rating: "great", powerAvg: 4.0, start: 0, end: 6, day: "Sun" },
      { rating: "great", powerAvg: 5.6, start: 0, end: 6, day: "Sat" },
    ];
    expect(selectBest(windows).day).toBe("Sat");
  });

  it("breaks power tie by duration", () => {
    const windows = [
      { rating: "great", powerAvg: 5.0, start: 0, end: 4, day: "Short" },
      { rating: "great", powerAvg: 5.0, start: 0, end: 8, day: "Long" },
    ];
    expect(selectBest(windows).day).toBe("Long");
  });
});

describe("localSizeLabel", () => {
  it("returns Flat for very small waves", () => {
    expect(localSizeLabel(0.3)).toBe("Flat");
    expect(localSizeLabel(0.4)).toBe("Flat");
  });

  it("returns Ankle–knee for small waves", () => {
    expect(localSizeLabel(0.5)).toBe("Ankle–knee");
    expect(localSizeLabel(0.6)).toBe("Ankle–knee");
  });

  it("returns Knee–waist for moderate waves", () => {
    expect(localSizeLabel(0.68)).toBe("Knee–waist");
    expect(localSizeLabel(0.8)).toBe("Knee–waist");
  });

  it("returns Waist–chest for good waves", () => {
    expect(localSizeLabel(0.9)).toBe("Waist–chest");
    expect(localSizeLabel(1.03)).toBe("Waist–chest");
  });

  it("returns Chest–head for strong waves", () => {
    expect(localSizeLabel(1.2)).toBe("Chest–head");
    expect(localSizeLabel(1.5)).toBe("Chest–head");
  });

  it("returns Overhead for very large waves", () => {
    expect(localSizeLabel(1.6)).toBe("Overhead");
    expect(localSizeLabel(2.0)).toBe("Overhead");
  });
});
