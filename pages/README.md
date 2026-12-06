# Vocab Atlas Pages

Static Vite/TypeScript frontend. Run `npm ci`, `npm test`, and `npm run build`; use `npm run dev` for local preview.

In this monorepo, first run `python scripts/setup.py` at the root. Generated English and Russian packs are gitignored; a standalone Pages release must provision both packs before building. `public/packs/index.json` is the discovery index.

Set `VITE_API_BASE_URL` only for an authorized Worker configured with Cloudflare Access and this exact Pages origin. Without it, progress is browser-local and practice is not independently assessed or saved. See the root [README](../README.md) for publication status and limitations.

