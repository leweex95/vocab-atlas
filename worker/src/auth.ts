interface AccessClaims {
  iss?: string;
  aud?: string | string[];
  sub?: string;
  email?: string;
  exp?: number;
  nbf?: number;
}

export interface AuthEnvironment {
  ACCESS_ISSUER: string;
  ACCESS_AUD: string;
  ALLOWED_USERS: string;
}

interface Jwks {
  keys: Array<JsonWebKey & { kid?: string }>;
}

let cachedJwks: { issuer: string; expiresAt: number; value: Jwks } | undefined;

export async function authenticate(request: Request, env: AuthEnvironment): Promise<string | null> {
  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token || !env.ACCESS_ISSUER || !env.ACCESS_AUD || !env.ALLOWED_USERS) return null;
  const [encodedHeader, encodedClaims, encodedSignature, extra] = token.split(".");
  if (!encodedHeader || !encodedClaims || !encodedSignature || extra) return null;

  try {
    const header = JSON.parse(decode(encodedHeader)) as { alg?: string; kid?: string };
    const claims = JSON.parse(decode(encodedClaims)) as AccessClaims;
    if (header.alg !== "RS256" || !header.kid) return null;
    const jwks = await loadJwks(env.ACCESS_ISSUER);
    const jwk = jwks.keys.find((key) => key.kid === header.kid && key.kty === "RSA");
    if (!jwk) return null;
    const publicKey = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const validSignature = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      publicKey,
      decodeBytes(encodedSignature).buffer as ArrayBuffer,
      new TextEncoder().encode(`${encodedHeader}.${encodedClaims}`),
    );
    const now = Math.floor(Date.now() / 1000);
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    const allowedUsers = env.ALLOWED_USERS.split(",").map((email) => email.trim().toLocaleLowerCase()).filter(Boolean);
    if (!validSignature || claims.iss !== env.ACCESS_ISSUER || !audiences.includes(env.ACCESS_AUD)) return null;
    if (!claims.sub || !claims.email || !claims.exp || claims.exp <= now || (claims.nbf && claims.nbf > now)) return null;
    return allowedUsers.includes(claims.email.toLocaleLowerCase()) ? claims.sub : null;
  } catch {
    return null;
  }
}

async function loadJwks(issuer: string): Promise<Jwks> {
  if (cachedJwks?.issuer === issuer && cachedJwks.expiresAt > Date.now()) return cachedJwks.value;
  const response = await fetch(new URL("/cdn-cgi/access/certs", issuer));
  if (!response.ok) throw new Error("Access key lookup failed");
  const value = await response.json() as Jwks;
  if (!Array.isArray(value.keys)) throw new Error("Invalid Access key set");
  cachedJwks = { issuer, expiresAt: Date.now() + 5 * 60 * 1000, value };
  return value;
}

function decode(value: string): string {
  return new TextDecoder().decode(decodeBytes(value));
}

function decodeBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}
