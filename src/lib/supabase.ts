import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

export const supabase = createClient(supabaseUrl, supabaseAnonKey);

// ─── Types ────────────────────────────────────────────────────────────────────

export interface DbCashflowEntry {
  id: string;
  entry_key: string;
  category: string;
  expected_date: string;
  amount_inc_gst: number;
  description: string;
  reference: string;
  vendor_or_customer: string;
  payment_terms_code: string | null;
  source_type: string;
  source_id: string | null;
  synced_at: number;
  created_at: number;
}

export interface DbDateOverride {
  id: string;
  entry_key: string;
  original_date: string;
  override_date: string;
  amount_override: number | null;
  note: string | null;
  overridden_at: number;
  overridden_by: string | null;
  created_at: number;
}

export interface DbDeletedEntry {
  id: string;
  entry_key: string;
  deleted_at: number;
  deleted_by: string | null;
  created_at: number;
}

export interface DbOpeningBalance {
  id: string;
  date: string;
  business_account: number;
  saver_account: number;
  debit_card: number;
  total: number;
  fetched_at: number;
  email_sent_at: number | null;
  projected_total: number | null;
  note: string | null;
  created_at: number;
}

export interface DbSyncState {
  id: string;
  key: string;
  last_sync_at: number;
  status: string;
  error_message: string | null;
  entry_count: number | null;
  created_at: number;
}

export interface DbManualRecurringEntry {
  id: string;
  description: string;
  category: string;
  amount_inc_gst: number;
  start_date: string;
  recurrence: string;
  end_date: string | null;
  created_at: number;
  updated_at: number;
}

export interface DbNote {
  id: string;
  date: string;
  content: string;
  created_at: number;
  updated_at: number;
  created_by: string | null;
}

export interface DbSnapshot {
  id: string;
  label: string;
  trigger: string;
  created_at: number;
  entry_count: number;
  total_inflow: number;
  total_outflow: number;
  opening_balance: number | null;
  entries: unknown[];
}

export interface DbVarianceForecast {
  id: string;
  type: string;
  period_key: string;
  start_date: string;
  end_date: string;
  predicted_balance: number;
  note: string | null;
  created_at: number;
  updated_at: number;
  created_by: string | null;
}

// ─── Queries ──────────────────────────────────────────────────────────────────

