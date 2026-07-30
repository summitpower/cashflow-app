// Supabase Edge Function: bc-sync
// Replaces the Viktor cron. Pulls from BC API and writes to Supabase.
// Triggered by Supabase scheduled cron (daily) or HTTP POST (manual refresh from frontend).
//
// Environment variables required (set in Supabase Dashboard → Settings → Edge Functions):
//   BC_TENANT_ID         - Azure AD tenant ID
//   BC_CLIENT_ID         - App registration client ID
//   BC_CLIENT_SECRET     - App registration client secret
//   BC_COMPANY_ID        - BC company GUID
//   SUPABASE_URL         - automatically injected by Supabase
//   SUPABASE_SERVICE_ROLE_KEY - automatically injected by Supabase

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const BC_TENANT_ID    = Deno.env.get("BC_TENANT_ID")!;
const BC_CLIENT_ID    = Deno.env.get("BC_CLIENT_ID")!;
const BC_CLIENT_SECRET= Deno.env.get("BC_CLIENT_SECRET")!;
const BC_COMPANY_ID   = Deno.env.get("BC_COMPANY_ID")!;
const BC_SCOPE        = "https://api.businesscentral.dynamics.com/.default";
const BC_ENV          = "Production";
const V2              = `https://api.businesscentral.dynamics.com/v2.0/${BC_TENANT_ID}/${BC_ENV}/api/v2.0/companies(${BC_COMPANY_ID})`;

// ── Payment term calculation ─────────────────────────────────────────────────
// Patterns: "30D", "CM", "1M", "CM+14D", "1M+CM", "2M", "45D", "0D"
function applyPaymentTerms(baseDateStr: string, dueDateCalculation: string): string {
  if (!dueDateCalculation || dueDateCalculation === "" || dueDateCalculation === "0D") {
    return baseDateStr;
  }
  const base = new Date(baseDateStr + "T00:00:00Z");
  if (isNaN(base.getTime())) return baseDateStr;
  let date = new Date(base);
  const parts = dueDateCalculation.toUpperCase().split("+");
  for (const part of parts) {
    const p = part.trim();
    if (p === "CM") {
      date = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
    } else if (/^(\d+)D$/.test(p)) {
      date = new Date(date.getTime() + parseInt(p) * 86400000);
    } else if (/^(\d+)M$/.test(p)) {
      date = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + parseInt(p), date.getUTCDate()));
    }
  }
  return date.toISOString().split("T")[0];
}

// ── BC API helpers ───────────────────────────────────────────────────────────
async function getBcToken(): Promise<string> {
  const resp = await fetch(
    `https://login.microsoftonline.com/${BC_TENANT_ID}/oauth2/v2.0/token`,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: BC_CLIENT_ID,
        client_secret: BC_CLIENT_SECRET,
        scope: BC_SCOPE,
      }),
    }
  );
  if (!resp.ok) throw new Error(`BC token error: ${resp.status} ${await resp.text()}`);
  const data = await resp.json();
  return data.access_token;
}

async function bcGet(token: string, url: string): Promise<any> {
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
  });
  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`BC GET ${url} → ${resp.status}: ${text.slice(0, 300)}`);
  }
  return resp.json();
}

async function bcGetAll(token: string, url: string): Promise<any[]> {
  let all: any[] = [];
  let nextUrl: string | null = url;
  while (nextUrl) {
    const data = await bcGet(token, nextUrl);
    all = all.concat(data.value || []);
    nextUrl = data["@odata.nextLink"] || null;
  }
  return all;
}

// ── CORS ─────────────────────────────────────────────────────────────────────
// The frontend (browser) calls this function directly via fetch(), so it needs
// CORS headers on every response, plus a handled OPTIONS preflight — without
// this the browser reports a generic "failed to fetch" even though the
// function itself runs fine (curl/server-to-server calls don't hit CORS).
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

// ── Main handler ─────────────────────────────────────────────────────────────
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  // Support both GET (cron) and POST (manual refresh from frontend)
  const url = new URL(req.url);
  const forced = url.searchParams.get("forced") === "true" ||
    (req.method === "POST" && (await req.json().catch(() => ({}))).forced === true);

  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
  );

  try {
    const result = await runSync(supabase, forced);
    return new Response(JSON.stringify(result), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: result.success ? 200 : 500,
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ success: false, error: err?.message ?? String(err) }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
      status: 500,
    });
  }
});

