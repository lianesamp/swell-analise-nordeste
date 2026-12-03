# Front 3 — Season Analysis Expansion Plan

## Goal
Go from 3-4 incomplete seasons to 6 complete seasons (2021–2026),
then progressively build richer analyses on top of the expanded dataset.

---

## Phase 1 — Expand the dataset (foundation)

**What:** Include 2021 and 2022 data that's already downloaded but not processed.

1. Update `season/config.py` — set `SEASON_YEAR_START = 2021`
2. Re-run step 01 (consolidation) — merges all 6 .nc files into `era5_season.csv`
3. Re-run step 02 (event detection) — detects events across the full 6-year range
4. Re-run step 03 (monthly climatology) — recalculates probabilities with more data
5. Copy updated CSVs to `public/data/historical/` for the frontend
6. Verify: confidence intervals should narrow with ~50% more data

**Why first:** Every analysis downstream benefits from more data. With 3–4 seasons,
the Wilson CIs are painfully wide (e.g. 15%–85%). With 6, they tighten significantly.

---

## Phase 2 — Year-over-year comparison

**What:** Create a comparison of each season, answering: "Was 2023 a good year or bad?"

1. Write a new script `04_comparar_temporadas.py` that produces:
   - Per-season summary: total events, total swell hours, biggest event, peak month
   - A "season score" ranking (which season was best for surfing?)
   - Month-by-month comparison table (already partially exists in monthly_summary.csv)
2. Output: `season_comparison.csv` → new frontend component or enrich existing heatmap
3. Add new terms to LEARNING.md

---

## Phase 3 — Direction seasonality analysis

**What:** Quantify the NE → N shift that happens as the season progresses.

1. Add direction breakdown to the monthly analysis:
   - Monthly mean direction (circular mean)
   - % hours N vs NE vs other, per month
   - Transition month identification (when does N start dominating?)
2. Output: `direction_seasonality.csv`
3. Frontend: could be a stacked bar chart or polar/rose diagram

---

## Phase 4 — Event anatomy & patterns

**What:** Characterize the "shape" of a typical swell event.

1. Analyze event lifecycle:
   - How quickly does swell build? (hours from start to peak)
   - How long does the peak last?
   - Typical decay pattern
2. Time-of-day analysis: is there a preferred arrival time?
3. Event clustering: do events come in groups (active periods) or isolated?
4. Output: `event_anatomy.csv`

---

## Phase 5 — Trend detection (exploratory)

**What:** Look for any emerging patterns across 6 years.

1. Per-season metrics plotted over time:
   - Total swell hours per season
   - Mean event height per season
   - Number of "surfable" events per season
2. Spearman correlation for each metric (already in the toolbox)
3. Honest caveat: 6 years is too short for real climate trend detection.
   This is exploratory pattern recognition, not statistical proof.

---

## Order of work
Phase 1 → Phase 2 → Phase 3 → Phase 4 → Phase 5

Each phase ends with a summary, a suggested commit, and LEARNING.md updates.
We stop after each phase so you can review and decide if you want to continue.
