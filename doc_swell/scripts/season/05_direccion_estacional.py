"""
05_direccion_estacional.py — Direction seasonality analysis.

Analyzes how swell direction changes across the season, answering:

  1. When does the NE → N transition happen?
  2. Are N swells bigger/longer than NE swells?
  3. What's the direction breakdown per month?

This script works on RAW HOURLY DATA (era5_season.csv), not on detected
events.  Why?  Events are pre-filtered by scenario thresholds (e.g.
period >= 9s), which removes the lower-energy NE swell that dominates
the early season.  Using raw data shows the full direction picture.

We still apply a minimal filter: direction must be N or NE AND period >= 7.5s
(the "any relevant" threshold).  This excludes noise from non-swell waves
while keeping all directional signals.

Circular mean direction:
  You can't just average angles.  avg(350°, 10°) = 180° — WRONG.
  Instead: convert to sine/cosine components, average those, convert back.
  Result: ~0° (north) — correct.  Already used in the forecast module.

Output: data/climatology/direction_seasonality.csv

Columns:
  - month, month_label
  - total_qualifying_hours, pct_N, pct_NE
  - circular_mean_dir  (degrees, full month average)
  - mean_height_N, mean_height_NE  (do N swells hit harder?)
  - mean_period_N, mean_period_NE  (are N swells longer-period?)
  - dominant_direction  (N or NE, whichever has more hours)
"""

import os

import numpy as np
import pandas as pd

import config as cfg


# ---------------------------------------------------------------------------
# Direction helpers (same as other scripts in this pipeline)
# ---------------------------------------------------------------------------

def direction_matches(direction: float, ranges: list[tuple[float, float]]) -> bool:
    """Check if a direction value falls within any of the specified ranges."""
    for low, high in ranges:
        if low <= direction <= high:
            return True
    return False


def classify_direction(direction: float) -> str:
    """Classify a direction into N, NE, or other."""
    for name in ["N", "NE"]:
        if direction_matches(direction, cfg.DIRECTIONS[name]):
            return name
    return "other"


def circular_mean(angles_deg: pd.Series) -> float:
    """
    Compute the circular (angular) mean of a series of directions in degrees.

    Standard arithmetic mean fails for angles because of the 0°/360° wraparound.
    Example: mean(350°, 10°) = 180° (wrong).  Circular mean = 0° (correct).

    Method:
      1. Convert degrees to radians
      2. Compute mean of sin(angles) and mean of cos(angles)
      3. Use atan2(mean_sin, mean_cos) to get the mean angle
      4. Convert back to degrees

    atan2 returns values in [-180°, 180°], so we add 360° to negative
    results to stay in the [0°, 360°) convention.
    """
    if len(angles_deg) == 0:
        return 0.0
    rads = np.deg2rad(angles_deg.values)
    mean_sin = np.mean(np.sin(rads))
    mean_cos = np.mean(np.cos(rads))
    mean_angle = np.rad2deg(np.arctan2(mean_sin, mean_cos))
    if mean_angle < 0:
        mean_angle += 360.0
    return round(float(mean_angle), 1)


# ---------------------------------------------------------------------------
# Monthly direction analysis
# ---------------------------------------------------------------------------

