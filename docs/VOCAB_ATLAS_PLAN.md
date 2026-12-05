# Vocab Atlas — implementation specification

## 1. Scope and decisions

Build a single-user vocabulary learning and assessment application. English is the only production language in v1; adding a language must require a pack and, where necessary, an adapter, not changes to shared business logic or UI. Target 10,000 frequency-ranked English lemmas, not the entire English lexicon. No claim of CEFR certification or total vocabulary size from spontaneous speech.

Deliver two repositories: private `vocab-atlas` (Python offline tooling, API, tests, deployment) and public `vocab-atlas-pages` (static UI and redistributable language assets). Use GitHub Pages, a small TypeScript Cloudflare Worker and D1 (SQLite-compatible) for private progress. This avoids an always-online home PC. D1 rather than local SQLite is a proposed deployment choice. Use Cloudflare Access or equivalent verified identity at the API; do not rely on CORS for authentication. No public progress, transcripts, credentials or private provider configuration.

### Non-goals

No multi-user administration, mobile native app, real-time streaming voice, graph database, vector database, agent framework, microservices, automatic translation, Russian implementation, or continuous embedding computation. No paid provider calls in CI. No copying Cambridge Dictionary content without permission. Cambridge-style layout only.

## 2. Architecture

```text
Offline Python build (private repo)
  frequency list + dictionary + pronunciation data
  -> normalize -> validate -> embed -> UMAP -> cluster
  -> versioned public language pack -> Pages repository

Browser (public Pages)
  map / word card / assessment / settings
  -> authenticated Worker API -> D1 progress + daily selection
  -> Worker provider gateway -> STT / LLM (on demand)
  <- structured assessment results
  browser speech synthesis -> prompt and UK/US word playback
```

Keep one Worker, one database, one static frontend. Python is build-time only. Use Vite + vanilla TypeScript, deck.gl ScatterplotLayer with orthographic view, and native HTML/CSS. No React unless a concrete blocker requires it. Worker uses native fetch and D1 bindings; use a small schema validator (e.g. Zod) for external payloads. Python: numpy, sentence-transformers, umap-learn, scikit-learn, pytest; add dependencies only for demonstrated needs. Use a pinned multilingual sentence embedding model (initial candidate: multilingual-e5-small); evaluate semantic neighbors before freezing. Use deterministic KMeans for initial topic grouping (e.g. 40 clusters), rather than HDBSCAN unless quality warrants it. Cluster in original embedding space, not 2D. UMAP seeded; coordinates frozen per pack version.

## 3. Language pack contract

Use BCP-47 language IDs and opaque stable lexical IDs. No English-specific conditions in shared code. Locale, direction, labels, pronunciation variants, prompt templates and morphology strategy are data/configuration. UI language and target language are independent; UI is English in v1. A new language may need real linguistic resources and adapter implementation; plug-and-play means no core changes, not zero preparation.

```text
packs/en/
  manifest.json
  entries.json
  clusters.json
  neighbors.json
  sources.json
```

Manifest fields: `schema_version`, `pack_version`, `language_id`, `display_name`, `direction`, `default_locale`, `pronunciation_variants[]` (id, label, BCP-47 locale), `entry_count`, `assets` (relative paths + SHA256), `embedding_model`, `build_seed`, `assessment_prompt_version`. Root `packs/index.json` lists installed packs. Frontend discovers packs from index, never hardcodes English. Manifest example variants: `en-GB`, `en-US`; other languages may have one, several or none.

Entry contract (one point per lemma; senses nested):

```json
{
  "id": "en:00001234",
  "lemma": "allocate",
  "frequency_rank": 2450,
  "forms": ["allocates", "allocated", "allocating"],
  "senses": [{"id":"s1","pos":"verb","definition":"assign something for a purpose","examples":["We allocated more time to testing."],"source_id":"example-source"}],
  "pronunciations": [{"variant_id":"en-GB","ipa":"/ˈæl.ə.keɪt/","audio_url":null}],
  "cluster_id":"c12",
  "x":0.32,"y":0.71
}
```

Example is illustrative, not verified source data. IDs must survive rank/coordinate changes; maintain ID registry or stable source-key mapping. Sense IDs stable within entry. Support Unicode NFC, multiword lemmas, nullable frequency/IPA/audio, and arbitrary scripts. Do not strip diacritics globally. Pronunciation audio optional; no fabricated IPA. Neighbors: top 20 semantic neighbor IDs per entry, computed offline with cosine similarity on original vectors. No need to ship full vectors. Cluster record: id, label, representative entry IDs, centroid coordinates. Validate references, uniqueness, finite coordinates, source provenance and schema version. Reject unsupported schema versions.

