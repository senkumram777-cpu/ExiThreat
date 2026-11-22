// The iYugam Admin pass: the admin's powers here work only in a tab opened from iyugam.com/admin.html
// (Products). There, iYugam Admin's server signs a pass for "exithreat" (iYugamWebsite
// functions/adminPass.js: an Ed25519 JWT, 4 hours); the web app keeps it for that tab and sends it
// as x-iyugam-admin-pass. Without a valid one, requireAdmin refuses even the admin's sign-in.

import { createPublicKey, verify, type KeyObject } from "node:crypto";

export const ADMIN_PASS_HEADER = "x-iyugam-admin-pass";
export const ADMIN_PASS_ISSUER = "https://iyugam.com/admin";
export const ADMIN_PASS_AUDIENCE = "exithreat";

// iYugam Admin's public key (kid "1"). ADMIN_PASS_PUBLIC_KEY replaces it (the tests use their own).
const PUBLIC_KEY_1 = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAUW3/PoHmePjJXMYFtnoYMyRLbXooFqyGv9nYpgS7WkA=
-----END PUBLIC KEY-----
`;

let cached: { pem: string; key: KeyObject } | null = null;
function publicKey() {
  const pem = process.env.ADMIN_PASS_PUBLIC_KEY || PUBLIC_KEY_1;
  if (cached?.pem !== pem) cached = { pem, key: createPublicKey(pem) };
  return cached.key;
}

const json = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;

// The pass's claims when it is valid for this product now; null otherwise (never throws).
export function verifyAdminPass(token: string | undefined | null, now = Date.now()): { sub: string; exp: number } | null {
  if (!token || token.length > 2000) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  try {
    const header = json(parts[0]!);
    if (header.alg !== "EdDSA") return null;
    if (!verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), publicKey(), Buffer.from(parts[2]!, "base64url"))) return null;
    const p = json(parts[1]!);
    const t = Math.floor(now / 1000);
    if (p.iss !== ADMIN_PASS_ISSUER || p.aud !== ADMIN_PASS_AUDIENCE) return null;
    if (typeof p.exp !== "number" || p.exp <= t || typeof p.iat !== "number" || p.iat > t + 60) return null;
    return { sub: String(p.sub ?? ""), exp: p.exp };
  } catch {
    return null;
  }
}