def analyze_month_direction(df: pd.DataFrame, month: int) -> dict:
    """
    Analyze direction breakdown for one month across all years.

    Filters to N/NE qualifying hours (period >= 7.5s, direction in N/NE range),
    then computes direction statistics.
    """
    month_df = df[df["month"] == month].copy()
    if len(month_df) == 0:
        return {}

    # Filter to qualifying N/NE hours (loosest threshold)
    n_ne_ranges = cfg.DIRECTIONS["N/NE"]
    any_relevant = next(s for s in cfg.SCENARIOS_ERA5 if s["name"] == "any_relevant")
    period_min = any_relevant["period_min"]

    qualifying = month_df[
        month_df["swell_direction"].apply(lambda d: direction_matches(d, n_ne_ranges))
        & (month_df["swell_period"] >= period_min)
    ].copy()

    if len(qualifying) == 0:
        return {
            "month": month,
            "month_label": cfg.MONTH_LABELS.get(month, str(month)),
            "total_qualifying_hours": 0,
            "pct_N": 0.0,
            "pct_NE": 0.0,
            "circular_mean_dir": 0.0,
            "mean_height_N": 0.0,
            "mean_height_NE": 0.0,
            "mean_period_N": 0.0,
            "mean_period_NE": 0.0,
            "dominant_direction": "-",
            "years_with_data": 0,
        }

    # Classify each hour
    qualifying["dir_class"] = qualifying["swell_direction"].apply(classify_direction)

    n_hours = qualifying[qualifying["dir_class"] == "N"]
    ne_hours = qualifying[qualifying["dir_class"] == "NE"]
    total = len(qualifying)

    pct_n = round(100 * len(n_hours) / total, 1) if total > 0 else 0.0
    pct_ne = round(100 * len(ne_hours) / total, 1) if total > 0 else 0.0

    # Circular mean of all qualifying hours
    circ_mean = circular_mean(qualifying["swell_direction"])

    # Height and period by direction
    mean_h_n = round(float(n_hours["swell_height"].mean()), 3) if len(n_hours) > 0 else 0.0
    mean_h_ne = round(float(ne_hours["swell_height"].mean()), 3) if len(ne_hours) > 0 else 0.0
    mean_p_n = round(float(n_hours["swell_period"].mean()), 2) if len(n_hours) > 0 else 0.0
    mean_p_ne = round(float(ne_hours["swell_period"].mean()), 2) if len(ne_hours) > 0 else 0.0

    dominant = "N" if len(n_hours) > len(ne_hours) else "NE"

    return {
        "month": month,
        "month_label": cfg.MONTH_LABELS.get(month, str(month)),
        "total_qualifying_hours": total,
        "pct_N": pct_n,
        "pct_NE": pct_ne,
        "circular_mean_dir": circ_mean,
        "mean_height_N": mean_h_n,
        "mean_height_NE": mean_h_ne,
        "mean_period_N": mean_p_n,
        "mean_period_NE": mean_p_ne,
        "dominant_direction": dominant,
        "years_with_data": int(qualifying["year"].nunique()),
    }