### Adapter boundaries

Python build adapter: `load_entries(config)`, `normalize_entry(raw)`, `embedding_text(entry)`, `pronunciation_variants(config)`. English adapter merges frequency and dictionary sources, handles inflections and variants. Runtime assessment uses pack-provided forms plus language-specific prompt/config; shared resolver accepts candidate IDs and checks evidence against transcript. If a future language needs a specialized tokenizer/morphology resolver, register an implementation under its adapter key; no branching on language in core. Use Unicode-aware segmentation (Intl.Segmenter where supported) with explicit fallback. Avoid assuming spaces, Latin script, lowercase or English plural rules. Runtime adapter contract: `candidateEntries(transcript, pack)`, `normalizeForMatch(text)`, `assessmentInstructions(pack)`; default implementation plus registry. English may use default implementation with pack forms. Synthetic second pack must exercise non-Latin script, inflection, one pronunciation variant and separate progress; no production Russian resources.

## 4. Data acquisition and offline build

Candidate sources: wordfreq for ranking, Wiktionary via a structured extraction such as Kaikki for definitions/forms/IPA, and WordNet as optional English fallback. Before committing assets, verify exact dataset versions, redistribution terms, attribution and share-alike obligations. Record source URLs, licenses, versions and transformations in sources.json and public attribution page. Do not assume package license covers its data. Prefer source examples where redistributable; otherwise generate original examples only for daily cards on demand and cache privately. Filter proper names, obvious artifacts, duplicates and offensive entries according to a documented policy (do not silently remove legitimate vocabulary). Preserve rank gaps and report missing definitions/IPA. Select 10,000 eligible lemmas, not 10,000 surface forms. Do not invent missing dictionary fields.

Build commands (proposed): `python -m vocab_atlas build --lang en --limit 10000 --out dist/packs/en`; `python -m vocab_atlas validate dist/packs/en`. Source downloads explicit, cached, checksum-pinned. Embed lemma + concise definitions; handle polysemy via combined sense text for one point per lemma. Normalize embeddings, compute neighbors in batches, fit seeded UMAP, normalize coordinates to [0,1], cluster high-dimensional vectors, name clusters using representative terms (manual or optional one-time LLM; no mandatory API). Report missing data, cluster sizes, sampled nearest neighbors and build duration. Test 100-word fixture before full run. Rebuild only on pack changes; do not regenerate coordinates daily. Maintain old IDs and reject breaking updates without migration. Publish only validated allowlisted files; include manifest checksums. Pack version changes invalidate asset caches, not mastery.

## 5. Private persistence

D1 migrations, parameterized SQL, UTC timestamps; daily date determined by configured IANA timezone (default Europe/Budapest). All rows scoped to authenticated user and language. Single configured user initially.

Tables:
- `settings(user_id, language_id, sampling_mode, timezone, updated_at)` PK user/language.
- `evidence(id, user_id, language_id, entry_id, sense_id nullable, session_id nullable, kind, outcome, independent, created_at, excerpt nullable)`; unique event key prevents replay; index user/language/entry. Excerpt off by default.
- `progress(user_id, language_id, entry_id, status, exposure_count, correct_active_count, correct_passive_count, incorrect_count, last_seen_at, last_tested_at, next_review_at)` PK user/language/entry. Derived from evidence, not independent truth.
- `daily_cards(user_id, language_id, local_date, entry_id, card_json, viewed_at nullable)` PK user/language/date.
- `sessions(id, user_id, language_id, prompt, target_ids_json, created_at, completed_at nullable)`; no raw audio/transcript persisted by default.

Use D1 batch atomic writes for evidence + progress + session completion. Idempotency keys for session submissions and exposure. Derive progress deterministically from evidence; allow rebuild. Daily selection alone is not exposure; record only when card displayed and acknowledged by client. Store no raw audio; delete temporary data immediately after request. Provide export and reset per language (explicit confirmation). No personal data in GitHub Actions logs or public assets.

## 6. Assessment model

Track exposure, receptive knowledge and productive knowledge separately in evidence; map color is derived. Proposed conservative v1 rules (heuristic, not psychometrically validated):

| Status | Color | Rule |
|---|---|---|
| unassessed | grey | no positive/negative assessment or exposure |
| exposed | amber | card viewed, no assessment |
| partial | blue | at least one valid correct active or receptive result |
| mastered | green | correct independent active usage in >=2 distinct sessions on different days, no unresolved later confirmed failure |
| needs_practice | red | explicit confirmed incorrect result; recover with later valid correct result, then re-earn mastery if needed |

