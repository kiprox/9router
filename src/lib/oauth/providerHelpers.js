import { buildKiroIdentityHeaders } from "open-sse/shared/kiroIdentity.js";

const BASE64_BLOCK_SIZE = 4;

function validateXaiOAuthEndpoint(rawUrl, field) {
  const value = String(rawUrl || "").trim();
  if (!value) throw new Error(`xai discovery ${field} is empty`);
  let parsed;
  try { parsed = new URL(value); } catch (err) {
    throw new Error(`xai discovery ${field} is invalid: ${err.message}`);
  }
  if (parsed.protocol !== "https:") throw new Error(`xai discovery ${field} must use https: ${value}`);
  const host = parsed.hostname.toLowerCase().trim();
  if (host !== "x.ai" && !host.endsWith(".x.ai")) {
    throw new Error(`xai discovery ${field} host ${host} is not on x.ai`);
  }
  return value;
}

function decodeXaiIdTokenEmail(idToken) {
  if (!idToken || typeof idToken !== "string") return undefined;
  const parts = idToken.split(".");
  if (parts.length !== 3) return undefined;
  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padding = (BASE64_BLOCK_SIZE - (base64.length % BASE64_BLOCK_SIZE)) % BASE64_BLOCK_SIZE;
    const json = Buffer.from(base64 + "=".repeat(padding), "base64").toString("utf8");
    const payload = JSON.parse(json);
    return payload.email || payload.preferred_username || payload.sub || undefined;
  } catch {
    return undefined;
  }
}

function decodeJwtPayload(jwt) {
  try {
    if (!jwt || typeof jwt !== "string") return null;
    const parts = jwt.split(".");
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const missingPadding = (BASE64_BLOCK_SIZE - (base64.length % BASE64_BLOCK_SIZE)) % BASE64_BLOCK_SIZE;
    const padded = base64 + "=".repeat(missingPadding);
    return JSON.parse(Buffer.from(padded, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

function extractEmailFromAccessToken(accessToken) {
  const payload = decodeJwtPayload(accessToken);
  if (!payload) return undefined;
  return payload.email || payload.preferred_username || payload.sub || undefined;
}

function pickString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

/**
 * Identity claims from a CodeBuddy access token (JWT).
 *
 * CodeBuddy hands back a plain JWT with no `userinfo` endpoint on the polling
 * path, so the token itself is the only source of account identity at login
 * time. Two consequences if it is ignored:
 *
 *  - `createProviderConnection` dedups OAuth rows by email, so an empty email
 *    means every re-login inserts a fresh "Account N" row instead of rotating
 *    the tokens of the existing one.
 *  - the dashboard shows "Account 1/2/3" with no way to tell accounts apart.
 *
 * Claim shapes differ per realm: the .ai (intl) token carries `email` and no
 * nickname, while the CN token carries `nickname` (the account phone) and `sub`
 * (= CodeBuddy user id, per the protocol notes). Both are handled here so the
 * callers stay realm-agnostic.
 *
 * @param {string} accessToken - JWT access token
 * @returns {{ email?: string, displayName?: string, userId?: string }}
 */
export function extractCodeBuddyAccountInfo(accessToken) {
  const payload = decodeJwtPayload(accessToken);
  if (!payload) return {};

  const preferredUsername = pickString(payload.preferred_username);
  return {
    // Only accept `preferred_username` as an email when it actually looks like
    // one — on some realms it is a bare handle, and a bogus email would break
    // the email-based dedup instead of fixing it.
    email: pickString(
      payload.email,
      payload.upn,
      preferredUsername?.includes("@") ? preferredUsername : undefined
    ),
    displayName: pickString(payload.nickname, payload.name, preferredUsername),
    userId: pickString(payload.sub, payload.user_id, payload.userId, payload.uid, payload.id),
  };
}

/**
 * Remaining lifetime of a JWT access token in seconds, derived from its `exp`
 * claim. Returns null when the token is not a JWT or carries no usable expiry.
 *
 * CodeBuddy's OAuth token response omits `expires_in` (it returns a plain JWT
 * access token + refresh token), so the token itself is the only source of
 * truth for the access-token lifetime. Without this the gateway either guessed
 * a fixed 24h window or never refreshed at all — which is why CodeBuddy
 * connections died on 401 with no recovery.
 */
export function getJwtExpiresInSeconds(accessToken) {
  const payload = decodeJwtPayload(accessToken);
  const exp = Number(payload?.exp);
  if (!Number.isFinite(exp) || exp <= 0) return null;
  const remaining = Math.floor(exp - Date.now() / 1000);
  return remaining > 0 ? remaining : null;
}

export async function fetchKiroProfileArn(accessToken) {
  if (!accessToken) return null;
  try {
    const response = await fetch("https://codewhisperer.us-east-1.amazonaws.com/ListAvailableProfiles", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
        ...buildKiroIdentityHeaders({ accessToken }),
      },
      body: JSON.stringify({ maxResults: 10 }),
    });
    if (!response.ok) return null;
    const data = await response.json();
    return data.profiles?.find((p) => p.arn?.trim())?.arn?.trim() || null;
  } catch {
    return null;
  }
}

export function extractCodexAccountInfo(idToken) {
  const payload = decodeJwtPayload(idToken);
  if (!payload) return {};
  const chatgpt = payload["https://api.openai.com/auth"] || {};
  return {
    email: payload.email,
    chatgptAccountId: chatgpt.chatgpt_account_id || payload.account_id,
    chatgptPlanType: chatgpt.chatgpt_plan_type || payload.plan_type,
  };
}

export {
  BASE64_BLOCK_SIZE,
  validateXaiOAuthEndpoint,
  decodeXaiIdTokenEmail,
  decodeJwtPayload,
  extractEmailFromAccessToken,
};
