import { useCallback, useEffect } from "react";
import {
  AlertCircle,
  ArrowRight,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Pencil,
  Plus,
  Trash2,
  TrendingDown,
  TrendingUp,
  Minus,
} from "lucide-react";
import { useState, useMemo } from "react";
import * as db from "@/lib/supabase";
import type { DbOpeningBalance } from "@/lib/supabase";
import {
  effectiveDate,
  effectiveAmount,
  expandRecurringEntry,
  type CashflowEntry,
  type DateOverride,
  type ManualRecurringEntry,
} from "@/lib/cashflow";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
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

// ── Helpers ───────────────────────────────────────────────────────────────────

function todayAEST(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Sydney" });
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
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function fmtDateShort(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-AU", {
    day: "numeric",
    month: "short",
  });
}

// ── Period helpers ─────────────────────────────────────────────────────────────

/** Returns the Australian financial year week number for a given YYYY-MM-DD date.
 *  FY runs July 1 – June 30. Week 1 = the Mon–Fri week containing July 1.
 *  fyYear is the year the FY ends (e.g. 2026 for FY2025-26). */
function fyWeek(dateStr: string): { fyYear: number; week: number } {
  const [y, m, d] = dateStr.split("-").map(Number);
  // FY year: Jul–Dec belongs to the FY ending next calendar year; Jan–Jun belongs to current
  const fyYear = m >= 7 ? y + 1 : y;
  // July 1 of the FY start year
  const fyStart = new Date(Date.UTC(fyYear - 1, 6, 1)); // month index 6 = July
  // Find the Monday of the week that contains July 1
  const fyStartDay = fyStart.getUTCDay(); // 0=Sun, 1=Mon ... 6=Sat
  const diffToMon = (fyStartDay + 6) % 7;
  const week1Mon = new Date(fyStart);
  week1Mon.setUTCDate(fyStart.getUTCDate() - diffToMon);
  // Days since week-1 Monday
  const date = new Date(Date.UTC(y, m - 1, d));
  const diffDays = Math.floor((date.getTime() - week1Mon.getTime()) / 86400000);
  const week = Math.floor(diffDays / 7) + 1;
  return { fyYear, week };
}

/** Returns Monday (start) and Friday (end) of the ISO week containing dateStr */
function weekBounds(dateStr: string): { start: string; end: string; periodKey: string } {
  const [y, m, d] = dateStr.split("-").map(Number);
  const date = new Date(y, m - 1, d);
  const dayOfWeek = date.getDay(); // 0=Sun,1=Mon...6=Sat
  const diffToMon = (dayOfWeek + 6) % 7; // days since Monday
  const monday = new Date(date);
  monday.setDate(date.getDate() - diffToMon);
  const friday = new Date(monday);
  friday.setDate(monday.getDate() + 4);

  const toISO = (dt: Date) => dt.toLocaleDateString("en-CA");
  const { fyYear, week } = fyWeek(toISO(monday));
  const periodKey = `FY${fyYear}-W${String(week).padStart(2, "0")}`;
  return { start: toISO(monday), end: toISO(friday), periodKey };
}

