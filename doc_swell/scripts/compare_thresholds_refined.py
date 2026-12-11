"""
Refined surfable-days comparison: Tm >= 8.0 / 8.25 / 8.5 s.

Requirements:
  1. A "surfable day" needs >= 2 CONSECUTIVE daylight hours meeting criteria.
     Daylight = hours 5..18 (05:00 to 18:00 inclusive, Fortaleza near equator).
  2. Two gate variants side by side:
     a) Offshore Hs >= 0.8 m  (ERA5 swell height, no transformation)
     b) Nearshore energy >= 200 J/m2  (after 1-D shoaling+refraction)
  3. Per month: median, P75, 2nd-highest, AND max across years.
  4. Directional window + wave-age filter applied to both.
  5. Tm thresholds: 8.0, 8.25, 8.5 s.
  6. Months: Oct-May (full swell season).
  7. Sanity check: count hours with Tm >= 8.25s AND Hs < 0.8m.
  8. March 2024 investigation: daily breakdown.

Wind data fetched from Open-Meteo archive API for U10.
"""

import os
import sys
import math
import json
import numpy as np
import pandas as pd
from urllib.request import urlopen
from urllib.error import URLError

os.environ["PYTHONIOENCODING"] = "utf-8"
if sys.stdout.encoding != "utf-8":
    sys.stdout.reconfigure(encoding="utf-8")

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------
DAYLIGHT_START = 5
DAYLIGHT_END   = 18
MIN_CONSEC     = 2

RHO = 1025
G   = 9.81
TP_TM_RATIO = 1.33

ENERGY_SURFABLE = 200  # J/m2
HEIGHT_MIN = 0.8       # m

DIR_OPEN_START   = 315.0
DIR_OPEN_END     = 60.0
DIR_PARTIAL_END  = 70.0

WAVE_AGE_MIN = 1.2

# Full swell season: Oct-Dec then Jan-May
MONTHS_SEASON = [10, 11, 12, 1, 2, 3, 4, 5]
MONTH_NAMES = {
    1: "Jan", 2: "Feb", 3: "Mar", 4: "Apr", 5: "May",
    10: "Oct", 11: "Nov", 12: "Dec",
}
YEARS = list(range(2020, 2027))

BATHY_PATH = os.path.join(
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    "public", "data", "bathymetry_iracema.json"
)


# ---------------------------------------------------------------------------
# Wave transformation (Python port of waveTransform.js)
# ---------------------------------------------------------------------------
def solve_dispersion(period: float, depth: float) -> float:
    omega = 2 * math.pi / period
    omega2 = omega ** 2
    k = omega2 / G
    for _ in range(20):
        tanh_kh = math.tanh(k * depth)
        f = omega2 - G * k * tanh_kh
        sech2 = 1 - tanh_kh ** 2
        f_prime = -G * (tanh_kh + k * depth * sech2)
        if abs(f_prime) < 1e-15:
            break
        k_next = k - f / f_prime
        if abs(k_next - k) < 1e-10:
            break
        k = k_next
    return max(k, 1e-10)


def group_velocity(period: float, depth: float) -> float:
    k = solve_dispersion(period, depth)
    omega = 2 * math.pi / period
    c = omega / k
    kh = k * depth
    sinh2kh = math.sinh(2 * kh)
    n = 0.5 * (1 + 2 * kh / sinh2kh) if sinh2kh > 1e-10 else 1.0
    return n * c


def phase_velocity(period: float, depth: float) -> float:
    k = solve_dispersion(period, depth)
    omega = 2 * math.pi / period
    return omega / k


