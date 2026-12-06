import { createWorker, type Env } from "./index";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

export async function authenticateLocal(request: Request, env: Env): Promise<string | null> {
  try {
    const target = new URL(request.url);
    const origin = request.headers.get("Origin");
    if (!origin || origin !== env.PAGES_ORIGIN) return null;
    const page = new URL(origin);
    if (target.protocol !== "http:" || page.protocol !== "http:" || !LOOPBACK.has(target.hostname) || !LOOPBACK.has(page.hostname)) return null;
    return "local-device";
  } catch { return null; }
}

export default createWorker(authenticateLocal);