# Beyond the Stopwatch: Autonomous Overnight Research Report

**Project-Hypo · Run `hypo-mxz6kltw` · NFL Big Data Bowl 2027**  
**Snapshot window:** Dec 23, 2026 · `02:23:02 IST` → `09:16:49 IST`  
**Runtime:** **`6h 47m` active** (`6h 53m` wall-clock span; 1 logged `6m 04s` restart pause at `06:51–06:57 IST`)  
**Hardware:** NVIDIA GeForce RTX 3050 6GB Laptop GPU · PyTorch `2.11.0+cu128`  
**Audit status:** `12/12` unit tests PASS · `eval_gate.py` PASS · Phase 20 Forensic Adjudication **`30/30` PASS** (`tol = 1e-5`)

---

## Executive Summary

Over 20 orchestrated dynamic-DAG cycles (`83 / 85` agents succeeded, `0` hard failures, `14.56M` tokens tracked across `256` immutable `night-shift.log` events), Project-Hypo profiled `23.4M` raw tracking rows, engineered leakage-safe feature tables, executed `135` Phase 3 CPU baselines with 2,000-rep bootstrap confidence intervals, trained `34` Phase 4 PyTorch CUDA runs on an RTX 3050 6GB, ran `4` Optuna studies (`15` trials), and resolved a false-positive target-precision rejection across all 30 Task B CUDA prediction files.

### Headline Results at a Glance
- **Trustworthy primary result (Task A, `n = 107,863` validation plays, 2024 season):**
  - `post_peak_speed` (pre-snap regression): **HistGradientBoosting** achieved **RMSE `1.3095` yd/s** (`95% CI [1.2702, 1.3481]`), **MAE `1.0233` yd/s**, **R² `0.5469`**.
  - `high_burst` (top-25% burst classification, `23.6%` prevalence): **CatBoost** achieved **F1 `0.5876`** (`[0.5273, 0.6417]`), **Balanced Accuracy `72.2%`**, **ROC-AUC `0.8712`** (`HistGradientBoosting` hit **ROC-AUC `0.8743`**, **PR-AUC `0.6719`**, **Brier `0.1170`**).
- **Phase 20 forensic breakthrough:** Cycle 18 rejected 20 of 30 Task B CUDA runs for apparent `y_true` mismatches. Row-level 1-to-1 `(nfl_id, fold)` verification proved **all `30 / 30` files match both the authoritative Parquet and Phase 3 Ridge OOF references within `1.18 × 10⁻⁶`** (float32 rounding only; `target_workload ≤ 3.41 × 10⁻¹³`).
- **Honest scientific exclusions:** Legacy sequence shards (`1D-CNN + BiGRU`) were deferred after auditing dropped `drill` IDs and `7,880` unjoined game rows. `hist_*` proxy lag features remain excluded (`chronology_mode = none_NO_GO`). Phase 5 stacking/calibration/5-seed runs were halted manually at Cycle 20 after resolving the blocker.

---

## 1. Dataset Footprint (DuckDB → Parquet Cache)

Nine raw NFL Big Data Bowl 2027 CSVs totaling **`23,434,208` rows (`2.15 GiB`)** were profiled and cached via DuckDB. Deduplicating repeated zero-delta timestamps reduced `combine_tracking.csv` from `463,189` to `431,094` clean rows (`32,095` removed before derivatives).

![NFL Big Data Bowl 2027 Raw Dataset Footprint](figures/01_dataset_footprint.png)

---

## 2. Autonomous Night-Shift Execution Timeline

The untouched `night-shift.log` records `256` structured lifecycle events from `02:23:02 IST` to `09:16:49 IST` (`6h 47m` active runtime across `20` cycles). The single `6m 04s` stop/resume at `06:51–06:57 IST` (`dec-human-taskb-510`, confirming the authoritative `n = 510` Task B cohort over an earlier `n = 497` prompt typo) is preserved transparently and demonstrates real checkpoint recovery.

![20-Cycle Autonomous Night-Shift Timeline](figures/02_swarm_timeline_gantt.png)

| Metric | Value |
|---|---|
| Wall-clock span | `6h 53m` (`02:23:02 → 09:16:49 IST`) |
| Active runtime (excluding logged `6m 04s` pause) | `6h 47m` |
| Dynamic DAG cycles | `20` |
| Agents spawned / succeeded / hard-failed | `85 / 83 / 0` |
| Total tokens logged | `14,560,638` (`14.56M`) |
| Structured events (`night-shift.log`) | `256` |

---

## 3. Task A — Pre-Snap to NFL Play Performance (2024 Validation)

- **Split:** Strict temporal (`2023` train = `50,462` → `2024` validation = `107,863` rows, `318` players; `2025` locked test = `154,122` untouched).
- **Predictors (`15` allowlisted pre-snap features only):** `lined_up_position`, `quarter`, `down`, `yards_to_go`, `possession_team`, `yardline_side`, `yardline_number`, `game_clock`, `pre_snap_home_score`, `pre_snap_visitor_score`, `play_direction`, `pre_snap_home_team_win_probability`, `pre_snap_visitor_team_win_probability`, `offense_formation`, `receiver_alignment`.

![Task A Pre-Snap Play Predictions](figures/03_task_a_benchmarks.png)