def transform_wave(height: float, period: float, direction: float,
                   transect: list) -> dict:
    if len(transect) < 2:
        return {"height": height, "direction": direction}
    shore_normal = 0.0
    angle_rad = math.radians(direction - shore_normal)
    H = height
    prev_depth = transect[0]["depth"]
    for i in range(1, len(transect)):
        curr_depth = transect[i]["depth"]
        if curr_depth < 0.5 or H <= 0:
            break
        c_prev = phase_velocity(period, prev_depth)
        c_curr = phase_velocity(period, curr_depth)
        sin_prev = math.sin(angle_rad)
        sin_curr = sin_prev * (c_curr / c_prev)
        if abs(sin_curr) >= 1:
            break
        angle_curr_rad = math.asin(sin_curr)
        cos_prev = math.cos(angle_rad)
        cos_curr = math.cos(angle_curr_rad)
        Kr = math.sqrt(cos_prev / cos_curr) if cos_curr > 1e-10 and cos_prev > 1e-10 else 1.0
        cg_prev = group_velocity(period, prev_depth)
        cg_curr = group_velocity(period, curr_depth)
        Ks = math.sqrt(cg_prev / cg_curr) if cg_curr > 1e-10 else 1.0
        H = H * Ks * Kr
        max_H = 0.78 * curr_depth
        if H > max_H:
            H = max_H
        angle_rad = angle_curr_rad
        prev_depth = curr_depth
    nearshore_dir = (shore_normal + math.degrees(angle_rad)) % 360
    return {"height": max(H, 0), "direction": nearshore_dir}


def wave_energy(height: float) -> float:
    return RHO * G * height ** 2 / 16.0


def direction_factor(direction: float, tp: float) -> float:
    d = direction % 360
    if d >= DIR_OPEN_START or d <= DIR_OPEN_END:
        return 1.0
    if DIR_OPEN_END < d <= DIR_PARTIAL_END:
        if tp >= 12:
            return 0.8
        elif tp >= 9:
            return 0.5
        else:
            return 0.2
    return 0.0


# ---------------------------------------------------------------------------
# Wind data fetch — covers Oct-May for each year
# ---------------------------------------------------------------------------
def fetch_wind_data(year: int, months: list) -> pd.DataFrame:
    """Fetch hourly U10 wind speed from Open-Meteo archive for specified months."""
    frames = []

    # Group months into contiguous ranges for fewer API calls
    # Oct-Dec of year, Jan-May of year
    ranges = []
    oct_dec = [m for m in months if m >= 10]
    jan_may = [m for m in months if m <= 5]

    if oct_dec:
        ranges.append((f"{year}-{min(oct_dec):02d}-01",
                       f"{year}-{max(oct_dec):02d}-31"))
    if jan_may:
        ranges.append((f"{year}-{min(jan_may):02d}-01",
                       f"{year}-{max(jan_may):02d}-31"))

    for start, end in ranges:
        url = (
            f"https://archive-api.open-meteo.com/v1/archive"
            f"?latitude=-3.5&longitude=-38.5"
            f"&start_date={start}&end_date={end}"
            f"&hourly=wind_speed_10m"
            f"&timezone=America/Fortaleza"
        )
        try:
            with urlopen(url, timeout=30) as resp:
                data = json.loads(resp.read().decode())
            times = data["hourly"]["time"]
            speeds = data["hourly"]["wind_speed_10m"]
            df = pd.DataFrame({"time": pd.to_datetime(times), "wind_speed_ms": speeds})
            df["wind_speed_ms"] = df["wind_speed_ms"] / 3.6  # km/h -> m/s
            frames.append(df)
        except (URLError, KeyError) as e:
            print(f"  Warning: wind fetch failed for {start}..{end}: {e}")

    if frames:
        return pd.concat(frames, ignore_index=True)
    return pd.DataFrame(columns=["time", "wind_speed_ms"])


