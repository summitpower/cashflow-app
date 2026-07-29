import { Camera, GitCompare, Trash2, TrendingDown, TrendingUp } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import * as db from "@/lib/supabase";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";

const SP_RED = "#C8102E";

function fmtCurrency(n: number) {
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(n);
}

function fmtDate(ts: number) {
  return new Date(ts).toLocaleDateString("en-AU", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  });
}

// ─── Types ────────────────────────────────────────────────────────────────────
interface SnapshotMeta {
  id: string;
  label: string;
  trigger: "sync" | "manual";
  created_at: number;
  entry_count: number;
  total_inflow: number;
  total_outflow: number;
  opening_balance?: number | null;
}

interface SnapshotEntry {
  entryKey: string;
  category: string;
  expectedDate: string;
  amountIncGst: number;
  description: string;
  reference: string;
  vendorOrCustomer: string;
  sourceType: string;
  overrideDate?: string;
  overrideAmount?: number;
}

interface SnapshotFull extends SnapshotMeta {
  entries: SnapshotEntry[];
}

// ─── Diff types ───────────────────────────────────────────────────────────────
type DiffEntry =
  | { type: "added"; entry: SnapshotEntry }
  | { type: "removed"; entry: SnapshotEntry }
  | { type: "changed"; key: string; before: SnapshotEntry; after: SnapshotEntry; changes: string[] };

function computeDiff(before: SnapshotFull, after: SnapshotFull): DiffEntry[] {
  const beforeMap = new Map(before.entries.map((e) => [e.entryKey, e]));
  const afterMap = new Map(after.entries.map((e) => [e.entryKey, e]));
  const diffs: DiffEntry[] = [];

  // Added
  for (const [key, entry] of afterMap) {
    if (!beforeMap.has(key)) diffs.push({ type: "added", entry });
  }

  // Removed
  for (const [key, entry] of beforeMap) {
    if (!afterMap.has(key)) diffs.push({ type: "removed", entry });
  }

  // Changed
  for (const [key, afterEntry] of afterMap) {
    const beforeEntry = beforeMap.get(key);
    if (!beforeEntry) continue;
    const changes: string[] = [];

    const beforeAmt = beforeEntry.overrideAmount ?? beforeEntry.amountIncGst;
    const afterAmt = afterEntry.overrideAmount ?? afterEntry.amountIncGst;
    if (Math.abs(beforeAmt - afterAmt) > 0.01) {
      changes.push(`Amount: ${fmtCurrency(Math.abs(beforeAmt))} → ${fmtCurrency(Math.abs(afterAmt))}`);
    }

    const beforeDate = beforeEntry.overrideDate ?? beforeEntry.expectedDate;
    const afterDate = afterEntry.overrideDate ?? afterEntry.expectedDate;
    if (beforeDate !== afterDate) {
      changes.push(`Date: ${beforeDate} → ${afterDate}`);
    }

    if (changes.length > 0) {
      diffs.push({ type: "changed", key, before: beforeEntry, after: afterEntry, changes });
    }
  }

  // Sort: added first, then changed, then removed
  const order = { added: 0, changed: 1, removed: 2 };
  diffs.sort((a, b) => order[a.type] - order[b.type]);
  return diffs;
}

