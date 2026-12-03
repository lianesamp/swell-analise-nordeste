"""
06_anatomia_eventos.py — Event anatomy: lifecycle, timing, and clustering.

Analyzes the internal structure and temporal patterns of swell events:

  1. LIFECYCLE — How does a typical event build up and decay?
     - Hours from start to peak height (build-up phase)
     - Hours from peak height to end (decay phase)
     - Asymmetry ratio: build-up / total duration
       Ratio < 0.5 = fast build, slow decay (typical for swell: arrives
       strong then fades gradually as the source storm moves away)

  2. TIME-OF-DAY — Is there a preferred hour when events start or peak?
     (Offshore ERA5 data shouldn't show a diurnal cycle, but local
     wind effects can modulate swell height near the coast.)

  3. CLUSTERING — Do events come in groups or isolated?
     - Gap (days) between consecutive events
     - "Active windows": periods with multiple events close together
     A cluster suggests a persistent weather pattern (e.g. a stalled
     storm track) rather than isolated events.

This script reads BOTH the raw hourly CSV (to trace event lifecycles)
and the detected events CSV (for start/end times and metadata).

Outputs:
  - data/climatology/event_anatomy.csv       — per-event lifecycle metrics
  - data/climatology/event_anatomy_summary.csv — aggregated stats
"""

import os

import numpy as np
import pandas as pd

import config as cfg


# ---------------------------------------------------------------------------
# Event lifecycle analysis
# ---------------------------------------------------------------------------

def analyze_event_lifecycle(
    raw_df: pd.DataFrame,
    start_time: pd.Timestamp,
    end_time: pd.Timestamp,
) -> dict:
    """
    Trace an event's lifecycle through the raw hourly data.

    Finds the peak hour (max height) within the event window and
    computes build-up and decay durations.

    Parameters
    ----------
    raw_df : Full hourly DataFrame (era5_season.csv), indexed or with 'time' column.
    start_time : Event start timestamp.
    end_time : Event end timestamp.

    Returns
    -------
    Dict with lifecycle metrics, or empty dict if the slice has no data.
    """
    # Slice raw data to event window
    mask = (raw_df["time"] >= start_time) & (raw_df["time"] <= end_time)
    event_hours = raw_df.loc[mask]

    if len(event_hours) == 0:
        return {}

    # Find the peak hour (highest swell height)
    peak_idx = event_hours["swell_height"].idxmax()
    peak_row = event_hours.loc[peak_idx]
    peak_time = peak_row["time"]
    peak_height = float(peak_row["swell_height"])
    peak_period = float(peak_row["swell_period"])

    # Build-up: start -> peak
    buildup_hours = int((peak_time - start_time).total_seconds() / 3600)

    # Decay: peak -> end
    decay_hours = int((end_time - peak_time).total_seconds() / 3600)

    # Total duration from raw slice
    total_hours = len(event_hours)

    # Asymmetry: fraction of event spent building up
    # < 0.5 = fast build, slow decay
    # > 0.5 = slow build, fast decay
    asymmetry = round(buildup_hours / max(total_hours, 1), 3)

    # Height at start and end of event
    start_height = float(event_hours.iloc[0]["swell_height"])
    end_height = float(event_hours.iloc[-1]["swell_height"])

    # Start hour of day
    start_hour = int(start_time.hour)
    peak_hour = int(peak_time.hour)

    return {
        "buildup_hours": buildup_hours,
        "decay_hours": decay_hours,
        "asymmetry": asymmetry,
        "peak_height": round(peak_height, 4),
        "peak_period": round(peak_period, 2),
        "start_height": round(start_height, 4),
        "end_height": round(end_height, 4),
        "start_hour": start_hour,
        "peak_hour": peak_hour,
    }


# ---------------------------------------------------------------------------
# Clustering analysis
# ---------------------------------------------------------------------------

