import { describe, expect, it, vi } from "vitest";
import { authenticate } from "../src/auth";
import { authenticateLocal } from "../src/local";
import type { Env } from "../src/index";

const env = { ACCESS_ISSUER: "https://team.example", ACCESS_AUD: "app-audience", ALLOWED_USERS: "reader@example.test" };

function encode(value: Uint8Array): string {
  let binary = "";
  value.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function signedToken(audience = "app-audience", issuer = env.ACCESS_ISSUER): Promise<{ token: string; jwks: object }> {
  const pair = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  const publicJwk = { ...await crypto.subtle.exportKey("jwk", pair.publicKey), kid: "test-key" };
  const header = encode(new TextEncoder().encode(JSON.stringify({ alg: "RS256", kid: "test-key" })));
  const payload = encode(new TextEncoder().encode(JSON.stringify({
    iss: issuer,
    aud: audience,
    sub: "user-123",
    email: "reader@example.test",
    exp: Math.floor(Date.now() / 1000) + 60,
  })));
  const data = new TextEncoder().encode(`${header}.${payload}`);
  const signature = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", pair.privateKey, data));
  return { token: `${header}.${payload}.${encode(signature)}`, jwks: { keys: [publicJwk] } };
}

describe("Cloudflare Access authentication", () => {
  it("accepts a verified, allowlisted JWT and returns its stable subject", async () => {
    const signed = await signedToken();
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(signed.jwks)));
    const user = await authenticate(new Request("https://api.example", { headers: { "Cf-Access-Jwt-Assertion": signed.token } }), env);
    expect(user).toBe("user-123");
    vi.unstubAllGlobals();
  });

  it("rejects an incorrect audience and an unallowlisted identity", async () => {
    const wrongAudience = await signedToken("other-audience", "https://audience-test.example");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(wrongAudience.jwks)));
    expect(await authenticate(new Request("https://api.example", { headers: { "Cf-Access-Jwt-Assertion": wrongAudience.token } }), { ...env, ACCESS_ISSUER: "https://audience-test.example" })).toBeNull();
    vi.unstubAllGlobals();
    const unallowed = await signedToken("app-audience", "https://allowlist-test.example");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(unallowed.jwks)));
    expect(await authenticate(new Request("https://api.example", { headers: { "Cf-Access-Jwt-Assertion": unallowed.token } }), { ...env, ACCESS_ISSUER: "https://allowlist-test.example", ALLOWED_USERS: "other@example.test" })).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("loopback-only development identity", () => {
  it("rejects remote requests and cross-origin browser calls", async () => {
    const localEnv = { PAGES_ORIGIN: "http://127.0.0.1:5174" } as Env;
    expect(await authenticateLocal(new Request("http://127.0.0.1:8787/v1/en/progress", { headers: { Origin: localEnv.PAGES_ORIGIN } }), localEnv)).toBe("local-device");
    expect(await authenticateLocal(new Request("https://api.example/v1/en/progress", { headers: { Origin: localEnv.PAGES_ORIGIN } }), localEnv)).toBeNull();
    expect(await authenticateLocal(new Request("http://127.0.0.1:8787/v1/en/progress", { headers: { Origin: "https://attacker.example" } }), localEnv)).toBeNull();
    expect(await authenticateLocal(new Request("http://127.0.0.1:8787/v1/en/progress"), localEnv)).toBeNull();
    expect(await authenticateLocal(new Request("http://127.0.0.1:8787/v1/en/progress", { headers: { Origin: "https://attacker.example" } }), { ...localEnv, PAGES_ORIGIN: "https://attacker.example" })).toBeNull();
  });
});
