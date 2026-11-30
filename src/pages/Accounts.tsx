

import {
  Download,
  Filter,
  KeyRound,
  LayoutGrid,
  List,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  StretchHorizontal,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AccountDetailsDialog from "../components/accounts/AccountDetailsDialog";
import AccountGrid from "../components/accounts/AccountGrid";
import AccountTable from "../components/accounts/AccountTable";
import AddAccountDialog from "../components/accounts/AddAccountDialog";
import { AiStudioAccountsPanel } from "../components/accounts/AiStudioAccountsPanel";
import RefreshMenuControl from "../components/accounts/RefreshMenuControl";
import DeviceFingerprintDialog from "../components/accounts/DeviceFingerprintDialog";
import ModalDialog from "../components/common/ModalDialog";
import Pagination from "../components/common/Pagination";
import AccountErrorDialog from "../components/accounts/AccountErrorDialog";
import { showToast } from "../components/common/ToastContainer";
import {
  AccountRefreshJobStatus,
  exportAccounts,
  getAccountRefreshJobStatus,
  startAccountRefreshJob,
} from "../services/accountService";
import { listAiStudioAccounts } from "../services/aistudioService";
import { useAccountStore } from "../stores/useAccountStore";
import { useConfigStore } from "../stores/useConfigStore";
import { Account, getAccountTier, ImportAccountEntry } from "../types/account";
import { isAccountAbnormal } from "../utils/accountStatus";
import {
  AccountSortType,
  AccountSubFilterState,
  applyAccountSubFiltersAndSort,
  buildQuotaSnapshotMap,
  CapabilityFilterType,
  countActiveSubFilters,
  DEFAULT_ACCOUNT_SUB_FILTERS,
  matchesAccountSearch,
  matchesProxyFilter,
  matchesTierFilter,
  ProxyFilterType,
  QuotaFilterType,
  TierFilterType,
} from "../utils/accountFilters";
import { cn } from "../utils/cn";
import { isTauri } from "../utils/env";
import { request as invoke } from "../utils/request";
import { useTranslation } from "react-i18next";
import { motion } from "framer-motion";
import { useLocation } from "react-router-dom";

type FilterType = TierFilterType;
type ViewMode = "list" | "grid" | "horizontal";
type ProviderTab = "antigravity" | "aistudio";

function Accounts() {
  const { t } = useTranslation();
  const [providerTab, setProviderTab] = useState<ProviderTab>(() => {
    if (typeof window !== "undefined") {
      const paramTab = new URLSearchParams(window.location.search).get("tab");
      if (paramTab === "aistudio" || paramTab === "antigravity") {
        return paramTab;
      }
      const saved = localStorage.getItem("accounts_provider_tab");
      if (saved === "aistudio" || saved === "antigravity") {
        return saved;
      }
    }
    return "antigravity";
  });
  const [aiStudioCount, setAiStudioCount] = useState<number>(0);

  useEffect(() => {
    localStorage.setItem("accounts_provider_tab", providerTab);
  }, [providerTab]);

  useEffect(() => {
    listAiStudioAccounts()
      .then((list) => setAiStudioCount(list.length))
      .catch(() => {});
  }, []);
  const {
    accounts,
    currentAccount,
    activeClients,
    fetchAccounts,
    fetchCurrentAccount,
    fetchActiveClients,
    addAccount,
    batchImportAccounts,
    deleteAccount,
    deleteAccounts,
    switchAccount,
    loading,
    refreshQuota,
    toggleProxyStatus,
    reorderAccounts,
    warmUpAccounts,
    warmUpAccount,
    updateAccountLabel,
    updateAccountPriority,
    updateAccountProjectId,
    autoFetchAccountProjectId,
  } = useAccountStore();
  const { config } = useConfigStore();

  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<FilterType>('all');
  const [subFilters, setSubFilters] = useState<AccountSubFilterState>(DEFAULT_ACCOUNT_SUB_FILTERS);
  const [isFilterBarOpen, setIsFilterBarOpen] = useState<boolean>(() => {
    const saved = localStorage.getItem('accounts_filter_bar_open');
    return saved === null ? true : saved === 'true';
  });
  useEffect(() => {
    localStorage.setItem('accounts_filter_bar_open', String(isFilterBarOpen));
  }, [isFilterBarOpen]);
  const [importProgress, setImportProgress] = useState<{
    current: number;
    total: number;
    success: number;
    failed: number;
    current_email?: string;
  } | null>(null);

  // [NEW #3726] 监听后端批量导入流式进度事件
  useEffect(() => {
    if (!isTauri()) return;
    let disposed = false;
    const unlistenPromise = import('@tauri-apps/api/event').then(({ listen }) =>
      listen<{ current: number; total: number; success: number; failed: number; current_email?: string }>(
        'accounts://import-progress',
        (event) => {
          if (disposed) return;
          setImportProgress(event.payload);
        }
      )
    );
    return () => {
      disposed = true;
      void unlistenPromise.then((fn) => fn()).catch(() => {});
    };
  }, []);
  const [isSearchExpanded, setIsSearchExpanded] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    const saved = localStorage.getItem('accounts_view_mode_v2');
    return (saved === 'list' || saved === 'grid' || saved === 'horizontal') ? saved : 'grid';
  });

  // Save view mode preference
  useEffect(() => {
    localStorage.setItem('accounts_view_mode_v2', viewMode);
  }, [viewMode]);

  const location = useLocation();
  useEffect(() => {
    const paramTab = new URLSearchParams(location.search).get("tab");
    if (paramTab === "aistudio" || paramTab === "antigravity") {
      setProviderTab(paramTab);
    }
  }, [location.search]);

  useEffect(() => {
    if (location.state && (location.state as any).filter) {
      const targetFilter = (location.state as any).filter as FilterType;
      if (['all', 'pro', 'ultra', 'enterprise', 'free', 'abnormal'].includes(targetFilter)) {
        setFilter(targetFilter);
      }
    }
  }, [location.state]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [deviceAccount, setDeviceAccount] = useState<Account | null>(null);
  const [detailsAccount, setDetailsAccount] = useState<Account | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [isBatchDelete, setIsBatchDelete] = useState(false);

  const [isWarmupConfirmOpen, setIsWarmupConfirmOpen] = useState(false);
  const [warmupTargetAccountId, setWarmupTargetAccountId] = useState<string | null>(null);
  const [isWarmuping, setIsWarmuping] = useState(false);
  const [refreshingIds, setRefreshingIds] = useState<Set<string>>(new Set());
  const [errorAccountId, setErrorAccountId] = useState<string | null>(null);
  const [refreshJob, setRefreshJob] = useState<AccountRefreshJobStatus | null>(null);
  const refreshLastCompletedRef = useRef<number>(0);
  const refreshWasRunningRef = useRef<boolean>(false);

  const executeSingleWarmup = async (accountId: string) => {
    setRefreshingIds((prev) => {
      const next = new Set(prev);
      next.add(accountId);
      return next;
    });
    try {
      const msg = await warmUpAccount(accountId);
      showToast(msg, "success");
    } catch (error) {
      showToast(`${t("common.error")}: ${error}`, "error");
    } finally {
      setRefreshingIds((prev) => {
        const next = new Set(prev);
        next.delete(accountId);
        return next;
      });
    }
  };

  const handleWarmup = (accountId: string) => {
    setWarmupTargetAccountId(accountId);
    setIsWarmupConfirmOpen(true);
  };

  const handleUpdateLabel = async (accountId: string, label: string) => {
    try {
      await updateAccountLabel(accountId, label);
      showToast(t('accounts.label_updated', 'Label updated'), 'success');
    } catch (error) {
      showToast(`${t('common.error')}: ${error}`, 'error');
    }
  };

  const handleWarmupAll = async () => {
    setIsWarmupConfirmOpen(false);
    setIsWarmuping(true);
    try {
      const isBatch = selectedIds.size > 0;
      if (isBatch) {
        const ids = Array.from(selectedIds);
        setRefreshingIds(new Set(ids));
        const results = await Promise.allSettled(
          ids.map((id) => warmUpAccount(id)),
        );
        let successCount = 0;
        results.forEach((r) => {
          if (r.status === "fulfilled") successCount++;
        });
        showToast(
          t("accounts.warmup_batch_triggered", { count: successCount }),
          "success",
        );
      } else {
        const msg = await warmUpAccounts();
        if (msg) {
          showToast(msg, "success");
        } else {
          showToast(
            t("accounts.warmup_all_triggered", "全量预热任务已触发"),
            "success",
          );
        }
      }
    } catch (error) {
      showToast(`${t("common.error")}: ${error}`, "error");
    } finally {
      setIsWarmuping(false);
      setRefreshingIds(new Set());
    }
  };

  const fileInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });

  useEffect(() => {
    if (!containerRef.current) return;
    const resizeObserver = new ResizeObserver((entries) => {
      for (let entry of entries) {
        setContainerSize({
          width: entry.contentRect.width,
          height: entry.contentRect.height,
        });
      }
    });
    resizeObserver.observe(containerRef.current);
    return () => resizeObserver.disconnect();
  }, []);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [localPageSize, setLocalPageSize] = useState<number | null>(() => {
    const saved = localStorage.getItem("accounts_page_size");
    return saved ? parseInt(saved) : null;
  }); // 本地分页大小状态

  // Save page size preference
  useEffect(() => {
    if (localPageSize !== null) {
      localStorage.setItem("accounts_page_size", localPageSize.toString());
    }
  }, [localPageSize]);

  // 动态计算分页条数
  const ITEMS_PER_PAGE = useMemo(() => {
    // 优先使用本地设置的分页大小
    if (localPageSize && localPageSize > 0) {
      return localPageSize;
    }

    // 其次使用用户配置的固定值
    if (config?.accounts_page_size && config.accounts_page_size > 0) {
      return config.accounts_page_size;
    }

    // 回退到原有的动态计算逻辑
    if (!containerSize.height) return viewMode === "list" ? 15 : 12;

    if (viewMode === "list") {
      const headerHeight = 36;
      const rowHeight = 66;
      const autoFitCount = Math.floor(
        (containerSize.height - headerHeight) / rowHeight,
      );
      return Math.max(12, autoFitCount);
    } else if (viewMode === "horizontal") {
      const cardHeight = 112;
      const gap = 10;
      let cols = 1;
      if (containerSize.width >= 1536) cols = 3;
      else if (containerSize.width >= 1024) cols = 2;
      const rows = Math.max(
        1,
        Math.floor((containerSize.height + gap) / (cardHeight + gap)),
      );
      return Math.max(12, cols * rows);
    } else {
      const cardHeight = 195;
      const gap = 10;

      let cols = 1;
      if (containerSize.width >= 1536) cols = 5;
      else if (containerSize.width >= 1280) cols = 4;
      else if (containerSize.width >= 1024) cols = 3;
      else if (containerSize.width >= 640) cols = 2;

      const rows = Math.max(
        1,
        Math.floor((containerSize.height + gap) / (cardHeight + gap)),
      );
      return Math.max(12, cols * rows);
    }
  }, [localPageSize, config?.accounts_page_size, containerSize, viewMode]);

  useEffect(() => {
    fetchAccounts();
    fetchCurrentAccount();
  }, [fetchAccounts, fetchCurrentAccount]);

  // 保持多客户端（经典款、IDE、CLI）当前活动账号实时感知：挂载、窗口焦点与低频保底对齐
  useEffect(() => {
    fetchActiveClients();

    const handleFocus = () => {
      fetchActiveClients();
    };
    window.addEventListener('focus', handleFocus);

    // [FIX #3726] 移除 5 秒高频暴力轮询，改为 60 秒低频保底，主要依赖 window focus 事件即时感知外部切号
    const timer = setInterval(() => {
      fetchActiveClients();
    }, 60000);

    return () => {
      window.removeEventListener('focus', handleFocus);
      clearInterval(timer);
    };
  }, [fetchActiveClients]);

  // Reset pagination when view mode changes to avoid empty pages or confusion
  useEffect(() => {
    setCurrentPage(1);
  }, [viewMode]);

  // 搜索过滤逻辑 (支持邮箱 / 备注标签 / 昵称)
  const searchedAccounts = useMemo(() => {
    if (!searchQuery.trim()) return accounts;
    return accounts.filter((a) => matchesAccountSearch(a, searchQuery));
  }, [accounts, searchQuery]);

  // 预计算每个账号的 Claude/Gemini 配额与能力快照
  const quotaSnapshotMap = useMemo(() => buildQuotaSnapshotMap(accounts), [accounts]);

  // 计算各筛选状态下的数量 (基于搜索结果)
  const filterCounts = useMemo(() => {
    return {
      all: searchedAccounts.length,
      pro: searchedAccounts.filter((a) => getAccountTier(a) === "pro").length,
      ultra: searchedAccounts.filter((a) => getAccountTier(a) === "ultra").length,
      enterprise: searchedAccounts.filter((a) => getAccountTier(a) === "enterprise").length,
      free: searchedAccounts.filter((a) => getAccountTier(a) === "free").length,
      abnormal: searchedAccounts.filter(isAccountAbnormal).length,
    };
  }, [searchedAccounts]);

  // 先按 Tier / 异常维度过滤，供二级反代状态计数使用
  const tierFilteredAccounts = useMemo(() => {
    return searchedAccounts.filter((a) => matchesTierFilter(a, filter));
  }, [searchedAccounts, filter]);

  const proxyStatusCounts = useMemo(() => {
    return {
      all: tierFilteredAccounts.length,
      proxy_active: tierFilteredAccounts.filter((a) => matchesProxyFilter(a, 'proxy_active')).length,
      proxy_disabled: tierFilteredAccounts.filter((a) => matchesProxyFilter(a, 'proxy_disabled')).length,
      disabled: tierFilteredAccounts.filter((a) => matchesProxyFilter(a, 'disabled')).length,
    };
  }, [tierFilteredAccounts]);

  // 叠加二级多维筛选 (反代状态、Claude/Gemini余量、模型能力) 与排序
  const filteredAccounts = useMemo(() => {
    return applyAccountSubFiltersAndSort(tierFilteredAccounts, subFilters, quotaSnapshotMap);
  }, [tierFilteredAccounts, subFilters, quotaSnapshotMap]);

  const activeSubFilterCount = useMemo(() => countActiveSubFilters(subFilters), [subFilters]);
  const hasAnyActiveFilter = filter !== 'all' || Boolean(searchQuery.trim()) || activeSubFilterCount > 0;

  const handleResetAllFilters = () => {
    setSearchQuery('');
    setFilter('all');
    setSubFilters(DEFAULT_ACCOUNT_SUB_FILTERS);
  };

  // Pagination Logic
  const paginatedAccounts = useMemo(() => {
    const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
    return filteredAccounts.slice(startIndex, startIndex + ITEMS_PER_PAGE);
  }, [filteredAccounts, currentPage, ITEMS_PER_PAGE]);

  const handlePageChange = (page: number) => {
    setCurrentPage(page);
  };

  // 清空选择当过滤改变 并重置分页
  useEffect(() => {
    setSelectedIds(new Set());
    setCurrentPage(1);
  }, [filter, searchQuery, subFilters]);

  const handleToggleSelect = (id: string) => {
    const newSet = new Set(selectedIds);
    if (newSet.has(id)) {
      newSet.delete(id);
    } else {
      newSet.add(id);
    }
    setSelectedIds(newSet);
  };

  const handleToggleAll = () => {
    // 全选当前页的所有项
    const currentIds = paginatedAccounts.map((a) => a.id);
    const allSelected = currentIds.every((id) => selectedIds.has(id));

    const newSet = new Set(selectedIds);
    if (allSelected) {
      currentIds.forEach((id) => newSet.delete(id));
    } else {
      currentIds.forEach((id) => newSet.add(id));
    }
    setSelectedIds(newSet);
  };

  const handleAddAccount = async (
    email: string,
    refreshToken: string,
    proxyOptions?: { proxyId?: string; strictProxy?: boolean }
  ) => {
    await addAccount(email, refreshToken, proxyOptions);
  };

  const [switchingAccountId, setSwitchingAccountId] = useState<string | null>(
    null,
  );

  const handleSwitch = async (accountId: string, targetIde?: string) => {
    if (loading || switchingAccountId) return;

    setSwitchingAccountId(accountId);
    console.log("[Accounts] handleSwitch called for:", accountId, "targetIde:", targetIde);
    try {
      await switchAccount(accountId, targetIde);
      showToast(t("common.success"), "success");
    } catch (error) {
      console.error("[Accounts] Switch failed:", error);
      showToast(`${t("common.error")}: ${error}`, "error");
    } finally {
      // Add a small delay for smoother UX
      setTimeout(() => {
        setSwitchingAccountId(null);
      }, 500);
    }
  };

  const handleRefresh = async (accountId: string) => {
    if (!refreshJob?.running) {
      try {
        refreshLastCompletedRef.current = 0;
        refreshWasRunningRef.current = true;
        const st = await startAccountRefreshJob([accountId]);
        setRefreshJob(st);
        showToast("已启动后台配额刷新（刷新网页不会中断）", "info");
        void syncRefreshJobStatus();
        return;
      } catch (error) {
        refreshWasRunningRef.current = false;
        const msg = String(error);
        if (!msg.includes("正在执行") && !msg.includes("409")) {
          showToast(`${t("common.error")}: ${msg}`, "error");
          return;
        }
        // 已有批量刷新在运行时，降级为单账号同步请求，不阻塞用户单点刷新
      }
    }

    setRefreshingIds((prev) => {
      const next = new Set(prev);
      next.add(accountId);
      return next;
    });
    try {
      await refreshQuota(accountId);
      showToast(t("common.success"), "success");
    } catch (error) {
      showToast(`${t("common.error")}: ${error}`, "error");
    } finally {
      setRefreshingIds((prev) => {
        const next = new Set(prev);
        next.delete(accountId);
        return next;
      });
    }
  };

  const handleBatchDelete = () => {
    if (selectedIds.size === 0) return;
    setIsBatchDelete(true);
  };

  const executeBatchDelete = async () => {
    setIsBatchDelete(false);
    try {
      const ids = Array.from(selectedIds);
      console.log("[Accounts] Batch deleting:", ids);
      await deleteAccounts(ids);
      setSelectedIds(new Set());
      console.log("[Accounts] Batch delete success");
      showToast(t("common.success"), "success");
    } catch (error) {
      console.error("[Accounts] Batch delete failed:", error);
      showToast(`${t("common.error")}: ${error}`, "error");
    }
  };

  const handleDelete = (accountId: string) => {
    console.log("[Accounts] Request to delete:", accountId);
    setDeleteConfirmId(accountId);
  };

  const executeDelete = async () => {
    if (!deleteConfirmId) return;

    try {
      console.log("[Accounts] Executing delete for:", deleteConfirmId);
      await deleteAccount(deleteConfirmId);
      console.log("[Accounts] Delete success");
      showToast(t("common.success"), "success");
    } catch (error) {
      console.error("[Accounts] Delete failed:", error);
      showToast(`${t("common.error")}: ${error}`, "error");
    } finally {
      setDeleteConfirmId(null);
    }
  };

  const handleToggleProxy = async (accountId: string, currentlyDisabled: boolean) => {
    try {
      const nextEnable = currentlyDisabled;
      await toggleProxyStatus(
        accountId,
        nextEnable,
        nextEnable ? undefined : t("accounts.proxy_disabled_reason_manual"),
      );
      showToast(
        nextEnable
          ? t("accounts.toast.proxy_enabled_single", { defaultValue: "已启用反代" })
          : t("accounts.toast.proxy_disabled_single", { defaultValue: "已停用反代" }),
        "success",
      );
    } catch (error) {
      console.error("[Accounts] Toggle proxy status failed:", error);
      showToast(`${t("common.error")}: ${error}`, "error");
    }
  };

  const handleBatchToggleProxy = async (enable: boolean) => {
    if (selectedIds.size === 0) return;

    try {
      const promises = Array.from(selectedIds).map((id) =>
        toggleProxyStatus(
          id,
          enable,
          enable ? undefined : t("accounts.proxy_disabled_reason_batch"),
        ),
      );
      await Promise.all(promises);
      showToast(
        enable
          ? t("accounts.toast.proxy_enabled", { count: selectedIds.size })
          : t("accounts.toast.proxy_disabled", { count: selectedIds.size }),
        "success",
      );
      setSelectedIds(new Set());
    } catch (error) {
      console.error("[Accounts] Batch toggle proxy status failed:", error);
      showToast(`${t("common.error")}: ${error}`, "error");
    }
  };

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isRefreshConfirmOpen, setIsRefreshConfirmOpen] = useState(false);

  const syncRefreshJobStatus = useCallback(async () => {
    try {
      const st = await getAccountRefreshJobStatus();
      setRefreshJob(st);
      if (st.running) {
        refreshWasRunningRef.current = true;
        if (st.completed > refreshLastCompletedRef.current) {
          refreshLastCompletedRef.current = st.completed;
          void fetchAccounts();
        }
      } else if (refreshWasRunningRef.current) {
        refreshWasRunningRef.current = false;
        refreshLastCompletedRef.current = st.completed;
        await fetchAccounts();
        if (st.failed === 0) {
          showToast(
            t("accounts.refresh_selected", { count: st.success }),
            "success",
          );
        } else {
          showToast(
            `${t("common.success")}: ${st.success}, ${t("common.error")}: ${st.failed}`,
            "warning",
          );
        }
      }
    } catch {
      // Ignore transient polling failures
    }
  }, [fetchAccounts, t]);

  useEffect(() => {
    void syncRefreshJobStatus();
  }, [syncRefreshJobStatus]);

  useEffect(() => {
    if (!refreshJob?.running) return;
    const timer = setInterval(() => {
      void syncRefreshJobStatus();
    }, 2000);
    return () => clearInterval(timer);
  }, [refreshJob?.running, syncRefreshJobStatus]);

  const effectiveIsRefreshing = isRefreshing || Boolean(refreshJob?.running);
  const effectiveRefreshingIds = useMemo(() => {
    if (!refreshJob?.running) return refreshingIds;
    const merged = new Set(refreshingIds);
    refreshJob.target_account_ids.forEach((id) => merged.add(id));
    return merged;
  }, [refreshingIds, refreshJob]);

  const handleRefreshClick = () => {
    setIsRefreshConfirmOpen(true);
  };

  const executeRefresh = async () => {
    setIsRefreshConfirmOpen(false);
    if (refreshJob?.running) {
      showToast("后台配额刷新正在进行中，刷新页面也不会中断，请等待当前任务完成", "info");
      return;
    }
    setIsRefreshing(true);
    try {
      const isBatch = selectedIds.size > 0;
      const targetIds = isBatch ? Array.from(selectedIds) : undefined;
      refreshLastCompletedRef.current = 0;
      refreshWasRunningRef.current = true;
      const st = await startAccountRefreshJob(targetIds);
      setRefreshJob(st);
      showToast(
        isBatch
          ? `已启动选中 ${st.total} 个账号的后台刷新任务（刷新网页不会中断）`
          : `已启动全部 ${st.total} 个账号的后台刷新任务（刷新网页不会中断）`,
        "info",
      );
      void syncRefreshJobStatus();
    } catch (error) {
      refreshWasRunningRef.current = false;
      const msg = String(error);
      if (msg.includes("正在执行") || msg.includes("409")) {
        showToast("后台配额刷新任务已在执行中，正在同步进度…", "info");
        void syncRefreshJobStatus();
      } else {
        showToast(`${t("common.error")}: ${msg}`, "error");
      }
    } finally {
      setIsRefreshing(false);
    }
  };

  const exportAccountsToJson = async (accountsToExport: Account[]) => {
    try {
      if (accountsToExport.length === 0) {
        showToast(t("dashboard.toast.export_no_accounts"), "warning");
        return;
      }

      // 1. Get export data from API (contains refresh_token)
      const accountIds = accountsToExport.map((acc) => acc.id);
      const response = await exportAccounts(accountIds);

      if (!response.accounts || response.accounts.length === 0) {
        showToast(t("dashboard.toast.export_no_accounts"), "warning");
        return;
      }

      const exportData = response.accounts;
      const content = JSON.stringify(exportData, null, 2);
      const fileName = `antigravity_accounts_${new Date().toISOString().split("T")[0]}.json`;

      // 2. Determine Path & Export
      if (isTauri()) {
        let path: string | null = null;
        const { join } = await import("@tauri-apps/api/path");

        if (config?.default_export_path) {
          // Use default path
          path = await join(config.default_export_path, fileName);
        } else {
          // Use Native Dialog
          const { save } = await import("@tauri-apps/plugin-dialog");
          path = await save({
            filters: [
              {
                name: "JSON",
                extensions: ["json"],
              },
            ],
            defaultPath: fileName,
          });
        }

        if (!path) return; // Cancelled

        // 3. Write File
        await invoke("save_text_file", { path, content });
        showToast(`${t("common.success")} ${path}`, "success");
      } else {
        // Web 模式：使用浏览器下载
        const blob = new Blob([content], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        showToast(
          t("dashboard.toast.export_success", { path: fileName }),
          "success",
        );
      }
    } catch (error: any) {
      console.error("Export failed:", error);
      showToast(`${t("common.error")}: ${error}`, "error");
    }
  };

  const handleExport = () => {
    const idsToExport =
      selectedIds.size > 0
        ? Array.from(selectedIds)
        : accounts.map((a) => a.id);

    const accountsToExport = accounts.filter((a) => idsToExport.includes(a.id));
    exportAccountsToJson(accountsToExport);
  };

  const handleExportOne = (accountId: string) => {
    const account = accounts.find((a) => a.id === accountId);
    if (account) {
      exportAccountsToJson([account]);
    }
  };

  const parseImportEntries = (content: string): ImportAccountEntry[] => {
    let raw: any;
    try {
      raw = JSON.parse(content);
    } catch {
      return [];
    }

    const list: any[] = [];
    if (Array.isArray(raw)) {
      list.push(...raw);
    } else if (raw && typeof raw === 'object') {
      if (Array.isArray(raw.accounts)) {
        list.push(...raw.accounts);
      } else if (raw.accounts && typeof raw.accounts === 'object') {
        list.push(...Object.values(raw.accounts));
      } else {
        list.push(...Object.values(raw));
      }
    }

    const results: ImportAccountEntry[] = [];
    for (const item of list) {
      if (!item || typeof item !== 'object') continue;
      const email = item.email || item.name || '';
      const refreshToken =
        item.refresh_token ||
        (item.token && typeof item.token === 'object' ? item.token.refresh_token : '') ||
        '';
      if (refreshToken && typeof refreshToken === 'string' && refreshToken.startsWith('1//')) {
        results.push({ email, refresh_token: refreshToken });
      }
    }
    return results;
  };

  const processImportData = async (content: string, sourcePath?: string) => {
    const validEntries = parseImportEntries(content);
    if (validEntries.length === 0) {
      showToast(t("accounts.import_invalid_format"), "error");
      return;
    }

    // [FIX #3726] 如果是通过本地文件路径导入，自动创建 <filepath>-backup 备份，确保失败随时可重新导入
    if (sourcePath && isTauri()) {
      try {
        const backupPath = `${sourcePath}-backup`;
        await invoke("save_text_file", { path: backupPath, content });
        console.log(`[Import] Created backup at ${backupPath}`);
      } catch (err) {
        console.warn("[Import] Failed to create source file backup:", err);
      }
    }

    setImportProgress({
      current: 0,
      total: validEntries.length,
      success: 0,
      failed: 0,
    });

    try {
      const result = await batchImportAccounts(validEntries);
      if (result.failed === 0) {
        showToast(
          t("accounts.import_success", { count: result.success }),
          "success",
        );
      } else if (result.success > 0) {
        showToast(
          t("accounts.import_partial", {
            success: result.success,
            fail: result.failed,
          }),
          "warning",
        );
      } else {
        showToast(
          t("accounts.import_fail", { error: result.errors[0] || "All accounts failed to import" }),
          "error",
        );
      }
    } catch (error) {
      console.error("Batch import failed:", error);
      showToast(t("accounts.import_fail", { error: String(error) }), "error");
    } finally {
      setImportProgress(null);
    }
  };

  const handleImportJson = async () => {
    if (isTauri()) {
      try {
        const { open } = await import("@tauri-apps/plugin-dialog");
        const selected = await open({
          multiple: false,
          filters: [
            {
              name: "JSON",
              extensions: ["json"],
            },
          ],
        });
        if (!selected || typeof selected !== "string") return;

        const content: string = await invoke("read_text_file", {
          path: selected,
        });
        await processImportData(content, selected);
      } catch (error) {
        console.error("Import failed:", error);
        showToast(t("accounts.import_fail", { error: String(error) }), "error");
      }
    } else {
      // Web 模式: 触发隐藏的 file input
      fileInputRef.current?.click();
    }
  };

  const handleFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;

    try {
      const content = await file.text();
      await processImportData(content);
    } catch (error) {
      console.error("Import failed:", error);
      showToast(t("accounts.import_fail", { error: String(error) }), "error");
    } finally {
      // 重置 input,允许重复选择同一文件
      event.target.value = "";
    }
  };

  const handleViewDetails = (accountId: string) => {
    const account = accounts.find((a) => a.id === accountId);
    if (account) {
      setDetailsAccount(account);
    }
  };
  const handleViewDevice = (accountId: string) => {
    const account = accounts.find((a) => a.id === accountId);
    if (account) {
      setDeviceAccount(account);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      className="h-full flex flex-col p-5 gap-4 max-w-[1920px] mx-auto w-full"
    >
      {/* 测试按钮 - 在最顶部 */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json"
        style={{ display: "none" }}
        onChange={handleFileChange}
      />

      {/* 渠道分页切换：Antigravity / AI Studio */}
      <div className="flex-none flex items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-gray-100/90 dark:bg-base-200 border border-gray-200/70 dark:border-base-300/60">
          <button
            type="button"
            onClick={() => setProviderTab("antigravity")}
            className={cn(
              "px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-2",
              providerTab === "antigravity"
                ? "bg-white dark:bg-base-100 text-blue-600 dark:text-blue-400 shadow-sm ring-1 ring-black/5"
                : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content",
            )}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Antigravity</span>
            <span
              className={cn(
                "px-1.5 py-0.5 rounded-md text-[10px] font-bold",
                providerTab === "antigravity"
                  ? "bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400"
                  : "bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400",
              )}
            >
              {accounts.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setProviderTab("aistudio")}
            className={cn(
              "px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-2",
              providerTab === "aistudio"
                ? "bg-white dark:bg-base-100 text-indigo-600 dark:text-indigo-400 shadow-sm ring-1 ring-black/5"
                : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content",
            )}
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span>AI Studio</span>
            <span
              className={cn(
                "px-1.5 py-0.5 rounded-md text-[10px] font-bold",
                providerTab === "aistudio"
                  ? "bg-indigo-100 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400"
                  : "bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400",
              )}
            >
              {aiStudioCount}
            </span>
          </button>
        </div>
      </div>

      {providerTab === "aistudio" ? (
        <AiStudioAccountsPanel onCountChange={setAiStudioCount} />
      ) : (
        <>
      {/* 顶部工具栏:搜索、过滤和操作按钮 */}
      <div className="flex-none flex flex-wrap items-center gap-2">
        {/* 搜索框 - 响应式:大屏显示输入框,小屏显示图标 */}
        <div className="hidden lg:block flex-none w-40 relative transition-all focus-within:w-48">
          <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            type="text"
            placeholder={t('accounts.search_placeholder')}
            className="w-full pl-9 pr-4 py-2 bg-white dark:bg-base-100 text-sm text-gray-900 dark:text-base-content border border-gray-200 dark:border-base-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent placeholder:text-gray-400 dark:placeholder:text-gray-500"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        {/* 搜索按钮 - 小屏显示 */}
        <div className="lg:hidden relative">
          {!isSearchExpanded ? (
            <button
              onClick={() => {
                setIsSearchExpanded(true);
                setTimeout(() => searchInputRef.current?.focus(), 100);
              }}
              className="p-2 bg-gray-100 dark:bg-base-200 hover:bg-gray-200 dark:hover:bg-base-100 rounded-lg transition-colors"
              title={t('accounts.search_placeholder')}
            >
              <Search className="w-4 h-4 text-gray-600 dark:text-gray-300" />
            </button>
          ) : (
            <div className="absolute left-0 top-0 z-10 w-64 flex items-center gap-1">
              <div className="flex-1 relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  ref={searchInputRef}
                  type="text"
                  placeholder={t('accounts.search_placeholder')}
                  className="w-full pl-9 pr-4 py-2 bg-white dark:bg-base-100 text-sm text-gray-900 dark:text-base-content border border-gray-200 dark:border-base-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent placeholder:text-gray-400 dark:placeholder:text-gray-500 shadow-lg"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  onBlur={() => setIsSearchExpanded(false)}
                />
              </div>
            </div>
          )}
        </div>

        {/* 视图切换按钮组 */}
        <div className="flex gap-1 bg-gray-100 dark:bg-base-200 p-1 rounded-lg shrink-0">
          <button
            className={cn(
              "px-2 py-1 rounded-md transition-all flex items-center gap-1 text-[11px] font-medium whitespace-nowrap",
              viewMode === "list"
                ? "bg-white dark:bg-base-100 text-blue-600 dark:text-blue-400 shadow-sm"
                : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content",
            )}
            onClick={() => setViewMode("list")}
            title={t("accounts.views.list", "列表视图")}
          >
            <List className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t("accounts.views.list_short", "列表")}</span>
          </button>
          <button
            className={cn(
              "px-2 py-1 rounded-md transition-all flex items-center gap-1 text-[11px] font-medium whitespace-nowrap",
              viewMode === "horizontal"
                ? "bg-white dark:bg-base-100 text-blue-600 dark:text-blue-400 shadow-sm"
                : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content",
            )}
            onClick={() => setViewMode("horizontal")}
            title={t("accounts.views.horizontal", "横向长卡视图 (2-3列并排)")}
          >
            <StretchHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t("accounts.views.horizontal_short", "横卡")}</span>
          </button>
          <button
            className={cn(
              "px-2 py-1 rounded-md transition-all flex items-center gap-1 text-[11px] font-medium whitespace-nowrap",
              viewMode === "grid"
                ? "bg-white dark:bg-base-100 text-blue-600 dark:text-blue-400 shadow-sm"
                : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content",
            )}
            onClick={() => setViewMode("grid")}
            title={t("accounts.views.grid", "多列卡片视图 (4-6列平铺)")}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t("accounts.views.grid_short", "卡片")}</span>
          </button>
        </div>

        {/* 过滤按钮组 - 图标化响应式 */}
        <div className="flex gap-0.5 bg-gray-100/80 dark:bg-base-200 p-1 rounded-xl border border-gray-200/50 dark:border-white/5 shrink-0">
          {/* 全部 */}
          <button
            className={cn(
              "px-2 md:px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all flex items-center gap-1 md:gap-1.5 whitespace-nowrap shrink-0",
              filter === 'all'
                ? "bg-white dark:bg-base-100 text-blue-600 dark:text-blue-400 shadow-sm ring-1 ring-black/5"
                : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content hover:bg-white/40"
            )}
            onClick={() => setFilter('all')}
            title={`${t('accounts.all')} (${filterCounts.all})`}
          >
            <span className="hidden md:inline">{t('accounts.all')}</span>
            <span className={cn(
              "px-1.5 py-0.5 rounded-md text-[10px] font-bold transition-colors",
              filter === 'all'
                ? "bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400"
                : "bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400"
            )}>
              {filterCounts.all}
            </span>
          </button>

          {/* PRO */}
          <button
            className={cn(
              "px-2 md:px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all flex items-center gap-1 md:gap-1.5 whitespace-nowrap shrink-0",
              filter === 'pro'
                ? "bg-white dark:bg-base-100 text-blue-600 dark:text-blue-400 shadow-sm ring-1 ring-black/5"
                : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content hover:bg-white/40"
            )}
            onClick={() => setFilter('pro')}
            title={`${t('accounts.pro')} (${filterCounts.pro})`}
          >
            <span className="hidden md:inline">{t('accounts.pro')}</span>
            <span className={cn(
              "px-1.5 py-0.5 rounded-md text-[10px] font-bold transition-colors",
              filter === 'pro'
                ? "bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400"
                : "bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400"
            )}>
              {filterCounts.pro}
            </span>
          </button>

          {/* ULTRA */}
          <button
            className={cn(
              "flex px-2 lg:px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all items-center gap-1 lg:gap-1.5 whitespace-nowrap shrink-0",
              filter === 'ultra'
                ? "bg-white dark:bg-base-100 text-blue-600 dark:text-blue-400 shadow-sm ring-1 ring-black/5"
                : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content hover:bg-white/40"
            )}
            onClick={() => setFilter('ultra')}
            title={`${t('accounts.ultra')} (${filterCounts.ultra})`}
          >
            <span className="hidden md:inline">{t('accounts.ultra')}</span>
            <span className={cn(
              "px-1.5 py-0.5 rounded-md text-[10px] font-bold transition-colors",
              filter === 'ultra'
                ? "bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400"
                : "bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400"
            )}>
              {filterCounts.ultra}
            </span>
          </button>

          {/* ENTERPRISE */}
          <button
            className={cn(
              "flex px-2 lg:px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all items-center gap-1 lg:gap-1.5 whitespace-nowrap shrink-0",
              filter === 'enterprise'
                ? "bg-white dark:bg-base-100 text-emerald-600 dark:text-emerald-400 shadow-sm ring-1 ring-black/5"
                : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content hover:bg-white/40"
            )}
            onClick={() => setFilter('enterprise')}
            title={`ENTERPRISE (${filterCounts.enterprise})`}
          >
            <span className="hidden md:inline">ENTERPRISE</span>
            <span className={cn(
              "px-1.5 py-0.5 rounded-md text-[10px] font-bold transition-colors",
              filter === 'enterprise'
                ? "bg-emerald-100 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400"
                : "bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400"
            )}>
              {filterCounts.enterprise}
            </span>
          </button>

          {/* FREE */}
          <button
            className={cn(
              "flex px-2 lg:px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all items-center gap-1 lg:gap-1.5 whitespace-nowrap shrink-0",
              filter === 'free'
                ? "bg-white dark:bg-base-100 text-blue-600 dark:text-blue-400 shadow-sm ring-1 ring-black/5"
                : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content hover:bg-white/40"
            )}
            onClick={() => setFilter('free')}
            title={`${t('accounts.free')} (${filterCounts.free})`}
          >
            <span className="hidden md:inline">{t('accounts.free')}</span>
            <span className={cn(
              "px-1.5 py-0.5 rounded-md text-[10px] font-bold transition-colors",
              filter === 'free'
                ? "bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400"
                : "bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400"
            )}>
              {filterCounts.free}
            </span>
          </button>

          {/* 异常 / 封禁 */}
          <button
            className={cn(
              "flex px-2 lg:px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all items-center gap-1 lg:gap-1.5 whitespace-nowrap shrink-0",
              filter === 'abnormal'
                ? "bg-white dark:bg-base-100 text-rose-600 dark:text-rose-400 shadow-sm ring-1 ring-rose-500/20"
                : filterCounts.abnormal > 0
                  ? "text-rose-600 dark:text-rose-400 hover:text-rose-700 hover:bg-rose-50/50 dark:hover:bg-rose-950/20"
                  : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content hover:bg-white/40"
            )}
            onClick={() => setFilter('abnormal')}
            title={`${t('accounts.filter_abnormal', '异常/封禁')} (${filterCounts.abnormal})`}
          >
            <span className="hidden md:inline">{t('accounts.filter_abnormal', '异常')}</span>
            <span className={cn(
              "px-1.5 py-0.5 rounded-md text-[10px] font-bold transition-colors",
              filter === 'abnormal'
                ? "bg-rose-100 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400"
                : filterCounts.abnormal > 0
                  ? "bg-rose-100/80 dark:bg-rose-900/40 text-rose-600 dark:text-rose-400 font-extrabold"
                  : "bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400"
            )}>
              {filterCounts.abnormal}
            </span>
          </button>
        </div>

        {/* 高级筛选折叠开关 */}
        <button
          type="button"
          onClick={() => setIsFilterBarOpen((prev) => !prev)}
          className={cn(
            "px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0",
            isFilterBarOpen || activeSubFilterCount > 0
              ? "bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border-blue-200/80 dark:border-blue-800/60"
              : "bg-gray-100/80 dark:bg-base-200 text-gray-600 dark:text-gray-300 border-gray-200/50 dark:border-white/5 hover:bg-white dark:hover:bg-base-100"
          )}
          title={t('accounts.filter_toggle', '展开或收起多维筛选条件')}
        >
          <Filter className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">{t('accounts.filter_btn', '筛选')}</span>
          {activeSubFilterCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-blue-600 text-white leading-none">
              {activeSubFilterCount}
            </span>
          )}
        </button>

        <div className="flex-1 min-w-[8px]" />

        {/* 操作按钮组 */}
        <div className="flex items-center gap-1.5 shrink-0">
          <AddAccountDialog onAdd={handleAddAccount} showText={false} />

          {selectedIds.size > 0 && (
            <>
              <button
                className="px-2.5 py-2 bg-red-500 text-white text-xs font-medium rounded-lg hover:bg-red-600 transition-colors flex items-center gap-1.5 shadow-sm"
                onClick={handleBatchDelete}
                title={t("accounts.delete_selected", {
                  count: selectedIds.size,
                })}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">
                  {t("accounts.delete_selected", { count: selectedIds.size })}
                </span>
              </button>
              <button
                className="px-2.5 py-2 bg-orange-500 text-white text-xs font-medium rounded-lg hover:bg-orange-600 transition-colors flex items-center gap-1.5 shadow-sm"
                onClick={() => handleBatchToggleProxy(false)}
                title={t("accounts.disable_proxy_selected", {
                  count: selectedIds.size,
                })}
              >
                <ToggleLeft className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">
                  {t("accounts.disable_proxy_selected", {
                    count: selectedIds.size,
                  })}
                </span>
              </button>
              <button
                className="px-2.5 py-2 bg-green-500 text-white text-xs font-medium rounded-lg hover:bg-green-600 transition-colors flex items-center gap-1.5 shadow-sm"
                onClick={() => handleBatchToggleProxy(true)}
                title={t("accounts.enable_proxy_selected", {
                  count: selectedIds.size,
                })}
              >
                <ToggleRight className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">
                  {t("accounts.enable_proxy_selected", {
                    count: selectedIds.size,
                  })}
                </span>
              </button>
            </>
          )}

          <RefreshMenuControl
            onRefresh={handleRefreshClick}
            isRefreshing={effectiveIsRefreshing}
            selectedCount={selectedIds.size}
          />

          <button
            className={`px-2.5 py-2 bg-orange-500 text-white text-xs font-medium rounded-lg hover:bg-orange-600 transition-colors flex items-center gap-1.5 shadow-sm ${isWarmuping ? "opacity-70 cursor-not-allowed" : ""}`}
            onClick={() => {
              setWarmupTargetAccountId(null);
              setIsWarmupConfirmOpen(true);
            }}
            disabled={isWarmuping}
            title={
              selectedIds.size > 0
                ? t("accounts.warmup_selected", { count: selectedIds.size })
                : t("accounts.warmup_all", "一键预热所有账号")
            }
          >
            <Sparkles
              className={`w-3.5 h-3.5 ${isWarmuping ? "animate-pulse" : ""}`}
            />
            <span className="hidden xl:inline">
              {isWarmuping
                ? t("common.loading")
                : selectedIds.size > 0
                  ? t("accounts.warmup_selected", { count: selectedIds.size })
                  : t("accounts.warmup_all", "一键预热")}
            </span>
          </button>

          <div className="w-px h-4 bg-gray-200 dark:bg-gray-700 self-center mx-1 shrink-0"></div>

          <button
            className="px-2.5 py-2 border border-gray-200 dark:border-base-300 text-gray-700 dark:text-gray-300 text-xs font-medium rounded-lg hover:bg-gray-50 dark:hover:bg-base-200 transition-colors flex items-center gap-1.5"
            onClick={handleImportJson}
            title={t("accounts.import_json")}
          >
            <Upload className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">
              {t("accounts.import_json")}
            </span>
          </button>

          <button
            className="px-2.5 py-2 border border-gray-200 dark:border-base-300 text-gray-700 dark:text-gray-300 text-xs font-medium rounded-lg hover:bg-gray-50 dark:hover:bg-base-200 transition-colors flex items-center gap-1.5"
            onClick={handleExport}
            title={
              selectedIds.size > 0
                ? t("accounts.export_selected", { count: selectedIds.size })
                : t("common.export")
            }
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">
              {selectedIds.size > 0
                ? t("accounts.export_selected", { count: selectedIds.size })
                : t("common.export")}
            </span>
          </button>
        </div>
      </div>

      {/* 多维筛选条件栏 */}
      {isFilterBarOpen && (
        <div className="flex-none flex flex-wrap items-center gap-2 px-3 py-1.5 bg-white/90 dark:bg-base-100/90 rounded-xl border border-gray-200/70 dark:border-base-300/60 shadow-xs text-[11px]">
          {/* 反代/停用状态筛选 */}
          <div className="flex items-center gap-1 bg-gray-100/80 dark:bg-base-200 p-0.5 rounded-lg border border-gray-200/40 dark:border-white/5 shrink-0">
            {(
              [
                { key: 'all', label: t('accounts.filter_proxy_all', '全部状态'), count: proxyStatusCounts.all },
                { key: 'proxy_active', label: t('accounts.filter_proxy_active', '反代启用'), count: proxyStatusCounts.proxy_active },
                { key: 'proxy_disabled', label: t('accounts.filter_proxy_disabled', '反代已禁用'), count: proxyStatusCounts.proxy_disabled },
                { key: 'disabled', label: t('accounts.filter_account_disabled', '已停用'), count: proxyStatusCounts.disabled },
              ] as { key: ProxyFilterType; label: string; count: number }[]
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setSubFilters((prev) => ({ ...prev, proxyFilter: opt.key }))}
                className={cn(
                  "px-2 py-1 rounded-md font-medium transition-all flex items-center gap-1 whitespace-nowrap",
                  subFilters.proxyFilter === opt.key
                    ? "bg-white dark:bg-base-100 text-blue-600 dark:text-blue-400 shadow-xs"
                    : "text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content"
                )}
              >
                <span>{opt.label}</span>
                <span className={cn(
                  "px-1 py-0.2 rounded text-[10px] font-bold",
                  subFilters.proxyFilter === opt.key
                    ? "bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400"
                    : "bg-gray-200/80 dark:bg-gray-700 text-gray-500 dark:text-gray-400"
                )}>
                  {opt.count}
                </span>
              </button>
            ))}
          </div>

          {/* Claude 配额筛选 */}
          <select
            aria-label={t('accounts.filter_claude_quota', 'Claude 配额筛选')}
            value={subFilters.claudeFilter}
            onChange={(e) => setSubFilters((prev) => ({ ...prev, claudeFilter: e.target.value as QuotaFilterType }))}
            className={cn(
              "px-2.5 py-1 rounded-lg border text-[11px] font-medium bg-white dark:bg-base-200 text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30 cursor-pointer",
              subFilters.claudeFilter !== 'all'
                ? "border-blue-400 dark:border-blue-500 text-blue-600 dark:text-blue-400"
                : "border-gray-200 dark:border-base-300"
            )}
          >
            <option value="all">{t('accounts.filter_claude_all', 'Claude: 全部')}</option>
            <option value="available">{t('accounts.filter_claude_avail', 'Claude > 0% (有余量)')}</option>
            <option value="full">{t('accounts.filter_claude_full', 'Claude 100% (满额)')}</option>
            <option value="exhausted">{t('accounts.filter_claude_zero', 'Claude 0% (已耗尽)')}</option>
          </select>

          {/* Gemini 配额筛选 */}
          <select
            aria-label={t('accounts.filter_gemini_quota', 'Gemini 配额筛选')}
            value={subFilters.geminiFilter}
            onChange={(e) => setSubFilters((prev) => ({ ...prev, geminiFilter: e.target.value as QuotaFilterType }))}
            className={cn(
              "px-2.5 py-1 rounded-lg border text-[11px] font-medium bg-white dark:bg-base-200 text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30 cursor-pointer",
              subFilters.geminiFilter !== 'all'
                ? "border-blue-400 dark:border-blue-500 text-blue-600 dark:text-blue-400"
                : "border-gray-200 dark:border-base-300"
            )}
          >
            <option value="all">{t('accounts.filter_gemini_all', 'Gemini: 全部')}</option>
            <option value="available">{t('accounts.filter_gemini_avail', 'Gemini > 0% (有余量)')}</option>
            <option value="full">{t('accounts.filter_gemini_full', 'Gemini 100% (满额)')}</option>
            <option value="exhausted">{t('accounts.filter_gemini_zero', 'Gemini 0% (已耗尽)')}</option>
          </select>

          {/* 模型能力筛选 */}
          <select
            aria-label={t('accounts.filter_capability', '模型能力筛选')}
            value={subFilters.capabilityFilter}
            onChange={(e) => setSubFilters((prev) => ({ ...prev, capabilityFilter: e.target.value as CapabilityFilterType }))}
            className={cn(
              "px-2.5 py-1 rounded-lg border text-[11px] font-medium bg-white dark:bg-base-200 text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30 cursor-pointer",
              subFilters.capabilityFilter !== 'all'
                ? "border-blue-400 dark:border-blue-500 text-blue-600 dark:text-blue-400"
                : "border-gray-200 dark:border-base-300"
            )}
          >
            <option value="all">{t('accounts.filter_cap_all', '模型能力: 全部')}</option>
            <option value="flagship">{t('accounts.filter_cap_flagship', '旗舰 (Neon/Carbon)')}</option>
            <option value="claude_55">{t('accounts.filter_cap_claude55', '支持 Claude 5.5')}</option>
            <option value="claude_46">{t('accounts.filter_cap_claude46', '支持 Claude 4.6')}</option>
          </select>

          {/* 排序方式 */}
          <select
            aria-label={t('accounts.sort_by', '排序方式')}
            value={subFilters.sortBy}
            onChange={(e) => setSubFilters((prev) => ({ ...prev, sortBy: e.target.value as AccountSortType }))}
            className={cn(
              "px-2.5 py-1 rounded-lg border text-[11px] font-medium bg-white dark:bg-base-200 text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30 cursor-pointer",
              subFilters.sortBy !== 'default'
                ? "border-blue-400 dark:border-blue-500 text-blue-600 dark:text-blue-400"
                : "border-gray-200 dark:border-base-300"
            )}
          >
            <option value="default">{t('accounts.sort_default', '排序: 默认顺序')}</option>
            <option value="claude_desc">{t('accounts.sort_claude_desc', '按 Claude 余量 ↓')}</option>
            <option value="gemini_desc">{t('accounts.sort_gemini_desc', '按 Gemini 余量 ↓')}</option>
            <option value="priority_asc">{t('accounts.sort_priority_asc', '按优先级 (1→100)')}</option>
            <option value="last_used_desc">{t('accounts.sort_last_used_desc', '按最近使用 ↓')}</option>
          </select>

          <div className="flex-1" />

          {hasAnyActiveFilter && (
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-gray-500 dark:text-gray-400 font-medium">
                {t('accounts.filter_matched', {
                  matched: filteredAccounts.length,
                  total: accounts.length,
                  defaultValue: `命中 ${filteredAccounts.length} / ${accounts.length}`,
                })}
              </span>
              <button
                type="button"
                onClick={handleResetAllFilters}
                className="px-2 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 dark:bg-base-200 dark:hover:bg-base-300 text-gray-600 dark:text-gray-300 font-medium flex items-center gap-1 transition-colors"
                title={t('accounts.reset_filters', '重置所有筛选条件')}
              >
                <RotateCcw className="w-3 h-3" />
                <span>{t('accounts.reset_filters_short', '重置')}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* 后台配额刷新实时状态条 (刷新页面后自动恢复显示) */}
      {refreshJob?.running && (
        <div className="flex-none flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-blue-50/90 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-800/50 text-xs text-blue-700 dark:text-blue-300">
          <div className="flex items-center gap-2 min-w-0">
            <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span className="font-semibold shrink-0">
              后台配额刷新中 ({refreshJob.completed}/{refreshJob.total})
            </span>
            {refreshJob.current_account_email && (
              <span className="truncate font-mono text-[11px] text-blue-600 dark:text-blue-400">
                当前: {refreshJob.current_account_email}
              </span>
            )}
          </div>
          <span className="text-[11px] text-blue-600/80 dark:text-blue-400/80 shrink-0 hidden sm:inline">
            服务端后台持久化执行 · 刷新网页不断开
          </span>
        </div>
      )}

      {/* 账号列表内容区域 */}
      <div className="flex-1 min-h-0 relative" ref={containerRef}>
        {accounts.length > 0 && filteredAccounts.length === 0 ? (
          <div className="h-full bg-white dark:bg-base-100 rounded-2xl p-12 shadow-sm border border-gray-100 dark:border-base-200 flex flex-col items-center justify-center text-center">
            <Filter className="w-8 h-8 text-gray-300 dark:text-gray-600 mb-3" />
            <p className="text-sm font-medium text-gray-600 dark:text-gray-300 mb-1">
              {t('accounts.filter_empty_title', '没有符合当前筛选条件的账号')}
            </p>
            <p className="text-xs text-gray-400 mb-4">
              {t('accounts.filter_empty_desc', '可尝试调整反代状态、模型余量或搜索关键词')}
            </p>
            <button
              type="button"
              onClick={handleResetAllFilters}
              className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium flex items-center gap-1.5 transition-colors shadow-xs"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t('accounts.reset_filters', '重置所有筛选条件')}</span>
            </button>
          </div>
        ) : viewMode === "list" ? (
          <div className="h-full bg-white dark:bg-base-100 rounded-2xl shadow-sm border border-gray-100 dark:border-base-200 flex flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto">
              <AccountTable
                accounts={paginatedAccounts}
                selectedIds={selectedIds}
                refreshingIds={effectiveRefreshingIds}
                onToggleSelect={handleToggleSelect}
                onToggleAll={handleToggleAll}
                currentAccountId={currentAccount?.id || null}
                activeClients={activeClients}
                switchingAccountId={switchingAccountId}
                onSwitch={handleSwitch}
                onRefresh={handleRefresh}
                onViewDevice={handleViewDevice}
                onViewDetails={handleViewDetails}
                onExport={handleExportOne}
                onDelete={handleDelete}
                onToggleProxy={(id) =>
                  handleToggleProxy(
                    id,
                    !!accounts.find((a) => a.id === id)?.proxy_disabled,
                  )
                }
                onReorder={reorderAccounts}
                onWarmup={handleWarmup}
                onUpdateLabel={handleUpdateLabel}
                onViewError={(id: string) => setErrorAccountId(id)}
              />
            </div>
          </div>
        ) : (
          <div className="h-full overflow-y-auto">
            <AccountGrid
              accounts={paginatedAccounts}
              selectedIds={selectedIds}
              refreshingIds={effectiveRefreshingIds}
              onToggleSelect={handleToggleSelect}
              currentAccountId={currentAccount?.id || null}
              activeClients={activeClients}
              switchingAccountId={switchingAccountId}
              layout={viewMode === "horizontal" ? "horizontal" : "vertical"}
              onSwitch={handleSwitch}
              onRefresh={handleRefresh}
              onViewDevice={handleViewDevice}
              onViewDetails={handleViewDetails}
              onExport={handleExportOne}
              onDelete={handleDelete}
              onToggleProxy={(id) =>
                handleToggleProxy(
                  id,
                  !!accounts.find((a) => a.id === id)?.proxy_disabled,
                )
              }
              onWarmup={handleWarmup}
              onUpdateLabel={handleUpdateLabel}
              onViewError={(id: string) => setErrorAccountId(id)}
            />
          </div>
        )}
      </div>

      {/* 极简分页 - 无边框浮动样式 */}
      {filteredAccounts.length > 0 && (
        <div className="flex-none">
          <Pagination
            currentPage={currentPage}
            totalPages={Math.ceil(filteredAccounts.length / ITEMS_PER_PAGE)}
            onPageChange={handlePageChange}
            totalItems={filteredAccounts.length}
            itemsPerPage={ITEMS_PER_PAGE}
            onPageSizeChange={(newSize) => {
              setLocalPageSize(newSize);
              setCurrentPage(1); // 重置到第一页
            }}
            pageSizeOptions={[10, 20, 50, 100, 200]}
          />
        </div>
      )}

      <AccountDetailsDialog
        account={accounts.find(a => a.id === detailsAccount?.id) || null}
        onClose={() => setDetailsAccount(null)}
        onUpdatePriority={updateAccountPriority}
        onUpdateProjectId={updateAccountProjectId}
        onAutoFetchProjectId={autoFetchAccountProjectId}
      />
      <DeviceFingerprintDialog
        account={deviceAccount}
        onClose={() => setDeviceAccount(null)}
      />

      <ModalDialog
        isOpen={!!deleteConfirmId || isBatchDelete}
        title={
          isBatchDelete
            ? t("accounts.dialog.batch_delete_title")
            : t("accounts.dialog.delete_title")
        }
        message={
          isBatchDelete
            ? t("accounts.dialog.batch_delete_msg", { count: selectedIds.size })
            : t("accounts.dialog.delete_msg")
        }
        type="confirm"
        confirmText={t("common.delete")}
        isDestructive={true}
        onConfirm={isBatchDelete ? executeBatchDelete : executeDelete}
        onCancel={() => {
          setDeleteConfirmId(null);
          setIsBatchDelete(false);
        }}
      />

      <ModalDialog
        isOpen={isRefreshConfirmOpen}
        title={
          selectedIds.size > 0
            ? t("accounts.dialog.batch_refresh_title")
            : t("accounts.dialog.refresh_title")
        }
        message={
          selectedIds.size > 0
            ? t("accounts.dialog.batch_refresh_msg", {
              count: selectedIds.size,
            })
            : t("accounts.dialog.refresh_msg")
        }
        type="confirm"
        confirmText={t("common.refresh")}
        isDestructive={false}
        onConfirm={executeRefresh}
        onCancel={() => setIsRefreshConfirmOpen(false)}
      />



      <ModalDialog
        isOpen={isWarmupConfirmOpen}
        title={
          warmupTargetAccountId
            ? t("accounts.dialog.single_warmup_title", "账号手动预热")
            : selectedIds.size > 0
              ? t("accounts.dialog.batch_warmup_title", "批量手动预热")
              : t("accounts.dialog.warmup_all_title", "全量手动预热")
        }
        message={
          warmupTargetAccountId
            ? t(
              "accounts.dialog.single_warmup_msg",
              "确定要为该账号触发预热吗？使用预热功能将通过反向代理发起一次小额 Token 的请求以激活会话与周期。",
            )
            : selectedIds.size > 0
              ? t(
                "accounts.dialog.batch_warmup_msg",
                "确定要为选中的 {{count}} 个账号立即触发预热吗？使用预热功能将通过反向代理发起小额 Token 的请求以激活周期。",
                { count: selectedIds.size },
              )
              : t(
                "accounts.dialog.warmup_all_msg",
                "确定要立即为所有符合条件的账号触发预热任务吗？使用预热功能将通过反向代理发起小额 Token 的请求以激活周期。",
              )
        }
        type="confirm"
        confirmText={t("accounts.warmup_now", "立即预热")}
        isDestructive={false}
        onConfirm={async () => {
          setIsWarmupConfirmOpen(false);
          if (warmupTargetAccountId) {
            const targetId = warmupTargetAccountId;
            setWarmupTargetAccountId(null);
            await executeSingleWarmup(targetId);
          } else {
            await handleWarmupAll();
          }
        }}
        onCancel={() => {
          setIsWarmupConfirmOpen(false);
          setWarmupTargetAccountId(null);
        }}
      />

      {/* 账号错误详情弹窗 */}
      <AccountErrorDialog
        account={accounts.find(a => a.id === errorAccountId) || null}
        onClose={() => setErrorAccountId(null)}
      />

      {/* [NEW #3726] 批量导入流式进度模态展示 */}
      {importProgress && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-base-100 p-6 shadow-2xl border border-base-200 dark:border-base-700 animate-in fade-in zoom-in-95 duration-200">
            <h3 className="text-lg font-bold text-base-content flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-primary animate-spin" />
              {t("accounts.add.batch_progress", "正在高速导入账号...")}
            </h3>
            <div className="mt-4 space-y-2">
              <div className="flex justify-between text-xs text-base-content/70">
                <span>{importProgress.current_email || t("common.processing", "处理中...")}</span>
                <span className="font-mono font-semibold">
                  {importProgress.current} / {importProgress.total}
                </span>
              </div>
              <div className="w-full bg-base-200 rounded-full h-2.5 overflow-hidden">
                <div
                  className="bg-primary h-2.5 rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.round((importProgress.current / Math.max(importProgress.total, 1)) * 100)}%`,
                  }}
                />
              </div>
              <div className="flex justify-between text-xs text-base-content/60 pt-1 font-mono">
                <span className="text-success">
                  {t("common.success", "成功")}: {importProgress.success}
                </span>
                {importProgress.failed > 0 && (
                  <span className="text-error">
                    {t("common.failed", "失败")}: {importProgress.failed}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </motion.div>
  );
}

export default Accounts;