def compute_inter_event_gaps(events_df: pd.DataFrame) -> pd.Series:
    """
    Compute the gap (in days) between consecutive surfable events.

    Sorted by start_time, the gap is the time from one event's end
    to the next event's start.

    Returns a Series of gap values in days (one fewer element than events).
    """
    sorted_events = events_df.sort_values("start_time").reset_index(drop=True)
    gaps: list[float] = []

    for i in range(1, len(sorted_events)):
        prev_end = sorted_events.loc[i - 1, "end_time"]
        curr_start = sorted_events.loc[i, "start_time"]
        gap_hours = (curr_start - prev_end).total_seconds() / 3600
        gaps.append(round(gap_hours / 24, 2))  # convert to days

    return pd.Series(gaps, name="gap_days")


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> None:
    print("=" * 70)
    print("EVENT ANATOMY -- Ceara Swell (Front 3)")
    print("=" * 70)
    print()

    # Load raw hourly data
    if not os.path.exists(cfg.SEASON_CSV):
        print(f"Season CSV not found: {cfg.SEASON_CSV}")
        print("Run step 01 first.")
        return

    raw_df = pd.read_csv(cfg.SEASON_CSV, parse_dates=["time"])
    raw_df = raw_df.sort_values("time").reset_index(drop=True)

    # Load detected events
    events_path = cfg.SEASON_EVENTS_CSV
    if not os.path.exists(events_path):
        print(f"Events CSV not found: {events_path}")
        print("Run step 02 first.")
        return

    all_events = pd.read_csv(events_path, parse_dates=["start_time", "end_time"])
    surfable = all_events[all_events["scenario"] == "surfable"].copy()
    surfable = surfable.sort_values("start_time").reset_index(drop=True)

    print(f"Loaded {len(raw_df)} hourly rows, {len(surfable)} surfable events")
    print()

    # --- 1. LIFECYCLE ANALYSIS ---
    print("1. EVENT LIFECYCLE")
    print("-" * 70)

    lifecycle_rows: list[dict] = []
    for _, event in surfable.iterrows():
        lc = analyze_event_lifecycle(raw_df, event["start_time"], event["end_time"])
        if lc:
            # Merge event metadata with lifecycle data
            row = {
                "start_time": event["start_time"],
                "end_time": event["end_time"],
                "year": int(event["year"]),
                "month": int(event["month"]),
                "duration_hours": int(event["duration_hours"]),
                "max_height": float(event["max_height"]),
                "dominant_direction": event["dominant_direction"],
            }
            row.update(lc)
            lifecycle_rows.append(row)

    anatomy_df = pd.DataFrame(lifecycle_rows)

    if len(anatomy_df) == 0:
        print("  No lifecycle data could be computed.")
        return

    # Lifecycle summary stats
    mean_buildup = anatomy_df["buildup_hours"].mean()
    mean_decay = anatomy_df["decay_hours"].mean()
    mean_asymmetry = anatomy_df["asymmetry"].mean()
    median_asymmetry = float(anatomy_df["asymmetry"].median())

    print(f"  Events analyzed: {len(anatomy_df)}")
    print(f"  Mean build-up:   {mean_buildup:.1f}h (start to peak)")
    print(f"  Mean decay:      {mean_decay:.1f}h (peak to end)")
    print(f"  Mean asymmetry:  {mean_asymmetry:.3f} (< 0.5 = fast build, slow decay)")
    print(f"  Median asymmetry: {median_asymmetry:.3f}")
    print()

    # Asymmetry by duration bucket
    anatomy_df["duration_bucket"] = pd.cut(
        anatomy_df["duration_hours"],
        bins=[0, 6, 12, 24, 48, 1000],
        labels=["1-6h", "7-12h", "13-24h", "25-48h", "49h+"],
    )
    print("  Asymmetry by event duration:")
    for bucket, group in anatomy_df.groupby("duration_bucket", observed=True):
        if len(group) > 0:
            print(f"    {bucket:>7}: {group['asymmetry'].mean():.3f} avg "
                  f"({len(group)} events)")
    print()

    # --- 2. TIME-OF-DAY ---
    print("2. TIME-OF-DAY PATTERNS")
    print("-" * 70)

    # Start hour distribution
    start_hours = anatomy_df["start_hour"].value_counts().sort_index()
    peak_hours = anatomy_df["peak_hour"].value_counts().sort_index()

    # Group into time blocks for readability
    blocks = {
        "Night (00-05)":   range(0, 6),
        "Morning (06-11)": range(6, 12),
        "Afternoon (12-17)": range(12, 18),
        "Evening (18-23)": range(18, 24),
    }

    print("  Event START hour distribution:")
    for label, hours in blocks.items():
        count = sum(start_hours.get(h, 0) for h in hours)
        pct = 100 * count / len(anatomy_df)
        bar = "#" * int(pct / 2)
        print(f"    {label:>20}: {count:>3} ({pct:>5.1f}%) {bar}")

    print()
    print("  Event PEAK hour distribution:")
    for label, hours in blocks.items():
        count = sum(peak_hours.get(h, 0) for h in hours)
        pct = 100 * count / len(anatomy_df)
        bar = "#" * int(pct / 2)
        print(f"    {label:>20}: {count:>3} ({pct:>5.1f}%) {bar}")
    print()

    # --- 3. CLUSTERING ---
    print("3. EVENT CLUSTERING")
    print("-" * 70)

    gaps = compute_inter_event_gaps(surfable)

    if len(gaps) > 0:
        print(f"  Inter-event gaps (days between consecutive surfable events):")
        print(f"    Mean:   {gaps.mean():.1f} days")
        print(f"    Median: {float(gaps.median()):.1f} days")
        print(f"    Min:    {gaps.min():.1f} days")
        print(f"    Max:    {gaps.max():.1f} days")
        print(f"    P25:    {float(gaps.quantile(0.25)):.1f} days")
        print(f"    P75:    {float(gaps.quantile(0.75)):.1f} days")
        print()

        # Cluster detection: gaps <= 2 days = "clustered" events
        cluster_threshold = 2.0  # days
        clustered = (gaps <= cluster_threshold).sum()
        isolated = (gaps > cluster_threshold).sum()
        pct_clustered = 100 * clustered / len(gaps)
        print(f"  Clustering (threshold: {cluster_threshold} days between events):")
        print(f"    Clustered (gap <= {cluster_threshold}d): {clustered} ({pct_clustered:.0f}%)")
        print(f"    Isolated  (gap >  {cluster_threshold}d): {isolated} ({100 - pct_clustered:.0f}%)")
        print()

        # Gap distribution by month
        sorted_events = surfable.sort_values("start_time").reset_index(drop=True)
        gap_months: list[int] = []
        for i in range(1, len(sorted_events)):
            gap_months.append(int(sorted_events.loc[i, "month"]))

        gap_df = pd.DataFrame({"gap_days": gaps.values, "month": gap_months})
        print("  Median gap by month:")
        for month in cfg.SEASON_MONTHS:
            month_gaps = gap_df[gap_df["month"] == month]["gap_days"]
            label = cfg.MONTH_LABELS.get(month, str(month))
            if len(month_gaps) > 0:
                print(f"    {label:>3}: {float(month_gaps.median()):>5.1f} days "
                      f"({len(month_gaps)} gaps)")
            else:
                print(f"    {label:>3}:   n/a")
    print()

    # Add gap to the anatomy dataframe (gap BEFORE each event)
    anatomy_df["gap_days_before"] = [float("nan")] + list(gaps.values)

    # --- Save ---
    os.makedirs(cfg.CLIMATOLOGY_DIR, exist_ok=True)

    # Per-event anatomy
    output_path = os.path.join(cfg.CLIMATOLOGY_DIR, "event_anatomy.csv")
    anatomy_df.to_csv(output_path, index=False)
    print(f"Per-event data saved to: {output_path}")

    # Summary table
    summary_rows: list[dict] = []
    for month in cfg.SEASON_MONTHS:
        month_events = anatomy_df[anatomy_df["month"] == month]
        label = cfg.MONTH_LABELS.get(month, str(month))
        if len(month_events) == 0:
            summary_rows.append({
                "month": month, "month_label": label,
                "n_events": 0, "mean_buildup_h": 0, "mean_decay_h": 0,
                "mean_asymmetry": 0, "mean_duration_h": 0,
                "pct_start_morning": 0, "pct_clustered": 0,
                "median_gap_days": 0,
            })
            continue

        month_gaps = gaps.values[
            (anatomy_df["month"] == month).values[1:]
        ] if len(month_events) > 1 else np.array([])

        morning_starts = month_events[
            month_events["start_hour"].between(6, 11)
        ]

        summary_rows.append({
            "month": month,
            "month_label": label,
            "n_events": len(month_events),
            "mean_buildup_h": round(month_events["buildup_hours"].mean(), 1),
            "mean_decay_h": round(month_events["decay_hours"].mean(), 1),
            "mean_asymmetry": round(month_events["asymmetry"].mean(), 3),
            "mean_duration_h": round(month_events["duration_hours"].mean(), 1),
            "pct_start_morning": round(
                100 * len(morning_starts) / len(month_events), 1
            ),
            "pct_clustered": round(
                100 * (month_gaps <= 2.0).sum() / max(len(month_gaps), 1), 1
            ) if len(month_gaps) > 0 else 0.0,
            "median_gap_days": round(
                float(np.median(month_gaps)), 1
            ) if len(month_gaps) > 0 else 0.0,
        })

    summary_df = pd.DataFrame(summary_rows)
    summary_path = os.path.join(cfg.CLIMATOLOGY_DIR, "event_anatomy_summary.csv")
    summary_df.to_csv(summary_path, index=False)
    print(f"Summary saved to: {summary_path}")


if __name__ == "__main__":
    main()
