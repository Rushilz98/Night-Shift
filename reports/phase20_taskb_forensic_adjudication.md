# Phase 20 Task B Forensic Adjudication

## Finding

All 30 Phase 4 CUDA Task B prediction files contain 102 unique `nfl_id` rows for their declared fold. With an explicit absolute tolerance of `1e-5`, every `y_true` matches both the authoritative `target_*` column in `data/processed/combine_player_features.parquet` and the corresponding keyed Phase 3 Ridge OOF reference. There are zero duplicate keys, missing aligned keys, or numeric mismatches. This includes all 20 files previously rejected for peak speed and p95 acceleration. Their largest observed absolute difference is approximately `1.18e-6` for `target_peak_speed` and `7.09e-7` for `target_p95_accel`, consistent with precision loss from stored rounded values.

## Exact logic

For each run, join on `(nfl_id, fold)` with one-to-one validation. Compare Phase 4 `y_true` against (1) the target column from the authoritative 510-row combine feature Parquet, restricted to the prediction IDs and declared fold, and (2) `reports/runs/phase3_baselines/B_<target>_Ridge_fold<fold>.csv`. Count duplicate keys and keys present only on either side. A numeric mismatch is `abs(y_true_artifact - y_true_canonical) > 1e-5`; equality at the threshold passes. No prediction values were modified and no target formula was inferred.

The Phase 3 manifest records 510 Task B eligible rows and 102 evaluation players in each of five folds; the Phase 3 OOF reference files and authoritative feature table establish the identities used for this comparison. Existing receipt `reports/phase4_taskb_rowlevel_acceptance.json` labeled the 20 runs failed but did not state its numeric tolerance. The smallest reproducible explanation is an overly strict comparison against rounded Phase 4 targets; this is a supported root-cause hypothesis, not proof of the receipt's exact implementation. The row-level result itself is verified by the JSON artifact.

## Artifacts

- `reports/phase20_taskb_forensic_adjudication.json` — per-run paths, coverage, duplicate/missing counts, both alignment results, max differences, tolerance, and mismatch examples (empty because no mismatches).
- `reports/runs/phase3_baselines/manifest.json` — fold/coverage identity evidence.
- `reports/phase4_taskb_rowlevel_acceptance.json` — prior contradictory receipt.
