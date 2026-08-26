import {
  Banknote,
  CheckCircle2,
  Clock,
  Mail,
  MessageSquare,
  Pencil,
  Plus,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import * as db from "@/lib/supabase";
import type { DbOpeningBalance } from "@/lib/supabase";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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

interface FormState {
  date: string;
  businessAccount: string;
  saverAccount: string;
  debitCard: string;
  note: string;
}

function todaySydney(): string {
  return new Date().toLocaleDateString("en-CA", {
    timeZone: "Australia/Sydney",
  });
}

function emptyForm(): FormState {
  return {
    date: todaySydney(),
    businessAccount: "",
    saverAccount: "",
    debitCard: "",
    note: "",
  };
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
  return Number.isNaN(n) ? 0 : n;
}

export function BankBalancePage() {
  const [balances, setBalances] = useState<DbOpeningBalance[]>([]);
  const [open, setOpen] = useState(false);
  const [editDate, setEditDate] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm());
  const [saving, setSaving] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);

  const load = useCallback(async () => {
    try {
      setBalances(await db.getAllOpeningBalances());
    } catch {
      toast.error("Failed to load balances");
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const todayStr = todaySydney();

  function openNew() {
    setEditDate(null);
    const latest = balances[0];
    setForm(
      latest
        ? {
            date: todaySydney(),
            businessAccount: String(latest.business_account),
            saverAccount: String(latest.saver_account),
            debitCard: String(latest.debit_card),
            note: "",
          }
        : emptyForm(),
    );
    setOpen(true);
  }

  function openEdit(row: DbOpeningBalance) {
    setEditDate(row.date);
    setForm({
      date: row.date,
      businessAccount: String(row.business_account),
      saverAccount: String(row.saver_account),
      debitCard: String(row.debit_card),
      note: row.note ?? "",
    });
    setOpen(true);
  }

  async function handleSave() {
    if (!form.date) {
      toast.error("Date is required");
      return;
    }
    setSaving(true);
    try {
      await db.manualSetOpeningBalance({
        date: form.date,
        businessAccount: parseAmount(form.businessAccount),
        saverAccount: parseAmount(form.saverAccount),
        debitCard: parseAmount(form.debitCard),
        note: form.note.trim() || undefined,
      });
      // A saved balance is the app's normal trigger. Test mode is deliberately
      // separate so it can never mark today's production email as sent.
      if (form.date === todayStr) {
        try {
          await db.sendBankBalanceEmail();
        } catch {
          // The balance is still saved; the fallback weekday check can retry.
          toast.warning("Balance saved, but the email could not be sent yet.");
        }
      }
      toast.success("Balance saved");
      setOpen(false);
      await load();
    } catch {
      toast.error("Failed to save balance.");
    } finally {
      setSaving(false);
    }
  }

  async function handleTestEmail() {
    setSendingTest(true);
    try {
      const result = await db.sendBankBalanceEmail({ test: true });
      toast.success(`Test email sent to ${result.recipient ?? "you"}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Test email failed");
    } finally {
      setSendingTest(false);
    }
  }

  const todayEntry = balances.find(b => b.date === todayStr);
  const recentBalances = balances.slice(0, 20);
  const formTotal =
    parseAmount(form.businessAccount) +
    parseAmount(form.saverAccount) +
    parseAmount(form.debitCard);

  return (
    <div className="p-4 md:p-6 space-y-6 max-w-5xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Banknote className="size-6" style={{ color: "#C8102E" }} />
            Bank Balances
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Enter today's balances to update the cashflow running total.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            onClick={handleTestEmail}
            variant="outline"
            className="gap-2"
            disabled={sendingTest}
          >
            <Mail className="size-4" />
            {sendingTest ? "Sending…" : "Send test email"}
          </Button>
          <Button
            onClick={openNew}
            className="gap-2"
            style={{ backgroundColor: "#C8102E" }}
          >
            <Plus className="size-4" />
            Enter Today's Balance
          </Button>
        </div>
      </div>

      <Card
        className={
          todayEntry
            ? "border-green-200 bg-green-50 dark:bg-green-950/20 dark:border-green-800"
            : "border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800"
        }
      >
        <CardHeader className="pb-3">
          <CardTitle className="text-base flex items-center gap-2">
            {todayEntry ? (
              <>
                <CheckCircle2 className="size-4 text-green-600" /> Today's
                balance entered
              </>
            ) : (
              <>
                <Clock className="size-4 text-amber-600" /> Today's balance not
                yet entered
              </>
            )}
          </CardTitle>
          {todayEntry && (
            <CardDescription>
              Total:{" "}
              <span className="font-semibold text-foreground">
                {fmtCurrency(todayEntry.total)}
              </span>
              {todayEntry.email_sent_at && (
                <span className="ml-3 inline-flex items-center gap-1 text-green-700 dark:text-green-400">
                  <Mail className="size-3" />
                  Email sent{" "}
                  {new Date(todayEntry.email_sent_at).toLocaleTimeString(
                    "en-AU",
                    {
                      hour: "2-digit",
                      minute: "2-digit",
                      timeZone: "Australia/Sydney",
                    },
                  )}
                </span>
              )}
            </CardDescription>
          )}
        </CardHeader>
        {todayEntry && (
          <CardContent className="pt-0">
            <div className="grid grid-cols-3 gap-3 text-sm mb-3">
              <div>
                <p className="text-muted-foreground text-xs">
                  Business Transaction
                </p>
                <p className="font-semibold">
                  {fmtCurrency(todayEntry.business_account)}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground text-xs">Online Saver</p>
                <p className="font-semibold">
                  {fmtCurrency(todayEntry.saver_account)}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground text-xs">Debit Card</p>
                <p className="font-semibold">
                  {fmtCurrency(todayEntry.debit_card)}
                </p>
              </div>
            </div>
            {todayEntry.note && (
              <div
                className="mt-3 rounded-md px-3 py-2 text-sm"
                style={{
                  backgroundColor: "#fef9c3",
                  border: "1px solid #fde047",
                  color: "#713f12",
                }}
              >
                <span className="font-medium">Note: </span>
                {todayEntry.note}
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
                  <th className="text-left px-4 py-2.5 font-medium text-muted-foreground">
                    Date
                  </th>
                  <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">
                    Business (001)
                  </th>
                  <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">
                    Online Saver (002)
                  </th>
                  <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">
                    Debit Card (003)
                  </th>
                  <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">
                    Total
                  </th>
                  <th className="px-4 py-2.5"></th>
                </tr>
              </thead>
              <tbody>
                {recentBalances.length === 0 && (
                  <tr>
                    <td
                      colSpan={6}
                      className="px-4 py-8 text-center text-muted-foreground"
                    >
                      No balances entered yet.
                    </td>
                  </tr>
                )}
                {recentBalances.map(row => (
                  <>
                    <tr
                      key={row.id}
                      className={`border-b ${row.note ? "border-b-0" : "last:border-0"} hover:bg-muted/30 ${row.date === todayStr ? "bg-muted/20" : ""}`}
                    >
                      <td className="px-4 py-2.5">
                        <span className="font-medium">{fmtDate(row.date)}</span>
                        {row.date === todayStr && (
                          <Badge variant="secondary" className="ml-2 text-xs">
                            Today
                          </Badge>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {fmtCurrency(row.business_account)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {fmtCurrency(row.saver_account)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {fmtCurrency(row.debit_card)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums font-semibold">
                        {fmtCurrency(row.total)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {row.note && (
                            <TooltipProvider>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <MessageSquare
                                    className="size-3.5 cursor-default"
                                    style={{ color: "#ca8a04" }}
                                  />
                                </TooltipTrigger>
                                <TooltipContent
                                  side="top"
                                  className="text-xs max-w-xs"
                                >
                                  {row.note}
                                </TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          )}
                          {row.email_sent_at && (
                            <TooltipProvider>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Mail className="size-3.5 text-green-600 cursor-default" />
                                </TooltipTrigger>
                                <TooltipContent side="top" className="text-xs">
                                  Email sent{" "}
                                  {new Date(
                                    row.email_sent_at,
                                  ).toLocaleTimeString("en-AU", {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                    timeZone: "Australia/Sydney",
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
                      <tr
                        key={`${row.id}-note`}
                        className={`border-b last:border-0 hover:bg-muted/30 ${row.date === todayStr ? "bg-muted/20" : ""}`}
                      >
                        <td colSpan={6} className="px-4 pb-2.5 pt-0">
                          <div
                            className="rounded px-3 py-1.5 text-xs"
                            style={{
                              backgroundColor: "#fef9c3",
                              border: "1px solid #fde047",
                              color: "#713f12",
                            }}
                          >
                            <MessageSquare
                              className="size-3 inline mr-1.5 -mt-0.5"
                              style={{ color: "#ca8a04" }}
                            />
                            {row.note}
                          </div>
                        </td>
                      </tr>
                    )}
                  </>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editDate ? "Edit Balance" : "Enter Bank Balance"}
            </DialogTitle>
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
              <Label htmlFor="bal-business">
                SPG – Business Transaction Account (001)
              </Label>
              <Input
                id="bal-business"
                type="number"
                placeholder="0"
                value={form.businessAccount}
                onChange={e =>
                  setForm(f => ({ ...f, businessAccount: e.target.value }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bal-saver">
                SPG – Online Saver Account (002)
              </Label>
              <Input
                id="bal-saver"
                type="number"
                placeholder="0"
                value={form.saverAccount}
                onChange={e =>
                  setForm(f => ({ ...f, saverAccount: e.target.value }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bal-debit">SPG – Debit Card Account (003)</Label>
              <Input
                id="bal-debit"
                type="number"
                placeholder="0"
                value={form.debitCard}
                onChange={e =>
                  setForm(f => ({ ...f, debitCard: e.target.value }))
                }
              />
            </div>
            {(form.businessAccount || form.saverAccount || form.debitCard) && (
              <div className="rounded-md bg-muted px-3 py-2.5 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total</span>
                  <span className="font-semibold">
                    {fmtCurrency(formTotal)}
                  </span>
                </div>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="bal-note">
                Note{" "}
                <span className="text-muted-foreground font-normal">
                  (optional)
                </span>
              </Label>
              <Textarea
                id="bal-note"
                placeholder="e.g. Large payment received today"
                rows={2}
                value={form.note}
                onChange={e => setForm(f => ({ ...f, note: e.target.value }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setOpen(false)}
              disabled={saving}
            >
              Cancel
            </Button>
            <Button
              onClick={handleSave}
              disabled={saving}
              style={{ backgroundColor: "#C8102E" }}
            >
              {saving ? "Saving…" : "Save Balance"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
