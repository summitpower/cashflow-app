import { useAction, useMutation, useQuery } from "convex/react";
import { Banknote, CheckCircle2, Clock, Mail, MessageSquare, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "../../convex/_generated/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

// ── Types & helpers ────────────────────────────────────────────────────────────

interface FormState {
  date: string;
  businessAccount: string;
  saverAccount: string;
  debitCard: string;
  note: string;
}

function todayAEST(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
}

function emptyForm(): FormState {
  return { date: todayAEST(), businessAccount: "", saverAccount: "", debitCard: "", note: "" };
}

function fmtCurrency(n: number) {
  return new Intl.NumberFormat("en-AU", {
    style: "currency",
    currency: "AUD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  }).format(n);
}

function fmtDate(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-AU", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function parseAmount(s: string): number {
  const n = parseFloat(s.replace(/[$,\s]/g, ""));
  return isNaN(n) ? 0 : n;
}

// ── Main page ─────────────────────────────────────────────────────────────────

export function BankBalancePage() {
  const balances = useQuery(api.cashflow.getAllOpeningBalances) ?? [];
  const saveBalance = useMutation(api.cashflow.manualSetOpeningBalance);
  const triggerEmail = useAction(api.viktorTools.triggerBankEmail);
  const triggerBcSync = useAction(api.viktorTools.triggerBcSync);

  const [open, setOpen] = useState(false);
  const [editDate, setEditDate] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [saving, setSaving] = useState(false);

  const todayStr = todayAEST();

  function openNew() {
    setEditDate(null);
    const latest = balances[0];
    setForm(latest
      ? {
          date: todayAEST(),
          businessAccount: String(latest.businessAccount),
          saverAccount: String(latest.saverAccount),
          debitCard: String(latest.debitCard),
          note: "",
        }
      : emptyForm()
    );
    setOpen(true);
  }

  function openEdit(row: typeof balances[number]) {
    setEditDate(row.date);
    setForm({
      date: row.date,
      businessAccount: String(row.businessAccount),
      saverAccount: String(row.saverAccount),
      debitCard: String(row.debitCard),
      note: row.note ?? "",
    });
    setOpen(true);
  }

  async function handleSave() {
    const business = parseAmount(form.businessAccount);
    const saver = parseAmount(form.saverAccount);
    const debit = parseAmount(form.debitCard);

    if (!form.date) { toast.error("Date is required"); return; }

    setSaving(true);
    try {
      await saveBalance({
        date: form.date,
        businessAccount: business,
        saverAccount: saver,
        debitCard: debit,
        note: form.note.trim() || undefined,
      });

      const isToday = form.date === todayStr;
      setOpen(false);

      if (isToday) {
        toast.success("Balance saved — updating forecast & sending email…");
        await Promise.allSettled([
          triggerBcSync().catch(() => {}),
          triggerEmail().then(
            () => toast.success("✅ Forecast updated & bank balance email queued."),
            () => toast.error("Balance saved, but email trigger failed. It will send within 1 min.")
          ),
        ]);
      } else {
        toast.success("Balance saved — updating cash flow forecast…");
        triggerBcSync().catch(() => {});
      }
    } catch (err) {
      toast.error("Failed to save balance.");
      console.error(err);
    } finally {
      setSaving(false);
    }
  }

  const todayEntry = balances.find(b => b.date === todayStr);
  const recentBalances = balances.slice(0, 20);

  const formTotal = parseAmount(form.businessAccount) + parseAmount(form.saverAccount) + parseAmount(form.debitCard);

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-5xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Banknote className="size-6" style={{ color: "#C8102E" }} />
            Bank Balances
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Enter today's balances to update the cashflow running total and send the daily email.
          </p>
        </div>
        <Button onClick={openNew} className="gap-2" style={{ backgroundColor: "#C8102E" }}>
          <Plus className="size-4" />
          Enter Today's Balance
        </Button>
      </div>

      {/* Today's status */}
      <Card className={todayEntry
        ? "border-green-200 bg-green-50 dark:bg-green-950/20 dark:border-green-800"
        : "border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800"
      }>
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            {todayEntry ? (
              <><CheckCircle2 className="size-4 text-green-600" /> Today's balance entered</>
            ) : (
              <><Clock className="size-4 text-amber-600" /> Today's balance not yet entered</>
            )}
          </CardTitle>
          {todayEntry && (
            <CardDescription>
              Total: <span className="font-semibold text-foreground">{fmtCurrency(todayEntry.total)}</span>
              {todayEntry.emailSentAt && (
                <span className="ml-3 inline-flex items-center gap-1 text-green-700 dark:text-green-400">
                  <Mail className="size-3" />
                  Email sent {new Date(todayEntry.emailSentAt).toLocaleTimeString("en-AU", {
                    hour: "2-digit", minute: "2-digit", timeZone: "Australia/Sydney",
                  })}
                </span>
              )}
            </CardDescription>
          )}
          {!todayEntry && (
            <CardDescription>
              Saving today's balance will automatically send the daily email — no approval needed.
            </CardDescription>
          )}
        </CardHeader>
        {todayEntry && (
          <CardContent className="pt-0">
            <div className="grid grid-cols-3 gap-3 text-sm mb-3">
              <div>
                <p className="text-muted-foreground text-xs">Business Transaction</p>
                <p className="font-semibold">{fmtCurrency(todayEntry.businessAccount)}</p>
              </div>
              <div>
                <p className="text-muted-foreground text-xs">Online Saver</p>
                <p className="font-semibold">{fmtCurrency(todayEntry.saverAccount)}</p>
              </div>
              <div>
                <p className="text-muted-foreground text-xs">Debit Card</p>
                <p className="font-semibold">{fmtCurrency(todayEntry.debitCard)}</p>
              </div>
            </div>
            {todayEntry.note && (
              <div className="mt-3 rounded-md px-3 py-2 text-sm" style={{ backgroundColor: "#fef9c3", border: "1px solid #fde047", color: "#713f12" }}>
                <span className="font-medium">Note: </span>{todayEntry.note}
              </div>
            )}
            <Button
              variant="outline"
              size="sm"
              className="gap-1 mt-3"
              onClick={() => openEdit(todayEntry)}
            >
              <Pencil className="size-3" />
              Edit
            </Button>
          </CardContent>
        )}
      </Card>

      {/* History table */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Balance History</CardTitle>
          <CardDescription>
            Most recent {recentBalances.length} entries
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b bg-muted/50">
                  <th className="text-left px-4 py-2.5 font-medium text-muted-foreground">Date</th>
                  <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Business (001)</th>
                  <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Online Saver (002)</th>
                  <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Debit Card (003)</th>
                  <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Total</th>
                  <th className="px-4 py-2.5"></th>
                </tr>
              </thead>
              <tbody>
                {recentBalances.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                      No balances entered yet.
                    </td>
                  </tr>
                )}
                {recentBalances.map((row) => {
                  const rowBg = row.date === todayStr ? "bg-muted/20" : "";
                  return (
                    <>
                      <tr key={row._id} className={`border-b ${row.note ? "border-b-0" : "last:border-0"} hover:bg-muted/30 ${rowBg}`}>
                        <td className="px-4 py-2.5">
                          <span className="font-medium">{fmtDate(row.date)}</span>
                          {row.date === todayStr && (
                            <Badge variant="secondary" className="ml-2 text-xs">Today</Badge>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{fmtCurrency(row.businessAccount)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{fmtCurrency(row.saverAccount)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{fmtCurrency(row.debitCard)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-semibold">{fmtCurrency(row.total)}</td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            {row.note && (
                              <TooltipProvider>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <MessageSquare className="size-3.5 cursor-default" style={{ color: "#ca8a04" }} />
                                  </TooltipTrigger>
                                  <TooltipContent side="top" className="text-xs max-w-xs">
                                    {row.note}
                                  </TooltipContent>
                                </Tooltip>
                              </TooltipProvider>
                            )}
                            {row.emailSentAt && (
                              <TooltipProvider>
                                <Tooltip>
                                  <TooltipTrigger asChild>
                                    <Mail className="size-3.5 text-green-600 cursor-default" />
                                  </TooltipTrigger>
                                  <TooltipContent side="top" className="text-xs">
                                    Email sent {new Date(row.emailSentAt).toLocaleTimeString("en-AU", {
                                      hour: "2-digit", minute: "2-digit", timeZone: "Australia/Sydney",
                                    })}
                                  </TooltipContent>
                                </Tooltip>
                              </TooltipProvider>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0"
                              onClick={() => openEdit(row)}
                            >
                              <Pencil className="size-3" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                      {row.note && (
                        <tr key={`${row._id}-note`} className={`border-b last:border-0 hover:bg-muted/30 ${rowBg}`}>
                          <td colSpan={6} className="px-4 pb-2.5 pt-0">
                            <div className="rounded px-3 py-1.5 text-xs" style={{ backgroundColor: "#fef9c3", border: "1px solid #fde047", color: "#713f12" }}>
                              <MessageSquare className="size-3 inline mr-1.5 -mt-0.5" style={{ color: "#ca8a04" }} />
                              {row.note}
                            </div>
                          </td>
                        </tr>
                      )}
                    </>
                  );
                })}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Entry dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editDate ? "Edit Balance" : "Enter Bank Balance"}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="bal-date">Date</Label>
              <Input
                id="bal-date"
                type="date"
                value={form.date}
                onChange={e => setForm(f => ({ ...f, date: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bal-business">SPG – Business Transaction Account (001)</Label>
              <Input
                id="bal-business"
                type="number"
                placeholder="0"
                value={form.businessAccount}
                onChange={e => setForm(f => ({ ...f, businessAccount: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bal-saver">SPG – Online Saver Account (002)</Label>
              <Input
                id="bal-saver"
                type="number"
                placeholder="0"
                value={form.saverAccount}
                onChange={e => setForm(f => ({ ...f, saverAccount: e.target.value }))}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bal-debit">SPG – Debit Card Account (003)</Label>
              <Input
                id="bal-debit"
                type="number"
                placeholder="0"
                value={form.debitCard}
                onChange={e => setForm(f => ({ ...f, debitCard: e.target.value }))}
              />
            </div>

            {/* Live total */}
            {(form.businessAccount || form.saverAccount || form.debitCard) && (
              <div className="rounded-md bg-muted px-3 py-2.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total</span>
                  <span className="font-semibold">{fmtCurrency(formTotal)}</span>
                </div>
              </div>
            )}

            {/* Optional note */}
            <div className="space-y-1.5">
              <Label htmlFor="bal-note">Note <span className="text-muted-foreground font-normal">(optional)</span></Label>
              <Textarea
                id="bal-note"
                placeholder="e.g. Large payment received from XYZ today"
                rows={2}
                value={form.note}
                onChange={e => setForm(f => ({ ...f, note: e.target.value }))}
              />
              <p className="text-xs text-muted-foreground">
                If entered, this note will appear highlighted yellow in the email beneath the balance table.
              </p>
            </div>

            {form.date === todayStr && !editDate && (
              <p className="text-xs text-muted-foreground flex items-center gap-1.5">
                <Mail className="size-3.5 flex-shrink-0" />
                Saving today's balance sends the daily bank balance email to all 10 recipients automatically.
              </p>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving} style={{ backgroundColor: "#C8102E" }}>
              {saving ? "Saving…" : "Save Balance"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
