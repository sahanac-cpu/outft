import { NextResponse } from "next/server";
import { promises as fs } from "fs";
import path from "path";

/**
 * Website signups.
 *
 * Production: stored in Supabase (table from supabase/waitlist.sql) using the
 * service-role key, which stays server-side. Set SUPABASE_URL and
 * SUPABASE_SERVICE_ROLE_KEY in Vercel.
 *
 * Local dev without those vars: falls back to data/subscribers.json. That
 * fallback does NOT work on Vercel (read-only filesystem), which is why
 * production must use Supabase.
 */

type Kind = "waitlist" | "creator";
type Device = "ios" | "android";

type Subscriber = {
  email: string;
  handle?: string;
  kind: Kind;
  device?: Device;
  source: string;
  timestamp: string;
};

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const DATA_DIR = path.join(process.cwd(), "data");
const DATA_FILE = path.join(DATA_DIR, "subscribers.json");

type SaveResult = { ok: true; position: number | null } | { ok: false; duplicate: boolean };

async function saveToSupabase(s: Subscriber): Promise<SaveResult> {
  const headers = {
    apikey: SUPABASE_KEY!,
    Authorization: `Bearer ${SUPABASE_KEY}`,
    "Content-Type": "application/json",
  };
  const res = await fetch(`${SUPABASE_URL}/rest/v1/waitlist`, {
    method: "POST",
    headers: { ...headers, Prefer: "return=minimal" },
    body: JSON.stringify({
      email: s.email,
      handle: s.handle ?? null,
      kind: s.kind,
      device: s.device ?? null,
      source: s.source,
    }),
  });
  if (res.status === 409) return { ok: false, duplicate: true };
  if (!res.ok) {
    console.error("waitlist insert failed", res.status, await res.text());
    return { ok: false, duplicate: false };
  }

  let position: number | null = null;
  try {
    const count = await fetch(`${SUPABASE_URL}/rest/v1/waitlist?select=id&kind=eq.${s.kind}`, {
      method: "HEAD",
      headers: { ...headers, Prefer: "count=exact" },
    });
    const range = count.headers.get("content-range"); // e.g. "*/42"
    const total = range ? Number(range.split("/")[1]) : NaN;
    position = Number.isFinite(total) ? total : null;
  } catch {
    // position is decorative; ignore
  }
  return { ok: true, position };
}

async function saveToFile(s: Subscriber): Promise<SaveResult> {
  let data: { subscribers: Subscriber[] };
  try {
    data = JSON.parse(await fs.readFile(DATA_FILE, "utf8"));
  } catch {
    data = { subscribers: [] };
  }
  if (data.subscribers.some((x) => x.email === s.email && x.kind === s.kind)) {
    return { ok: false, duplicate: true };
  }
  data.subscribers.push(s);
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(DATA_FILE, JSON.stringify(data, null, 2));
  return { ok: true, position: data.subscribers.filter((x) => x.kind === s.kind).length };
}

export async function POST(request: Request) {
  let body: {
    email?: string;
    handle?: string;
    kind?: string;
    device?: string;
    source?: string;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid request" }, { status: 400 });
  }

  const email = (body.email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return NextResponse.json({ error: "Enter a valid email." }, { status: 400 });
  }

  const kind: Kind = body.kind === "creator" ? "creator" : "waitlist";
  const device: Device | undefined =
    body.device === "ios" || body.device === "android" ? body.device : undefined;

  const subscriber: Subscriber = {
    email,
    handle: (body.handle ?? "").trim().slice(0, 200) || undefined,
    kind,
    device,
    source: String(body.source ?? "join").slice(0, 40),
    timestamp: new Date().toISOString(),
  };

  let result: SaveResult;
  try {
    result = SUPABASE_URL && SUPABASE_KEY ? await saveToSupabase(subscriber) : await saveToFile(subscriber);
  } catch (e) {
    console.error("subscribe failed", e);
    result = { ok: false, duplicate: false };
  }

  if (!result.ok) {
    return result.duplicate
      ? NextResponse.json({ error: "You are already on this list.", already: true }, { status: 409 })
      : NextResponse.json({ error: "Something broke on our side. Try again in a minute." }, { status: 500 });
  }

  return NextResponse.json({
    ok: true,
    message: kind === "creator" ? "Application received." : "You're on the beta list.",
    position: result.position,
  });
}
