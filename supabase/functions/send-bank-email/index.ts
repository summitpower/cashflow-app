// Supabase Edge Function: send-bank-email
//
// Sends the daily bank-balance email through Resend. The Resend API key and
// service-role key stay server-side. Test mode always delivers to the
// authenticated caller only and never writes email_sent_at.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const FROM_EMAIL = Deno.env.get("BANK_EMAIL_FROM") ?? "";
const FROM_NAME =
  Deno.env.get("BANK_EMAIL_FROM_NAME") ?? "Sophie Gratton | Summit Power";
const TEST_RECIPIENT = Deno.env.get("BANK_EMAIL_TEST_RECIPIENT") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const PRODUCTION_RECIPIENTS = [
  "karina.kovacs@summitpower.com.au",
  "clarrie.hocking@summitpower.com.au",
  "roger.hocking@summitpower.com.au",
  "Jeremy@pennae.com",
  "trent@pennae.com",
  "laurie@pennae.com",
  "stephen.j@joyceenterprises.com.au",
  "derek@pennae.com",
  "Julian@pennae.com",
  "sophie.gratton@summitpower.com.au",
];
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type Balance = {
  date: string;
  business_account: number;
  saver_account: number;
  debit_card: number;
  total: number;
  email_sent_at: number | null;
  note: string | null;
};

function todaySydney(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Australia/Sydney",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(p => [p.type, p.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function isBusinessDay(iso: string): boolean {
  const day = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return day !== 0 && day !== 6;
}

function fmtCurrency(value: number): string {
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Number(value) || 0);
}

function formatHeader(iso: string): string {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-AU", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
}

function previousDay(iso: string): string {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

function buildEmailHtml(data: Balance[], note: string | null): string {
  const dateHeaders = data
    .map(
      col =>
        `<th style="padding:10px 18px;text-align:right;border-bottom:2px solid #1a3a5c;color:#1a3a5c;font-size:13px;font-weight:600;">${formatHeader(col.date)}</th>`,
    )
    .join("");
  const accounts: [string, keyof Balance][] = [
    ["SPG - Business Transaction Account", "business_account"],
    ["SPG - Online Saver Account", "saver_account"],
    ["SPG - Debit Card Account", "debit_card"],
  ];
  const accountRows = accounts
    .map(
      ([name, key], index) =>
        `<tr style="background:${index % 2 ? "#f8fafc" : "#ffffff"};"><td style="padding:10px 18px;font-size:14px;color:#1e293b;white-space:nowrap;">${name}</td>${data.map(col => `<td style="padding:10px 18px;text-align:right;font-size:14px;color:#334155;">${fmtCurrency(Number(col[key]))}</td>`).join("")}</tr>`,
    )
    .join("");
  const totals = data
    .map(
      col =>
        `<td style="padding:12px 18px;text-align:right;font-size:15px;font-weight:700;color:#1a3a5c;">${fmtCurrency(col.total)}</td>`,
    )
    .join("");
  const noteHtml = note?.trim()
    ? `<div style="margin-top:12px;padding:12px 16px;background:#fef9c3;border:1px solid #fde047;border-radius:6px;font-size:13px;color:#713f12;"><strong style="color:#92400e;">Note:</strong> ${escapeHtml(note)}</div>`
    : "";
  return `<div style="font-family:'Segoe UI',Calibri,Arial,sans-serif;max-width:720px;margin:0 auto;"><p style="font-size:14px;color:#333;margin:0 0 16px;">Hi all,</p><div style="background:#1a3a5c;padding:20px 24px;border-radius:8px 8px 0 0;"><h2 style="color:#fff;margin:0;font-size:18px;font-weight:600;">Summit Power — Bank Account Daily Balances</h2><p style="color:#94a3b8;margin:6px 0 0;font-size:13px;">${formatHeader(data[0].date)} – ${formatHeader(data[data.length - 1].date)}</p></div><table style="width:100%;border-collapse:collapse;border:1px solid #e2e8f0;"><thead><tr style="background:#f1f5f9;"><th style="padding:10px 18px;text-align:left;border-bottom:2px solid #1a3a5c;color:#1a3a5c;font-size:14px;font-weight:600;">Account</th>${dateHeaders}</tr></thead><tbody>${accountRows}<tr style="background:#f1f5f9;border-top:2px solid #1a3a5c;"><td style="padding:12px 18px;font-size:15px;font-weight:700;color:#1a3a5c;">Total</td>${totals}</tr></tbody></table>${noteHtml}<p style="color:#94a3b8;font-size:11px;margin:12px 0 0;padding:0 4px;">Generated automatically by Summit Power Cash Flow app</p></div>`;
}

function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    char =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char] ?? char,
  );
}

async function sendResend(to: string[], subject: string, html: string) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: `${FROM_NAME} <${FROM_EMAIL}>`,
      to,
      subject,
      html,
    }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(
      `Resend ${response.status}: ${body.message ?? "send failed"}`,
    );
  }
  return body;
}

