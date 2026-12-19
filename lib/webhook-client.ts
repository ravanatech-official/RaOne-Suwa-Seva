/**
 * Direct browser webhook dispatch (zero-cost: no server proxy).
 *
 * Delivery is fire-and-forget and may be UNCONFIRMED: Discord generally
 * allows CORS, Slack usually does not, so a CORS failure falls back to a
 * no-cors request whose result cannot be read. The Firestore auditEvents
 * record remains the system of record; the webhook is a courtesy alert.
 * The webhook URL lives in settings/pharmacy (readable by staff) — treat it
 * as semi-public and rotate it if leaked.
 */
import { assertSafeWebhookUrl } from "./security-ssrf";

export interface WebhookAlert {
  webhookUrl: string;
  action: string;
  actorName: string;
  description: string;
  target?: string;
}

export interface WebhookDispatchResult {
  /** True when the request was dispatched (confirmed or not). */
  sent: boolean;
  /** True only when the endpoint returned a readable 2xx. */
  confirmed: boolean;
  status?: number;
  error?: string;
}

function clamp(value: string, max: number): string {
  return value.trim().slice(0, max);
}

export async function sendWebhookAlert(
  alert: WebhookAlert,
): Promise<WebhookDispatchResult> {
  let safeUrl: URL;
  try {
    safeUrl = assertSafeWebhookUrl(alert.webhookUrl);
  } catch (err) {
    return {
      sent: false,
      confirmed: false,
      error: err instanceof Error ? err.message : "Blocked webhook URL",
    };
  }

  const payload = {
    action: clamp(alert.action, 48),
    actorName: clamp(alert.actorName, 120),
    description: clamp(alert.description, 600),
    ...(alert.target ? { target: clamp(alert.target, 140) } : {}),
  };
  const summary = `[RaOne Suwa Seva Alert] ${payload.action} by ${payload.actorName}: ${payload.description}${
    payload.target ? ` (${payload.target})` : ""
  }`;
  const body = JSON.stringify({
    text: summary,
    content: summary,
    event: payload,
    sentAt: new Date().toISOString(),
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(safeUrl.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      signal: controller.signal,
    });
    return res.ok
      ? { sent: true, confirmed: true, status: res.status }
      : {
          sent: true,
          confirmed: false,
          status: res.status,
          error: `Webhook endpoint returned ${res.status}.`,
        };
  } catch {
    // Likely CORS (e.g. Slack): retry fire-and-forget. no-cors only allows
    // CORS-safelisted headers, so the JSON body rides as text/plain; the
    // response is opaque and delivery cannot be confirmed.
    try {
      await fetch(safeUrl.toString(), {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body,
        signal: controller.signal,
      });
      return { sent: true, confirmed: false };
    } catch {
      return {
        sent: false,
        confirmed: false,
        error: "Webhook dispatch failed (network or timeout).",
      };
    }
  } finally {
    clearTimeout(timer);
  }
}
