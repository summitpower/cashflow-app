// Cashflow utility functions shared across components

export const CATEGORIES = [
  // Inflows
  { key: "ar_invoices",      label: "AR Invoices",         code: 2100, flow: "in" },
  { key: "sales_orders",     label: "Sales Orders",        code: 2200, flow: "in" },
  { key: "inflow_other",     label: "Other",               code: 2300, flow: "in" },
  // Outflows
  { key: "ap_invoices",      label: "AP Invoices",         code: 3100, flow: "out" },
  { key: "ap_other",         label: "AP Other",            code: 3150, flow: "out" },
  { key: "purchase_orders",  label: "Purchase Orders",     code: 3200, flow: "out" },
  { key: "payroll",          label: "Payroll",             code: 3250, flow: "out" },
  { key: "rent",             label: "Rent",                code: 3300, flow: "out" },
  { key: "gst",              label: "GST",                 code: 3350, flow: "out" },
  { key: "paygw",            label: "PAYGW",               code: 3400, flow: "out" },
  { key: "paygi",            label: "PAYGI",               code: 3450, flow: "out" },
  { key: "supplier_deposits",label: "Supplier Deposits",   code: 3500, flow: "out" },
  { key: "capex",            label: "Capex",               code: 3550, flow: "out" },
  { key: "interest",         label: "Interest",            code: 3600, flow: "out" },
  { key: "outflow_other",    label: "Other",               code: 3650, flow: "out" },
  { key: "superannuation",   label: "Superannuation",      code: 3750, flow: "out" },
] as const;

export type CategoryKey = typeof CATEGORIES[number]["key"];
export type FlowType = "in" | "out";

export const INFLOW_KEYS = CATEGORIES.filter(c => c.flow === "in").map(c => c.key);
export const OUTFLOW_KEYS = CATEGORIES.filter(c => c.flow === "out").map(c => c.key);

export const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map(c => [c.key, c]));

export interface CashflowEntry {
  _id: string;
  entryKey: string;
  category: CategoryKey;
  expectedDate: string; // YYYY-MM-DD (from BC, before overrides)
  amountIncGst: number;
  description: string;
  reference: string;
  vendorOrCustomer: string;
  paymentTermsCode?: string;
  sourceType: "purchase_order_line" | "sales_order" | "purchase_invoice" | "sales_invoice" | "manual_cashflow";
  syncedAt: number;
}

export interface DateOverride {
  _id: string;
  entryKey: string;
  originalDate: string;
  overrideDate: string;
  amountOverride?: number;
  note?: string;
}

// Get effective amount for an entry (override or original)
export function effectiveAmount(entry: CashflowEntry, overrides: DateOverride[]): number {
  const ov = overrides.find(o => o.entryKey === entry.entryKey);
  return ov?.amountOverride !== undefined ? ov.amountOverride : entry.amountIncGst;
}

// Get effective date for an entry (override or original).
// Returns null if the date is in the past AND the entry is a manual_cashflow entry
// (manual past entries are excluded rather than brought forward).
export function effectiveDate(entry: CashflowEntry, overrides: DateOverride[]): string | null {
  const ov = overrides.find(o => o.entryKey === entry.entryKey);
  const date = ov ? ov.overrideDate : entry.expectedDate;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayStr = dateToStr(today);
  if (date < todayStr) {
    // Manual entries: exclude when past. BC entries: clamp to today.
    if (entry.sourceType === "manual_cashflow") return null;
    return todayStr;
  }
  return date;
}

// Format currency
export function fmtCurrency(value: number, showSign = false): string {
  const abs = Math.abs(value);
  const formatted = new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(abs);
  if (showSign && value > 0) return `+${formatted}`;
  if (value < 0) return `-${formatted}`;
  return formatted;
}

export function fmtAmount(value: number): string {
  return new Intl.NumberFormat("en-AU", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.abs(value));
}

