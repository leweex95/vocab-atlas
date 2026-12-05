# Claude Sonnet execution runbook

Read `VOCAB_ATLAS_PLAN.md` once. Implement sequential vertical slices. The plan is authoritative; this file specifies execution order and acceptance. Proposed paths assume greenfield repos. Do not create remote repositories, deploy, spend API credits or publish data without authorization. Local implementation can proceed with mocks.

## Engineering rules

- Start with `git status --short`; preserve existing user changes. Inspect only relevant files and hunks. Do not rewrite working modules for style.
- Keep implementation small: native APIs, pure functions, SQL, minimal dependencies. No framework scaffolding beyond Vite/Worker essentials. No generic repository/service/factory layers unless required by actual second implementation. No duplicated docs, generated prose, speculative features or arbitrary line-count targets.
- Build the smallest working slice; add tests for behavior, not implementation details. Use synthetic fixtures, no real transcripts or credentials. No live provider calls, source downloads or deployment unless explicitly authorized; document blocked steps.
- Run targeted tests per slice; full suite at integration gate. Commit per slice only if authorized. Never stage unrelated changes. Report changed paths, tests/results, blockers and next slice in <=150 words. Do not repeatedly reread entire repository or plan.
- Use versioned contracts and dependency lockfiles. Do not hardcode English in core. Do not introduce a production second language. Do not mark unfinished integration as complete.

## S0 — scaffold and contracts

Private: `pyproject.toml`, `src/vocab_atlas/contracts.py`, `src/vocab_atlas/adapters.py`, `worker/package.json`, `worker/tsconfig.json`, `worker/wrangler.toml`, `worker/src/index.ts`, `worker/migrations/0001_init.sql`, `tests/fixtures/`, `.github/workflows/ci.yml`. Public: `package.json`, `src/main.ts`, `src/types.ts`, `public/packs/index.json`, `.github/workflows/pages.yml`. Define pack schema, evidence enums and API response fixtures; implement English fixture and synthetic non-Latin fixture. Set up Python/TS tests and Vite build. Acceptance: both packs validate, builds pass, no secrets, health endpoint works locally. Do not deploy.

## S1 — offline vocabulary pack builder

Private: `src/vocab_atlas/{__main__,build,contracts,adapters}.py`, `src/vocab_atlas/languages/en.py`, `tests/{test_build,test_contracts}.py`. Implement CLI, stable ID registry, normalization, dictionary merge, embedding/UMAP/clustering/neighbors and pack validation. Keep heavy ML imports lazy. Fixture test uses fake embeddings; opt-in real model test. Add source manifest and license review gate. Acceptance: 100-entry fixture pack complete; same IDs on rerun; Unicode fixture passes; full 10k English build only after source/model acquisition authorized. Report actual coverage and quality sample, not invented results.

## S2 — public map

Public: `src/{main,map,types}.ts`, `src/style.css`, `tests/`, `public/packs/`. Render fixture pack via deck.gl, implement zoom/pan, hover, click, search, cluster labels and filters. Sparse status overlay with mock data; all unknown states grey. No backend dependency yet. Acceptance: 10k synthetic points render, click resolves exact ID, search/filter work, second pack switches without core change, build passes.

## S3 — authenticated persistence

Private: `worker/src/{index,auth,packs,progress}.ts`, migration, tests. Implement verified identity, pack loading, progress/settings/export/reset, deterministic mastery reducer and idempotent atomic evidence writes. Public: `src/{api,settings,stats}.ts`, map overlay integration. Acceptance: local D1 persistence across reloads; invalid auth/IDs rejected; language isolation; status rules tested. Verify cross-origin auth on deployed environment only with authorization; otherwise flag as pending. Do not use mock auth in production configuration.

## S4 — daily word cards

Private: `worker/src/{sampling,index,progress}.ts`, tests. Implement five modes, deterministic daily selection, timezone handling, stable daily record, view event and review scheduling. Public: `src/{daily,settings}.ts`, map updates. Use existing pack definitions/examples; missing examples explicitly indicated until optional provider enrichment. Browser locale TTS, unavailable voice handled. Acceptance: stable card on reload, no exposure until viewed, exposure amber not green, mode fallbacks and midnight/concurrency tested, synthetic language works.

## S5 — assessment and voice

Private: `worker/src/{assessment,providers,index,packs,progress}.ts`, tests. Implement session prompts, candidate resolution, structured LLM validation, STT gateway, evidence rules, budgets and provider mocks. Public: `src/practice.ts`, `src/api.ts`, map/stats updates. Start with text assessment then MediaRecorder and transcript confirmation. Add targeted probes and distinguish receptive/cued/spontaneous evidence. Acceptance: fake provider end-to-end correct/incorrect/uncertain cases, omitted words unchanged, prompt leakage rejected, no raw audio/transcript persistence, idempotent retry, invalid output safe, text fallback. Live STT/LLM tests only with explicit authorization.

## S6 — integration and release

Private: `.github/workflows/{ci,publish-pack}.yml`, Worker config, migration, minimal README with commands and environment variables. Public: Pages workflow, attribution, README. Run full Python/TS suites and Playwright smoke. Validate pack publishing allowlist and scan public build for secrets/private data. Test second pack end-to-end without changing core. Measure 10k map performance. If authorized: acquire real English data/model, build pack, publish assets, configure D1/Access/secrets, deploy Worker/Pages, test actual microphone and one paid provider session, verify daily persistence and auth. Record URLs, versions, test results and outstanding blockers. No automatic release if licensing or auth gate fails.

## Definition of done

- English 10k-lemma map, daily cards, all sampling modes, voice/text assessment and private persistent progress work end-to-end.
- Synthetic second language pack exercises the same UI/API without modifying core; Russian not implemented.
- Tests pass; actual deployment and live provider checks explicitly distinguished from mock verification.
- Public repository contains only UI and redistributable language assets. No credentials or personal evidence.
- README documents setup, pack onboarding, provider config, local commands and known limitations.

## Initial agent prompt

Implement the Vocab Atlas project according to `VOCAB_ATLAS_PLAN.md` and `IMPLEMENTATION_RUNBOOK.md`. Start with S0, then proceed sequentially through S6 wherever prerequisites are available. Keep code minimal, language-agnostic and tested. Use synthetic data and fake providers until external operations are authorized. Do not invent source data, credentials, deployment success or test results. Stop only at genuine blockers; continue independent local work. At each slice report concise changes, verification and blockers. Preserve user work and avoid unrelated refactors. Treat the plan's non-goals as hard scope boundaries.
