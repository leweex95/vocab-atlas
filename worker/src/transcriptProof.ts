interface TranscriptClaims {
  sub: string;
  session_id: string;
  transcript: string;
  exp: number;
}

export async function createTranscriptProof(
  secret: string,
  userId: string,
  sessionId: string,
  transcript: string,
  now = Date.now(),
): Promise<string | null> {
  if (typeof secret !== "string" || secret.length < 32) return null;
  const payload = encode(new TextEncoder().encode(JSON.stringify({
    sub: userId,
    session_id: sessionId,
    transcript,
    exp: Math.floor(now / 1000) + 10 * 60,
  } satisfies TranscriptClaims)));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)));
  return `${payload}.${encode(signature)}`;
}

export async function verifyTranscriptProof(
  secret: string,
  proof: string | undefined,
  userId: string,
  sessionId: string,
  now = Date.now(),
): Promise<string | null> {
  if (typeof secret !== "string" || secret.length < 32 || !proof || proof.length > 16_000) return null;
  try {
    const [payload, encodedSignature, extra] = proof.split(".");
    if (!payload || !encodedSignature || extra) return null;
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
    const valid = await crypto.subtle.verify("HMAC", key, decodeBytes(encodedSignature).buffer as ArrayBuffer, new TextEncoder().encode(payload));
    if (!valid) return null;
    const claims = JSON.parse(new TextDecoder().decode(decodeBytes(payload))) as TranscriptClaims;
    if (claims.sub !== userId || claims.session_id !== sessionId || claims.exp <= Math.floor(now / 1000) || typeof claims.transcript !== "string") return null;
    return claims.transcript;
  } catch {
    return null;
  }
}

function encode(bytes: Uint8Array): string {
  let binary = "";
  bytes.forEach((byte) => { binary += String.fromCharCode(byte); });
  return btoa(binary).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function decodeBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "="));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}