// Get date range for the view
export function getDateRange(viewMode: "day" | "week" | "month" | "quarter"): { start: Date; end: Date; buckets: Date[] } {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Start from today (no history) — past entries are clamped to today
  const start = new Date(today);
  const end = new Date(today);
  end.setDate(end.getDate() + 90);

  const buckets: Date[] = [];

  if (viewMode === "day") {
    // Daily buckets: today + 90 forward = 91 days
    const d = new Date(start);
    while (d <= end) {
      buckets.push(new Date(d));
      d.setDate(d.getDate() + 1);
    }
  } else if (viewMode === "week") {
    // Weekly buckets (Monday start) — start from Monday of today's week
    const d = new Date(today);
    const dow = d.getDay();
    d.setDate(d.getDate() - (dow === 0 ? 6 : dow - 1));
    while (d <= end) {
      buckets.push(new Date(d));
      d.setDate(d.getDate() + 7);
    }
  } else if (viewMode === "month") {
    // Monthly buckets — start from this month
    const d = new Date(today.getFullYear(), today.getMonth(), 1);
    while (d <= end) {
      buckets.push(new Date(d));
      d.setMonth(d.getMonth() + 1);
    }
  } else {
    // Quarter: group by month
    const d = new Date(today.getFullYear(), today.getMonth(), 1);
    while (d <= end) {
      buckets.push(new Date(d));
      d.setMonth(d.getMonth() + 1);
    }
  }

  return { start, end, buckets };
}

export function bucketLabel(date: Date, viewMode: "day" | "week" | "month" | "quarter"): string {
  if (viewMode === "day") {
    return date.toLocaleDateString("en-AU", { day: "numeric", month: "short" });
  } else if (viewMode === "week") {
    const end = new Date(date);
    end.setDate(end.getDate() + 6);
    return `${date.toLocaleDateString("en-AU", { day: "numeric", month: "short" })}`;
  } else {
    return date.toLocaleDateString("en-AU", { month: "short", year: "2-digit" });
  }
}

export function dateToStr(d: Date): string {
  // Use local date components (not UTC) to avoid timezone off-by-one
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

// ── Manual Recurring Entry expansion ────────────────────────────────────────

export interface ManualRecurringEntry {
  _id: string;
  description: string;
  category: CategoryKey;
  amountIncGst: number;
  startDate: string;
  recurrence: "once" | "weekly" | "fortnightly" | "monthly" | "quarterly";
  endDate?: string;
}

/**
 * Expand a recurring manual entry into individual CashflowEntry occurrences
 * between today and today+90 days (clamping start to today if in the past).
 */
export function expandRecurringEntry(
  entry: ManualRecurringEntry,
  horizonEnd: Date,
): CashflowEntry[] {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const start = strToDate(entry.startDate);
  const end = entry.endDate ? strToDate(entry.endDate) : horizonEnd;
  const cutoff = end < horizonEnd ? end : horizonEnd;

  const results: CashflowEntry[] = [];

  if (entry.recurrence === "once") {
    // Exclude if date has passed
    if (start < today) return results;
    if (start <= cutoff) {
      results.push(makeOccurrence(entry, start, 0));
    }
    return results;
  }

  // For recurring: generate all occurrences from startDate,
  // skipping any that have already passed.
  let d = new Date(start);
  let idx = 0;

  while (d <= cutoff) {
    if (d >= today) {
      results.push(makeOccurrence(entry, new Date(d), idx));
    }
    idx++;
    d = nextOccurrence(new Date(d), entry.recurrence);
  }

  return results;
}

function makeOccurrence(
  entry: ManualRecurringEntry,
  date: Date,
  idx: number,
  keyOverride?: string,
): CashflowEntry {
  return {
    _id: `manual_${entry._id}_${idx}`,
    entryKey: keyOverride ?? `manual_${entry._id}_${idx}`,
    category: entry.category,
    expectedDate: dateToStr(date),
    amountIncGst: entry.amountIncGst,
    description: entry.description,
    reference: entry.recurrence === "once" ? "One-off" : entry.recurrence.charAt(0).toUpperCase() + entry.recurrence.slice(1),
    vendorOrCustomer: entry.description,
    sourceType: "manual_cashflow",
    syncedAt: Date.now(),
  };
}

function nextOccurrence(d: Date, recurrence: string): Date {
  const next = new Date(d);
  if (recurrence === "weekly") {
    next.setDate(next.getDate() + 7);
  } else if (recurrence === "fortnightly") {
    next.setDate(next.getDate() + 14);
  } else if (recurrence === "monthly") {
    next.setMonth(next.getMonth() + 1);
  } else if (recurrence === "quarterly") {
    next.setMonth(next.getMonth() + 3);
  }
  return next;
}

export function strToDate(s: string): Date {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, m - 1, d);
}

