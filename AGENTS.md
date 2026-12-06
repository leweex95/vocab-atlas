# Vocab Atlas engineering notes

- Do not publish, deploy, download licensed sources, or call paid providers without authorization. Check `README.md` for current release blockers and `pages/ATTRIBUTION.md` plus `docs/CEFR_DATA_SOURCES.md` before redistributing data.
- Keep production business logic language-neutral. `qaa` is synthetic test data only.
- Python checks: `python -m pytest`; fixture build: `python -m vocab_atlas build --lang en --fixture --limit 100 --out dist/packs/en`.
- Worker checks: from `worker/`, run `npm ci`, `npm run typecheck`, and `npm test`.
- Pages checks: from `pages/`, run `npm ci`, `npm test`, and `npm run build`.
- Store credentials only in Worker secrets or verified Cloudflare Access; never in source, fixtures, logs, or Pages assets.
