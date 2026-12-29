import React, { useState, useEffect, useMemo } from "react";
import {
  Clock,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  XCircle,
  RefreshCw,
  Search,
  Filter,
  Download,
  ExternalLink,
  Shield,
  Layers,
  ArrowRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  getUserActivityHistory,
  subscribeToActivityHistory,
  type UserOperationRecord,
  type OperationStatus,
} from "@/services/platform/lib/activity-history";

interface UserActivityHistoryProps {
  onNavigateToDocs?: (code: string, refId?: string) => void;
  showToast: (msg: string, type?: "success" | "error" | "info" | "cooking") => void;
}

export function UserActivityHistory({ onNavigateToDocs, showToast }: UserActivityHistoryProps) {
  const [history, setHistory] = useState<UserOperationRecord[]>(getUserActivityHistory);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<OperationStatus | "all">("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");

  useEffect(() => {
    setHistory(getUserActivityHistory());
    const unsub = subscribeToActivityHistory((newRecord) => {
      setHistory((prev) => [newRecord, ...prev]);
    });
    return unsub;
  }, []);

  const filteredHistory = useMemo(() => {
    const q = search.trim().toLowerCase();
    return history.filter((item) => {
      const matchStatus = statusFilter === "all" || item.status === statusFilter;
      const matchCategory = categoryFilter === "all" || item.category === categoryFilter;
      const matchQuery =
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.affectedResource.toLowerCase().includes(q) ||
        item.details.toLowerCase().includes(q) ||
        (item.errorReferenceId && item.errorReferenceId.toLowerCase().includes(q));
      return matchStatus && matchCategory && matchQuery;
    });
  }, [history, search, statusFilter, categoryFilter]);

  const handleExportCsv = () => {
    const headers = [
      "ID",
      "Time",
      "Category",
      "Title",
      "Affected Resource",
      "Status",
      "Details",
      "Error Ref",
    ];
    const rows = filteredHistory.map((item) => [
      item.id,
      item.timestamp,
      item.category,
      item.title,
      item.affectedResource,
      item.status,
      item.details.replace(/"/g, '""'),
      item.errorReferenceId || "N/A",
    ]);

    const csvContent = [
      headers.join(","),
      ...rows.map((r) => r.map((c) => `"${c}"`).join(",")),
    ].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `sparrowx-activity-history-${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Exported user operation history to CSV", "success");
  };

  const statusIcons: Record<OperationStatus, React.ReactNode> = {
    successful: <CheckCircle2 className="size-4 text-emerald-400" />,
    failed: <AlertTriangle className="size-4 text-red-400" />,
    pending: <Loader2 className="size-4 text-amber-400 animate-spin" />,
    cancelled: <XCircle className="size-4 text-muted-foreground" />,
    retried: <RefreshCw className="size-4 text-blue-400" />,
  };

  const statusColors: Record<OperationStatus, string> = {
    successful: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    failed: "bg-red-500/15 text-red-300 border-red-500/30",
    pending: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    cancelled: "bg-white/10 text-muted-foreground border-white/10",
    retried: "bg-blue-500/15 text-blue-300 border-blue-500/30",
  };

  return (
    <div className="space-y-5 sm:space-y-6 text-foreground font-sans animate-in fade-in-50 duration-200 min-w-0 max-w-full">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-4 sm:pb-5 min-w-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[11px] text-primary font-bold uppercase tracking-wider">
              TRANSPARENCY RECORD
            </span>
            <span className="text-muted-foreground/50">·</span>
            <span className="text-xs text-muted-foreground font-mono">Zero Guesswork</span>
          </div>
          <h2 className="text-lg sm:text-2xl font-extrabold tracking-tight mt-1 text-white break-words">
            Activity & Operation History
          </h2>
          <p className="text-xs sm:text-sm text-muted-foreground mt-0.5 leading-relaxed">
            Transparent record of what SparrowX has actually done: successful actions, pending jobs,
            recoverable failures, and error reference IDs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 w-full sm:w-auto">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setHistory(getUserActivityHistory())}
            className="min-h-[44px] sm:min-h-0 sm:h-8 flex-1 sm:flex-none text-xs font-semibold gap-1.5"
          >
            <RefreshCw className="size-3.5 sm:size-3" /> Refresh
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={handleExportCsv}
            className="min-h-[44px] sm:min-h-0 sm:h-8 flex-1 sm:flex-none text-xs font-semibold gap-1.5 border border-white/10"
          >
            <Download className="size-3.5 sm:size-3 text-primary" /> Export CSV
          </Button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 min-w-0">
        <div className="relative flex-1 w-full lg:max-w-md min-w-0">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search operations, affected resource, error ID..."
            className="min-h-[44px] sm:min-h-0 w-full rounded-xl border border-white/15 bg-black/60 pl-10 pr-4 py-2.5 sm:py-2 text-xs sm:text-sm text-white placeholder:text-muted-foreground/70 outline-none focus:border-primary"
          />
        </div>

        {/* Status Filter Buttons — horizontally scrollable rail on mobile */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 sm:flex-wrap sm:overflow-visible [scrollbar-width:none] [&::-webkit-scrollbar]:hidden text-xs">
          {(["all", "successful", "failed", "pending", "retried"] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`shrink-0 whitespace-nowrap min-h-[44px] sm:min-h-0 px-3 py-2 sm:px-2.5 sm:py-1.5 rounded-lg font-medium capitalize transition-all cursor-pointer ${
                statusFilter === st
                  ? "bg-primary text-primary-foreground font-bold shadow-sm"
                  : "bg-black/40 text-muted-foreground hover:text-white border border-white/[0.08]"
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Timeline List */}
      <div className="min-w-0 rounded-2xl border border-white/10 bg-card/70 p-3.5 sm:p-5 lg:p-6 backdrop-blur-xl space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-bold uppercase tracking-wider text-muted-foreground border-b border-white/10 pb-3">
          <span>Operations Stream ({filteredHistory.length})</span>
          <span>Logged In Real Time</span>
        </div>

        {filteredHistory.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground text-xs space-y-1">
            <Clock className="size-8 mx-auto text-muted-foreground/60" />
            <p className="font-semibold text-white">No activity records match your filter.</p>
            <p>Every important user action is recorded here as it runs.</p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredHistory.map((item) => (
              <div
                key={item.id}
                className="min-w-0 p-3.5 sm:p-4 rounded-xl border border-white/[0.08] bg-black/40 hover:border-white/20 transition-all space-y-2"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                    <span className="shrink-0">{statusIcons[item.status]}</span>
                    <span className="font-semibold text-sm text-white/95 break-words">
                      {item.title}
                    </span>
                    <span
                      className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded border font-bold shrink-0 ${
                        statusColors[item.status]
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground font-mono shrink-0">
                    {item.latencyMs !== undefined && (
                      <span className="text-emerald-400">({item.latencyMs}ms)</span>
                    )}
                    <span>{item.timestamp}</span>
                  </div>
                </div>

                <p className="text-xs text-white/80 leading-relaxed break-words">{item.details}</p>

                <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-xs min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-muted-foreground min-w-0">
                    <span className="font-mono text-[10px] bg-white/5 px-2 py-0.5 rounded border border-white/10 break-all max-w-full">
                      Target: <strong className="text-white">{item.affectedResource}</strong>
                    </span>
                    <span className="text-[11px] hidden sm:inline">•</span>
                    <span className="text-[11px] break-words">{item.category}</span>
                  </div>

                  {item.errorReferenceId && (
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="font-mono text-[11px] text-red-400 break-all">
                        Ref: {item.errorReferenceId}
                      </span>
                      {onNavigateToDocs && item.errorCode && (
                        <button
                          type="button"
                          onClick={() => onNavigateToDocs(item.errorCode!, item.errorReferenceId)}
                          className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-0 font-semibold text-xs text-primary hover:underline cursor-pointer"
                        >
                          <span>Troubleshoot & Fix</span>
                          <ArrowRight className="size-3" />
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
