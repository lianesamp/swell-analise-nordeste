"""
Configuration for the Praia de Iracema surf forecast module.

This file defines the surf spot, data sources, and surfability rules.
Unlike doc_swell/scripts/config.py (which configures the historical
analysis), this config is specific to real-time forecasting for a
single beach.
"""

# ---------------------------------------------------------------------------
# Spot definition
# ---------------------------------------------------------------------------
SPOT_NAME = "Praia de Iracema"
SPOT_LAT = -3.7217       # Iracema beach coordinates
SPOT_LON = -38.5133

# Open-Meteo uses a 28km grid, so we query the nearest offshore point
# (same point used in the historical ERA5 analysis)
OFFSHORE_LAT = -3.5
OFFSHORE_LON = -38.5

# ---------------------------------------------------------------------------
# Surfability rules for Iracema
#
# Uses swell-only variables from Open-Meteo (swell_wave_height, not
# total wave_height) to avoid false positives from trade-wind chop
# (~1.4m ESE wind sea that doesn't reach north-facing Iracema).
#
# Primary metric: wave energy E = (1/16) × ρ × g × Hs²
# Thresholds calibrated to swell-only heights: ~200 J/m² minimum
# (≈0.56m swell).
#
# Direction: N through E — Iracema faces north but accepts ENE
# swell that wraps around the headland.
#
# Tide: high tide drowns the sandbars.  Best at mid-to-low.
# ---------------------------------------------------------------------------
SWELL_DIR_RANGES = [(330.0, 360.0), (0.0, 90.0)]   # FROM convention, N to E
SWELL_HEIGHT_MIN = 0.5    # meters — below this, it's flat (swell-only)
SWELL_PERIOD_MIN = 4.0    # seconds — very low bar; energy is what matters
TIDE_MAX_HEIGHT = 1.5     # meters above chart datum — above this, too deep for waves to break
TIDE_ROCKS_WARNING = 0.6  # below this, rocks are exposed — experienced surfers only

# Wave energy threshold (J/m²) — calibrated to swell-only heights
# 200 J/m² ≈ 0.56m swell height — minimum for waves to break at Iracema
ENERGY_SURFABLE = 200

# Physical constants for energy calculation
RHO_SEAWATER = 1025       # kg/m³
G = 9.81                  # m/s²

# Rating thresholds — swell-only energy
RATING_THRESHOLDS = {
    "great": {"energy_min": 500, "period_min": 6.0},
    "good":  {"energy_min": 300, "period_min": 4.5},
    "fair":  {"energy_min": 200, "period_min": 4.0},
}

# Wave transformation — breaking index (McCowan, 1894)
BREAKING_INDEX = 0.78

# ---------------------------------------------------------------------------
# Tide reference
# ---------------------------------------------------------------------------
TIDE_STATION = "Porto de Mucuripe"
TIDE_TIMEZONE = "America/Fortaleza"   # UTC-3, no daylight saving

# ---------------------------------------------------------------------------
# Open-Meteo Marine API
#
# Free, no API key required.  Returns 7-day hourly swell forecast.
# Docs: https://open-meteo.com/en/docs/marine-weather-api
# ---------------------------------------------------------------------------
OPEN_METEO_MARINE_URL = "https://marine-api.open-meteo.com/v1/marine"
FORECAST_DAYS = 7
