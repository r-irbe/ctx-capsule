# EGM Contract: scripts

Sparse submodule lifecycle wrapper for pinning and validating `vendor/lifecycle-guard`.

## Interface

- `[init-sparse-submodules.sh]`: POSIX `/bin/sh` script supporting `init`, `sync`, `check`, `audit`, and `bump SHA` against `vendor/lifecycle-guard` (`r-irbe/lifecycle-guard.git`) using `.sparse-submodules.json` and `scripts/sparse_submodule.py` from the pinned owner commit.

## Invariants

- **Destination & URL guard**: Fails closed unless `SPARSE_CONSUMER_REPOSITORY` is `r-irbe/ctx-capsule` and `.gitmodules` points to `https://github.com/r-irbe/lifecycle-guard.git`.
- **No symlinked submodule paths**: Rejects symlinks on `vendor`, `vendor/lifecycle-guard`, and `vendor/lifecycle-guard/.git`.
- **No duplicate tracked contract assets**: Verifies no blob from `schemas`/`vectors` in `vendor/lifecycle-guard` is duplicated in the consumer git index.

## Side Effects

- `init` / `sync`: Initializes `vendor/lifecycle-guard` via partial clone (`--filter=blob:none --no-checkout`) and checks out the sparse cone.
- `bump SHA`: Updates the gitlink and `.sparse-submodules.json` pin.
- `check` / `audit`: Read-only verification (`--no-lazy-fetch`).

## Verification

```sh
sh scripts/init-sparse-submodules.sh check
```
