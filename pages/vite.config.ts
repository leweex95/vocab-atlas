import { defineConfig } from "vite";

export default defineConfig(({ mode }) => ({
  base: process.env.VITE_BASE_PATH || "/",
  define: mode === "localapi" ? { "import.meta.env.VITE_API_BASE_URL": JSON.stringify("http://127.0.0.1:8787") } : {},
}));