Deno.serve(async req => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  const headers = { ...corsHeaders, "Content-Type": "application/json" };
  const unauthorized = (error: string, status: number) =>
    new Response(JSON.stringify({ success: false, error }), {
      headers,
      status,
    });
  try {
    if (req.method !== "POST") throw new Error("POST required");
    if (!RESEND_API_KEY) throw new Error("RESEND_API_KEY is not configured");
    if (!FROM_EMAIL) throw new Error("BANK_EMAIL_FROM is not configured");

    // ── Caller authorisation ────────────────────────────────────────────────
    // JWT verification stays enabled, but a valid anon-key JWT is not an
    // identity. Accept the service-role key (scheduled sender) or a signed-in
    // user whose public.user_access row is approved.
    const token = (req.headers.get("Authorization") ?? "")
      .replace(/^Bearer\s+/i, "")
      .trim();
    if (!token) return unauthorized("Missing Authorization header", 401);
    const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const anonKey =
      Deno.env.get("SUPABASE_ANON_KEY") ??
      Deno.env.get("SUPABASE_PUBLISHABLE_KEY") ??
      "";
    let user: { email?: string | null } | null = null;
    const isServiceRole = !!SERVICE_ROLE_KEY && token === SERVICE_ROLE_KEY;
    if (!isServiceRole) {
      if (!anonKey) throw new Error("Supabase anon key is not configured");
      if (token === anonKey) {
        return unauthorized(
          "Anon key is not accepted; sign in and send your session token",
          401,
        );
      }
      const callerClient = createClient(SUPABASE_URL, anonKey, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const {
        data: { user: caller },
        error: userError,
      } = await callerClient.auth.getUser();
      if (userError || !caller) return unauthorized("Not authenticated", 401);
      const { data: approved, error: rpcError } =
        await callerClient.rpc("is_approved_user");
      if (rpcError) {
        return unauthorized(`Approval check failed: ${rpcError.message}`, 403);
      }
      if (approved !== true) {
        return unauthorized("Your access is pending approval", 403);
      }
      user = caller;
    }

    const body = (await req.json().catch(() => ({}))) as { test?: unknown };
    const test = body.test === true;
    const today = todaySydney();
    if (!isBusinessDay(today)) {
      return new Response(
        JSON.stringify({
          success: true,
          skipped: true,
          reason: "weekend",
          mode: test ? "test" : "production",
        }),
        { headers },
      );
    }

    const { data: balances, error: balanceError } = await supabase
      .from("opening_balance")
      .select(
        "date,business_account,saver_account,debit_card,total,email_sent_at,note",
      )
      .order("date", { ascending: false });
    if (balanceError) throw balanceError;
    const todayBalance = (balances ?? []).find(
      (row: Balance) => row.date === today,
    );
    if (!todayBalance) {
      return new Response(
        JSON.stringify({
          success: true,
          skipped: true,
          reason: "no_balance",
          mode: test ? "test" : "production",
        }),
        { headers },
      );
    }

    if (!balances?.length) throw new Error("No bank balances are available");
    const recent: Balance[] = [];
    let cursor = today;
    let businessDaysChecked = 0;
    while (recent.length < 5 && businessDaysChecked < 30) {
      if (isBusinessDay(cursor)) {
        const match = (balances ?? []).find(
          (row: Balance) => row.date === cursor,
        );
        if (match) recent.unshift(match);
        businessDaysChecked += 1;
      }
      cursor = previousDay(cursor);
    }
    if (recent.length === 0) throw new Error("No recent bank balances to send");
    const recipient = test ? TEST_RECIPIENT || user?.email || null : null;
    if (!recipient && test)
      throw new Error(
        "BANK_EMAIL_TEST_RECIPIENT is not configured and caller has no email",
      );
    // ── Idempotency: claim the day *before* sending ─────────────────────────
    // Two overlapping invocations (cron + manual click) could otherwise both
    // pass a read-only "already sent?" check and double-send. The conditional
    // update below is atomic: only one caller gets a returned row. If the
    // Resend call then fails we release the claim so a retry can send.
    let claimedAt: number | null = null;
    if (!test) {
      if (todayBalance.email_sent_at) {
        return new Response(
          JSON.stringify({
            success: true,
            skipped: true,
            reason: "already_sent",
            mode: "production",
          }),
          { headers },
        );
      }
      claimedAt = Date.now();
      const { data: claimed, error: claimError } = await supabase
        .from("opening_balance")
        .update({ email_sent_at: claimedAt })
        .eq("date", today)
        .is("email_sent_at", null)
        .select("date");
      if (claimError) throw claimError;
      if (!claimed || claimed.length === 0) {
        return new Response(
          JSON.stringify({
            success: true,
            skipped: true,
            reason: "already_sent",
            mode: "production",
          }),
          { headers },
        );
      }
    }

    const subject = `${test ? "[TEST] " : ""}Summit Power - Daily Bank Balances — ${formatHeader(today)}`;
    let email: { id?: string };
    try {
      email = await sendResend(
        test ? [recipient!] : PRODUCTION_RECIPIENTS,
        subject,
        buildEmailHtml(recent, todayBalance.note),
      );
    } catch (sendError) {
      if (!test && claimedAt !== null) {
        // Best-effort rollback of the claim; only clear our own claim value.
        await supabase
          .from("opening_balance")
          .update({ email_sent_at: null })
          .eq("date", today)
          .eq("email_sent_at", claimedAt);
      }
      throw sendError;
    }
    return new Response(
      JSON.stringify({
        success: true,
        mode: test ? "test" : "production",
        emailId: email.id,
        recipient,
      }),
      { headers },
    );
  } catch (error) {
    return new Response(
      JSON.stringify({
        success: false,
        error: error instanceof Error ? error.message : String(error),
      }),
      { headers, status: 500 },
    );
  }
});