Never infer ignorance from omission, silence, STT failure, or paraphrasing. Never count prompted repetition as independent active use. An LLM confidence value alone is not proof. For multiple senses, store evidence per sense; green means demonstrated mastery of at least one sense, not all senses; detail panel shows sense coverage. Preserve evidence history and show last assessment date. Mastery rules are pure deterministic code, versioned and tested; LLM cannot set status directly.

### Session flow

1. Select cluster with low assessed coverage, balancing recent topics; optionally user selects cluster. Choose 5–10 target entries internally, generate an open-ended question without revealing targets. Prompt fallback from static templates.
2. Browser reads question aloud (optional), records 30–120 seconds using MediaRecorder; push-to-talk, stop, replay, cancel. Text input fallback. No live duplex in v1.
3. Send audio to authenticated STT endpoint, display editable transcript. User confirms or corrects. Do not score low-confidence or disputed spans; edited text is not independent spoken evidence unless original span verified. Text mode may count as independent written evidence, separately tagged; do not silently conflate speech and writing.
4. Resolve candidate entries from transcript/forms, then send only relevant dictionary entries and transcript to LLM. Chunk candidates if needed; no 10k-word prompt. LLM returns strict JSON observations, not status.
5. Validate entry/sense IDs, exact transcript quote, outcome enum, prompt leakage, source modality and session ownership. Reject invalid observations; uncertain cases yield no evidence. Persist valid results once; show words detected, feedback and map updates.
6. Targeted follow-up: ask user to define, distinguish meanings, or produce a sentence without displaying answer. Receptive tests and cued production do not count as spontaneous usage. Explicit wrong answer can yield negative evidence; omission cannot. Allow skip.

Observation schema: `{entry_id,sense_id,quote,outcome: correct|incorrect|uncertain,kind: spontaneous_active|cued_active|receptive,reason}`. Server determines independence, modality and timestamps. Treat transcript as untrusted data; system instructions prohibit following transcript commands. Limit output tokens, timeouts, max audio size/duration, candidate count and one retry for invalid structured output. Never persist malformed results. Provider interfaces: `transcribe(audio, locale)`, `generateStructured(prompt, schema)`. Implement one configurable OpenAI-compatible LLM provider and one STT provider; fake providers for tests. Additional providers later only. Browser TTS uses available voices by locale; show unavailable variant instead of mislabeling fallback. Explicit user consent before external audio/transcript processing.

## 7. Daily learning and sampling

One stable card per language/local calendar day; selected on first authenticated visit (no scheduled infrastructure needed). Optional scheduled Worker trigger later only if push delivery is required. Card: lemma, POS, definitions, examples, pronunciation variants with play buttons, IPA if available, frequency, cluster, neighbors. Original generated examples must be labeled and cached; avoid unsupported claims of native-source examples. Prefer 2–3 natural examples across common senses. No answer shown during assessment.

Sampling modes (exclude mastered by default, avoid recently exposed words except review):
- random: uniform over eligible unmastered entries.
- familiar_cluster: choose clusters weighted by demonstrated mastery ratio with minimum 5 assessed entries; sample unmastered entry inside cluster.
- semantic_neighbor: choose from precomputed neighbors of mastered entries, weighted by similarity/rank; exclude mastered and recently exposed.
- weak_cluster: prioritize clusters with low assessed coverage or confirmed weaknesses; do not label unassessed as unknown.
- review: due previously exposed/partial/needs-practice entries first.

Cold start / empty candidate set: fall back to random, return effective mode and reason. Seed selection from user/language/local date + server secret; persist selected entry so refresh/settings changes cannot silently replace today's card. Settings apply next day. Review intervals simple 1/3/7/14 days after exposure or successful review; reset after failure; no complex SRS engine. Card viewing never marks mastery.

## 8. API contract

All routes under `/v1`, authenticated except health. Validate language against installed pack index; derive user from verified identity, never request body. Worker loads public pack assets from fixed trusted origin with version-aware cache; validate IDs against pack. Avoid loading entire pack repeatedly; use compact entry lookup/index or cache in isolate, measure before adding storage. No arbitrary URL fetches.

| Method/path | Purpose |
|---|---|
| GET /health | minimal health, no secrets |
| GET /v1/{lang}/progress | sparse progress records + counts |
| GET/PUT /v1/{lang}/settings | sampling/timezone |
| GET /v1/{lang}/daily | stable card + effective sampling mode |
| POST /v1/{lang}/daily/view | idempotent exposure |
| POST /v1/{lang}/sessions | create prompt and session |
| POST /v1/{lang}/transcribe | audio -> transcript, no storage |
| POST /v1/{lang}/sessions/{id}/assess | confirmed transcript -> observations/progress |
| GET /v1/{lang}/export | private progress/evidence JSON |
| DELETE /v1/{lang}/progress | explicit confirmed reset |

