# Swell Analysis — Northeast Brazil

Real-time surf forecast and 47-year climate analysis for Northeast Brazil's coastline, focused on Praia de Iracema (Fortaleza, Ceará).

![React](https://img.shields.io/badge/React-19-61DAFB?logo=react)
![Vite](https://img.shields.io/badge/Vite-6-646CFF?logo=vite)
![Tailwind](https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss)
![Python](https://img.shields.io/badge/Python-3.12+-3776AB?logo=python)
![Pydantic](https://img.shields.io/badge/Pydantic-2-E92063)

**[Live Demo](https://swell-analise-nordeste.vercel.app/)**

<!-- TODO: Replace with an actual screenshot of your dashboard -->
<!-- ![Dashboard screenshot](docs/screenshot.png) -->

---

## Features

- **7-day surf forecast** — fetches live swell data from the Open-Meteo Marine API and classifies conditions (flat, fair, good, great, epic) using energy-based thresholds
- **Wave transformation physics** — applies shoaling, refraction (Snell's law), and depth-limited breaking (McCowan's criterion) along a real GEBCO bathymetry transect
- **Tide integration** — overlays Brazilian Navy (Marinha do Brasil) tide predictions with phase detection (draining, low, filling, high)
- **47-year climate analysis** — processes ERA5 reanalysis data (1979–2025) to calculate swell event probabilities per week, with Wilson Score 95% confidence intervals
- **6-year season analysis** — full Oct–May season pipeline (2021–2026) with monthly climatology, year×month heatmap, direction seasonality (NE→N transition), and event anatomy (build-up vs decay phases)
- **ERA5 × WW3 cross-validation** — compares ERA5 reanalysis against NOAA WaveWatch III hindcast (2018–2025) using Spearman correlation and bias metrics
- **Interactive charts** — 3-panel stacked chart (swell, tide, wind) with hover-linked forecast table, technical details toggle (offshore height, energy, power), and cosine-interpolated tide curve
- **Observation log & calibration** — log real surf sessions in `observations.json`, snapshot model predictions with `npm run snapshot`, and compare predicted vs observed with `npm run calibrate` (weighted confusion matrix)
- **Dual implementation** — the same forecast pipeline runs in both JavaScript (browser) and Python (CLI), sharing identical physics and rules
- **Python CLI** — terminal-based forecast with Rich-formatted tables (`python cli.py check`)

---

## Tech Stack

### Frontend
| Technology | Purpose |
|---|---|
| **React 19** | UI components and state management |
| **Vite 6** | Build tool and dev server |
| **Tailwind CSS 4** | Utility-first styling |
| **Recharts** | Line charts, bar charts, dual-axis charts, error bars |
| **PapaParse** | CSV parsing in the browser for historical datasets |

### Backend / Data Pipeline
| Technology | Purpose |
|---|---|
| **Python 3.12+** | Data processing and CLI |
| **Pydantic 2** | Data validation with type-safe models |
| **NumPy** | Numerical computation (wave physics, circular statistics) |
| **Pandas** | Historical data processing and aggregation |
| **Xarray + NetCDF4** | ERA5 climate reanalysis data handling |
| **SciPy** | Scientific computing |
| **Typer + Rich** | CLI framework with styled terminal output |

### External APIs & Data Sources
| Source | Data |
|---|---|
| **Open-Meteo Marine API** | Real-time 7-day wave forecast (height, period, direction) |
| **ERA5 / Copernicus CDS** | 47-year historical reanalysis (1979–2025) |
| **NOAA WW3 (ERDDAP)** | WaveWatch III hindcast for cross-validation (2018–2025) |
| **Marinha do Brasil** | Tide predictions for Porto de Mucuripe |
| **GEBCO** | Seafloor bathymetry for the offshore-to-shore transect |

---

## Architecture

```
Open-Meteo API ──► fetch_swell ──► wave_transform ──► rules ──► surf_check ──► UI
                                        │                          │
                 bathymetry.json ───────┘    tide_mucuripe.json ──┘

ERA5 (47 years) ──► March pipeline ──► CSV exports ──┐
                                                      ├──► React (PapaParse) ──► Recharts
ERA5 (6 seasons) ──► Season pipeline ──► CSV exports ─┘

NOAA WW3 ──► Cross-validation ──► Comparison report
```

The forecast engine runs a physics-based pipeline:
1. **Fetch** — hourly swell data (height, period, direction) from the API
2. **Transform** — solve the dispersion relation (Newton-Raphson), apply shoaling and refraction along the bathymetry transect
3. **Classify** — calculate wave energy (E = ρgH²/16), apply tide modifiers, rate each hour
4. **Group** — merge consecutive surfable hours into windows with an overall rating

---

## How to Run

### Prerequisites
- Node.js 18+
- Python 3.12+

### Frontend (React dashboard)

```bash
# Install dependencies
npm install

# Start dev server
npm run dev

# Production build
npm run build
```

### Observation log & calibration

```bash
# Capture what the model predicted for a past session (up to ~7 days)
npm run snapshot -- 2026-12-11 10:00 12:00

# Compare model predictions with real observations
npm run calibrate
```

### Python CLI (forecast in the terminal)

```bash
# Install dependencies
pip install -r doc_swell/requirements.txt

# 7-day surf forecast
python forecast/cli.py check

# Raw swell data table
python forecast/cli.py swell

# Tide table for the week
python forecast/cli.py tides
```

### Season analysis pipeline (Front 3)

```bash
# Run the full pipeline (steps 1–6)
python doc_swell/scripts/season/cli.py run

# Run from a specific step
python doc_swell/scripts/season/cli.py run --from-step 3

# Individual steps
python doc_swell/scripts/season/cli.py consolidate   # step 1: merge NetCDF → CSV
python doc_swell/scripts/season/cli.py detect         # step 2: detect swell events
python doc_swell/scripts/season/cli.py climatology    # step 3: monthly stats
python doc_swell/scripts/season/cli.py compare        # step 4: season comparison

# Show current config
python doc_swell/scripts/season/cli.py info
```

---

## Project Structure

```
src/
  components/       # 15 React components (forecast, charts, tables, heatmaps)
  forecast/         # JS forecast engine (config, rules, surfCheck, waveTransform, tides)
  hooks/            # useCearaData, useForecastData, useHistoricalData
  App.jsx           # Main layout (3 fronts: forecast, March analysis, season analysis)

forecast/           # Python forecast engine (mirrors the JS version)
  cli.py            # Typer CLI with 3 commands
  models.py         # Pydantic validated data classes
  config.py         # Spot definition and energy thresholds
  surf_check.py     # Main orchestration
  rules.py          # Surfability rules (pure functions)
  wave_transform.py # Shoaling + refraction physics
  fetch_swell.py    # Open-Meteo API client
  tide_mucuripe.py  # Tide interpolation and phase detection

doc_swell/scripts/          # March pipeline (Front 2): ERA5 consolidation, event detection, WW3 cross-validation
doc_swell/scripts/season/   # Season pipeline (Front 3): 6-step ETL (consolidate → detect → climatology → compare → direction → anatomy)

scripts/
  snapshot.mjs        # CLI: capture model predictions for a past session
  calibrate.mjs       # CLI: compare predictions vs observations

public/data/
  observations.json   # Session observation log (hand-edited, used by calibrate)
  ceara/              # March analysis CSVs (climatologia, eventos, resumo_anual)
  historical/         # Season analysis CSVs (monthly_climatology, monthly_summary, eventos_season, etc.)
  bathymetry_iracema.json
```

---

## Tests

```bash
# Run all tests (Vitest)
npm test
```

- **20 unit tests** — covering wave energy, wave power, surfability gate, rating logic, and local size labels (`src/forecast/rules.test.js`)
- **Pydantic models** — runtime type checking on all Python pipeline inputs/outputs
- **ERA5 × WW3 cross-validation** — independent dataset comparison (Spearman correlation, bias, RMSE)
- **Wilson Score confidence intervals** — statistical uncertainty bounds on all probability estimates
- **Observation log + calibration** — `npm run calibrate` compares model predictions with real session observations

---

## What I Learned

- **Physical oceanography** — dispersion relation, shoaling/refraction coefficients, wave energy flux conservation, McCowan's breaking criterion
- **Climate data engineering** — working with ERA5 reanalysis via CDS API, NetCDF format, Xarray for multidimensional arrays
- **Statistical methods** — Wilson Score confidence intervals, circular statistics for directional data, Spearman correlation for trend analysis, pseudo-replication awareness
- **React patterns** — custom hooks with module-level caching, hook composition, controlled components, lifting state for cross-component interaction, stacked chart panels with Recharts
- **Data validation** — Pydantic models with field/model validators (Python equivalent of Zod)
- **Dual-language architecture** — maintaining the same physics engine in both JavaScript and Python, understanding the tradeoffs
- **API integration** — working with Open-Meteo (free, CORS-enabled), understanding rate limits, caching strategies
- **Multi-step ETL pipelines** — designing a 6-step season pipeline with CLI orchestration, idempotent steps, and incremental downloads
- **Cross-validation methodology** — comparing two independent datasets (ERA5 vs WW3) to quantify reanalysis reliability
- **Direction transition analysis** — tracking NE→N swell shift across the season using circular statistics on hourly data
- **Model calibration** — observation logging, weighted confusion matrices, and iterative threshold tuning with real session data

---

## License

This project is for personal and educational use.
