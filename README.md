# Vocab Atlas

Single-user vocabulary map and practice app. `pages/` contains the static UI; `worker/` contains the private API; `src/` builds language packs. The `qaa` pack is synthetic test data, not a production language.

## Local Setup

Requires Python 3.11+ and Node.js 22+. From the repository root:

```powershell
python scripts/setup.py
npm --prefix pages run dev
```

The setup builds English and Russian packs from checksum-pinned sources. Generated packs and downloaded data are ignored by Git. Use `python scripts/setup.py --rebuild` to rebuild. `--include-kelly` is noncommercial only. See [CEFR source terms](docs/CEFR_DATA_SOURCES.md) and [full attribution](pages/ATTRIBUTION.md) before redistribution.

## Current Scope

The map displays only classified entries: 5,215 English entries labeled from CEFR-J and 4,702 Russian entries labeled by OpenRussian. English coverage is limited by WordNet; it has no IPA. Russian inflection coverage uses a 2020 source backup; neither pack includes audio. Russian map quality and live Russian speech recognition have not had native-speaker/provider review.

Without a configured production API, progress and settings remain in the current browser; practice is not independently assessed or saved. Browser speech recognition may send audio to the browser's provider. Local VIO development uses a loopback-only Worker and is not production authentication.

## Checks

```powershell
python -m pytest
python -m vocab_atlas validate pages/public/packs/en
python -m vocab_atlas validate pages/public/packs/ru
npm --prefix worker ci
npm --prefix worker run typecheck
npm --prefix worker test
npm --prefix pages ci
npm --prefix pages test
npm --prefix pages run build
```

## Publication Status

Not ready for a full production release. The Pages deployment workflow is under `pages/.github/workflows/` and expects a standalone Pages repository, while this workspace is a monorepo. English and Russian pack assets are gitignored, and the pack-publishing workflow provisions English only. The production Worker URL, Cloudflare Access/D1 configuration, and live end-to-end authentication/persistence have not been verified. Russian semantic quality and live provider behavior are also unverified. Fix the asset/repository release path and complete those checks before publishing; no deployment has been performed.