// ─── Compare Dialog ───────────────────────────────────────────────────────────
function CompareDialog({
  beforeId,
  afterId,
  onClose,
}: {
  beforeId: Id<"snapshots">;
  afterId: Id<"snapshots">;
  onClose: () => void;
}) {
  const [before, setBefore] = useState<SnapshotFull | null | undefined>(undefined);
  const [after, setAfter] = useState<SnapshotFull | null | undefined>(undefined);
  useEffect(() => {
    db.getSnapshot(beforeId).then(s => setBefore(s as SnapshotFull | null));
    db.getSnapshot(afterId).then(s => setAfter(s as SnapshotFull | null));
  }, [beforeId, afterId]);
  const [showUnchanged, setShowUnchanged] = useState(false);

  if (!before || !after) {
    return (
      <Dialog open onOpenChange={onClose}>
        <DialogContent className="max-w-4xl max-h-[85vh]">
          <DialogHeader><DialogTitle>Loading…</DialogTitle></DialogHeader>
        </DialogContent>
      </Dialog>
    );
  }

  const diffs = computeDiff(before, after);
  const added = diffs.filter((d) => d.type === "added").length;
  const removed = diffs.filter((d) => d.type === "removed").length;
  const changed = diffs.filter((d) => d.type === "changed").length;
  const unchanged = after.entries.length - added - changed;

  // Net inflow change
  const inflowBefore = before.total_inflow;
  const inflowAfter = after.total_inflow;
  const outflowBefore = before.total_outflow;
  const outflowAfter = after.total_outflow;

  return (
    <Dialog open onOpenChange={onClose}>
      <DialogContent className="max-w-4xl max-h-[85vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <GitCompare className="size-5" style={{ color: SP_RED }} />
            Compare Snapshots
          </DialogTitle>
          <div className="text-xs text-muted-foreground space-y-0.5 mt-1">
            <div><span className="font-medium">Before:</span> {before.label}</div>
            <div><span className="font-medium">After:</span> {after.label}</div>
          </div>
        </DialogHeader>

        {/* Summary bar */}
        <div className="grid grid-cols-2 gap-3 my-2">
          <div className="rounded-lg border p-3 space-y-1">
            <div className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Inflow</div>
            <div className="flex items-center gap-2">
              <span className="text-base font-semibold text-emerald-600">{fmtCurrency(inflowAfter)}</span>
              {inflowAfter !== inflowBefore && (
                <span className={`text-xs font-medium ${inflowAfter > inflowBefore ? "text-emerald-600" : "text-red-500"}`}>
                  {inflowAfter > inflowBefore ? "+" : ""}{fmtCurrency(inflowAfter - inflowBefore)}
                </span>
              )}
            </div>
            <div className="text-xs text-muted-foreground">was {fmtCurrency(inflowBefore)}</div>
          </div>
          <div className="rounded-lg border p-3 space-y-1">
            <div className="text-xs text-muted-foreground font-medium uppercase tracking-wide">Outflow</div>
            <div className="flex items-center gap-2">
              <span className="text-base font-semibold text-red-500">{fmtCurrency(Math.abs(outflowAfter))}</span>
              {outflowAfter !== outflowBefore && (
                <span className={`text-xs font-medium ${Math.abs(outflowAfter) < Math.abs(outflowBefore) ? "text-emerald-600" : "text-red-500"}`}>
                  {Math.abs(outflowAfter) < Math.abs(outflowBefore) ? "" : "+"}{fmtCurrency(Math.abs(outflowAfter) - Math.abs(outflowBefore))}
                </span>
              )}
            </div>
            <div className="text-xs text-muted-foreground">was {fmtCurrency(Math.abs(outflowBefore))}</div>
          </div>
        </div>

        {/* Change summary chips */}
        <div className="flex flex-wrap gap-2 mb-2">
          {added > 0 && <Badge className="bg-emerald-100 text-emerald-700 hover:bg-emerald-100 border-emerald-200">+{added} added</Badge>}
          {removed > 0 && <Badge className="bg-red-100 text-red-700 hover:bg-red-100 border-red-200">−{removed} removed</Badge>}
          {changed > 0 && <Badge className="bg-amber-100 text-amber-700 hover:bg-amber-100 border-amber-200">~{changed} changed</Badge>}
          {diffs.length === 0 && <Badge variant="outline">No changes</Badge>}
          {unchanged > 0 && (
            <button
              onClick={() => setShowUnchanged((v) => !v)}
              className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
            >
              {showUnchanged ? "Hide" : "Show"} {unchanged} unchanged
            </button>
          )}
        </div>

        {/* Diff list */}
        <div className="flex-1 overflow-y-auto space-y-1 pr-1">
          {diffs.length === 0 && (
            <div className="text-sm text-muted-foreground text-center py-8">
              These two snapshots are identical.
            </div>
          )}

          {diffs.map((diff, i) => {
            if (diff.type === "added") {
              return (
                <div key={i} className="flex items-start gap-3 rounded-md bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 px-3 py-2">
                  <TrendingUp className="size-4 text-emerald-600 mt-0.5 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{diff.entry.vendorOrCustomer || diff.entry.description}</div>
                    <div className="text-xs text-muted-foreground">{diff.entry.reference} · {diff.entry.expectedDate}</div>
                  </div>
                  <div className="text-sm font-semibold text-emerald-600 shrink-0">
                    {diff.entry.amountIncGst >= 0 ? "+" : ""}{fmtCurrency(diff.entry.amountIncGst)}
                  </div>
                </div>
              );
            }

            if (diff.type === "removed") {
              return (
                <div key={i} className="flex items-start gap-3 rounded-md bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 px-3 py-2">
                  <TrendingDown className="size-4 text-red-500 mt-0.5 shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate line-through text-muted-foreground">{diff.entry.vendorOrCustomer || diff.entry.description}</div>
                    <div className="text-xs text-muted-foreground">{diff.entry.reference} · {diff.entry.expectedDate}</div>
                  </div>
                  <div className="text-sm font-semibold text-red-500 shrink-0 line-through">
                    {diff.entry.amountIncGst >= 0 ? "+" : ""}{fmtCurrency(diff.entry.amountIncGst)}
                  </div>
                </div>
              );
            }

            if (diff.type === "changed") {
              return (
                <div key={i} className="rounded-md bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-3 py-2">
                  <div className="flex items-start gap-3">
                    <span className="text-amber-600 font-bold text-sm mt-0.5 shrink-0">~</span>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">{diff.after.vendorOrCustomer || diff.after.description}</div>
                      <div className="text-xs text-muted-foreground">{diff.after.reference}</div>
                      <div className="mt-1 space-y-0.5">
                        {diff.changes.map((c, ci) => (
                          <div key={ci} className="text-xs text-amber-700 dark:text-amber-400">{c}</div>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              );
            }

            return null;
          })}

          {/* Unchanged entries (collapsed by default) */}
          {showUnchanged &&
            after.entries
              .filter((e) => !diffs.some((d) =>
                (d.type === "added" && d.entry.entryKey === e.entryKey) ||
                (d.type === "changed" && d.key === e.entryKey)
              ))
              .map((e, i) => (
                <div key={i} className="flex items-start gap-3 rounded-md border px-3 py-2 opacity-50">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm truncate">{e.vendorOrCustomer || e.description}</div>
                    <div className="text-xs text-muted-foreground">{e.reference} · {e.expectedDate}</div>
                  </div>
                  <div className="text-sm shrink-0">{fmtCurrency(Math.abs(e.amountIncGst))}</div>
                </div>
              ))}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Close</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ─── Snapshot Row ─────────────────────────────────────────────────────────────
function SnapshotRow({
  snap,
  isSelected,
  selectedCount,
  onToggle,
  onDelete,
}: {
  snap: SnapshotMeta;
  isSelected: boolean;
  selectedCount: number;
  onToggle: () => void;
  onDelete: () => void;
}) {
  return (
    <div
      className={`flex items-center gap-3 rounded-lg border px-4 py-3 cursor-pointer transition-colors
        ${isSelected ? "border-primary bg-primary/5" : "hover:bg-muted/40"}`}
      onClick={onToggle}
    >
      {/* Checkbox-like indicator */}
      <div className={`size-5 rounded border-2 flex items-center justify-center shrink-0 transition-colors
        ${isSelected ? "border-primary bg-primary" : "border-muted-foreground/30"}`}
        style={isSelected ? { backgroundColor: SP_RED, borderColor: SP_RED } : {}}
      >
        {isSelected && <span className="text-white text-xs font-bold">{selectedCount}</span>}
      </div>

      {/* Label + meta */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium truncate">{snap.label}</span>
          <Badge
            variant="outline"
            className={`text-xs shrink-0 ${snap.trigger === "manual" ? "border-blue-300 text-blue-600" : "border-muted-foreground/30 text-muted-foreground"}`}
          >
            {snap.trigger === "manual" ? "Manual" : "Auto"}
          </Badge>
        </div>
        <div className="text-xs text-muted-foreground mt-0.5">
          {fmtDate(snap.created_at)} · {snap.entry_count} entries
          {snap.opening_balance !== undefined && ` · Balance: ${fmtCurrency(snap.opening_balance)}`}
        </div>
      </div>

      {/* Totals */}
      <div className="hidden sm:flex flex-col items-end gap-0.5 shrink-0">
        <div className="text-xs text-emerald-600 font-medium">{fmtCurrency(snap.total_inflow)} in</div>
        <div className="text-xs text-red-500 font-medium">{fmtCurrency(Math.abs(snap.total_outflow))} out</div>
      </div>

      {/* Delete */}
      <button
        onClick={(e) => { e.stopPropagation(); onDelete(); }}
        className="p-1.5 rounded hover:bg-destructive/10 hover:text-destructive text-muted-foreground/50 transition-colors shrink-0"
        title="Delete snapshot"
      >
        <Trash2 className="size-3.5" />
      </button>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────
export function HistoryPage() {
  const [snapshots, setSnapshots] = useState<SnapshotMeta[] | undefined>(undefined);
  const [selected, setSelected] = useState<string[]>([]);
  const [comparing, setComparing] = useState<{ before: string; after: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const loadSnapshots = useCallback(async () => {
    const data = await db.listSnapshots();
    setSnapshots(data as SnapshotMeta[]);
  }, []);

  useEffect(() => { loadSnapshots(); }, [loadSnapshots]);

  const handleToggle = (id: string) => {
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((s) => s !== id);
      if (prev.length >= 2) return [prev[1], id]; // slide window
      return [...prev, id];
    });
  };

  const handleSaveSnapshot = async () => {
    setSaving(true);
    try {
      const [cashflow, balance] = await Promise.all([db.fetchCashflowData(), db.getLatestBalance()]);
      await db.saveSnapshot({
        label: `Manual – ${new Date().toLocaleDateString("en-AU")}`,
        trigger: "manual",
        entries: (await db.getAllEntries()),
        overrides: cashflow.overrides.map(o => ({ id: o._id, entry_key: o.entryKey, original_date: o.originalDate, override_date: o.overrideDate, amount_override: o.amountOverride ?? null, note: o.note ?? null, overridden_at: Date.now(), overridden_by: null, created_at: Date.now() })),
        deletedKeys: cashflow.deletedKeys,
        openingBalance: balance?.total ?? null,
      });
      await loadSnapshots();
      toast.success("Snapshot saved!");
    } catch (err) {
      toast.error("Failed to save snapshot");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    await db.deleteSnapshot(id);
    setSelected((prev) => prev.filter((s) => s !== id));
    await loadSnapshots();
    toast.success("Snapshot deleted");
  };

  const handleCompare = () => {
    if (selected.length !== 2) return;
    // Determine which is earlier/later by createdAt
    const snap0 = snapshots?.find((s) => s.id === selected[0]);
    const snap1 = snapshots?.find((s) => s.id === selected[1]);
    if (!snap0 || !snap1) return;
    const [older, newer] = snap0.created_at < snap1.created_at ? [snap0, snap1] : [snap1, snap0];
    setComparing({ before: older._id, after: newer._id });
  };

  return (
    <div className="p-4 sm:p-6 max-w-3xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold">Cashflow History</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Snapshots are saved automatically on every sync. Select any two to compare.
          </p>
        </div>
        <Button
          onClick={handleSaveSnapshot}
          disabled={saving}
          size="sm"
          className="shrink-0"
          style={{ backgroundColor: SP_RED }}
        >
          <Camera className="size-4 mr-1.5" />
          {saving ? "Saving…" : "Save Snapshot"}
        </Button>
      </div>

      {/* Compare button */}
      {selected.length === 2 && (
        <div className="flex items-center gap-3 rounded-lg border-2 px-4 py-3" style={{ borderColor: SP_RED, backgroundColor: `${SP_RED}0d` }}>
          <GitCompare className="size-5 shrink-0" style={{ color: SP_RED }} />
          <div className="flex-1 text-sm font-medium">2 snapshots selected</div>
          <Button size="sm" onClick={handleCompare} style={{ backgroundColor: SP_RED }}>
            Compare
          </Button>
          <button onClick={() => setSelected([])} className="text-muted-foreground hover:text-foreground">
            <span className="text-xs">Clear</span>
          </button>
        </div>
      )}

      {selected.length === 1 && (
        <div className="text-sm text-muted-foreground px-1">
          Select one more snapshot to compare
        </div>
      )}

      {/* Snapshot list */}
      {snapshots === undefined && (
        <div className="text-sm text-muted-foreground">Loading…</div>
      )}
      {snapshots?.length === 0 && (
        <div className="text-center py-16 text-muted-foreground">
          <p className="text-sm">No snapshots yet.</p>
          <p className="text-xs mt-1">The first snapshot will be saved automatically on the next sync, or click <em>Save Snapshot</em> to capture one now.</p>
        </div>
      )}
      <div className="space-y-2">
        {snapshots?.map((snap) => (
          <SnapshotRow
            key={snap.id}
            snap={snap}
            isSelected={selected.includes(snap.id)}
            selectedCount={selected.indexOf(snap.id) + 1}
            onToggle={() => handleToggle(snap.id)}
            onDelete={() => handleDelete(snap.id)}
          />
        ))}
      </div>

      {/* Compare dialog */}
      {comparing && (
        <CompareDialog
          beforeId={comparing.before}
          afterId={comparing.after}
          onClose={() => setComparing(null)}
        />
      )}
    </div>
  );
}