/** Returns the first and last day of the month containing dateStr */
function monthBounds(dateStr: string): { start: string; end: string; periodKey: string } {
  const [y, m] = dateStr.split("-").map(Number);
  const start = `${y}-${String(m).padStart(2, "0")}-01`;
  const lastDay = new Date(y, m, 0).getDate();
  const end = `${y}-${String(m).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  const periodKey = `${y}-${String(m).padStart(2, "0")}`;
  return { start, end, periodKey };
}

function formatPeriodLabel(type: "weekly" | "monthly", periodKey: string): string {
  if (type === "monthly") {
    const [y, m] = periodKey.split("-");
    const date = new Date(Number(y), Number(m) - 1, 1);
    return date.toLocaleDateString("en-AU", { month: "long", year: "numeric" });
  }
  // weekly: "FY2026-W51"
  const match = periodKey.match(/^FY(\d{4})-W(\d+)$/);
  if (!match) return periodKey;
  return `Week ${Number(match[2])} — FY${match[1]}`;
}

// ── Variance badge ─────────────────────────────────────────────────────────────

function VarianceBadge({ actual, predicted }: { actual: number; predicted: number }) {
  const diff = actual - predicted;
  const pct = predicted !== 0 ? (diff / Math.abs(predicted)) * 100 : 0;
  const isPositive = diff > 0;
  const absPct = Math.abs(pct);

  let bg: string;
  let text: string;
  let label: string;

  if (diff === 0) {
    bg = "bg-green-100 dark:bg-green-900/30";
    text = "text-green-700 dark:text-green-400";
    label = "Exactly on target";
  } else if (isPositive) {
    bg = "bg-green-100 dark:bg-green-900/30";
    text = "text-green-700 dark:text-green-400";
    label = "Ahead of forecast";
  } else if (absPct <= 5) {
    bg = "bg-green-100 dark:bg-green-900/30";
    text = "text-green-700 dark:text-green-400";
    label = "On target";
  } else if (absPct <= 15) {
    bg = "bg-amber-100 dark:bg-amber-900/30";
    text = "text-amber-700 dark:text-amber-400";
    label = "Below forecast";
  } else {
    bg = "bg-red-100 dark:bg-red-900/30";
    text = "text-red-700 dark:text-red-400";
    label = "Significantly below";
  }

  const Icon = diff > 0 ? TrendingUp : diff < 0 ? TrendingDown : Minus;

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${bg} ${text} cursor-default`}>
            <Icon className="size-3" />
            {diff >= 0 ? "+" : ""}{fmtCurrency(diff)}
          </span>
        </TooltipTrigger>
        <TooltipContent side="top" className="text-xs max-w-xs">
          <p className="font-semibold">{label} ({pct >= 0 ? "+" : ""}{pct.toFixed(1)}%)</p>
          <p>Actual: {fmtCurrency(actual)}</p>
          <p>Predicted: {fmtCurrency(predicted)}</p>
          <p className="text-muted-foreground mt-1">
            {diff > 0 ? "Cash position was better than forecast." : diff < 0 ? "Cash position was below forecast." : "Exactly on forecast."}
          </p>
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

// ── Status badge ───────────────────────────────────────────────────────────────

type PeriodStatus = "current" | "complete" | "upcoming" | "no_actual";

function StatusBadge({ status }: { status: PeriodStatus }) {
  if (status === "current") return (
    <Badge className="text-xs bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400 border-0">
      In progress
    </Badge>
  );
  if (status === "complete") return (
    <Badge className="text-xs bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 border-0">
      Complete
    </Badge>
  );
  if (status === "no_actual") return (
    <Badge className="text-xs bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 border-0">
      Awaiting actual
    </Badge>
  );
  return null;
}

// ── Main page ─────────────────────────────────────────────────────────────────

interface ForecastDialogState {
  open: boolean;
  type: "weekly" | "monthly";
  periodKey: string;
  startDate: string;
  endDate: string;
  predictedBalance: string;
  note: string;
  isEdit: boolean;
}

function emptyDialog(type: "weekly" | "monthly"): ForecastDialogState {
  const today = todayAEST();
  const bounds = type === "weekly" ? weekBounds(today) : monthBounds(today);
  return {
    open: false,
    type,
    periodKey: bounds.periodKey,
    startDate: bounds.start,
    endDate: bounds.end,
    predictedBalance: "",
    note: "",
    isEdit: false,
  };
}