// ── Core sync logic ──────────────────────────────────────────────────────────
async function runSync(supabase: any, forced: boolean) {
  const now = Date.now();

  // ── 0. Bank balance check (skip if forced = manual refresh) ──────────────
  if (!forced) {
    const todayBalance = await fetchTodayBankBalance(supabase);
    if (!todayBalance) {
      await updateSyncState(supabase, "skipped_no_balance",
        "Bank balance not updated yet for today — sync skipped", 0);
      console.log("Sync skipped: bank balance not yet updated for today");
      return { success: true, count: 0, skipped: true };
    }
    await upsertOpeningBalance(supabase, todayBalance);
  } else {
    // Forced: try to get bank balance but don't block
    const todayBalance = await fetchTodayBankBalance(supabase);
    if (todayBalance) await upsertOpeningBalance(supabase, todayBalance);
  }

  const token = await getBcToken();
  const entries: any[] = [];

  // ── 1. Payment terms map ─────────────────────────────────────────────────
  const paymentTermsRaw = await bcGetAll(token, `${V2}/paymentTerms`);
  const paymentTermsMap: Record<string, { code: string; due: string }> = {};
  for (const pt of paymentTermsRaw) {
    paymentTermsMap[pt.id] = { code: pt.code, due: pt.dueDateCalculation || "" };
  }

  // ── 2. Vendors map ───────────────────────────────────────────────────────
  const vendorsRaw = await bcGetAll(token, `${V2}/vendors?$select=id,number,displayName,paymentTermsId`);
  const vendorsMap: Record<string, { name: string; payTermsId: string }> = {};
  for (const v of vendorsRaw) {
    vendorsMap[v.id] = { name: v.displayName, payTermsId: v.paymentTermsId || "" };
  }

  // ── 3. Customers map ─────────────────────────────────────────────────────
  const customersRaw = await bcGetAll(token, `${V2}/customers?$select=id,number,displayName,paymentTermsId`);
  const customersMap: Record<string, { name: string; payTermsId: string }> = {};
  for (const c of customersRaw) {
    customersMap[c.id] = { name: c.displayName, payTermsId: c.paymentTermsId || "" };
  }

  // ── 4. Open Purchase Orders (outstanding lines only) ──────────────────────
  const purchaseOrders = await bcGetAll(token,
    `${V2}/purchaseOrders?$filter=status eq 'Open'&$expand=purchaseOrderLines`);
  for (const po of purchaseOrders) {
    const vendor = vendorsMap[po.vendorId] || { name: po.vendorName, payTermsId: "" };
    const vendorTerms = paymentTermsMap[vendor.payTermsId];
    for (const line of (po.purchaseOrderLines || [])) {
      const invoicedQty = line.invoicedQuantity ?? 0;
      const totalQty = line.quantity ?? 0;
      if (totalQty <= 0) continue;
      const outstandingQty = totalQty - invoicedQty;
      if (outstandingQty <= 0) continue;
      const fullAmt = line.amountIncludingTax ?? line.lineAmount ?? 0;
      if (!fullAmt) continue;
      const rawAmt = (outstandingQty / totalQty) * fullAmt;
      const amt = po.currencyCode === "USD" ? rawAmt / 0.70 : rawAmt;
      const baseDate = (line.expectedReceiptDate && !line.expectedReceiptDate.startsWith("0001"))
        ? line.expectedReceiptDate : po.orderDate;
      const cashDate = vendorTerms ? applyPaymentTerms(baseDate, vendorTerms.due) : baseDate;
      entries.push({
        entry_key: `po_line_${po.number}_${line.sequence ?? line.id}`,
        category: "purchase_orders",
        expected_date: cashDate,
        amount_inc_gst: -Math.abs(amt),
        description: (line.description ?? "").slice(0, 100),
        reference: String(po.number),
        vendor_or_customer: vendor.name,
        payment_terms_code: vendorTerms?.code ?? null,
        source_type: "purchase_order_line",
        source_id: line.id ?? null,
      });
    }
  }

  // ── 5. Open + Released Sales Orders ─────────────────────────────────────
  // BC: "Draft" = Open (unconfirmed), "Open" = Released
  const salesOrders = await bcGetAll(token,
    `${V2}/salesOrders?$filter=(status eq 'Open' or status eq 'Draft')&$select=id,number,orderDate,requestedDeliveryDate,customerId,customerName,totalAmountIncludingTax,paymentTermsId,currencyCode`);
  for (const so of salesOrders) {
    const rawAmt = so.totalAmountIncludingTax ?? 0;
    if (!rawAmt) continue;
    const amt = so.currencyCode === "USD" ? rawAmt / 0.70 : rawAmt;
    const customer = customersMap[so.customerId] || { name: so.customerName, payTermsId: so.paymentTermsId || "" };
    const termId = so.paymentTermsId || customer.payTermsId;
    const customerTerms = paymentTermsMap[termId];
    const reqDate = so.requestedDeliveryDate && !so.requestedDeliveryDate.startsWith("0001")
      ? so.requestedDeliveryDate : null;
    const baseDate = reqDate || so.orderDate;
    const cashDate = customerTerms ? applyPaymentTerms(baseDate, customerTerms.due) : baseDate;
    entries.push({
      entry_key: `so_${so.number}`,
      category: "sales_orders",
      expected_date: cashDate,
      amount_inc_gst: Math.abs(amt),
      description: `Sales Order ${so.number}`,
      reference: so.number,
      vendor_or_customer: so.customerName || customer.name,
      payment_terms_code: customerTerms?.code ?? null,
      source_type: "sales_order",
      source_id: so.id ?? null,
    });
  }

  // ── 6. Open Purchase Invoices (AP invoiced, not yet paid) ────────────────
  // Filter to last 180 days to exclude old paid-but-unclosed invoices
  const oneEightyDaysAgo = new Date(Date.now() - 180 * 86400000).toISOString().slice(0, 10);
  const purchaseInvoices = await bcGetAll(token,
    `${V2}/purchaseInvoices?$filter=status eq 'Open' and dueDate ge ${oneEightyDaysAgo}&$select=id,number,vendorInvoiceNumber,vendorId,vendorName,postingDate,dueDate,totalAmountIncludingTax,currencyCode`);
  for (const pi of purchaseInvoices) {
    const rawAmt = pi.totalAmountIncludingTax ?? 0;
    if (!rawAmt) continue;
    const amt = pi.currencyCode === "USD" ? rawAmt / 0.70 : rawAmt;
    const vendor = vendorsMap[pi.vendorId] || { name: pi.vendorName, payTermsId: "" };
    // Use BC's dueDate directly — Sophie may have amended it manually in BC
    const cashDate = (pi.dueDate && !pi.dueDate.startsWith("0001")) ? pi.dueDate : null;
    if (!cashDate) continue;
    entries.push({
      entry_key: `pi_${pi.number}`,
      category: "ap_invoices",
      expected_date: cashDate,
      amount_inc_gst: -Math.abs(amt),
      description: pi.vendorInvoiceNumber ? `Inv ${pi.vendorInvoiceNumber}` : pi.number,
      reference: pi.number,
      vendor_or_customer: vendor.name,
      payment_terms_code: null,
      source_type: "purchase_invoice",
      source_id: pi.id ?? null,
    });
  }

  // ── 7. Draft Purchase Invoices (unposted) ────────────────────────────────
  const draftPurchaseInvoices = await bcGetAll(token,
    `${V2}/purchaseInvoices?$filter=status eq 'Draft'&$select=id,number,vendorInvoiceNumber,vendorId,vendorName,postingDate,dueDate,totalAmountIncludingTax,currencyCode`);
  for (const dpi of draftPurchaseInvoices) {
    const rawAmt = dpi.totalAmountIncludingTax ?? 0;
    if (!rawAmt) continue;
    const amt = dpi.currencyCode === "USD" ? rawAmt / 0.70 : rawAmt;
    const vendor = vendorsMap[dpi.vendorId] || { name: dpi.vendorName, payTermsId: "" };
    const dueDate = (dpi.dueDate && !dpi.dueDate.startsWith("0001")) ? dpi.dueDate : null;
    if (!dueDate) continue;
    entries.push({
      entry_key: `draft_pi_${dpi.number}`,
      category: "ap_other",
      expected_date: dueDate,
      amount_inc_gst: -Math.abs(amt),
      description: dpi.vendorInvoiceNumber ? `Inv ${dpi.vendorInvoiceNumber} (unposted)` : `${dpi.number} (unposted)`,
      reference: dpi.number,
      vendor_or_customer: vendor.name,
      payment_terms_code: null,
      source_type: "purchase_invoice",
      source_id: dpi.id ?? null,
    });
  }

  // ── 8. Open Sales Invoices (AR — not yet paid) ───────────────────────────
  const salesInvoices = await bcGetAll(token,
    `${V2}/salesInvoices?$filter=status eq 'Open'&$select=id,number,customerId,customerName,dueDate,totalAmountIncludingTax,remainingAmount,paymentTermsId,currencyCode`);
  for (const si of salesInvoices) {
    const remaining = si.remainingAmount;
    const rawAmt = (remaining === undefined || remaining === null)
      ? (si.totalAmountIncludingTax ?? 0) : remaining;
    if (rawAmt <= 0) continue;
    const amt = si.currencyCode === "USD" ? rawAmt / 0.70 : rawAmt;
    const dueDate = si.dueDate && !si.dueDate.startsWith("0001") ? si.dueDate : null;
    if (!dueDate) continue;
    entries.push({
      entry_key: `si_${si.number}`,
      category: "ar_invoices",
      expected_date: dueDate,
      amount_inc_gst: Math.abs(amt),
      description: `Sales Invoice ${si.number}`,
      reference: si.number,
      vendor_or_customer: si.customerName,
      payment_terms_code: null,
      source_type: "sales_invoice",
      source_id: si.id ?? null,
    });
  }

  // ── 9. Replace all entries in Supabase ───────────────────────────────────
  const syncedAt = now;
  const rows = entries.map((e) => ({ id: crypto.randomUUID(), ...e, synced_at: syncedAt, created_at: syncedAt }));

  // Delete existing, then insert new (matches Convex replaceAllEntries behaviour)
  const { error: delError } = await supabase.from("cashflow_entries").delete().neq("id", "00000000-0000-0000-0000-000000000000");
  if (delError) throw new Error(`Delete entries failed: ${delError.message}`);

  if (rows.length > 0) {
    const CHUNK = 500;
    for (let i = 0; i < rows.length; i += CHUNK) {
      const { error: insError } = await supabase.from("cashflow_entries").insert(rows.slice(i, i + CHUNK));
      if (insError) throw new Error(`Insert entries failed: ${insError.message}`);
    }
  }

  // ── 10. Update sync state ────────────────────────────────────────────────
  await updateSyncState(supabase, "ok", null, entries.length);

  // ── 11. Save sync snapshot ────────────────────────────────────────────────
  try {
    const d = new Date(syncedAt);
    const label = `Sync — ${d.toLocaleDateString("en-AU", {
      weekday: "short", day: "numeric", month: "short", year: "numeric",
      timeZone: "Australia/Sydney",
    })}, ${d.toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Australia/Sydney" })}`;

    const totalInflow  = entries.filter(e => e.amount_inc_gst > 0).reduce((s, e) => s + e.amount_inc_gst, 0);
    const totalOutflow = entries.filter(e => e.amount_inc_gst < 0).reduce((s, e) => s + e.amount_inc_gst, 0);

    // Get latest opening balance
    const { data: balData } = await supabase
      .from("opening_balance")
      .select("total")
      .order("date", { ascending: false })
      .limit(1);
    const openingBalance = balData?.[0]?.total ?? null;

    const { error: snapError } = await supabase.from("snapshots").insert({
      label,
      trigger: "sync",
      created_at: syncedAt,
      entry_count: entries.length,
      total_inflow: totalInflow,
      total_outflow: totalOutflow,
      opening_balance: openingBalance,
      entries: entries.map(e => ({
        entry_key: e.entry_key,
        category: e.category,
        expected_date: e.expected_date,
        amount_inc_gst: e.amount_inc_gst,
        description: e.description,
        reference: e.reference,
        vendor_or_customer: e.vendor_or_customer,
        source_type: e.source_type,
      })),
    });
    if (snapError) console.error("Snapshot save failed (non-blocking):", snapError.message);
  } catch (snapErr: any) {
    console.error("Snapshot save failed (non-blocking):", snapErr?.message);
  }

  console.log(`BC sync complete: ${entries.length} entries`);
  return { success: true, count: entries.length };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function updateSyncState(supabase: any, status: string, errorMessage: string | null, entryCount: number) {
  const row = {
    key: "bc_sync",
    last_sync_at: Date.now(),
    status,
    error_message: errorMessage,
    entry_count: entryCount,
    created_at: Date.now(),
  };
  // Upsert on the key column
  const { error } = await supabase.from("sync_state").upsert(row, { onConflict: "key" });
  if (error) console.error("updateSyncState error:", error.message);
}

async function upsertOpeningBalance(supabase: any, bal: {
  businessAccount: number; saverAccount: number; debitCard: number; total: number; date: string;
}) {
  const { error } = await supabase.from("opening_balance").upsert({
    date: bal.date,
    business_account: bal.businessAccount,
    saver_account: bal.saverAccount,
    debit_card: bal.debitCard,
    total: bal.total,
    fetched_at: Date.now(),
    created_at: Date.now(),
  }, { onConflict: "date" });
  if (error) console.error("upsertOpeningBalance error:", error.message);
}

// Bank balance is now read directly from Supabase opening_balance table
// (populated by the bank email automation). The Edge Function just checks
// if today's row exists.
async function fetchTodayBankBalance(supabase: any): Promise<{
  businessAccount: number; saverAccount: number; debitCard: number; total: number; date: string;
} | null> {
  // Today in AEST (UTC+10)
  const aestNow = new Date(Date.now() + 10 * 3600000);
  const todayStr = aestNow.toISOString().split("T")[0];

  const { data, error } = await supabase
    .from("opening_balance")
    .select("business_account,saver_account,debit_card,total,date")
    .eq("date", todayStr)
    .maybeSingle();

  if (error || !data) {
    console.log(`Bank balance not in Supabase for ${todayStr}`);
    return null;
  }

  return {
    businessAccount: data.business_account,
    saverAccount: data.saver_account,
    debitCard: data.debit_card,
    total: data.total,
    date: data.date,
  };
}