export async function getAllEntries(): Promise<DbCashflowEntry[]> {
  const { data, error } = await supabase
    .from("cashflow_entries")
    .select("*")
    .order("expected_date", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

export async function getAllOverrides(): Promise<DbDateOverride[]> {
  const { data, error } = await supabase.from("date_overrides").select("*");
  if (error) throw error;
  return data ?? [];
}

export async function getDeletedEntryKeys(): Promise<Set<string>> {
  const { data, error } = await supabase
    .from("deleted_entries")
    .select("entry_key");
  if (error) throw error;
  return new Set((data ?? []).map(d => d.entry_key));
}

export async function getAllOpeningBalances(): Promise<DbOpeningBalance[]> {
  const { data, error } = await supabase
    .from("opening_balance")
    .select("*")
    .order("date", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function getLatestBalance(): Promise<DbOpeningBalance | null> {
  const { data, error } = await supabase
    .from("opening_balance")
    .select("*")
    .order("date", { ascending: false })
    .limit(1)
    .single();
  if (error && error.code !== "PGRST116") throw error;
  return data ?? null;
}

export async function getSyncState(): Promise<DbSyncState | null> {
  const { data, error } = await supabase
    .from("sync_state")
    .select("*")
    .eq("key", "bc_sync")
    .single();
  if (error && error.code !== "PGRST116") throw error;
  return data ?? null;
}

export async function getAllManualRecurring(): Promise<
  DbManualRecurringEntry[]
> {
  const { data, error } = await supabase
    .from("manual_recurring_entries")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function getAllNotes(): Promise<DbNote[]> {
  const { data, error } = await supabase
    .from("notes")
    .select("*")
    .order("date", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function listSnapshots(): Promise<Omit<DbSnapshot, "entries">[]> {
  const { data, error } = await supabase
    .from("snapshots")
    .select(
      "id,label,trigger,created_at,entry_count,total_inflow,total_outflow,opening_balance",
    )
    .order("created_at", { ascending: false });
  if (error) throw error;
  return data ?? [];
}

export async function getSnapshot(id: string): Promise<DbSnapshot | null> {
  const { data, error } = await supabase
    .from("snapshots")
    .select("*")
    .eq("id", id)
    .single();
  if (error && error.code !== "PGRST116") throw error;
  return data ?? null;
}

export async function getVarianceForecastsByType(
  type: string,
): Promise<DbVarianceForecast[]> {
  const { data, error } = await supabase
    .from("variance_forecasts")
    .select("*")
    .eq("type", type)
    .order("start_date", { ascending: true });
  if (error) throw error;
  return data ?? [];
}

// ─── Mutations ────────────────────────────────────────────────────────────────

export async function setDateOverride(params: {
  entryKey: string;
  originalDate: string;
  overrideDate: string;
  note?: string;
  userEmail?: string;
}): Promise<void> {
  const existing = await supabase
    .from("date_overrides")
    .select("id,amount_override")
    .eq("entry_key", params.entryKey)
    .single();

  const now = Date.now();
  if (existing.data) {
    const { error } = await supabase
      .from("date_overrides")
      .update({
        original_date: params.originalDate,
        override_date: params.overrideDate,
        note: params.note ?? null,
        overridden_at: now,
        overridden_by: params.userEmail ?? null,
      })
      .eq("id", existing.data.id);
    if (error) throw error;
  } else {
    const { error } = await supabase.from("date_overrides").insert({
      id: crypto.randomUUID(),
      entry_key: params.entryKey,
      original_date: params.originalDate,
      override_date: params.overrideDate,
      amount_override: null,
      note: params.note ?? null,
      overridden_at: now,
      overridden_by: params.userEmail ?? null,
      created_at: now,
    });
    if (error) throw error;
  }
}

export async function setAmountOverride(params: {
  entryKey: string;
  originalDate: string;
  amountOverride: number | null;
  userEmail?: string;
}): Promise<void> {
  const existing = await supabase
    .from("date_overrides")
    .select("id")
    .eq("entry_key", params.entryKey)
    .single();

  const now = Date.now();
  if (existing.data) {
    const { error } = await supabase
      .from("date_overrides")
      .update({
        amount_override: params.amountOverride,
        overridden_at: now,
        overridden_by: params.userEmail ?? null,
      })
      .eq("id", existing.data.id);
    if (error) throw error;
  } else {
    const { error } = await supabase.from("date_overrides").insert({
      id: crypto.randomUUID(),
      entry_key: params.entryKey,
      original_date: params.originalDate,
      override_date: params.originalDate,
      amount_override: params.amountOverride,
      note: null,
      overridden_at: now,
      overridden_by: params.userEmail ?? null,
      created_at: now,
    });
    if (error) throw error;
  }
}

export async function clearOverrideForEntry(entryKey: string): Promise<void> {
  const { error } = await supabase
    .from("date_overrides")
    .delete()
    .eq("entry_key", entryKey);
  if (error) throw error;
}

export async function clearAllOverrides(): Promise<void> {
  const { error } = await supabase
    .from("date_overrides")
    .delete()
    .neq("id", "");
  if (error) throw error;
}

export async function permanentlyDeleteEntry(params: {
  entryKey: string;
  userEmail?: string;
}): Promise<void> {
  const now = Date.now();
  const { error } = await supabase.from("deleted_entries").upsert(
    {
      id: crypto.randomUUID(),
      entry_key: params.entryKey,
      deleted_at: now,
      deleted_by: params.userEmail ?? null,
      created_at: now,
    },
    { onConflict: "entry_key" },
  );
  if (error) throw error;
}

export async function manualSetOpeningBalance(params: {
  date: string;
  businessAccount: number;
  saverAccount: number;
  debitCard: number;
  note?: string;
}): Promise<void> {
  const total = params.businessAccount + params.saverAccount + params.debitCard;
  const now = Date.now();
  // Keep the existing send marker and audit metadata when editing a balance.
  // A later edit must not make a successfully-sent day's email appear unsent.
  const { data: existing, error: readError } = await supabase
    .from("opening_balance")
    .select("id,email_sent_at,projected_total,created_at")
    .eq("date", params.date)
    .maybeSingle();
  if (readError) throw readError;
  const { error } = await supabase.from("opening_balance").upsert(
    {
      id: existing?.id ?? crypto.randomUUID(),
      date: params.date,
      business_account: params.businessAccount,
      saver_account: params.saverAccount,
      debit_card: params.debitCard,
      total,
      fetched_at: now,
      ...(existing
        ? {
            email_sent_at: existing.email_sent_at,
            projected_total: existing.projected_total,
          }
        : {}),
      note: params.note ?? null,
      created_at: existing?.created_at ?? now,
    },
    { onConflict: "date" },
  );
  if (error) throw error;
}

export interface BcSyncResult {
  success: boolean;
  count?: number;
  skipped?: boolean;
  reason?: string;
  error?: string;
}

/**
 * Trigger the bc-sync Edge Function.
 *
 * Uses supabase.functions.invoke so the *current session access token* is sent
 * as the Authorization bearer (the anon key must never be used as the caller
 * identity — the function authorises approved users only).
 */
export async function syncBusinessCentral(options?: {
  forced?: boolean;
}): Promise<BcSyncResult> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (!session?.access_token) {
    throw new Error("You must be signed in to run a Business Central sync");
  }
  const { data, error } = await supabase.functions.invoke<BcSyncResult>(
    "bc-sync",
    { body: { forced: options?.forced === true } },
  );
  if (error) throw error;
  if (!data?.success) throw new Error(data?.error ?? "Sync failed");
  return data;
}

export interface BankEmailResult {
  success: boolean;
  mode: "test" | "production";
  emailId?: string;
  recipient?: string;
  skipped?: boolean;
  reason?: string;
  error?: string;
}

/** Invoke the server-side Resend sender. The API key never reaches the browser. */
export async function sendBankBalanceEmail(options?: {
  test?: boolean;
}): Promise<BankEmailResult> {
  const { data, error } = await supabase.functions.invoke("send-bank-email", {
    body: { test: options?.test === true },
  });
  if (error) throw error;
  if (!data?.success && !data?.skipped) {
    throw new Error(data?.error ?? "Bank balance email failed");
  }
  return data as BankEmailResult;
}

export async function createManualRecurring(params: {
  description: string;
  category: string;
  amountIncGst: number;
  startDate: string;
  recurrence: string;
  endDate?: string;
}): Promise<void> {
  const now = Date.now();
  const { error } = await supabase.from("manual_recurring_entries").insert({
    id: crypto.randomUUID(),
    description: params.description,
    category: params.category,
    amount_inc_gst: params.amountIncGst,
    start_date: params.startDate,
    recurrence: params.recurrence,
    end_date: params.endDate ?? null,
    created_at: now,
    updated_at: now,
  });
  if (error) throw error;
}

export async function updateManualRecurring(params: {
  id: string;
  description: string;
  category: string;
  amountIncGst: number;
  startDate: string;
  recurrence: string;
  endDate?: string;
}): Promise<void> {
  const { error } = await supabase
    .from("manual_recurring_entries")
    .update({
      description: params.description,
      category: params.category,
      amount_inc_gst: params.amountIncGst,
      start_date: params.startDate,
      recurrence: params.recurrence,
      end_date: params.endDate ?? null,
      updated_at: Date.now(),
    })
    .eq("id", params.id);
  if (error) throw error;
}

export async function deleteManualRecurring(id: string): Promise<void> {
  const { error } = await supabase
    .from("manual_recurring_entries")
    .delete()
    .eq("id", id);
  if (error) throw error;
}

export async function addNote(params: {
  date: string;
  content: string;
  userEmail?: string;
}): Promise<void> {
  const now = Date.now();
  const { error } = await supabase.from("notes").insert({
    id: crypto.randomUUID(),
    date: params.date,
    content: params.content,
    created_at: now,
    updated_at: now,
    created_by: params.userEmail ?? null,
  });
  if (error) throw error;
}

export async function updateNote(params: {
  id: string;
  content: string;
}): Promise<void> {
  const { error } = await supabase
    .from("notes")
    .update({ content: params.content, updated_at: Date.now() })
    .eq("id", params.id);
  if (error) throw error;
}

export async function deleteNote(id: string): Promise<void> {
  const { error } = await supabase.from("notes").delete().eq("id", id);
  if (error) throw error;
}

export async function upsertVarianceForecast(params: {
  type: string;
  periodKey: string;
  startDate: string;
  endDate: string;
  predictedBalance: number;
  note?: string;
  userEmail?: string;
}): Promise<void> {
  const now = Date.now();
  const { error } = await supabase.from("variance_forecasts").upsert(
    {
      id: crypto.randomUUID(),
      type: params.type,
      period_key: params.periodKey,
      start_date: params.startDate,
      end_date: params.endDate,
      predicted_balance: params.predictedBalance,
      note: params.note ?? null,
      created_at: now,
      updated_at: now,
      created_by: params.userEmail ?? null,
    },
    { onConflict: "type,period_key" },
  );
  if (error) throw error;
}

export async function deleteVarianceForecast(id: string): Promise<void> {
  const { error } = await supabase
    .from("variance_forecasts")
    .delete()
    .eq("id", id);
  if (error) throw error;
}

export async function saveSnapshot(params: {
  label: string;
  trigger: string;
  entries: DbCashflowEntry[];
  overrides: DbDateOverride[];
  deletedKeys: Set<string>;
  openingBalance: number | null;
}): Promise<void> {
  const { INFLOW_KEYS } = await import("./cashflow");
  const now = Date.now();

  // Compute snapshot from visible entries
  let totalInflow = 0;
  let totalOutflow = 0;
  const snapshotEntries = params.entries
    .filter(e => !params.deletedKeys.has(e.entry_key))
    .map(e => {
      const ov = params.overrides.find(o => o.entry_key === e.entry_key);
      const amount = ov?.amount_override ?? e.amount_inc_gst;
      const date = ov?.override_date ?? e.expected_date;
      if (INFLOW_KEYS.includes(e.category as never)) totalInflow += amount;
      else totalOutflow += amount;
      return { ...e, effectiveDate: date, effectiveAmount: amount };
    });

  const { error } = await supabase.from("snapshots").insert({
    id: crypto.randomUUID(),
    label: params.label,
    trigger: params.trigger,
    created_at: now,
    entry_count: snapshotEntries.length,
    total_inflow: totalInflow,
    total_outflow: totalOutflow,
    opening_balance: params.openingBalance,
    entries: snapshotEntries,
  });
  if (error) throw error;
}

export async function deleteSnapshot(id: string): Promise<void> {
  const { error } = await supabase.from("snapshots").delete().eq("id", id);
  if (error) throw error;
}

// ─── Adapters: Supabase snake_case → camelCase for cashflow lib ───────────────

import type {
  CashflowEntry,
  DateOverride,
  ManualRecurringEntry,
} from "./cashflow";

export function toEntry(e: DbCashflowEntry): CashflowEntry {
  return {
    _id: e.id,
    entryKey: e.entry_key,
    category: e.category as CashflowEntry["category"],
    expectedDate: e.expected_date,
    amountIncGst: Number(e.amount_inc_gst),
    description: e.description,
    reference: e.reference,
    vendorOrCustomer: e.vendor_or_customer,
    paymentTermsCode: e.payment_terms_code ?? undefined,
    sourceType: e.source_type as CashflowEntry["sourceType"],
    syncedAt: e.synced_at,
  };
}

export function toOverride(o: DbDateOverride): DateOverride {
  return {
    _id: o.id,
    entryKey: o.entry_key,
    originalDate: o.original_date,
    overrideDate: o.override_date,
    amountOverride: o.amount_override ?? undefined,
    note: o.note ?? undefined,
  };
}

export function toVarianceForecast(f: DbVarianceForecast) {
  return {
    id: f.id,
    _id: f.id,
    type: f.type,
    periodKey: f.period_key,
    startDate: f.start_date,
    endDate: f.end_date,
    predictedBalance: Number(f.predicted_balance),
    note: f.note ?? undefined,
    createdAt: f.created_at,
    updatedAt: f.updated_at,
    createdBy: f.created_by ?? undefined,
  };
}

export function toRecurring(r: DbManualRecurringEntry): ManualRecurringEntry {
  return {
    _id: r.id,
    description: r.description,
    category: r.category as ManualRecurringEntry["category"],
    amountIncGst: Number(r.amount_inc_gst),
    startDate: r.start_date,
    recurrence: r.recurrence as ManualRecurringEntry["recurrence"],
    endDate: r.end_date ?? undefined,
  };
}

/** Fetch entries, overrides, deleted keys and return camelCase objects ready for cashflow lib. */
export async function fetchCashflowData(): Promise<{
  entries: CashflowEntry[];
  overrides: DateOverride[];
  deletedKeys: Set<string>;
  syncState: DbSyncState | null;
}> {
  const [rawEntries, rawOverrides, deletedKeys, syncState] = await Promise.all([
    getAllEntries(),
    getAllOverrides(),
    getDeletedEntryKeys(),
    getSyncState(),
  ]);
  return {
    entries: rawEntries.filter(e => !deletedKeys.has(e.entry_key)).map(toEntry),
    overrides: rawOverrides.map(toOverride),
    deletedKeys,
    syncState,
  };
}
