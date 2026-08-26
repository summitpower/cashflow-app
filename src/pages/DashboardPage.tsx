import * as db from "@/lib/supabase";
import type { DbOpeningBalance, DbSyncState } from "@/lib/supabase";
import type {
  CashflowEntry,
  DateOverride,
  ManualRecurringEntry,
} from "../lib/cashflow";
import {
  CATEGORIES,
  INFLOW_KEYS,
  OUTFLOW_KEYS,
  fmtCurrency,
  getDateRange,
  bucketLabel,
  dateToStr,
  strToDate,
  assignToBucket,
  effectiveDate,
  effectiveAmount,
  isMonthEndBucket,
  dayOfWeekLabel,
  expandRecurringEntry,
} from "../lib/cashflow";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
} from "recharts";
import { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { Button } from "../components/ui/button";
import { Badge } from "../components/ui/badge";
import { TooltipProvider } from "../components/ui/tooltip";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "../components/ui/popover";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { toast } from "sonner";
import { Search, X } from "lucide-react";

// ─── Summit Power red ────────────────────────────────────────────────────────
const SP_RED = "#C8102E";

// ─── Types ───────────────────────────────────────────────────────────────────
type ViewMode = "day" | "week" | "month" | "quarter";

interface BucketData {
  bucketDate: string;
  label: string;
  isToday: boolean;
  isPast: boolean;
  byCategory: Record<string, number>;
  entries: Record<string, CashflowEntry[]>;
  totalInflow: number;
  totalOutflow: number;
  netImpact: number;
  isMonthEnd: boolean;
  dayLabel: string | null;
}

// ─── Edit Entry Dialog ────────────────────────────────────────────────────────
function EditEntryDialog({
  entry,
  override,
  onClose,
  onSave,
}: {
  entry: CashflowEntry;
  override?: DateOverride;
  onClose: () => void;
  onSave: (amountOverride: number | undefined) => void;
}) {
  const isManual = entry.sourceType === "manual_cashflow";
  const currentAmt =
    override?.amountOverride !== undefined
      ? String(Math.abs(override.amountOverride))
      : String(Math.abs(entry.amountIncGst));
  const [amtStr, setAmtStr] = useState(currentAmt);

  const handleSave = () => {
    const parsed = parseFloat(amtStr.replace(/[^0-9.]/g, ""));
    if (Number.isNaN(parsed) || parsed < 0) return;
    // Preserve the sign (negative = outflow)
    const signed = entry.amountIncGst < 0 ? -parsed : parsed;
    onSave(signed);
  };

  const handleClear = () => onSave(undefined);

  return (
    <Dialog
      open
      onOpenChange={o => {
        if (!o) onClose();
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Edit Entry</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div>
            <p className="text-sm font-medium">
              {entry.vendorOrCustomer || entry.description}
            </p>
            {entry.vendorOrCustomer && entry.reference && (
              <p className="text-xs text-muted-foreground">{entry.reference}</p>
            )}
          </div>
          {isManual ? (
            <p className="text-sm text-muted-foreground">
              To edit recurring manual entries, go to the{" "}
              <strong>Manual Entries</strong> tab.
            </p>
          ) : (
            <div>
              <label className="text-sm font-medium block mb-1">
                Amount (incl. GST)
                {override?.amountOverride !== undefined && (
                  <span className="ml-2 text-xs text-muted-foreground">
                    Original: {fmtCurrency(entry.amountIncGst)}
                  </span>
                )}
              </label>
              <div className="flex gap-2">
                <span className="text-sm self-center">$</span>
                <Input
                  type="number"
                  min={0}
                  step={1}
                  value={amtStr}
                  onChange={e => setAmtStr(e.target.value)}
                  className="flex-1"
                />
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                Enter the actual amount to pay (e.g. after credits). Leave
                unchanged to keep the BC value.
              </p>
            </div>
          )}
        </div>
        <DialogFooter className="gap-2">
          {!isManual && override?.amountOverride !== undefined && (
            <Button
              variant="outline"
              onClick={handleClear}
              className="text-muted-foreground"
            >
              Reset to BC value
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          {!isManual && (
            <Button style={{ backgroundColor: SP_RED }} onClick={handleSave}>
              Save
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Move Date Dialog (multi-entry) ─────────────────────────────────────────
function MoveDateDialog({
  entries,
  onClose,
  onSave,
}: {
  entries: (CashflowEntry & { displayDate: string })[];
  onClose: () => void;
  onSave: (
    entries: { entryKey: string; originalDate: string; newDate: string }[],
  ) => void;
}) {
  const firstDate = entries[0]?.displayDate ?? "";
  const [newDate, setNewDate] = useState(firstDate);
  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>
            Move {entries.length === 1 ? "Entry" : `${entries.length} Entries`}{" "}
            to Different Date
          </DialogTitle>
        </DialogHeader>
        <div className="py-2 space-y-3">
          {entries.length === 1 ? (
            <div>
              <p className="text-sm text-muted-foreground mb-1">Entry</p>
              <p className="text-sm font-medium">
                {entries[0].vendorOrCustomer} —{" "}
                {fmtCurrency(entries[0].amountIncGst)}
              </p>
              <p className="text-xs text-muted-foreground">
                {entries[0].reference}
              </p>
            </div>
          ) : (
            <div className="max-h-36 overflow-y-auto space-y-1">
              {entries.map(e => (
                <div key={e.entryKey} className="flex justify-between text-xs">
                  <span className="text-muted-foreground truncate max-w-[180px]">
                    {e.vendorOrCustomer || e.reference}
                  </span>
                  <span className="font-mono tabular-nums">
                    {fmtCurrency(e.amountIncGst)}
                  </span>
                </div>
              ))}
            </div>
          )}
          <div>
            <label className="text-sm font-medium block mb-1">New Date</label>
            <Input
              type="date"
              value={newDate}
              onChange={e => setNewDate(e.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            style={{ backgroundColor: SP_RED }}
            onClick={() => {
              onSave(
                entries.map(e => ({
                  entryKey: e.entryKey,
                  originalDate: e.expectedDate,
                  newDate,
                })),
              );
              onClose();
            }}
          >
            Move
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Entry Detail Tooltip Content ────────────────────────────────────────────
function EntryList({
  entries,
  onMoveEntries,
  onDeleteEntry,
  onEditEntry,
  overrides,
}: {
  entries: CashflowEntry[];
  onMoveEntries: (entries: (CashflowEntry & { displayDate: string })[]) => void;
  onDeleteEntry: (entryKey: string) => void;
  onEditEntry: (entry: CashflowEntry) => void;
  overrides: DateOverride[];
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  if (!entries.length)
    return <p className="text-xs text-white/60 italic">No entries</p>;

  const toggleEntry = (key: string) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleAll = () => {
    if (selected.size === entries.length) setSelected(new Set());
    else setSelected(new Set(entries.map(e => e.entryKey)));
  };

  const handleMove = () => {
    const toMove = entries
      .filter(e => selected.has(e.entryKey))
      .map(e => ({
        ...e,
        displayDate: effectiveDate(e, overrides) ?? e.expectedDate,
      }));
    if (toMove.length) onMoveEntries(toMove);
  };

  const allChecked = selected.size === entries.length;
  const someChecked = selected.size > 0 && !allChecked;

  // Compute total of selected entries (using overridden amounts where applicable)
  const selectedTotal = useMemo(() => {
    return entries
      .filter(e => selected.has(e.entryKey))
      .reduce((sum, e) => {
        const ov = overrides.find(o => o.entryKey === e.entryKey);
        const amt =
          ov?.amountOverride !== undefined ? ov.amountOverride : e.amountIncGst;
        return sum + amt;
      }, 0);
  }, [selected, entries, overrides]);

  return (
    <div className="space-y-1">
      {/* Select all + move button header */}
      <div className="flex items-center justify-between pb-1 border-b border-white/20">
        <label className="flex items-center gap-1.5 cursor-pointer text-xs text-white/70 select-none">
          <input
            type="checkbox"
            checked={allChecked}
            ref={el => {
              if (el) el.indeterminate = someChecked;
            }}
            onChange={toggleAll}
            className="accent-white w-3 h-3"
          />
          Select all
        </label>
        {selected.size > 0 && (
          <button
            onClick={handleMove}
            className="text-[10px] bg-white/20 hover:bg-white/30 text-white px-2 py-0.5 rounded transition-colors"
          >
            Move {selected.size} →
          </button>
        )}
      </div>
      <div className="space-y-0.5 max-h-80 overflow-y-auto">
        {[...entries]
          .sort((a, b) =>
            (a.vendorOrCustomer || a.reference || "").localeCompare(
              b.vendorOrCustomer || b.reference || "",
            ),
          )
          .map(e => {
            const ov = overrides.find(o => o.entryKey === e.entryKey);
            const isDateMoved = ov && ov.overrideDate !== ov.originalDate;
            const isAmtOverridden = ov?.amountOverride !== undefined;
            const displayAmt = isAmtOverridden
              ? ov!.amountOverride!
              : e.amountIncGst;
            const isChecked = selected.has(e.entryKey);
            const isConfirming = confirmDelete === e.entryKey;
            return (
              <div
                key={e.entryKey}
                className={`flex items-start gap-2 text-xs rounded px-1 py-0.5 group ${isChecked ? "bg-white/20" : "hover:bg-white/10"}`}
              >
                <input
                  type="checkbox"
                  checked={isChecked}
                  onChange={() => toggleEntry(e.entryKey)}
                  className="accent-white w-3 h-3 flex-shrink-0 cursor-pointer mt-0.5"
                />
                <div
                  className="flex flex-col min-w-0 flex-1 cursor-pointer"
                  onClick={() => toggleEntry(e.entryKey)}
                >
                  <span className="text-white/90 truncate">
                    {e.vendorOrCustomer || e.reference}
                    {isDateMoved && (
                      <span className="ml-1 text-amber-300" title="Date moved">
                        ✦
                      </span>
                    )}
                    {isAmtOverridden && (
                      <span
                        className="ml-1 text-amber-300"
                        title="Amount overridden"
                      >
                        ✎
                      </span>
                    )}
                  </span>
                  {e.vendorOrCustomer && e.reference && (
                    <span className="text-white/50 truncate text-[10px]">
                      {e.reference}
                    </span>
                  )}
                </div>
                <span
                  className={`font-mono tabular-nums flex-shrink-0 ${displayAmt >= 0 ? "text-emerald-300" : "text-rose-300"} ${isAmtOverridden ? "underline decoration-dotted" : ""}`}
                >
                  {fmtCurrency(displayAmt)}
                </span>
                {isConfirming ? (
                  <div className="flex gap-1 flex-shrink-0">
                    <button
                      onClick={() => {
                        onDeleteEntry(e.entryKey);
                        setConfirmDelete(null);
                      }}
                      className="text-[10px] bg-rose-600 hover:bg-rose-700 text-white px-1.5 py-0.5 rounded transition-colors"
                      title="Confirm permanent delete"
                    >
                      Delete
                    </button>
                    <button
                      onClick={() => setConfirmDelete(null)}
                      className="text-[10px] bg-white/20 hover:bg-white/30 text-white px-1.5 py-0.5 rounded transition-colors"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <div className="flex gap-0.5 flex-shrink-0 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button
                      onClick={ev => {
                        ev.stopPropagation();
                        onEditEntry(e);
                      }}
                      className="text-white/60 hover:text-white px-0.5"
                      title="Edit entry"
                    >
                      ✏️
                    </button>
                    <button
                      onClick={ev => {
                        ev.stopPropagation();
                        setConfirmDelete(e.entryKey);
                      }}
                      className="text-rose-400 hover:text-rose-300 px-0.5"
                      title="Permanently delete this entry"
                    >
                      🗑
                    </button>
                  </div>
                )}
              </div>
            );
          })}
      </div>
      {/* Selected total tally */}
      {selected.size > 0 && (
        <div className="flex items-center justify-between pt-1 mt-0.5 border-t border-white/20">
          <span className="text-[10px] text-white/60">
            {selected.size} selected
          </span>
          <span
            className={`text-xs font-semibold font-mono tabular-nums ${selectedTotal >= 0 ? "text-emerald-300" : "text-rose-300"}`}
          >
            Total: {fmtCurrency(selectedTotal)}
          </span>
        </div>
      )}
    </div>
  );
}

// ─── Main Dashboard ───────────────────────────────────────────────────────────
export function DashboardPage() {
  const [entries, setEntries] = useState<CashflowEntry[]>([]);
  const [overrides, setOverrides] = useState<DateOverride[]>([]);
  const [manualRecurring, setManualRecurring] = useState<
    ManualRecurringEntry[]
  >([]);
  const [syncState, setSyncState] = useState<DbSyncState | null>(null);
  const [latestBalance, setLatestBalance] = useState<DbOpeningBalance | null>(
    null,
  );
  const [loading, setLoading] = useState(true);

  const loadData = useCallback(async () => {
    const [cashflow, balance, recurring] = await Promise.all([
      db.fetchCashflowData(),
      db.getLatestBalance(),
      db.getAllManualRecurring(),
    ]);
    setEntries(cashflow.entries);
    setOverrides(cashflow.overrides);
    setSyncState(cashflow.syncState);
    setLatestBalance(balance);
    setManualRecurring(recurring.map(db.toRecurring));
    setLoading(false);
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const [viewMode, setViewMode] = useState<ViewMode>("day");
  const [isSyncing, setIsSyncing] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [moveTargets, setMoveTargets] = useState<
    (CashflowEntry & { displayDate: string })[] | null
  >(null);
  const [expandedCell, setExpandedCell] = useState<{
    bucket: string;
    category: string;
  } | null>(null);
  const [editTarget, setEditTarget] = useState<CashflowEntry | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const [editBalance, setEditBalance] = useState(false);
  const [balanceForm, setBalanceForm] = useState({
    date: "",
    business: "",
    saver: "",
    debit: "",
  });

  // Apply overrides to get effective dates, and expand recurring manual entries
  const effectiveEntries = useMemo(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const horizonEnd = new Date(today);
    horizonEnd.setDate(horizonEnd.getDate() + 90);

    // BC entries with overrides applied (manual entries past their date are excluded)
    const bcEntries = entries
      .map(e => ({
        ...e,
        effectiveDate: effectiveDate(
          e as CashflowEntry,
          overrides as DateOverride[],
        ),
      }))
      .filter(
        (e): e is typeof e & { effectiveDate: string } =>
          e.effectiveDate !== null,
      );

    // Expand recurring manual entries into individual occurrences, applying overrides
    // (past-dated occurrences are already excluded by expandRecurringEntry)
    const manualOccurrences = manualRecurring
      .flatMap(r =>
        expandRecurringEntry(r as ManualRecurringEntry, horizonEnd).map(
          occ => ({
            ...occ,
            effectiveDate: effectiveDate(
              occ as CashflowEntry,
              overrides as DateOverride[],
            ),
          }),
        ),
      )
      .filter(
        (e): e is typeof e & { effectiveDate: string } =>
          e.effectiveDate !== null,
      );

    return [...bcEntries, ...manualOccurrences];
  }, [entries, overrides, manualRecurring]);

  // Date range and buckets
  const { buckets } = useMemo(() => getDateRange(viewMode), [viewMode]);
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  // Build bucket data
  const bucketData = useMemo((): BucketData[] => {
    return buckets.map(bucketDate => {
      const bucketStr = dateToStr(bucketDate);
      const isToday = bucketStr === dateToStr(today);
      const isPast = bucketDate < today;

      const byCategory: Record<string, number> = {};
      const entryGroups: Record<string, CashflowEntry[]> = {};

      for (const entry of effectiveEntries) {
        const assigned = assignToBucket(entry.effectiveDate, buckets, viewMode);
        if (assigned !== bucketStr) continue;
        const cat = entry.category;
        // Use amount override if set
        const amt = effectiveAmount(
          entry as CashflowEntry,
          overrides as DateOverride[],
        );
        byCategory[cat] = (byCategory[cat] ?? 0) + amt;
        if (!entryGroups[cat]) entryGroups[cat] = [];
        entryGroups[cat].push(entry as CashflowEntry);
      }

      const totalInflow = INFLOW_KEYS.reduce(
        (s, k) => s + (byCategory[k] ?? 0),
        0,
      );
      const totalOutflow = OUTFLOW_KEYS.reduce(
        (s, k) => s + (byCategory[k] ?? 0),
        0,
      );

      return {
        bucketDate: bucketStr,
        label: bucketLabel(bucketDate, viewMode),
        isToday,
        isPast,
        byCategory,
        entries: entryGroups,
        totalInflow,
        totalOutflow: Math.abs(totalOutflow),
        netImpact: totalInflow + totalOutflow, // outflow is negative
        isMonthEnd: isMonthEndBucket(bucketDate, viewMode),
        dayLabel: dayOfWeekLabel(bucketDate, viewMode),
      };
    });
  }, [buckets, viewMode, effectiveEntries, overrides, today]);

  // Running balance
  // Opening balance = total of all 3 accounts (Business + Saver + Debit Card)
  const openingBalance = latestBalance?.total ?? 0;
  // Static accounts (Saver + Debit Card) excluded from closing balance — these don't move with daily cash flow
  const staticAccounts =
    (latestBalance?.saver_account ?? 0) + (latestBalance?.debit_card ?? 0);
  const runningBalances = useMemo(() => {
    let balance = openingBalance;
    // Run up to today with actuals
    const result: Record<string, number> = {};
    for (const b of bucketData) {
      const bucketDate = strToDate(b.bucketDate);
      if (bucketDate < today) {
        // Past buckets: just accumulate
        balance += b.netImpact;
        result[b.bucketDate] = balance;
      } else {
        // Today and forward: forecast
        balance += b.netImpact;
        result[b.bucketDate] = balance;
      }
    }
    return result;
  }, [bucketData, openingBalance, today]);

  // Chart data (show net impact per bucket with running balance line)
  const chartData = useMemo(
    () =>
      bucketData.map(b => ({
        label: b.label,
        bucket: b.bucketDate,
        inflow: b.totalInflow,
        outflow: -b.totalOutflow,
        netImpact: b.netImpact,
        balance: runningBalances[b.bucketDate] ?? 0,
        isToday: b.isToday,
        isPast: b.isPast,
      })),
    [bucketData, runningBalances],
  );

  const handleSync = useCallback(async () => {
    setIsSyncing(true);
    try {
      // Call the Edge Function to pull fresh BC data into Supabase.
      // functions.invoke sends the *current user session* access token (falling
      // back to the anon key only when signed out), so the function can check
      // the caller is an approved user instead of trusting the public anon key.
      const result = await db.syncBusinessCentral({ forced: true });
      // Now reload from Supabase
      await loadData();
      toast.success(`BC data synced — ${result.count ?? 0} entries updated`);
    } catch (e: any) {
      toast.error(`Sync error: ${e.message}`);
    } finally {
      setIsSyncing(false);
    }
  }, [loadData]);

  const handleResetAllOverrides = useCallback(async () => {
    setIsResetting(true);
    try {
      await db.clearAllOverrides();
      await loadData();
      toast.success("All overrides reset — dates & amounts back to BC values");
      setConfirmResetAll(false);
    } catch {
      toast.error("Failed to reset overrides");
    } finally {
      setIsResetting(false);
    }
  }, [loadData]);

  const handleMoveEntries = useCallback(
    async (
      moves: { entryKey: string; originalDate: string; newDate: string }[],
    ) => {
      try {
        await Promise.all(
          moves.map(({ entryKey, originalDate, newDate }) =>
            db.setDateOverride({
              entryKey,
              originalDate,
              overrideDate: newDate,
            }),
          ),
        );
        await loadData();
        toast.success(
          moves.length === 1
            ? `Entry moved to ${moves[0].newDate}`
            : `${moves.length} entries moved to ${moves[0].newDate}`,
        );
      } catch {
        toast.error("Failed to move entries");
      }
    },
    [loadData],
  );

  const handleSaveEdit = useCallback(
    async (entry: CashflowEntry, amountOverride: number | undefined) => {
      try {
        await db.setAmountOverride({
          entryKey: entry.entryKey,
          originalDate: entry.expectedDate,
          amountOverride: amountOverride ?? null,
        });
        await loadData();
        if (amountOverride !== undefined) {
          toast.success(`Amount updated to ${fmtCurrency(amountOverride)}`);
        } else {
          toast.success("Amount reset to BC value");
        }
        setEditTarget(null);
      } catch (e: any) {
        toast.error("Failed to save edit");
      }
    },
    [loadData],
  );

  const lastSyncedAt = syncState?.last_sync_at
    ? new Date(syncState.last_sync_at).toLocaleString("en-AU", {
        timeZone: "Australia/Sydney",
        dateStyle: "short",
        timeStyle: "short",
      })
    : null;

  // ── Search ──────────────────────────────────────────────────────────────────
  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return effectiveEntries
      .filter(e => {
        const vendor = (e.vendorOrCustomer ?? "").toLowerCase();
        const ref = (e.reference ?? "").toLowerCase();
        const desc = (e.description ?? "").toLowerCase();
        return vendor.includes(q) || ref.includes(q) || desc.includes(q);
      })
      .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate))
      .slice(0, 50);
  }, [searchQuery, effectiveEntries]);

  // Visible columns: limit to non-empty or near today
  // For day view: show all 98, but let table scroll
  // For other views: show all buckets

  const VIEW_OPTIONS: { key: ViewMode; label: string }[] = [
    { key: "day", label: "Day" },
    { key: "week", label: "Week" },
    { key: "month", label: "Month" },
    { key: "quarter", label: "3 Month" },
  ];

  // loading already defined above

  return (
    <TooltipProvider>
      <div className="flex flex-col h-full">
        {/* ─── Header ──────────────────────────────────────────────────── */}
        <div className="flex items-center justify-between px-6 py-4 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 sticky top-0 z-10">
          <div className="flex items-center gap-3">
            <div
              className="w-7 h-7 rounded-md flex items-center justify-center text-white text-xs font-black"
              style={{ backgroundColor: SP_RED }}
            >
              SP
            </div>
            <div>
              <h1 className="text-base font-semibold leading-tight">
                Cash Flow Forecast
              </h1>
              <p className="text-xs text-muted-foreground">
                Summit Power · incl. GST
                {lastSyncedAt && ` · Last synced ${lastSyncedAt}`}
                {syncState?.status === "error" && (
                  <span className="text-destructive ml-1">⚠ Sync error</span>
                )}
                {syncState?.status === "skipped_no_balance" && (
                  <span className="text-amber-500 ml-1">
                    ⏸ No balance entered yet today
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* View mode pills */}
            <div className="flex rounded-lg border bg-muted/40 p-0.5 gap-0.5">
              {VIEW_OPTIONS.map(v => (
                <button
                  key={v.key}
                  onClick={() => setViewMode(v.key)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-all ${
                    viewMode === v.key
                      ? "bg-background shadow text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {v.label}
                </button>
              ))}
            </div>

            {/* Search */}
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground pointer-events-none" />
              <input
                ref={searchRef}
                type="text"
                placeholder="Search vendor or ref…"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="h-8 w-48 rounded-md border bg-background pl-8 pr-7 text-xs outline-none focus:ring-1 focus:ring-ring transition-all"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              )}
            </div>

            {/* Reset all overrides */}
            {overrides.length > 0 &&
              (confirmResetAll ? (
                <div className="flex items-center gap-1">
                  <span className="text-xs text-muted-foreground">
                    Reset {overrides.length} override
                    {overrides.length !== 1 ? "s" : ""}?
                  </span>
                  <Button
                    size="sm"
                    variant="destructive"
                    onClick={handleResetAllOverrides}
                    disabled={isResetting}
                    className="text-xs h-7 px-2"
                  >
                    {isResetting ? "Resetting…" : "Yes, reset all"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirmResetAll(false)}
                    className="text-xs h-7 px-2"
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirmResetAll(true)}
                  className="text-xs text-muted-foreground"
                  title="Clear all date & amount overrides (restore BC original values)"
                >
                  ✦ Reset {overrides.length} override
                  {overrides.length !== 1 ? "s" : ""}
                </Button>
              ))}
            <Button
              size="sm"
              variant="outline"
              onClick={handleSync}
              disabled={isSyncing}
              className="text-xs"
            >
              {isSyncing ? "Syncing…" : "↺ Refresh BC"}
            </Button>
          </div>
        </div>

        {/* ─── Search Results Panel ─────────────────────────────────────── */}
        {searchQuery.trim() && (
          <div className="border-b bg-muted/30 px-6 py-3">
            {searchResults.length === 0 ? (
              <p className="text-xs text-muted-foreground italic">
                No entries matching "{searchQuery}"
              </p>
            ) : (
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground mb-2">
                  {searchResults.length} result
                  {searchResults.length !== 1 ? "s" : ""} for "{searchQuery}"
                  {searchResults.length === 50 && " (showing first 50)"}
                </p>
                <div className="max-h-64 overflow-y-auto space-y-1 pr-1">
                  {searchResults.map(e => {
                    const cat = CATEGORIES.find(c => c.key === e.category);
                    const isInflow = cat?.flow === "in";
                    const amt = effectiveAmount(e, overrides as DateOverride[]);
                    return (
                      <div
                        key={`${e.entryKey}_${e.effectiveDate}`}
                        className="flex items-center gap-3 rounded-md bg-background border px-3 py-2 text-xs"
                      >
                        <span className="font-medium w-28 shrink-0 text-muted-foreground">
                          {e.effectiveDate.split("-").reverse().join("-")}
                        </span>
                        <span className="flex-1 font-medium truncate">
                          {e.vendorOrCustomer || e.description}
                        </span>
                        {e.reference && e.reference !== e.vendorOrCustomer && (
                          <span className="text-muted-foreground shrink-0">
                            {e.reference}
                          </span>
                        )}
                        <span className="shrink-0 text-muted-foreground">
                          {cat?.label ?? e.category}
                        </span>
                        <span
                          className={`shrink-0 font-semibold tabular-nums ${isInflow ? "text-green-600" : "text-red-600"}`}
                        >
                          {isInflow ? "+" : "-"}
                          {fmtCurrency(Math.abs(amt))}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex-1 overflow-auto px-6 py-4 space-y-5">
          {/* ─── KPI strip ──────────────────────────────────────────────── */}
          {latestBalance && (
            <div className="space-y-2">
              <div className="grid grid-cols-4 gap-3">
                {[
                  {
                    label: "Business (001)",
                    value: latestBalance.business_account,
                    date: latestBalance.date,
                  },
                  {
                    label: "Online Saver (002)",
                    value: latestBalance.saver_account,
                    date: latestBalance.date,
                  },
                  {
                    label: "Debit Card (003)",
                    value: latestBalance.debit_card,
                    date: latestBalance.date,
                  },
                  {
                    label: "Total Balance",
                    value: latestBalance.total,
                    highlight: true,
                  },
                ].map(kpi => (
                  <div
                    key={kpi.label}
                    className={`rounded-xl border p-4 ${kpi.highlight ? "border-[#C8102E]/30 bg-[#C8102E]/5" : "bg-card"}`}
                  >
                    <p className="text-xs text-muted-foreground">{kpi.label}</p>
                    <p
                      className={`text-xl font-bold tabular-nums mt-0.5 ${kpi.highlight ? "text-[#C8102E]" : ""}`}
                    >
                      {fmtCurrency(kpi.value)}
                    </p>
                    {kpi.date && (
                      <p className="text-xs text-muted-foreground mt-0.5">
                        as at {kpi.date}
                      </p>
                    )}
                  </div>
                ))}
              </div>
              <div className="flex justify-end">
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-xs text-muted-foreground h-7 px-2 gap-1"
                  onClick={() => {
                    setBalanceForm({
                      date: latestBalance.date,
                      business: String(latestBalance.business_account),
                      saver: String(latestBalance.saver_account),
                      debit: String(latestBalance.debit_card),
                    });
                    setEditBalance(true);
                  }}
                >
                  ✏️ Edit balances
                </Button>
              </div>
            </div>
          )}

          {/* ─── Edit Balance Dialog ─────────────────────────────────────── */}
          <Dialog open={editBalance} onOpenChange={setEditBalance}>
            <DialogContent className="sm:max-w-sm">
              <DialogHeader>
                <DialogTitle>Update Bank Balances</DialogTitle>
                <DialogDescription>
                  Enter today's account balances manually.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 py-2">
                <div className="grid gap-1.5">
                  <label className="text-xs font-medium">Date</label>
                  <input
                    type="date"
                    value={balanceForm.date}
                    onChange={e =>
                      setBalanceForm(f => ({ ...f, date: e.target.value }))
                    }
                    className="h-8 w-full rounded-md border bg-background px-3 text-xs outline-none focus:ring-1 focus:ring-ring"
                  />
                </div>
                <div className="grid gap-1.5">
                  <label className="text-xs font-medium">
                    Business Transaction (001)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={balanceForm.business}
                    onChange={e =>
                      setBalanceForm(f => ({ ...f, business: e.target.value }))
                    }
                    className="h-8 w-full rounded-md border bg-background px-3 text-xs outline-none focus:ring-1 focus:ring-ring"
                    placeholder="0.00"
                  />
                </div>
                <div className="grid gap-1.5">
                  <label className="text-xs font-medium">
                    Online Saver (002)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={balanceForm.saver}
                    onChange={e =>
                      setBalanceForm(f => ({ ...f, saver: e.target.value }))
                    }
                    className="h-8 w-full rounded-md border bg-background px-3 text-xs outline-none focus:ring-1 focus:ring-ring"
                    placeholder="0.00"
                  />
                </div>
                <div className="grid gap-1.5">
                  <label className="text-xs font-medium">
                    Debit Card (003)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={balanceForm.debit}
                    onChange={e =>
                      setBalanceForm(f => ({ ...f, debit: e.target.value }))
                    }
                    className="h-8 w-full rounded-md border bg-background px-3 text-xs outline-none focus:ring-1 focus:ring-ring"
                    placeholder="0.00"
                  />
                </div>
                {balanceForm.business &&
                  balanceForm.saver &&
                  balanceForm.debit && (
                    <p className="text-xs text-muted-foreground border rounded-md px-3 py-2 bg-muted/30">
                      Total:{" "}
                      <strong>
                        {fmtCurrency(
                          (parseFloat(balanceForm.business) || 0) +
                            (parseFloat(balanceForm.saver) || 0) +
                            (parseFloat(balanceForm.debit) || 0),
                        )}
                      </strong>
                    </p>
                  )}
              </div>
              <DialogFooter>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setEditBalance(false)}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  style={{ backgroundColor: "#C8102E" }}
                  disabled={!balanceForm.date || !balanceForm.business}
                  onClick={async () => {
                    try {
                      await db.manualSetOpeningBalance({
                        date: balanceForm.date,
                        businessAccount: parseFloat(balanceForm.business) || 0,
                        saverAccount: parseFloat(balanceForm.saver) || 0,
                        debitCard: parseFloat(balanceForm.debit) || 0,
                      });
                      if (
                        balanceForm.date ===
                        new Date().toLocaleDateString("en-CA", {
                          timeZone: "Australia/Sydney",
                        })
                      ) {
                        try {
                          await db.sendBankBalanceEmail();
                        } catch {
                          toast.warning(
                            "Balance saved, but the email could not be sent yet.",
                          );
                        }
                      }
                      await loadData();
                      setEditBalance(false);
                      toast.success("Bank balances updated!");
                    } catch {
                      toast.error("Failed to update bank balances.");
                    }
                  }}
                >
                  Save
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

          {/* ─── Grid table ─────────────────────────────────────────────── */}
          <div className="rounded-xl border bg-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  {/* Day-of-week row (shown for day and week views) */}
                  {bucketData.some(b => b.dayLabel !== null) && (
                    <tr className="border-b bg-muted/20">
                      <th className="sticky left-0 bg-muted/20 z-10" />
                      {bucketData.map(b => (
                        <th
                          key={b.bucketDate}
                          className={`px-2 py-1 text-center text-[10px] font-bold tracking-widest ${
                            b.isMonthEnd
                              ? "bg-amber-50 text-amber-700 dark:bg-amber-950/30 dark:text-amber-400"
                              : b.isToday
                                ? "text-[#C8102E]"
                                : b.isPast
                                  ? "text-muted-foreground/40"
                                  : "text-muted-foreground/60"
                          }`}
                        >
                          {b.dayLabel ?? ""}
                        </th>
                      ))}
                    </tr>
                  )}
                  {/* Date header row */}
                  <tr className="border-b bg-muted/40">
                    <th className="text-left px-4 py-2.5 font-semibold text-muted-foreground sticky left-0 bg-muted/40 min-w-[180px] z-10">
                      Account
                    </th>
                    {bucketData.map(b => (
                      <th
                        key={b.bucketDate}
                        className={`px-2 py-2.5 text-center font-medium min-w-[80px] whitespace-nowrap ${
                          b.isMonthEnd
                            ? "bg-amber-50 dark:bg-amber-950/20 border-x border-amber-200 dark:border-amber-800"
                            : ""
                        } ${
                          b.isToday
                            ? "text-[#C8102E] font-semibold"
                            : b.isPast
                              ? "text-muted-foreground/60"
                              : "text-foreground"
                        }`}
                      >
                        {b.label}
                        {b.isToday && (
                          <span className="ml-1 text-[10px] bg-[#C8102E] text-white px-1 rounded">
                            Today
                          </span>
                        )}
                        {b.isMonthEnd && !b.isToday && (
                          <span className="block text-[9px] text-amber-600 dark:text-amber-400 font-semibold tracking-wide mt-0.5">
                            MTH END
                          </span>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {/* ── Opening Balance ──── */}
                  <tr className="border-b bg-blue-50/30 dark:bg-blue-950/20">
                    <td className="px-4 py-2 font-semibold sticky left-0 bg-blue-50/30 dark:bg-blue-950/20 z-10">
                      Opening Balance
                    </td>
                    {bucketData.map((b, i) => (
                      <td
                        key={b.bucketDate}
                        className={`px-2 py-2 text-center font-mono tabular-nums font-semibold text-blue-700 dark:text-blue-300 ${b.isMonthEnd ? "bg-amber-50/60 dark:bg-amber-950/10 border-x border-amber-100 dark:border-amber-900/40" : ""}`}
                      >
                        {i === 0 && openingBalance
                          ? fmtCurrency(openingBalance)
                          : ""}
                      </td>
                    ))}
                  </tr>

                  {/* ── INFLOWS header ──── */}
                  <tr
                    className="border-b"
                    style={{ backgroundColor: "rgba(16, 185, 129, 0.05)" }}
                  >
                    <td colSpan={bucketData.length + 1} className="px-4 py-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-600">
                        INFLOWS
                      </span>
                    </td>
                  </tr>

                  {CATEGORIES.filter(c => c.flow === "in").map(cat => (
                    <CategoryRow
                      key={cat.key}
                      cat={cat}
                      bucketData={bucketData}
                      overrides={overrides as DateOverride[]}
                      expandedCell={expandedCell}
                      setExpandedCell={setExpandedCell}
                      onMoveEntries={setMoveTargets}
                      onDeleteEntry={async key => {
                        await db.permanentlyDeleteEntry({ entryKey: key });
                        await loadData();
                      }}
                      onEditEntry={setEditTarget}
                    />
                  ))}

                  {/* ── Total Inflow ──── */}
                  <SummaryRow
                    label="Total Inflow"
                    bucketData={bucketData}
                    getValue={b => b.totalInflow}
                    className="font-bold text-emerald-700 dark:text-emerald-400 border-t-2 border-emerald-200 dark:border-emerald-800"
                    isPositive
                  />

                  {/* ── OUTFLOWS header ──── */}
                  <tr
                    className="border-b"
                    style={{ backgroundColor: "rgba(244, 63, 94, 0.05)" }}
                  >
                    <td colSpan={bucketData.length + 1} className="px-4 py-1.5">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-rose-600">
                        OUTFLOWS
                      </span>
                    </td>
                  </tr>

                  {CATEGORIES.filter(
                    c =>
                      c.flow === "out" &&
                      !["paygi", "supplier_deposits", "interest"].includes(
                        c.key,
                      ),
                  ).map(cat => (
                    <CategoryRow
                      key={cat.key}
                      cat={cat}
                      bucketData={bucketData}
                      overrides={overrides as DateOverride[]}
                      expandedCell={expandedCell}
                      setExpandedCell={setExpandedCell}
                      onMoveEntries={setMoveTargets}
                      onDeleteEntry={async key => {
                        await db.permanentlyDeleteEntry({ entryKey: key });
                        await loadData();
                      }}
                      onEditEntry={setEditTarget}
                    />
                  ))}

                  {/* ── Total Outflows ──── */}
                  <SummaryRow
                    label="Total Outflows"
                    bucketData={bucketData}
                    getValue={b => b.totalOutflow}
                    className="font-bold text-rose-700 dark:text-rose-400 border-t-2 border-rose-200 dark:border-rose-800"
                    isNegative
                  />

                  {/* ── Net Impact ──── */}
                  <SummaryRow
                    label="Net Impact"
                    bucketData={bucketData}
                    getValue={b => b.netImpact}
                    className="font-bold border-t-2"
                    dynamic
                  />

                  {/* ── Closing Balance (all 3 accounts) ──── */}
                  <tr className="border-b bg-blue-50/40 dark:bg-blue-950/30">
                    <td className="px-4 py-2 font-bold sticky left-0 bg-blue-50/40 dark:bg-blue-950/30 z-10">
                      Closing Balance
                    </td>
                    {bucketData.map(b => {
                      const bal = runningBalances[b.bucketDate] ?? 0;
                      return (
                        <td
                          key={b.bucketDate}
                          className={`px-2 py-2 text-center font-mono tabular-nums font-semibold ${bal >= 0 ? "text-blue-700 dark:text-blue-300" : "text-rose-600"} ${b.isMonthEnd ? "bg-amber-50/80 dark:bg-amber-950/20 border-x border-amber-200 dark:border-amber-800" : ""}`}
                        >
                          {fmtCurrency(bal)}
                        </td>
                      );
                    })}
                  </tr>

                  {/* ── Closing Balance excl. Saver & Debit Card ──── */}
                  {staticAccounts > 0 && (
                    <tr className="border-b bg-blue-50/20 dark:bg-blue-950/15">
                      <td className="px-4 py-2 font-semibold sticky left-0 bg-blue-50/20 dark:bg-blue-950/15 z-10">
                        <span>Closing Balance</span>
                        <span className="block text-[10px] font-normal text-muted-foreground">
                          excl. Saver &amp; Debit Card
                        </span>
                      </td>
                      {bucketData.map(b => {
                        const bal =
                          (runningBalances[b.bucketDate] ?? 0) - staticAccounts;
                        const colorCls =
                          bal < 80000
                            ? "text-rose-600 font-bold"
                            : "text-blue-700 dark:text-blue-300";
                        return (
                          <td
                            key={b.bucketDate}
                            className={`px-2 py-2 text-center font-mono tabular-nums font-semibold ${colorCls} ${b.isMonthEnd ? "bg-amber-50/80 dark:bg-amber-950/20 border-x border-amber-200 dark:border-amber-800" : ""}`}
                          >
                            {fmtCurrency(bal)}
                          </td>
                        );
                      })}
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* ─── Legend ─────────────────────────────────────────────────── */}
          <div className="flex gap-4 text-xs text-muted-foreground items-center">
            <span>✦ = date moved manually</span>
            <span>
              Click any figure → tick entries → Move selected to different date
            </span>
            {entries.some(e => e.sourceType === "manual_cashflow") && (
              <Badge variant="outline" className="text-xs">
                Includes manual entries
              </Badge>
            )}
          </div>

          {/* ─── Chart ───────────────────────────────────────────────────── */}
          <div className="rounded-xl border bg-card p-4">
            <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-3">
              Net Cash Impact by{" "}
              {viewMode === "day"
                ? "Day"
                : viewMode === "week"
                  ? "Week"
                  : viewMode === "month"
                    ? "Month"
                    : "Month"}
            </p>
            {loading ? (
              <div className="h-48 flex items-center justify-center text-muted-foreground text-sm">
                Loading…
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={200}>
                <BarChart
                  data={chartData}
                  margin={{ top: 4, right: 8, left: 8, bottom: 4 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    className="stroke-border"
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                    interval={viewMode === "day" ? 6 : 0}
                  />
                  <YAxis
                    tickFormatter={v => `$${Math.abs(v / 1000)}k`}
                    tick={{ fontSize: 10, fill: "var(--muted-foreground)" }}
                    width={48}
                  />
                  <Tooltip
                    formatter={(value: number, name: string) => [
                      fmtCurrency(value),
                      name === "inflow"
                        ? "Inflow"
                        : name === "outflow"
                          ? "Outflow"
                          : "Net",
                    ]}
                    contentStyle={{ fontSize: 11, borderRadius: 6 }}
                  />
                  <ReferenceLine y={0} stroke="var(--border)" />
                  <Bar
                    dataKey="inflow"
                    name="Inflow"
                    fill="#10b981"
                    radius={[2, 2, 0, 0]}
                  />
                  <Bar
                    dataKey="outflow"
                    name="Outflow"
                    fill="#f43f5e"
                    radius={[2, 2, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* ─── Move Date Dialog ─────────────────────────────────────────── */}
      {moveTargets && moveTargets.length > 0 && (
        <MoveDateDialog
          entries={moveTargets}
          onClose={() => setMoveTargets(null)}
          onSave={moves => {
            handleMoveEntries(moves);
            setMoveTargets(null);
          }}
        />
      )}

      {/* ─── Edit Entry Dialog ─────────────────────────────────────────── */}
      {editTarget && (
        <EditEntryDialog
          entry={editTarget}
          override={(overrides as DateOverride[]).find(
            o => o.entryKey === editTarget.entryKey,
          )}
          onClose={() => setEditTarget(null)}
          onSave={amt => handleSaveEdit(editTarget, amt)}
        />
      )}
    </TooltipProvider>
  );
}

// ─── Category Row ─────────────────────────────────────────────────────────────
function CategoryRow({
  cat,
  bucketData,
  overrides,
  expandedCell,
  setExpandedCell,
  onMoveEntries,
  onDeleteEntry,
  onEditEntry,
}: {
  cat: { key: string; label: string; code: number; flow: string };
  bucketData: BucketData[];
  overrides: DateOverride[];
  expandedCell: { bucket: string; category: string } | null;
  setExpandedCell: (v: { bucket: string; category: string } | null) => void;
  onMoveEntries: (entries: (CashflowEntry & { displayDate: string })[]) => void;
  onDeleteEntry: (entryKey: string) => void;
  onEditEntry: (entry: CashflowEntry) => void;
}) {
  const isInflow = cat.flow === "in";

  return (
    <tr className="border-b hover:bg-muted/30 transition-colors">
      <td className="px-4 py-1.5 sticky left-0 bg-background z-10">
        <span className="text-muted-foreground mr-2 text-[10px]">
          {cat.code}
        </span>
        <span>{cat.label}</span>
      </td>
      {bucketData.map(b => {
        const amount = b.byCategory[cat.key] ?? 0;
        const entries = b.entries[cat.key] ?? [];
        const isExpanded =
          expandedCell?.bucket === b.bucketDate &&
          expandedCell.category === cat.key;

        const monthEndCls = b.isMonthEnd
          ? "bg-amber-50/60 dark:bg-amber-950/10 border-x border-amber-100 dark:border-amber-900/40"
          : "";

        if (!amount && entries.length === 0) {
          return (
            <td
              key={b.bucketDate}
              className={`px-2 py-1.5 text-center ${b.isPast ? "opacity-40" : ""} ${monthEndCls}`}
            >
              <span className="text-muted-foreground/30">—</span>
            </td>
          );
        }

        return (
          <td
            key={b.bucketDate}
            className={`px-2 py-1.5 text-center relative ${b.isPast ? "opacity-70" : ""} ${monthEndCls}`}
          >
            <Popover
              open={isExpanded}
              onOpenChange={open => {
                if (open)
                  setExpandedCell({ bucket: b.bucketDate, category: cat.key });
                else setExpandedCell(null);
              }}
            >
              <PopoverTrigger asChild>
                <button className="font-mono tabular-nums text-xs rounded px-1 py-0.5 hover:bg-muted transition-colors cursor-pointer w-full text-center text-foreground">
                  {fmtCurrency(amount)}
                </button>
              </PopoverTrigger>
              <PopoverContent
                side="bottom"
                className="p-3 w-[30rem] z-50 bg-gray-900 border-gray-700 text-white"
                sideOffset={4}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="font-semibold text-xs text-white">
                      {cat.label} — {b.label}
                    </p>
                    <p
                      className={`font-bold text-xs ${isInflow ? "text-emerald-300" : "text-rose-300"}`}
                    >
                      {fmtCurrency(amount)}
                    </p>
                  </div>
                  <EntryList
                    entries={entries}
                    onMoveEntries={onMoveEntries}
                    onDeleteEntry={onDeleteEntry}
                    onEditEntry={onEditEntry}
                    overrides={overrides}
                  />
                </div>
              </PopoverContent>
            </Popover>
          </td>
        );
      })}
    </tr>
  );
}

// ─── Summary Row ──────────────────────────────────────────────────────────────
function SummaryRow({
  label,
  bucketData,
  getValue,
  className = "",
  isPositive,
  isNegative,
  dynamic,
}: {
  label: string;
  bucketData: BucketData[];
  getValue: (b: BucketData) => number;
  className?: string;
  isPositive?: boolean;
  isNegative?: boolean;
  dynamic?: boolean;
}) {
  return (
    <tr className={`border-b ${className}`}>
      <td className={`px-4 py-2 sticky left-0 z-10 ${className}`}>{label}</td>
      {bucketData.map(b => {
        const value = getValue(b);
        let colorClass = "";
        if (dynamic)
          colorClass =
            value >= 0
              ? "text-emerald-700 dark:text-emerald-400"
              : "text-rose-600";
        else if (isPositive)
          colorClass = "text-emerald-700 dark:text-emerald-400";
        else if (isNegative) colorClass = "text-rose-700 dark:text-rose-400";

        const monthEndCls = b.isMonthEnd
          ? "bg-amber-50/60 dark:bg-amber-950/10 border-x border-amber-100 dark:border-amber-900/40"
          : "";
        return (
          <td
            key={b.bucketDate}
            className={`px-2 py-2 text-center font-mono tabular-nums ${colorClass} ${b.isPast ? "opacity-70" : ""} ${monthEndCls}`}
          >
            {value !== 0 ? (
              fmtCurrency(isNegative ? -value : value)
            ) : (
              <span className="text-muted-foreground/30">—</span>
            )}
          </td>
        );
      })}
    </tr>
  );
}