def _count_surfable_days(hourly_df: pd.DataFrame) -> int:
    """Count surfable days: >= 2 consecutive daylight hours (05-18)."""
    if len(hourly_df) == 0:
        return 0
    daylight = hourly_df[
        (hourly_df["hour"] >= DAYLIGHT_START) & (hourly_df["hour"] <= DAYLIGHT_END)
    ]
    if len(daylight) == 0:
        return 0
    surfable_days = 0
    for _, day_data in daylight.groupby(daylight["time"].dt.date):
        hours = sorted(day_data["hour"].unique())
        if len(hours) < MIN_CONSEC:
            continue
        consec = 1
        found = False
        for i in range(1, len(hours)):
            if hours[i] == hours[i - 1] + 1:
                consec += 1
                if consec >= MIN_CONSEC:
                    found = True
                    break
            else:
                consec = 1
        if found:
            surfable_days += 1
    return surfable_days


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def main():
    csv_path = os.path.join(
        os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
        "data", "processed", "era5_season.csv"
    )
    df = pd.read_csv(csv_path, parse_dates=["time"])
    print(f"Loaded {len(df)} rows from era5_season.csv")

    with open(BATHY_PATH, "r") as f:
        bathy = json.load(f)
    transect = bathy["transect"]
    print(f"Loaded bathymetry with {len(transect)} points")

    # Filter to season months (Oct-May)
    df = df[df["month"].isin(MONTHS_SEASON)].copy()
    print(f"Season rows (Oct-May): {len(df)}")

    # Estimated Tp
    df["tp_est"] = df["swell_period"] * TP_TM_RATIO

    # Direction factor
    df["dir_factor"] = df.apply(
        lambda r: direction_factor(r["swell_direction"], r["tp_est"]), axis=1
    )
    df = df[df["dir_factor"] > 0].copy()
    print(f"After direction filter: {len(df)} rows")

    # Fetch wind data for all years and months
    print("\nFetching wind data for wave age...")
    wind_frames = []
    for y in YEARS:
        sys.stdout.write(f"  {y}...")
        sys.stdout.flush()
        wdf = fetch_wind_data(y, MONTHS_SEASON)
        if len(wdf) > 0:
            wind_frames.append(wdf)
            print(f" {len(wdf)} hours")
        else:
            print(" FAILED")

    if wind_frames:
        wind_all = pd.concat(wind_frames, ignore_index=True)
        df = df.merge(wind_all, on="time", how="left")
        missing = df["wind_speed_ms"].isna().sum()
        print(f"Wind data merged. Missing wind: {missing} rows")
    else:
        print("WARNING: No wind data. Skipping wave age filter.")
        df["wind_speed_ms"] = np.nan

    # Wave age
    df["c_deep"] = 1.56 * df["tp_est"]
    df["wave_age"] = np.where(
        df["wind_speed_ms"] > 0.5,
        df["c_deep"] / df["wind_speed_ms"],
        99.0
    )
    n_before = len(df)
    df = df[df["wave_age"] >= WAVE_AGE_MIN].copy()
    print(f"Wave age filter: {n_before} -> {len(df)} rows "
          f"(removed {n_before - len(df)} wind-sea hours)")

    # Nearshore transformation
    print("\nComputing nearshore wave transformation...")
    nearshore_heights = []
    for _, row in df.iterrows():
        result = transform_wave(
            row["swell_height"], row["swell_period"],
            row["swell_direction"], transect
        )
        nearshore_heights.append(result["height"])
    df["nearshore_height"] = nearshore_heights
    df["nearshore_height_adj"] = df["nearshore_height"] * df["dir_factor"]
    df["nearshore_energy"] = df["nearshore_height_adj"].apply(wave_energy)

    print(f"Nearshore H range: {df['nearshore_height_adj'].min():.2f} - "
          f"{df['nearshore_height_adj'].max():.2f} m")
    print(f"Nearshore E range: {df['nearshore_energy'].min():.0f} - "
          f"{df['nearshore_energy'].max():.0f} J/m2")

    # =========================================================================
    # SANITY CHECK: hours with Tm >= 8.25s AND Hs < 0.8m
    # =========================================================================
    print("\n" + "=" * 100)
    print("SANITY CHECK: Tm >= 8.25s AND offshore Hs < 0.8m")
    print("=" * 100)

    low_hs = df[(df["swell_period"] >= 8.25) & (df["swell_height"] < 0.8)]
    total_pass_period = len(df[df["swell_period"] >= 8.25])
    print(f"Hours with Tm >= 8.25s: {total_pass_period}")
    print(f"Of those, Hs < 0.8m: {len(low_hs)} ({100*len(low_hs)/max(total_pass_period,1):.1f}%)")

    if len(low_hs) > 0:
        # Check their nearshore energy
        above_energy = low_hs[low_hs["nearshore_energy"] >= ENERGY_SURFABLE]
        print(f"Of those low-Hs hours, nearshore E >= 200 J/m2: {len(above_energy)}")
        print(f"Hs range in this subset: {low_hs['swell_height'].min():.2f} - "
              f"{low_hs['swell_height'].max():.2f} m")
        print(f"Nearshore E range: {low_hs['nearshore_energy'].min():.0f} - "
              f"{low_hs['nearshore_energy'].max():.0f} J/m2")
        print(f"\nConclusion: {'Gates diverge — energy gate catches extra hours' if len(above_energy) > 0 else 'Gates are equivalent (all low-Hs hours also have low nearshore E)'}")

    # =========================================================================
    # SURFABLE DAYS TABLE
    # =========================================================================
    thresholds = [8.0, 8.25, 8.5]

    print("\n" + "=" * 100)
    print("SURFABLE DAYS PER MONTH (Oct-May)")
    print("Filters: dir window + wave age >= 1.2 + >= 2 consecutive daylight hours")
    print("Stats: median / P75 / 2nd-highest / max  |  year-by-year")
    print("=" * 100)

    # Track data for which years have full data per month
    # 2026: Oct partial (19d), Nov partial (13d), Dec missing
    incomplete = {}
    for m in MONTHS_SEASON:
        for y in YEARS:
            n_hours = len(df[(df["month"] == m) & (df["year"] == y)])
            # A full month should have ~720+ hours before filtering
            # Check raw data instead
            pass  # We'll note 2026 Oct-Dec in output

    for tm_min in thresholds:
        print(f"\n{'─' * 110}")
        print(f"Tm >= {tm_min}s")
        print(f"{'─' * 110}")

        # --- Offshore gate ---
        print(f"\n  OFFSHORE Hs >= 0.8m:")
        print(f"  {'Month':<5} {'med':>5} {'P75':>5} {'2nd':>5} {'max':>5}  "
              f"{'20':>3} {'21':>3} {'22':>3} {'23':>3} {'24':>3} {'25':>3} {'26':>3}")

        for m in MONTHS_SEASON:
            mask = (df["swell_period"] >= tm_min) & (df["month"] == m)
            subset = df[mask]
            vals = []
            for y in YEARS:
                yr_data = subset[(subset["year"] == y) & (subset["swell_height"] >= HEIGHT_MIN)]
                vals.append(_count_surfable_days(yr_data))

            _print_month_row(m, vals)

        print(f"  {'':5} {'':>5} {'':>5} {'':>5} {'':>5}  "
              f"{'---year-by-year---':^24}")

        # --- Nearshore gate ---
        print(f"\n  NEARSHORE E >= 200 J/m2:")
        print(f"  {'Month':<5} {'med':>5} {'P75':>5} {'2nd':>5} {'max':>5}  "
              f"{'20':>3} {'21':>3} {'22':>3} {'23':>3} {'24':>3} {'25':>3} {'26':>3}")

        for m in MONTHS_SEASON:
            mask = (df["swell_period"] >= tm_min) & (df["month"] == m)
            subset = df[mask]
            vals = []
            for y in YEARS:
                yr_data = subset[(subset["year"] == y) & (subset["nearshore_energy"] >= ENERGY_SURFABLE)]
                vals.append(_count_surfable_days(yr_data))

            _print_month_row(m, vals)

        print(f"  {'':5} {'':>5} {'':>5} {'':>5} {'':>5}  "
              f"{'---year-by-year---':^24}")

    # =========================================================================
    # MARCH 2024 INVESTIGATION
    # =========================================================================
    print("\n" + "=" * 100)
    print("MARCH 2024 INVESTIGATION")
    print("=" * 100)

    mar24 = df[(df["year"] == 2024) & (df["month"] == 3)].copy()
    print(f"Total hours in March 2024 (after dir + wave age filter): {len(mar24)}")
    print(f"Hours with Tm >= 8.25s: {len(mar24[mar24['swell_period'] >= 8.25])}")
    print(f"Hours with Tm >= 8.25s AND Hs >= 0.8m: "
          f"{len(mar24[(mar24['swell_period'] >= 8.25) & (mar24['swell_height'] >= 0.8)])}")

    # Daily breakdown
    print(f"\nDaily breakdown (Tm >= 8.25s, Hs >= 0.8m, daylight 05-18h):")
    print(f"{'Day':>4} {'DayH':>5} {'Tm_avg':>7} {'Hs_avg':>7} {'Dir_avg':>7} "
          f"{'Wind':>6} {'ConsecH':>8} {'Surfable':>8}")

    mar24_surfable = mar24[
        (mar24["swell_period"] >= 8.25) &
        (mar24["swell_height"] >= 0.8) &
        (mar24["hour"] >= DAYLIGHT_START) &
        (mar24["hour"] <= DAYLIGHT_END)
    ]

    for day in range(1, 32):
        day_data = mar24_surfable[mar24_surfable["day"] == day]
        if len(day_data) == 0:
            continue

        hours = sorted(day_data["hour"].unique())
        # Find max consecutive
        max_consec = 1
        consec = 1
        for i in range(1, len(hours)):
            if hours[i] == hours[i - 1] + 1:
                consec += 1
                max_consec = max(max_consec, consec)
            else:
                consec = 1

        is_surfable = "YES" if max_consec >= MIN_CONSEC else "no"

        # Get wind for the day (all hours, not just surfable)
        day_all = mar24[mar24["day"] == day]
        wind_avg = day_all["wind_speed_ms"].mean()

        print(f"{day:>4} {len(day_data):>5} "
              f"{day_data['swell_period'].mean():>7.1f} "
              f"{day_data['swell_height'].mean():>7.2f} "
              f"{day_data['swell_direction'].mean():>7.1f} "
              f"{wind_avg:>6.1f} "
              f"{max_consec:>8} "
              f"{is_surfable:>8}")

    # Check for data artifacts: repeated values, gaps
    print(f"\n--- Data quality checks ---")
    mar24_all = mar24.sort_values("time")

    # Check for gaps
    time_diffs = mar24_all["time"].diff().dt.total_seconds() / 3600
    gaps = time_diffs[time_diffs > 1.5]
    if len(gaps) > 0:
        print(f"Gaps > 1h: {len(gaps)}")
        for idx, gap in gaps.head(5).items():
            print(f"  {mar24_all.loc[idx, 'time']}: gap of {gap:.0f}h")
    else:
        print("No gaps > 1h found.")

    # Check for repeated period values (artifact)
    period_runs = (mar24_all["swell_period"].diff() == 0).sum()
    total_rows = len(mar24_all)
    print(f"Consecutive identical period values: {period_runs}/{total_rows} "
          f"({100*period_runs/max(total_rows,1):.0f}%)")

    # Direction distribution
    print(f"\nDirection distribution (March 2024):")
    dir_bins = pd.cut(mar24_all["swell_direction"],
                      bins=[0, 22.5, 45, 67.5, 90, 180, 315, 360],
                      labels=["N(0-22)", "NNE(22-45)", "NE(45-68)", "ENE(68-90)",
                              "E-S(90-180)", "W-NW(180-315)", "NW-N(315-360)"])
    print(mar24_all.groupby(dir_bins, observed=True).size().to_string())

    # Compare with other March years
    print(f"\nMarch year comparison (all hours passing dir+wave_age filter):")
    for y in YEARS:
        mar_y = df[(df["year"] == y) & (df["month"] == 3)]
        tm825 = mar_y[mar_y["swell_period"] >= 8.25]
        tm825_hs = tm825[tm825["swell_height"] >= 0.8]
        print(f"  {y}: {len(mar_y):>4} hrs total, "
              f"{len(tm825):>4} hrs Tm>=8.25, "
              f"{len(tm825_hs):>4} hrs Tm>=8.25+Hs>=0.8, "
              f"Tm range {mar_y['swell_period'].min():.1f}-{mar_y['swell_period'].max():.1f}s, "
              f"Hs range {mar_y['swell_height'].min():.2f}-{mar_y['swell_height'].max():.2f}m")

    print("\nDone.")


def _print_month_row(m: int, vals: list) -> None:
    """Print one month row with median, P75, 2nd-highest, max, and year-by-year."""
    sorted_vals = sorted(vals, reverse=True)
    median = np.median(vals)
    p75 = np.percentile(vals, 75)
    second = sorted_vals[1] if len(sorted_vals) > 1 else sorted_vals[0]
    mx = sorted_vals[0]

    # Mark 2026 Oct/Nov as incomplete
    note = ""
    if m in (10, 11, 12) and vals[-1] == 0:
        # 2026 might just have no surfable days, or might be incomplete
        pass

    yr_detail = " ".join(f"{v:>3}" for v in vals)
    print(f"  {MONTH_NAMES[m]:<5} {median:>5.1f} {p75:>5.1f} {second:>5} {mx:>5}  {yr_detail}")


if __name__ == "__main__":
    main()