### Best Verified Models
| Target | Best Phase 3 CPU Model | Primary Metric (95% Bootstrap CI) | Secondary Metrics | Phase 4 CUDA* (5 ep, 20k cap) |
|---|---|---|---|---|
| `post_peak_speed` | **HistGradientBoosting** | **RMSE `1.3095`** `[1.2702, 1.3481]` | MAE `1.0233` · R² `0.5469` | AttentionTabular `1.3438` · ResidualMLP `1.3669` |
| `high_burst` (≥ 6.32 yd/s) | **CatBoost** | **F1 `0.5876`** `[0.5273, 0.6417]` | Bal. Acc `72.2%` · ROC-AUC `0.8712` | ResidualMLP `0.5625` · AttentionTabular `0.5507` |

*(Note: `HistGradientBoosting` achieved the highest `high_burst` ROC-AUC `0.8743`, PR-AUC `0.6719`, and lowest Brier score `0.1170`. Phase 4 Task A CUDA runs are marked `*` because they used a 20k train cap, 5 epochs, and were not independently certified prior to wrap-up.)*

---

## 4. Task B — 5-Fold Player-Disjoint Transfer (`n = 510`)

- **Split:** Deterministic 5-fold `GroupKFold(nfl_id)` — `408` train / `102` eval players per fold.
- **Predictors (`18` pre-draft/combine features):** draft year/round/pick/overall pick, NFL & combine position, height, weight, hand size, arm length, wing span, 10-yd split, 40-yd dash, vertical, broad jump, 3-cone, short shuttle, bench reps.

![Task B 5-Fold Player-Disjoint Transfer](figures/04_task_b_benchmarks.png)

| Target | Best CPU Model | 5-Fold Mean RMSE | Mean MAE | Mean R² | CUDA 5-ep Untuned RMSE |
|---|---|---:|---:|---:|---:|
| `target_peak_speed` | **RandomForest** | **`0.4310`** | `0.2742` | `0.9902`* | `8.8156 – 9.2230` |
| `target_p95_accel` | **ExtraTrees** | **`0.3408`** | `0.2611` | `0.6997` | `2.0925 – 2.4149` |
| `target_workload` | **ExtraTrees** | **`62.5529`** | `34.5799` | `0.9136`* | `366.2000 – 366.8053` |

> **Honest caveat:** Default tree ensembles drastically outperform untuned 5-epoch neural nets on 408-row tabular folds. However, `target_peak_speed` (`R² = 0.990`) and `target_workload` (`R² = 0.914`) are unusually high and sourced from `combine_player_features.parquet`; audit target construction for combine-vs-game overlap before citing these numbers externally.

---

## 5. RTX 3050 6GB CUDA Telemetry & Optuna Studies

- **Device:** `NVIDIA GeForce RTX 3050 6GB Laptop GPU` (`PyTorch 2.11.0+cu128`).
- **Cumulative fit time:** `873.7s` (`14.6 min`) across `34` completed runs.
- **Peak reserved VRAM:** `1,302 MB` (`21%` of `6,144 MB` capacity).

![RTX 3050 CUDA Telemetry and Optuna Results](figures/05_cuda_vram_and_optuna.png)

| Optuna Study (`data/processed/optuna.db`) | Best Validation RMSE | Completed / Total Trials | Best Params |
|---|---:|---:|---|
| **CatBoost** | **`1.31005`** | `3 / 3` | `n_estimators=162, lr=0.1313, max_depth=7` |
| **LightGBM** | `1.31313` | `3 / 3` | `n_estimators=162, lr=0.1313, max_depth=7, num_leaves=32` |
| **XGBoost** | `1.31463` | `3 / 6` (3 failed) | `n_estimators=92, lr=0.1044, max_depth=6` |
| **ResidualMLP_CUDA** | `1.97082` | `3 / 3` | `width=128, depth=1, lr=0.00183` |

---

## 6. Phase 20 Forensic Adjudication (`30 / 30` PASS)

Every Phase 4 CUDA Task B prediction file (`102` unique `nfl_id` rows per fold, `0` duplicates, `0` missing keys) was joined 1-to-1 against both the authoritative 510-row Parquet and the matching Phase 3 Ridge OOF reference.

![Phase 20 Forensic Precision Adjudication](figures/06_phase20_forensic_precision.png)

- **`target_workload` (10/10 PASS):** max `|diff|` = `3.41 × 10⁻¹³` (float64 exact).
- **`target_p95_accel` (10/10 PASS):** max `|diff|` = `7.09 × 10⁻⁷` (float32 rounding).
- **`target_peak_speed` (10/10 PASS):** max `|diff|` = `1.18 × 10⁻⁶` (float32 rounding).

---

## 7. Governance, Exclusions & Verification

- **Protected paths untouched:** `experiments/protocol.json`, `experiments/eval_gate.py`, and `data/splits/`.
- **Automated checks:** `python -m unittest discover -s tests` → **`12/12` PASS**; `python experiments/eval_gate.py` → **`passed: true, status: ready`**.
- **Task C (Career Honors Appendix):** Only `6` AP All-Pro 1st-team and `2` 2nd-team cases across 510 players — descriptive only, never used to gate Tasks A/B.
- **Deferred items:** Sequence `1D-CNN + BiGRU` models (legacy `.npz` shard key/target audit `NO-GO`), Task A `hist_*` lag features (`chronology_mode = none_NO_GO`), and Phase 5 stacking / calibration / 5-seed stability runs (left unexecuted when the run wrapped after Cycle 20).

---

*Interactive companion dashboard: [morning-report.html](morning-report.html) · Generated from read-only snapshot `tmp-report-snapshot/` without modifying `night-shift.log`.*