// Assign entry to a bucket (returns bucket start date string)
export function assignToBucket(
  dateStr: string,
  buckets: Date[],
  viewMode: "day" | "week" | "month" | "quarter"
): string | null {
  const d = strToDate(dateStr);

  if (viewMode === "day") {
    // Find exact bucket
    const match = buckets.find(b => dateToStr(b) === dateStr);
    return match ? dateToStr(match) : null;
  } else if (viewMode === "week") {
    // Find the bucket (Monday) that this date falls within
    for (let i = 0; i < buckets.length; i++) {
      const bucketStart = buckets[i];
      const bucketEnd = new Date(bucketStart);
      bucketEnd.setDate(bucketEnd.getDate() + 7);
      if (d >= bucketStart && d < bucketEnd) {
        return dateToStr(bucketStart);
      }
    }
    return null;
  } else {
    // Monthly: match year+month
    for (const b of buckets) {
      if (d.getFullYear() === b.getFullYear() && d.getMonth() === b.getMonth()) {
        return dateToStr(b);
      }
    }
    return null;
  }
}

export const BUFFER_300K = 300_000;
export const BUFFER_250K = 250_000;

// Returns true if this bucket represents a month-end column
// Day view: the date is the last day of its month
// Week view: the week (Mon-Sun) contains the last day of a month
// Month/quarter view: every column is a month-end, don't highlight
export function isMonthEndBucket(date: Date, viewMode: "day" | "week" | "month" | "quarter"): boolean {
  if (viewMode === "month" || viewMode === "quarter") return false;
  if (viewMode === "day") {
    const nextDay = new Date(date);
    nextDay.setDate(nextDay.getDate() + 1);
    return nextDay.getMonth() !== date.getMonth();
  }
  // week: check if any day Mon→Sun is the last day of its month
  for (let i = 0; i < 7; i++) {
    const d = new Date(date);
    d.setDate(d.getDate() + i);
    const next = new Date(d);
    next.setDate(next.getDate() + 1);
    if (next.getMonth() !== d.getMonth()) return true;
  }
  return false;
}

// For day view: 3-letter day name. For week view: month/day range label of the last day of month in the week.
export function dayOfWeekLabel(date: Date, viewMode: "day" | "week" | "month" | "quarter"): string | null {
  if (viewMode === "month" || viewMode === "quarter") return null;
  if (viewMode === "day") {
    return date.toLocaleDateString("en-AU", { weekday: "short" }).toUpperCase().slice(0, 3);
  }
  // week: find the last-day-of-month within this week (for month-end label)
  for (let i = 0; i < 7; i++) {
    const d = new Date(date);
    d.setDate(d.getDate() + i);
    const next = new Date(d);
    next.setDate(next.getDate() + 1);
    if (next.getMonth() !== d.getMonth()) {
      return d.toLocaleDateString("en-AU", { weekday: "short" }).toUpperCase().slice(0, 3);
    }
  }
  return date.toLocaleDateString("en-AU", { weekday: "short" }).toUpperCase().slice(0, 3);
}