def find_transition_month(results: list[dict]) -> str:
    """
    Identify the month where N starts dominating over NE.

    Scans from Oct to May looking for the first month where pct_N > pct_NE.
    Returns the month label, or "none" if NE dominates all season.
    """
    for row in results:
        if row["total_qualifying_hours"] > 0 and row["pct_N"] > row["pct_NE"]:
            return row["month_label"]
    return "none"


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> None:
    print("=" * 70)
    print("DIRECTION SEASONALITY — Ceara Swell (Front 3)")
    print("=" * 70)
    print()

    if not os.path.exists(cfg.SEASON_CSV):
        print(f"Season CSV not found: {cfg.SEASON_CSV}")
        print("Run step 01 first.")
        return

    df = pd.read_csv(cfg.SEASON_CSV, parse_dates=["time"])
    print(f"Loaded {len(df)} rows")
    print(f"Years: {df['year'].min()}-{df['year'].max()}")
    print()

    # Analyze each month
    results: list[dict] = []
    print("MONTHLY DIRECTION BREAKDOWN (N/NE qualifying hours, period >= 7.5s):")
    print("-" * 70)
    print(f"  {'Month':>5}  {'Hours':>6}  {'%N':>5}  {'%NE':>5}  "
          f"{'MeanDir':>7}  {'Hs_N':>5}  {'Hs_NE':>6}  {'Tp_N':>5}  {'Tp_NE':>6}  {'Dom':>3}")
    print("-" * 70)

    for month in cfg.SEASON_MONTHS:
        row = analyze_month_direction(df, month)
        if row:
            results.append(row)
            if row["total_qualifying_hours"] > 0:
                print(
                    f"  {row['month_label']:>5}  "
                    f"{row['total_qualifying_hours']:>6}  "
                    f"{row['pct_N']:>5.1f}  "
                    f"{row['pct_NE']:>5.1f}  "
                    f"{row['circular_mean_dir']:>7.1f}°  "
                    f"{row['mean_height_N']:>5.3f}  "
                    f"{row['mean_height_NE']:>6.3f}  "
                    f"{row['mean_period_N']:>5.2f}  "
                    f"{row['mean_period_NE']:>6.2f}  "
                    f"{row['dominant_direction']:>3}"
                )
            else:
                print(f"  {row['month_label']:>5}  {'no qualifying hours':>50}")

    print()

    # --- Surfable event direction (second perspective) ---
    #
    # The raw-hour analysis above shows NE dominating all season because
    # NE swell is more *frequent* (many mild hours).  But surfable events
    # tell a different story: when swell is strong enough to surf,
    # N dominates from Jan through Apr.
    #
    # We add both perspectives to the output CSV so the frontend can
    # show the contrast.
    events_path = cfg.SEASON_EVENTS_CSV
    if os.path.exists(events_path):
        all_events = pd.read_csv(events_path)
        surfable = all_events[all_events["scenario"] == "surfable"]

        print()
        print("SURFABLE EVENTS — direction by hours (stronger swell only):")
        print("-" * 70)

        for i, row in enumerate(results):
            month = row["month"]
            me = surfable[surfable["month"] == month]
            if len(me) == 0:
                row["surfable_pct_N"] = 0.0
                row["surfable_pct_NE"] = 0.0
                continue
            n_hrs = int(me["n_hours_N"].sum())
            ne_hrs = int(me["n_hours_NE"].sum())
            total_dir = n_hrs + ne_hrs
            pct_n = round(100 * n_hrs / total_dir, 1) if total_dir > 0 else 0.0
            pct_ne = round(100 * ne_hrs / total_dir, 1) if total_dir > 0 else 0.0
            row["surfable_pct_N"] = pct_n
            row["surfable_pct_NE"] = pct_ne
            print(f"  {row['month_label']:>5}:  N={pct_n:>5.1f}%  NE={pct_ne:>5.1f}%  "
                  f"({len(me)} events, {total_dir}h)")
    else:
        for row in results:
            row["surfable_pct_N"] = 0.0
            row["surfable_pct_NE"] = 0.0

    print()

    # Transition identification (using surfable events, not raw hours)
    transition = "none"
    for row in results:
        if row.get("surfable_pct_N", 0) > row.get("surfable_pct_NE", 0):
            transition = row["month_label"]
            break
    print(f"NE -> N transition month (surfable events): {transition}")
    if transition != "none":
        print(f"  Starting in {transition}, North swell dominates surfable events.")
        print("  NE swell is more frequent overall, but N swell carries")
        print("  more energy (longer period, bigger waves) when it arrives.")
    print()

    # Key insight: height comparison
    all_n_heights = [r["mean_height_N"] for r in results if r["mean_height_N"] > 0]
    all_ne_heights = [r["mean_height_NE"] for r in results if r["mean_height_NE"] > 0]
    if all_n_heights and all_ne_heights:
        avg_n = sum(all_n_heights) / len(all_n_heights)
        avg_ne = sum(all_ne_heights) / len(all_ne_heights)
        diff_pct = 100 * (avg_n - avg_ne) / avg_ne
        print(f"HEIGHT COMPARISON:")
        print(f"  Mean N swell height:  {avg_n:.3f}m (across months with N swell)")
        print(f"  Mean NE swell height: {avg_ne:.3f}m (across months with NE swell)")
        print(f"  Difference: {diff_pct:+.1f}% ({'N bigger' if avg_n > avg_ne else 'NE bigger'})")
        print()

    # Save
    os.makedirs(cfg.CLIMATOLOGY_DIR, exist_ok=True)
    output_path = os.path.join(cfg.CLIMATOLOGY_DIR, "direction_seasonality.csv")
    pd.DataFrame(results).to_csv(output_path, index=False)
    print(f"Saved to: {output_path}")
    print(f"File size: {os.path.getsize(output_path) / 1024:.1f} KB")


if __name__ == "__main__":
    main()
