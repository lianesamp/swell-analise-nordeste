"""
04_comparar_temporadas.py — Compare seasons side by side.

Reads the detected events (from step 02) and monthly summary (from step 03)
to build a per-season comparison table.  Answers the question:
"Which season was the best for surfing?"

What it computes for each season (using the "surfable" scenario):
  - Total surfable events
  - Total swell hours
  - Mean and max event duration
  - Max swell height recorded
  - Peak month (which month had the most events)
  - Direction balance (% N vs % NE hours)
  - A composite "season score" for ranking

Season score — a composite ranking metric:
  For each of 3 metrics (total events, total hours, mean max height),
  we compute the z-score: how many standard deviations above or below
  the mean that season sits.  The final score is the average of the
  3 z-scores.  Positive = above-average season, negative = below.

  Why z-scores instead of arbitrary weights?
    - Each metric is on a different scale (count vs hours vs meters).
    - Z-scores normalize them to the same unitless scale.
    - Averaging treats them as equally important (simple, defensible).

  Caveat: with only 6 seasons, one outlier (like March 2023's 231h event)
  can dominate the standard deviation.  Take rankings with a grain of salt.

Output: data/climatology/season_comparison.csv
"""

import os

import numpy as np
import pandas as pd

import config as cfg


# ---------------------------------------------------------------------------
# Season boundaries
#
# A "season" runs from October of year N to May of year N+1.
# We label it by the starting year: "2023 season" = Oct 2023 – May 2024.
#
# But our data uses calendar year per row, so we need to map:
#   Oct 2023 (year=2023, month=10) -> season 2023
#   Jan 2024 (year=2024, month=1)  -> season 2023
# ---------------------------------------------------------------------------

def assign_season(year: int, month: int) -> int:
    """
    Map a (year, month) pair to a season label.

    Season = Oct(N) through May(N+1), labeled by N.
    So Jan-May belong to the PREVIOUS year's season.

    Examples:
      (2023, 10) -> 2023   (Oct starts the 2023 season)
      (2024,  1) -> 2023   (Jan belongs to the 2023 season)
      (2024, 10) -> 2024   (Oct starts the 2024 season)
    """
    if month >= 10:
        return year
    else:
        return year - 1


def build_season_comparison(events_df: pd.DataFrame) -> pd.DataFrame:
    """
    Build a comparison table with one row per season.

    Parameters
    ----------
    events_df : DataFrame of surfable events (from eventos_season.csv,
                filtered to scenario == "surfable").

    Returns
    -------
    DataFrame with season-level statistics and composite score.
    """
    # Assign each event to a season
    events_df = events_df.copy()
    events_df["season"] = events_df.apply(
        lambda r: assign_season(r["year"], r["month"]), axis=1
    )

    rows: list[dict] = []
    for season, group in events_df.groupby("season"):
        total_events = len(group)
        total_hours = int(group["duration_hours"].sum())
        mean_duration = round(group["duration_hours"].mean(), 1)
        median_duration = round(float(group["duration_hours"].median()), 1)
        max_duration = int(group["duration_hours"].max())
        max_height = round(float(group["max_height"].max()), 3)
        mean_max_height = round(float(group["max_height"].mean()), 3)

        # Peak month: which month had the most events?
        month_counts = group["month"].value_counts()
        peak_month_num = int(month_counts.index[0])
        peak_month_label = cfg.MONTH_LABELS.get(peak_month_num, str(peak_month_num))

        # Direction balance
        total_n = int(group["n_hours_N"].sum())
        total_ne = int(group["n_hours_NE"].sum())
        total_dir = total_n + total_ne
        pct_n = round(100 * total_n / total_dir, 1) if total_dir > 0 else 0.0
        pct_ne = round(100 * total_ne / total_dir, 1) if total_dir > 0 else 0.0

        # Active months: how many distinct months had at least 1 event
        active_months = int(group["month"].nunique())

        rows.append({
            "season": int(season),
            "season_label": f"{int(season)}/{int(season) + 1}",
            "total_events": total_events,
            "total_hours": total_hours,
            "mean_duration_h": mean_duration,
            "median_duration_h": median_duration,
            "max_duration_h": max_duration,
            "max_height_m": max_height,
            "mean_max_height_m": mean_max_height,
            "peak_month": peak_month_label,
            "active_months": active_months,
            "pct_N": pct_n,
            "pct_NE": pct_ne,
        })

    result = pd.DataFrame(rows).sort_values("season").reset_index(drop=True)

    # --- Composite season score (z-score based) ---
    #
    # Z-score = (value - mean) / std_dev
    #
    # A z-score of +1.0 means "one standard deviation above average".
    # We average z-scores across 3 metrics for a balanced ranking.
    score_cols = ["total_events", "total_hours", "mean_max_height_m"]

    for col in score_cols:
        mean = result[col].mean()
        std = result[col].std(ddof=1)  # ddof=1 = sample std (not population)
        if std > 0:
            result[f"z_{col}"] = round((result[col] - mean) / std, 3)
        else:
            result[f"z_{col}"] = 0.0

    z_cols = [f"z_{c}" for c in score_cols]
    result["season_score"] = round(result[z_cols].mean(axis=1), 3)
    result["rank"] = result["season_score"].rank(ascending=False, method="min").astype(int)

    # Drop intermediate z columns — keep the final score only
    result = result.drop(columns=z_cols)

    return result


def main() -> None:
    print("=" * 70)
    print("SEASON COMPARISON — Ceara Swell (Front 3)")
    print("=" * 70)
    print()

    events_path = cfg.SEASON_EVENTS_CSV
    if not os.path.exists(events_path):
        print(f"Events CSV not found: {events_path}")
        print("Run steps 1-2 first.")
        return

    # Load events, filter to "surfable" scenario
    all_events = pd.read_csv(events_path, parse_dates=["start_time", "end_time"])
    surfable = all_events[all_events["scenario"] == "surfable"].copy()

    if len(surfable) == 0:
        print("No surfable events found.")
        return

    print(f"Loaded {len(surfable)} surfable events")
    print()

    # Build comparison
    comparison = build_season_comparison(surfable)

    # Print results
    print("SEASON RANKING (best to worst):")
    print("-" * 70)
    ranked = comparison.sort_values("rank")
    for _, row in ranked.iterrows():
        score_bar = "+" * max(0, int((row["season_score"] + 2) * 5))
        print(
            f"  #{row['rank']}  {row['season_label']}  "
            f"score={row['season_score']:+.2f}  "
            f"{row['total_events']} events, "
            f"{row['total_hours']}h total, "
            f"max {row['max_height_m']:.2f}m, "
            f"peak: {row['peak_month']}, "
            f"N/NE: {row['pct_N']:.0f}%/{row['pct_NE']:.0f}%"
        )
    print()

    # Data coverage note
    print("DATA COVERAGE NOTE:")
    for _, row in comparison.iterrows():
        season = row["season"]
        label = row["season_label"]
        months_with_data = row["active_months"]
        print(f"  {label}: {months_with_data} active months out of 8")
    print()
    print("  Seasons 2020/2021 and 2021/2022 only have Jan-May data (no Oct-Dec).")
    print("  Their totals are naturally lower — compare with caution.")
    print()

    # Save
    os.makedirs(cfg.CLIMATOLOGY_DIR, exist_ok=True)
    output_path = os.path.join(cfg.CLIMATOLOGY_DIR, "season_comparison.csv")
    comparison.to_csv(output_path, index=False)
    print(f"Saved to: {output_path}")
    print(f"File size: {os.path.getsize(output_path) / 1024:.1f} KB")


if __name__ == "__main__":
    main()