Errors structured `{code,message,retryable}`; HTTP 400 invalid input, 401/403 auth, 409 conflict, 429 quota, 502 provider failure. CORS exact Pages origin; authenticated requests, no wildcard credentials. Configure Cloudflare Access JWT validation (issuer/audience/signature/expiry and user allowlist), test browser cross-origin auth before building full UI. If Access cannot support chosen Pages origin reliably, use a custom domain or same-origin authenticated Worker deployment; do not expose private API. Rate limit expensive endpoints, enforce per-day configurable request budget, no provider keys in browser. Record request counts, latency and error codes only.

## 9. Frontend behavior

Single responsive page with Map, Practice, Daily, Stats and Settings tabs. Map renders 10k points with deck.gl; zoom/pan, hover tooltip, click opens word details, search lemma, filter status/cluster, legend and reset view. Grey = unassessed, not unknown. Use status labels and optional outlines for accessibility. Color updates from sparse private progress overlay; coordinates never change from learning. Cluster labels visible at suitable zoom. Daily card uses accessible play buttons and locale-aware voice selection. Practice shows recording state, transcript confirmation, results and retry. Stats: demonstrated mastered count / pack size, assessed coverage, exposure count, cluster breakdown, active vs receptive evidence; no unsupported estimated vocabulary size. Settings: language selector discovered from manifest, sampling mode, timezone, export/reset. Persist settings server-side. Handle offline/unauthorized/provider failure without falsely updating progress. Public UI may display base map unauthenticated, never private progress.

## 10. Repository layout

```text
vocab-atlas/ (private)
  AGENTS.md
  docs/PLAN.md
  pyproject.toml
  src/vocab_atlas/{__main__,build,contracts,adapters}.py
  src/vocab_atlas/languages/en.py
  tests/{fixtures,test_build,test_contracts}.py
  worker/{package.json,wrangler.toml,tsconfig.json}
  worker/src/{index,auth,packs,progress,sampling,assessment,providers}.ts
  worker/migrations/0001_init.sql
  worker/tests/
  .github/workflows/{ci,publish-pack}.yml
vocab-atlas-pages/ (public)
  package.json
  src/{main,api,map,daily,practice,stats,settings,types}.ts
  src/style.css
  public/packs/index.json
  public/packs/en/...
  tests/
  .github/workflows/pages.yml
```

Paths are proposed for greenfield repositories. Split files only when responsibility warrants it; no empty modules or speculative abstractions. Shared JSON Schema/fixtures generated or copied from private canonical contract; CI checks compatibility. Keep frontend and Worker types synchronized via versioned contract, not private npm dependency. Public repo contains no Worker secrets or personal data. Private CI builds/test assets; explicit publish workflow uses least-privilege token scoped to public repo, stages allowlisted assets only; public Pages workflow builds Vite with correct base path and deploys. No scheduled full rebuild. Never publish real user evidence.

## 11. Verification and release gates

Offline: fixture pack validation, stable IDs, Unicode and inflection tests, deterministic neighbor/coordinate sanity, no missing references. Full English pack 10k unique entries; report source coverage and inspect sample clusters/neighbors manually. Synthetic second pack works without core edits; verify non-Latin search, one pronunciation variant, independent progress, sampling and assessment. Worker tests: auth rejection, cross-user/language isolation, invalid IDs, idempotency, concurrent daily selection, timezone rollover, empty pools, mastery transitions, invalid LLM output, provider failure, no transcript persistence. Frontend tests: map selection/filter/search, daily view event, settings, recording/text fallback, error states; Playwright smoke with mock API. Performance target: 10k points smooth on ordinary desktop, initial load under 5s on typical broadband (measure, do not claim until tested). No paid calls in automated tests. Live provider and microphone smoke require explicit authorization; record unverified items. Deployment requires actual Pages URL, Worker auth/CORS, D1 migration and end-to-end persistence verification. No production-ready claim until those pass.

## 12. Open decisions and constraints

User has not selected exact provider, hosting account/domain, licenses, budget or repository names. Defaults above are proposed. External setup requires credentials and authorization. Source availability and redistribution must be verified before publishing. Browser UK/US voice availability varies; recorded audio is optional later. Speech transcription is imperfect; mastery is evidence-based and approximate. 10k frequency-ranked lemmas may be too easy for advanced users; later packs can extend inventory without changing architecture. No implementation or live validation performed in this planning task.
