import { NextRequest } from "next/server";
import { z } from "zod";
import { extractBearerToken, verifyFirebaseIdToken } from "@/lib/firebase-auth-verify";
import { assertSafeWebhookUrl } from "@/lib/security-ssrf";

const WebhookAlertSchema = z.object({
  webhookUrl: z.string().min(10).max(240),
  action: z.string().min(1).max(48),
  actorName: z.string().min(1).max(120),
  description: z.string().min(1).max(600),
  target: z.string().max(140).optional(),
});

const HEADERS = {
  "Cache-Control": "no-store, private",
  "X-Content-Type-Options": "nosniff",
};

export async function POST(req: NextRequest) {
  const token = extractBearerToken(req.headers.get("authorization"));
  if (!token) {
    return Response.json({ error: "Authentication required" }, { status: 401, headers: HEADERS });
  }

  try {
    await verifyFirebaseIdToken(token);
  } catch {
    return Response.json(
      { error: "Invalid or expired authentication token" },
      { status: 401, headers: HEADERS },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON payload" }, { status: 400, headers: HEADERS });
  }

  const parsed = WebhookAlertSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: parsed.error.issues[0]?.message ?? "Invalid webhook payload" },
      { status: 400, headers: HEADERS },
    );
  }

  let safeUrl: URL;
  try {
    safeUrl = assertSafeWebhookUrl(parsed.data.webhookUrl);
  } catch (err) {
    return Response.json(
      { error: err instanceof Error ? err.message : "Blocked webhook URL" },
      { status: 422, headers: HEADERS },
    );
  }

  const summary = `[RaOne Suwa Seva Alert] ${parsed.data.action} by ${parsed.data.actorName}: ${parsed.data.description}${
    parsed.data.target ? ` (${parsed.data.target})` : ""
  }`;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const upstream = await fetch(safeUrl.toString(), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text: summary,
        content: summary,
        event: parsed.data,
        sentAt: new Date().toISOString(),
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!upstream.ok) {
      return Response.json(
        { delivered: false, status: upstream.status },
        { status: 502, headers: HEADERS },
      );
    }
    return Response.json({ delivered: true }, { headers: HEADERS });
  } catch {
    return Response.json(
      { delivered: false, error: "Upstream webhook timed out or failed" },
      { status: 502, headers: HEADERS },
    );
  }
}
