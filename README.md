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

## Publication

Two independent workflows publish to `leweex95/vocab-atlas-pages`, using the existing `PAGES_REPO_TOKEN` (Contents read/write on that repository). GitHub Pages deploys on public master pushes.

- **Publish Vocab Atlas UI** runs on master commits; it verifies the application and synchronizes only frontend code and build configuration. It never writes the public pack index or any language-pack directory.
- **Publish reviewed language packs** runs only via Actions → Run workflow on `master`. Select `both`, `en` or `ru` and confirm `license_reviewed` after reviewing [CEFR terms](docs/CEFR_DATA_SOURCES.md) and [attribution](pages/ATTRIBUTION.md). This authorizes downloads and redistribution. The workflow generates only the selected real packs, checks their full and compact assets and all 16 neighbor shards, stores a seven-day artifact, then publishes only those packs and updates their discovery records. The other language and synthetic preview are preserved. Failed publish jobs can be retried while the artifact exists without regenerating embeddings. No Kelly data is published. Both publishing jobs share a concurrency group; GitHub can replace a pending job when another arrives, so avoid overlapping publication requests.

Local data-only generation: `python scripts/setup.py --packs-only --language both` (or `en`/`ru`). Use `--rebuild` for explicit refresh. The public site remains synthetic until the first approved real pack publication; the UI hides the synthetic pack when real packs exist. Production Worker authentication, D1, and live provider behavior remain unverified.

## Practice experience

Dark is the default; Settings offers Light and System and exact-locale voice selection with natural/neural browser voices preferred. Space toggles speech recording in Practice outside editable controls, and Enter advances when the glowing Next button is available. The static app maps detected vocabulary immediately in amber; detection is not mastery. With a configured private API, correct observations are shown in blue and newly evidence-backed mastered entries in green. The assessment service still requires confirmed transcripts and explicit processing consent. No external paid TTS provider is configured; voice quality depends on installed browser/OS voices.
