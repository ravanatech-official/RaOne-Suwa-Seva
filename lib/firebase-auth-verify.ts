import { createRemoteJWKSet, jwtVerify } from "jose";
import firebaseAppletConfig from "../firebase-applet-config.json";

const FIREBASE_PROJECT_ID =
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID ||
  firebaseAppletConfig.projectId ||
  "ravanatek";

const FIREBASE_JWKS = createRemoteJWKSet(
  new URL(
    "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com",
  ),
);

const SAFE_UID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export interface VerifiedFirebaseCaller {
  uid: string;
  email: string;
}

export function extractBearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = /^Bearer\s+([A-Za-z0-9._-]+)$/.exec(header.trim());
  return match ? match[1] : null;
}

export async function verifyFirebaseIdToken(
  token: string,
): Promise<VerifiedFirebaseCaller> {
  const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
    issuer: `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`,
    audience: FIREBASE_PROJECT_ID,
    algorithms: ["RS256"],
    clockTolerance: 30,
  });

  const sub = typeof payload.sub === "string" ? payload.sub : "";
  const email = typeof payload.email === "string" ? payload.email : "";
  const emailVerified = payload.email_verified === true;
  const authTime = typeof payload.auth_time === "number" ? payload.auth_time : 0;

  if (!SAFE_UID_RE.test(sub)) {
    throw new Error("Invalid subject claim");
  }
  if (!email || !emailVerified) {
    throw new Error("Verified email required");
  }
  if (authTime <= 0 || authTime > Math.floor(Date.now() / 1000) + 300) {
    throw new Error("Invalid auth_time claim");
  }

  return { uid: sub, email };
}