export function VariancePage() {
  const today = todayAEST();
  const [weeklyForecasts, setWeeklyForecasts] = useState<ReturnType<typeof db.toVarianceForecast>[]>([]);
  const [monthlyForecasts, setMonthlyForecasts] = useState<ReturnType<typeof db.toVarianceForecast>[]>([]);
  const [allBalances, setAllBalances] = useState<DbOpeningBalance[]>([]);
  const [allEntries, setAllEntries] = useState<CashflowEntry[]>([]);
  const [allOverrides, setAllOverrides] = useState<DateOverride[]>([]);
  const [allManualRecurring, setAllManualRecurring] = useState<ManualRecurringEntry[]>([]);
  const [latestBalance, setLatestBalance] = useState<DbOpeningBalance | null | undefined>(undefined);

  const loadAll = useCallback(async () => {
    const [weekly, monthly, balances, cashflow, recurring, latest] = await Promise.all([
      db.getVarianceForecastsByType("weekly"),
      db.getVarianceForecastsByType("monthly"),
      db.getAllOpeningBalances(),
      db.fetchCashflowData(),
      db.getAllManualRecurring(),
      db.getLatestBalance(),
    ]);
    setWeeklyForecasts(weekly.map(db.toVarianceForecast));
    setMonthlyForecasts(monthly.map(db.toVarianceForecast));
    setAllBalances(balances);
    setAllEntries(cashflow.entries);
    setAllOverrides(cashflow.overrides);
    setAllManualRecurring(recurring.map(db.toRecurring));
    setLatestBalance(latest);
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  const [dialog, setDialog] = useState<ForecastDialogState>(emptyDialog("weekly"));
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; label: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [showAllWeekly, setShowAllWeekly] = useState(false);
  const [showAllMonthly, setShowAllMonthly] = useState(false);

  // Get the closest actual bank-balance entry on or before a given date
  function getActualOnOrBefore(dateStr: string): number | null {
    const sorted = allBalances
      .filter(b => b.date <= dateStr)
      .sort((a, b) => b.date.localeCompare(a.date));
    return sorted[0]?.total ?? null;
  }

  // Compute the cashflow-projected closing balance at a target date.
  // Uses identical logic to the Dashboard — same effectiveDate clamping, same
  // manual recurring expansion, same opening balance (all 3 accounts total).
  const projectedBalanceAt = useMemo(() => {
    const opening = latestBalance?.total ?? 0;

    // Horizon: 90 days from today (same as dashboard)
    const horizonEnd = new Date();
    horizonEnd.setHours(0, 0, 0, 0);
    horizonEnd.setDate(horizonEnd.getDate() + 90);

    // Effective BC + manual one-off entries (past BC entries clamped to today)
    const bcEffective = allEntries
      .map(e => ({
        date: effectiveDate(e as CashflowEntry, allOverrides as DateOverride[]),
        amount: effectiveAmount(e as CashflowEntry, allOverrides as DateOverride[]),
      }))
      .filter((e): e is { date: string; amount: number } => e.date !== null);

    // Expand manual recurring entries
    const recurringEffective = allManualRecurring.flatMap(r =>
      expandRecurringEntry(r as ManualRecurringEntry, horizonEnd).map(occ => ({
        date: effectiveDate(occ, allOverrides as DateOverride[]),
        amount: effectiveAmount(occ, allOverrides as DateOverride[]),
      }))
    ).filter((e): e is { date: string; amount: number } => e.date !== null);

    const allEffective = [...bcEffective, ...recurringEffective];

    // Return a function: running balance from opening up to and including targetDate
    return (targetDate: string): number => {
      let balance = opening;
      for (const { date, amount } of allEffective) {
        if (date <= targetDate) {
          balance += amount;
        }
      }
      return balance;
    };
  }, [allEntries, allOverrides, allManualRecurring, latestBalance]);

  // Compute current week/month periods
  const currentWeek = weekBounds(today);
  const currentMonth = monthBounds(today);

  // Check if a forecast exists for current week/month
  const currentWeekForecast = weeklyForecasts.find(f => f.periodKey === currentWeek.periodKey);
  const currentMonthForecast = monthlyForecasts.find(f => f.periodKey === currentMonth.periodKey);

  function openNew(type: "weekly" | "monthly") {
    const bounds = type === "weekly" ? currentWeek : currentMonth;
    setDialog({
      open: true,
      type,
      periodKey: bounds.periodKey,
      startDate: bounds.start,
      endDate: bounds.end,
      predictedBalance: "",
      note: "",
      isEdit: false,
    });
  }

  function openEdit(forecast: typeof weeklyForecasts[number]) {
    setDialog({
      open: true,
      type: forecast.type as "weekly" | "monthly",
      periodKey: forecast.periodKey,
      startDate: forecast.startDate,
      endDate: forecast.endDate,
      predictedBalance: String(forecast.predictedBalance),
      note: forecast.note ?? "",
      isEdit: true,
    });
  }

  async function handleSave() {
    const amount = parseFloat(dialog.predictedBalance.replace(/[$,\s]/g, ""));
    if (Number.isNaN(amount) || dialog.predictedBalance === "") {
      toast.error("Please enter a predicted balance.");
      return;
    }
    setSaving(true);
    try {
      await db.upsertVarianceForecast({
        type: dialog.type,
        periodKey: dialog.periodKey,
        startDate: dialog.startDate,
        endDate: dialog.endDate,
        predictedBalance: amount,
        note: dialog.note || undefined,
      });
      await loadAll();
      toast.success(dialog.isEdit ? "Forecast updated." : "Forecast saved.");
      setDialog(d => ({ ...d, open: false }));
    } catch (err) {
      toast.error("Failed to save forecast.");
      console.error(err);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await db.deleteVarianceForecast(deleteTarget.id);
      await loadAll();
      toast.success("Prediction deleted.");
    } catch (err) {
      toast.error("Failed to delete prediction.");
      console.error(err);
    } finally {
      setDeleting(false);
      setDeleteTarget(null);
    }
  }

  // Determine period status
  function getPeriodStatus(startDate: string, endDate: string): PeriodStatus {
    if (today < startDate) return "upcoming";
    if (today >= startDate && today <= endDate) return "current";
    return "complete";
  }

  // Enrich forecast rows with actuals
  function enrichForecast(f: typeof weeklyForecasts[number]) {
    const status = getPeriodStatus(f.startDate, f.endDate);
    let actual: number | null = null;
    let isProjected = false;
    if (status === "complete") {
      // Use the actual bank balance recorded on or before end of period
      actual = getActualOnOrBefore(f.endDate);
    } else if (status === "current") {
      // Use the cashflow-projected closing balance for the end of the period
      actual = projectedBalanceAt(f.endDate);
      isProjected = true;
    }
    return { ...f, status, actual, isProjected };
  }

  const enrichedWeekly = weeklyForecasts.map(enrichForecast);
  const enrichedMonthly = monthlyForecasts.map(enrichForecast);

  // Summary stats
  function calcAvgVariance(rows: ReturnType<typeof enrichForecast>[]) {
    const complete = rows.filter(r => r.status === "complete" && r.actual != null);
    if (complete.length === 0) return null;
    const sum = complete.reduce((acc, r) => {
      const pct = r.predictedBalance !== 0
        ? Math.abs((r.actual! - r.predictedBalance) / Math.abs(r.predictedBalance)) * 100
        : 0;
      return acc + pct;
    }, 0);
    return sum / complete.length;
  }

  const weeklyAvg = calcAvgVariance(enrichedWeekly);
  const monthlyAvg = calcAvgVariance(enrichedMonthly);

  const displayedWeekly = showAllWeekly ? enrichedWeekly : enrichedWeekly.slice(0, 8);
  const displayedMonthly = showAllMonthly ? enrichedMonthly : enrichedMonthly.slice(0, 6);

  return (
    <div className="p-4 md:p-6 space-y-8 max-w-5xl mx-auto">
      {/* Page header */}
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <CalendarDays className="size-6" style={{ color: "#C8102E" }} />
          Variance Tracker
        </h1>
        <p className="text-muted-foreground text-sm mt-1">
          Record predicted end-of-period balances and track actual vs forecast over time.
        </p>
      </div>

      {/* ── WEEKLY ──────────────────────────────────────────────────────────── */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">Weekly Variance</h2>
            <p className="text-xs text-muted-foreground">Predicted end-of-week (Friday) balance, entered each Monday</p>
          </div>
          <div className="flex items-center gap-3">
            {weeklyAvg != null && (
              <span className="text-sm text-muted-foreground hidden sm:block">
                Avg accuracy:{" "}
                <span className="font-semibold" style={{ color: weeklyAvg <= 5 ? "#16a34a" : weeklyAvg <= 15 ? "#d97706" : "#dc2626" }}>
                  {weeklyAvg.toFixed(1)}% variance
                </span>
              </span>
            )}
            <Button
              size="sm"
              className="gap-1.5"
              style={{ backgroundColor: "#C8102E" }}
              onClick={() => openNew("weekly")}
              disabled={!!currentWeekForecast}
            >
              <Plus className="size-4" />
              {currentWeekForecast ? "This week entered" : "Enter This Week"}
            </Button>
          </div>
        </div>

        {/* Current week highlight (if no forecast yet) */}
        {!currentWeekForecast && (
          <Card className="border-dashed border-2 border-muted-foreground/30 bg-muted/20">
            <CardContent className="py-4 px-5">
              <div className="flex items-center gap-3">
                <AlertCircle className="size-4 text-amber-500 flex-shrink-0" />
                <div className="flex-1 text-sm">
                  <span className="font-medium">Current week not yet recorded</span>
                  <span className="text-muted-foreground ml-2">
                    {fmtDateShort(currentWeek.start)} – {fmtDateShort(currentWeek.end)}
                  </span>
                </div>
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openNew("weekly")}>
                  <Plus className="size-3.5" />
                  Record prediction
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {enrichedWeekly.length === 0 ? (
          <Card>
            <CardContent className="py-10 text-center text-muted-foreground text-sm">
              No weekly forecasts yet. Enter this week's predicted balance to get started.
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50">
                      <th className="text-left px-4 py-2.5 font-medium text-muted-foreground">Week</th>
                      <th className="text-left px-4 py-2.5 font-medium text-muted-foreground">Period</th>
                      <th className="text-left px-4 py-2.5 font-medium text-muted-foreground">Status</th>
                      <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Predicted (Fri)</th>
                      <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Actual</th>
                      <th className="px-4 py-2.5 font-medium text-muted-foreground">Variance</th>
                      <th className="px-4 py-2.5"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayedWeekly.map(row => (
                      <tr key={row.id} className={`border-b last:border-0 hover:bg-muted/30 ${row.periodKey === currentWeek.periodKey ? "bg-blue-50/50 dark:bg-blue-950/10" : ""}`}>
                        <td className="px-4 py-2.5 font-medium">
                          {formatPeriodLabel("weekly", row.periodKey)}
                          {row.periodKey === currentWeek.periodKey && (
                            <Badge variant="secondary" className="ml-2 text-xs">This week</Badge>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-muted-foreground text-xs">
                          {fmtDateShort(row.startDate)}
                          <ArrowRight className="size-3 inline mx-1" />
                          {fmtDateShort(row.endDate)}
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusBadge status={row.status as PeriodStatus} />
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-medium">
                          {fmtCurrency(row.predictedBalance)}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {row.actual != null ? (
                            <TooltipProvider>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className={row.isProjected ? "text-muted-foreground cursor-default" : ""}>
                                    {fmtCurrency(row.actual)}
                                    {row.isProjected && <span className="text-xs ml-1">(projected)</span>}
                                  </span>
                                </TooltipTrigger>
                                {row.isProjected && (
                                  <TooltipContent side="top" className="text-xs max-w-xs">
                                    Cashflow-projected closing balance for end of {row.type === "weekly" ? "Friday" : "month"}, based on current BC data.
                                  </TooltipContent>
                                )}
                              </Tooltip>
                            </TooltipProvider>
                          ) : "—"}
                        </td>
                        <td className="px-4 py-2.5">
                          {row.actual != null ? (
                            <VarianceBadge actual={row.actual} predicted={row.predictedBalance} />
                          ) : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0"
                              onClick={() => openEdit(row)}
                            >
                              <Pencil className="size-3" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0 text-muted-foreground hover:text-red-600"
                              onClick={() => setDeleteTarget({ id: row.id, label: formatPeriodLabel("weekly", row.periodKey) })}
                            >
                              <Trash2 className="size-3" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {enrichedWeekly.length > 8 && (
                <div className="border-t px-4 py-2.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-1.5 text-muted-foreground"
                    onClick={() => setShowAllWeekly(v => !v)}
                  >
                    {showAllWeekly ? <><ChevronUp className="size-3.5" /> Show less</> : <><ChevronDown className="size-3.5" /> Show all {enrichedWeekly.length} weeks</>}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </section>

      {/* ── MONTHLY ─────────────────────────────────────────────────────────── */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-lg font-semibold">Monthly Variance</h2>
            <p className="text-xs text-muted-foreground">Predicted end-of-month balance, entered at the start of each month</p>
          </div>
          <div className="flex items-center gap-3">
            {monthlyAvg != null && (
              <span className="text-sm text-muted-foreground hidden sm:block">
                Avg accuracy:{" "}
                <span className="font-semibold" style={{ color: monthlyAvg <= 5 ? "#16a34a" : monthlyAvg <= 15 ? "#d97706" : "#dc2626" }}>
                  {monthlyAvg.toFixed(1)}% variance
                </span>
              </span>
            )}
            <Button
              size="sm"
              className="gap-1.5"
              style={{ backgroundColor: "#C8102E" }}
              onClick={() => openNew("monthly")}
              disabled={!!currentMonthForecast}
            >
              <Plus className="size-4" />
              {currentMonthForecast ? "This month entered" : "Enter This Month"}
            </Button>
          </div>
        </div>

        {/* Current month highlight (if no forecast yet) */}
        {!currentMonthForecast && (
          <Card className="border-dashed border-2 border-muted-foreground/30 bg-muted/20">
            <CardContent className="py-4 px-5">
              <div className="flex items-center gap-3">
                <AlertCircle className="size-4 text-amber-500 flex-shrink-0" />
                <div className="flex-1 text-sm">
                  <span className="font-medium">Current month not yet recorded</span>
                  <span className="text-muted-foreground ml-2">
                    {formatPeriodLabel("monthly", currentMonth.periodKey)}
                  </span>
                </div>
                <Button size="sm" variant="outline" className="gap-1.5" onClick={() => openNew("monthly")}>
                  <Plus className="size-3.5" />
                  Record prediction
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {enrichedMonthly.length === 0 ? (
          <Card>
            <CardContent className="py-10 text-center text-muted-foreground text-sm">
              No monthly forecasts yet. Enter this month's predicted balance to get started.
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/50">
                      <th className="text-left px-4 py-2.5 font-medium text-muted-foreground">Month</th>
                      <th className="text-left px-4 py-2.5 font-medium text-muted-foreground">Status</th>
                      <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Predicted (EOM)</th>
                      <th className="text-right px-4 py-2.5 font-medium text-muted-foreground">Actual</th>
                      <th className="px-4 py-2.5 font-medium text-muted-foreground">Variance</th>
                      <th className="px-4 py-2.5 font-medium text-muted-foreground text-left">Note</th>
                      <th className="px-4 py-2.5"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {displayedMonthly.map(row => (
                      <tr key={row.id} className={`border-b last:border-0 hover:bg-muted/30 ${row.periodKey === currentMonth.periodKey ? "bg-blue-50/50 dark:bg-blue-950/10" : ""}`}>
                        <td className="px-4 py-2.5 font-medium">
                          {formatPeriodLabel("monthly", row.periodKey)}
                          {row.periodKey === currentMonth.periodKey && (
                            <Badge variant="secondary" className="ml-2 text-xs">This month</Badge>
                          )}
                        </td>
                        <td className="px-4 py-2.5">
                          <StatusBadge status={row.status as PeriodStatus} />
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums font-medium">
                          {fmtCurrency(row.predictedBalance)}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {row.actual != null ? (
                            <TooltipProvider>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span className={row.isProjected ? "text-muted-foreground cursor-default" : ""}>
                                    {fmtCurrency(row.actual)}
                                    {row.isProjected && <span className="text-xs ml-1">(projected)</span>}
                                  </span>
                                </TooltipTrigger>
                                {row.isProjected && (
                                  <TooltipContent side="top" className="text-xs max-w-xs">
                                    Cashflow-projected closing balance for end of month, based on current BC data.
                                  </TooltipContent>
                                )}
                              </Tooltip>
                            </TooltipProvider>
                          ) : "—"}
                        </td>
                        <td className="px-4 py-2.5">
                          {row.actual != null ? (
                            <VarianceBadge actual={row.actual} predicted={row.predictedBalance} />
                          ) : "—"}
                        </td>
                        <td className="px-4 py-2.5 text-muted-foreground text-xs max-w-xs truncate">
                          {row.note ?? "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0"
                              onClick={() => openEdit(row)}
                            >
                              <Pencil className="size-3" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0 text-muted-foreground hover:text-red-600"
                              onClick={() => setDeleteTarget({ id: row.id, label: formatPeriodLabel("monthly", row.periodKey) })}
                            >
                              <Trash2 className="size-3" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {enrichedMonthly.length > 6 && (
                <div className="border-t px-4 py-2.5">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="gap-1.5 text-muted-foreground"
                    onClick={() => setShowAllMonthly(v => !v)}
                  >
                    {showAllMonthly ? <><ChevronUp className="size-3.5" /> Show less</> : <><ChevronDown className="size-3.5" /> Show all {enrichedMonthly.length} months</>}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </section>

      {/* ── How it works ────────────────────────────────────────────────────── */}
      <Card className="bg-muted/30">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">How it works</CardTitle>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground space-y-1.5">
          <p>• <span className="font-medium text-foreground">Weekly:</span> Each Monday, enter your predicted total bank balance by end of Friday. The actual is pulled from your bank balance entry on or before Friday.</p>
          <p>• <span className="font-medium text-foreground">Monthly:</span> At the start of each month, enter your predicted total bank balance by end of the last day. The actual is pulled from your bank balance entry on or before that date.</p>
          <p>• <span className="font-medium text-foreground">In-progress periods</span> show the cashflow-projected closing balance for the end of the period (based on current BC data), so you can compare your prediction against where you're tracking.</p>
        </CardContent>
      </Card>

      {/* ── Delete confirmation ─────────────────────────────────────────────── */}
      <AlertDialog open={!!deleteTarget} onOpenChange={open => { if (!open) setDeleteTarget(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete prediction?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently remove the prediction for <span className="font-semibold">{deleteTarget?.label}</span>. You can re-enter it at any time.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              disabled={deleting}
              className="bg-red-600 hover:bg-red-700 focus:ring-red-600"
            >
              {deleting ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* ── Forecast dialog ──────────────────────────────────────────────────── */}
      <Dialog open={dialog.open} onOpenChange={open => setDialog(d => ({ ...d, open }))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {dialog.isEdit ? "Edit" : "Record"} {dialog.type === "weekly" ? "Weekly" : "Monthly"} Prediction
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="rounded-md bg-muted px-3 py-2.5 text-sm space-y-1">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Period</span>
                <span className="font-medium">{formatPeriodLabel(dialog.type, dialog.periodKey)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{dialog.type === "weekly" ? "Mon – Fri" : "Period"}</span>
                <span>{fmtDate(dialog.startDate)} – {fmtDate(dialog.endDate)}</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="var-predicted">
                Predicted total bank balance at {dialog.type === "weekly" ? "end of Friday" : "end of month"}
              </Label>
              <Input
                id="var-predicted"
                type="number"
                placeholder="e.g. 320000"
                value={dialog.predictedBalance}
                onChange={e => setDialog(d => ({ ...d, predictedBalance: e.target.value }))}
              />
              <p className="text-xs text-muted-foreground">Enter the total across all three accounts (Business + Saver + Debit Card)</p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="var-note">Note <span className="text-muted-foreground font-normal">(optional)</span></Label>
              <Textarea
                id="var-note"
                placeholder="e.g. Large payment from UGL expected by Thursday"
                value={dialog.note}
                onChange={e => setDialog(d => ({ ...d, note: e.target.value }))}
                rows={2}
                className="resize-none"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(d => ({ ...d, open: false }))} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={handleSave} disabled={saving} style={{ backgroundColor: "#C8102E" }}>
              {saving ? "Saving…" : "Save Prediction"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
