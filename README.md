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

The public repository `leweex95/vocab-atlas-pages` is the static UI distribution. Master commits trigger the `Publish Vocab Atlas preview` workflow after Python, Worker and frontend checks. Set `PAGES_REPO_TOKEN` in this repository to a token with Contents read/write on the public repository only; enable GitHub Actions as the Pages source in the public repository. The public workflow builds at `/vocab-atlas-pages/` and deploys on master pushes. The preview uses explicitly labeled synthetic data only. Real English and Russian packs are excluded from Git and require separately reviewed publication; the existing manual pack-publishing workflow is not a full production release path. Worker authentication, D1, and live provider behavior remain unverified. No private API is configured for the preview.
