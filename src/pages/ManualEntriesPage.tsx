import { useMutation, useQuery } from "convex/react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { CATEGORIES, CATEGORY_MAP, type CategoryKey } from "@/lib/cashflow";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type Recurrence = "once" | "weekly" | "fortnightly" | "monthly" | "quarterly";

const RECURRENCE_LABELS: Record<Recurrence, string> = {
  once: "One-off",
  weekly: "Weekly",
  fortnightly: "Fortnightly",
  monthly: "Monthly",
  quarterly: "Quarterly",
};

interface FormState {
  description: string;
  category: CategoryKey;
  amount: string;       // raw input — user enters positive, we negate for outflows
  startDate: string;
  recurrence: Recurrence;
  endDate: string;
}

const EMPTY_FORM: FormState = {
  description: "",
  category: "payroll",
  amount: "",
  startDate: new Date().toISOString().split("T")[0],
  recurrence: "monthly",
  endDate: "",
};

function fmtAmount(n: number) {
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(Math.abs(n));
}

export function ManualEntriesPage() {
  const entries = useQuery(api.cashflow.getAllManualRecurring) ?? [];
  const createEntry = useMutation(api.cashflow.createManualRecurring);
  const updateEntry = useMutation(api.cashflow.updateManualRecurring);
  const deleteEntry = useMutation(api.cashflow.deleteManualRecurring);

  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState<Id<"manual_recurring_entries"> | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<Id<"manual_recurring_entries"> | null>(null);

  function openNew() {
    setEditId(null);
    setForm(EMPTY_FORM);
    setOpen(true);
  }

  function openEdit(entry: typeof entries[number]) {
    setEditId(entry._id);
    setForm({
      description: entry.description,
      category: entry.category as CategoryKey,
      amount: String(Math.abs(entry.amountIncGst)),
      startDate: entry.startDate,
      recurrence: entry.recurrence as Recurrence,
      endDate: entry.endDate ?? "",
    });
    setOpen(true);
  }

  async function handleSave() {
    if (!form.description || !form.amount || !form.startDate) return;
    setSaving(true);
    try {
      const cat = CATEGORY_MAP[form.category];
      const isOutflow = cat?.flow === "out";
      const rawAmount = parseFloat(form.amount.replace(/,/g, ""));
      const amountIncGst = isOutflow ? -Math.abs(rawAmount) : Math.abs(rawAmount);

      const payload = {
        description: form.description,
        category: form.category,
        amountIncGst,
        startDate: form.startDate,
        recurrence: form.recurrence,
        endDate: form.endDate || undefined,
      };

      if (editId) {
        await updateEntry({ id: editId, ...payload });
      } else {
        await createEntry(payload);
      }
      setOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id: Id<"manual_recurring_entries">) {
    await deleteEntry({ id });
    setDeleteConfirm(null);
  }

  const inflows = entries.filter(e => CATEGORY_MAP[e.category as CategoryKey]?.flow === "in");
  const outflows = entries.filter(e => CATEGORY_MAP[e.category as CategoryKey]?.flow === "out");

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold">Manual Cash Flow Entries</h1>
          <p className="text-sm text-muted-foreground mt-0.5">
            Recurring and one-off entries that feed directly into the cash flow forecast.
          </p>
        </div>
        <Button onClick={openNew} size="sm" className="gap-1.5" style={{ backgroundColor: "#C8102E" }}>
          <Plus className="size-4" />
          Add Entry
        </Button>
      </div>

      {/* Outflows table */}
      <Section
        title="Outflows"
        entries={outflows}
        onEdit={openEdit}
        onDelete={(id) => setDeleteConfirm(id)}
      />

      {/* Inflows table */}
      <Section
        title="Inflows"
        entries={inflows}
        onEdit={openEdit}
        onDelete={(id) => setDeleteConfirm(id)}
      />

      {entries.length === 0 && (
        <div className="rounded-xl border border-dashed p-12 text-center text-muted-foreground">
          <p className="font-medium mb-1">No manual entries yet</p>
          <p className="text-sm">Add payroll, rent, PAYG, super, loan repayments and more.</p>
          <Button onClick={openNew} variant="outline" size="sm" className="mt-4 gap-1.5">
            <Plus className="size-4" />
            Add your first entry
          </Button>
        </div>
      )}

      {/* Add / Edit Dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editId ? "Edit Entry" : "Add Manual Entry"}</DialogTitle>
          </DialogHeader>

          <div className="grid gap-4 py-2">
            {/* Description */}
            <div className="grid gap-1.5">
              <Label>Description</Label>
              <Input
                placeholder="e.g. Payroll, Rent, PAYG Withholding…"
                value={form.description}
                onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
              />
            </div>

            {/* Category */}
            <div className="grid gap-1.5">
              <Label>Category</Label>
              <Select
                value={form.category}
                onValueChange={v => setForm(f => ({ ...f, category: v as CategoryKey }))}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <div className="px-2 py-1 text-xs font-semibold text-muted-foreground uppercase tracking-wide">Outflows</div>
                  {CATEGORIES.filter(c => c.flow === "out" && !["paygi", "supplier_deposits", "interest"].includes(c.key)).map(c => (
                    <SelectItem key={c.key} value={c.key}>
                      {c.label} <span className="text-muted-foreground text-xs ml-1">({c.code})</span>
                    </SelectItem>
                  ))}
                  <div className="px-2 py-1 text-xs font-semibold text-muted-foreground uppercase tracking-wide mt-1">Inflows</div>
                  {CATEGORIES.filter(c => c.flow === "in").map(c => (
                    <SelectItem key={c.key} value={c.key}>
                      {c.label} <span className="text-muted-foreground text-xs ml-1">({c.code})</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Amount */}
            <div className="grid gap-1.5">
              <Label>
                Amount (inc. GST)
                <span className="ml-1.5 text-xs text-muted-foreground font-normal">
                  — enter as positive, direction set by category
                </span>
              </Label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">$</span>
                <Input
                  className="pl-7"
                  placeholder="0"
                  value={form.amount}
                  onChange={e => setForm(f => ({ ...f, amount: e.target.value.replace(/[^0-9.,]/g, "") }))}
                />
              </div>
            </div>

            {/* Start date + Recurrence row */}
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <Label>Start Date</Label>
                <Input
                  type="date"
                  value={form.startDate}
                  onChange={e => setForm(f => ({ ...f, startDate: e.target.value }))}
                />
              </div>
              <div className="grid gap-1.5">
                <Label>Recurrence</Label>
                <Select
                  value={form.recurrence}
                  onValueChange={v => setForm(f => ({ ...f, recurrence: v as Recurrence }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.entries(RECURRENCE_LABELS) as [Recurrence, string][]).map(([v, l]) => (
                      <SelectItem key={v} value={v}>{l}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* End date (only for recurring) */}
            {form.recurrence !== "once" && (
              <div className="grid gap-1.5">
                <Label>
                  End Date
                  <span className="ml-1.5 text-xs text-muted-foreground font-normal">— leave blank to use 90-day horizon</span>
                </Label>
                <Input
                  type="date"
                  value={form.endDate}
                  onChange={e => setForm(f => ({ ...f, endDate: e.target.value }))}
                />
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button
              onClick={handleSave}
              disabled={saving || !form.description || !form.amount || !form.startDate}
              style={{ backgroundColor: "#C8102E" }}
            >
              {saving ? "Saving…" : editId ? "Save Changes" : "Add Entry"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete confirm dialog */}
      <Dialog open={deleteConfirm !== null} onOpenChange={() => setDeleteConfirm(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete entry?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This will remove the entry and all its occurrences from the forecast.
          </p>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteConfirm(null)}>Cancel</Button>
            <Button
              variant="destructive"
              onClick={() => deleteConfirm && handleDelete(deleteConfirm)}
            >
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Section({
  title,
  entries,
  onEdit,
  onDelete,
}: {
  title: string;
  entries: ReturnType<typeof useQuery<typeof api.cashflow.getAllManualRecurring>>;
  onEdit: (e: NonNullable<ReturnType<typeof useQuery<typeof api.cashflow.getAllManualRecurring>>>[number]) => void;
  onDelete: (id: Id<"manual_recurring_entries">) => void;
}) {
  if (!entries || entries.length === 0) return null;

  return (
    <div className="rounded-xl border bg-card overflow-hidden">
      <div className="px-4 py-2.5 border-b bg-muted/30">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</p>
      </div>
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-xs text-muted-foreground">
            <th className="px-4 py-2 text-left font-medium">Description</th>
            <th className="px-4 py-2 text-left font-medium">Category</th>
            <th className="px-4 py-2 text-right font-medium">Amount (inc. GST)</th>
            <th className="px-4 py-2 text-left font-medium">Start Date</th>
            <th className="px-4 py-2 text-left font-medium">Recurrence</th>
            <th className="px-4 py-2 text-left font-medium">End Date</th>
            <th className="px-4 py-2 w-16"></th>
          </tr>
        </thead>
        <tbody>
          {entries!.map(entry => {
            const cat = CATEGORY_MAP[entry.category as CategoryKey];
            return (
              <tr key={entry._id} className="border-b last:border-0 hover:bg-muted/20 transition-colors">
                <td className="px-4 py-2.5 font-medium">{entry.description}</td>
                <td className="px-4 py-2.5">
                  <Badge variant="secondary" className="text-xs">
                    {cat?.label ?? entry.category} ({cat?.code})
                  </Badge>
                </td>
                <td className={`px-4 py-2.5 text-right font-mono tabular-nums ${cat?.flow === "out" ? "text-rose-600" : "text-emerald-600"}`}>
                  {cat?.flow === "out" ? "−" : "+"}{fmtAmount(entry.amountIncGst)}
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">
                  {new Date(entry.startDate + "T00:00:00").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })}
                </td>
                <td className="px-4 py-2.5">
                  <Badge variant="outline" className="text-xs">
                    {RECURRENCE_LABELS[entry.recurrence as Recurrence] ?? entry.recurrence}
                  </Badge>
                </td>
                <td className="px-4 py-2.5 text-muted-foreground text-xs">
                  {entry.endDate
                    ? new Date(entry.endDate + "T00:00:00").toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" })
                    : <span className="italic">90-day horizon</span>}
                </td>
                <td className="px-4 py-2.5">
                  <div className="flex items-center gap-1 justify-end">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      onClick={() => onEdit(entry)}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7 text-destructive hover:text-destructive"
                      onClick={() => onDelete(entry._id)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
