/**
 * SSRF allowlist guard for webhook URLs. Browser-safe (no Node builtins) so
 * it can run client-side before a direct webhook fetch; it is a sanity /
 * allowlist check, not a server-side SSRF boundary.
 */

function isIpv4Literal(host: string): boolean {
  const parts = host.split(".");
  return (
    parts.length === 4 &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
  );
}

function isIpv6Literal(host: string): boolean {
  // URL hostname strips brackets; an IPv6 literal always contains ":".
  return host.includes(":") && /^[0-9a-f:.]+$/i.test(host);
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata.goog",
  "169.254.169.254",
]);

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true; // link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isPrivateOrReservedIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === "::" || lower === "::1") return true;
  if (lower.startsWith("fc") || lower.startsWith("fd")) return true; // ULA
  if (lower.startsWith("fe80")) return true; // link-local
  if (lower.startsWith("::ffff:")) {
    return isPrivateOrReservedIpv4(lower.slice(7));
  }
  return false;
}

export function assertSafeWebhookUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 240) {
    throw new Error("Webhook URL must be between 1 and 240 characters.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid webhook URL syntax.");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Only HTTPS webhook URLs are allowed for security.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Webhook URL must not embed credentials.");
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localhost")
  ) {
    throw new Error("Blocked internal or metadata webhook host.");
  }

  if (isIpv4Literal(host) && isPrivateOrReservedIpv4(host)) {
    throw new Error("Private or loopback IPv4 webhook targets are blocked.");
  }
  if (isIpv6Literal(host) && isPrivateOrReservedIpv6(host)) {
    throw new Error("Private or loopback IPv6 webhook targets are blocked.");
  }

  return parsed;
}
