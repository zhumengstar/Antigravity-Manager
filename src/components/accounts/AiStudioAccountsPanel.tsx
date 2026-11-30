import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import { Gemini } from '@lobehub/icons';
import {
  Ban,
  BookCopy,
  Check,
  Circle,
  Clock,
  Copy,
  Diamond,
  Download,
  Eye,
  Filter,
  KeyRound,
  LayoutGrid,
  List,
  Plus,
  Power,
  RefreshCw,
  Search,
  Sparkles,
  StretchHorizontal,
  Tag,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  AiStudioAccount,
  AiStudioModelProbe,
  AiStudioProbeJobStatus,
  AiStudioTier,
} from '../../types/aistudio';
import {
  addAiStudioAccount,
  deleteAiStudioAccount,
  deleteAiStudioAccounts,
  getAiStudioProbeStatus,
  importAiStudioAccounts,
  listAiStudioAccounts,
  startAiStudioProbeJob,
  toggleAiStudioAccount,
} from '../../services/aistudioService';
import {
  AiStudioCapabilityFilter,
  AiStudioEnabledFilter,
  AiStudioModelGroupSummary,
  AiStudioSortBy,
  AiStudioTierFilter,
  buildAiStudioModelGroupSummaries,
  computeAiStudioTierCounts,
  filterAndSortAiStudioAccounts,
  parseAiStudioBatchInput,
} from '../../utils/aistudioFilters';
import Pagination from '../common/Pagination';
import { showToast } from '../common/ToastContainer';
import { copyToClipboard } from '../../utils/clipboard';
import { cn } from '../../utils/cn';

type AiStudioViewMode = 'list' | 'horizontal' | 'grid';

interface AiStudioAccountsPanelProps {
  onCountChange?: (count: number) => void;
}

const CAPABILITY_BADGES: Record<string, { label: string; cls: string }> = {
  pro: {
    label: 'Pro 3.1',
    cls: 'bg-purple-500/15 text-purple-700 dark:text-purple-300 border-purple-200/60 dark:border-purple-800/50',
  },
  image: {
    label: 'Image',
    cls: 'bg-pink-500/15 text-pink-700 dark:text-pink-300 border-pink-200/60 dark:border-pink-800/50',
  },
  gemini4: {
    label: 'Gemini 4',
    cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-200/60 dark:border-emerald-800/50',
  },
  flash: {
    label: 'Flash',
    cls: 'bg-blue-500/12 text-blue-700 dark:text-blue-300 border-blue-200/60 dark:border-blue-800/50',
  },
  gemma: {
    label: 'Gemma',
    cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-200/60 dark:border-amber-800/50',
  },
  embedding: {
    label: 'Embed',
    cls: 'bg-slate-500/12 text-slate-700 dark:text-slate-300 border-slate-200/70 dark:border-slate-700/60',
  },
};

function renderTierBadge(tier: AiStudioTier, reason?: string | null) {
  switch (tier) {
    case 'paid_pro':
      return (
        <span
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-gradient-to-r from-blue-600 to-indigo-600 text-white text-[9px] font-bold shadow-sm"
          title={reason || '付费/高配额 Pro 层'}
        >
          <Diamond className="w-2.5 h-2.5 fill-current" />
          PRO
        </span>
      );
    case 'free_g4':
      return (
        <span
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-gradient-to-r from-emerald-600 to-teal-600 text-white text-[9px] font-bold shadow-sm"
          title={reason || 'Free + Gemini 4 可用层'}
        >
          <Sparkles className="w-2.5 h-2.5" />
          FREE+G4
        </span>
      );
    case 'free_flash':
      return (
        <span
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 text-[9px] font-bold shadow-sm border border-gray-200 dark:border-white/10"
          title={reason || 'Free Flash 基础层'}
        >
          <Circle className="w-2.5 h-2.5" />
          FREE
        </span>
      );
    case 'restricted':
      return (
        <span
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-red-100 dark:bg-red-900/40 text-red-600 dark:text-red-400 text-[9px] font-bold shadow-sm border border-red-200/60"
          title={reason || 'Key 无效或受限'}
        >
          <Ban className="w-2.5 h-2.5" />
          异常
        </span>
      );
    case 'unprobed':
    default:
      return (
        <span
          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-400 text-[9px] font-bold shadow-sm border border-amber-200/60"
          title="尚未进行模型探测"
        >
          <Clock className="w-2.5 h-2.5" />
          待测
        </span>
      );
  }
}

function formatGroupTooltip(group: AiStudioModelGroupSummary): string {
  const lines = [`${group.label} (${group.availableModels.length}/${group.totalProbed})`];
  if (group.availableModels.length > 0) {
    lines.push(`✓ 可用 (${group.availableModels.length}): ${group.availableModels.join(', ')}`);
  }
  if (group.rateLimitedModels.length > 0) {
    lines.push(`⏱ 429 限流 (${group.rateLimitedModels.length}): ${group.rateLimitedModels.join(', ')}`);
  }
  if (group.forbiddenModels.length > 0) {
    lines.push(`⛔ 403 无权 (${group.forbiddenModels.length}): ${group.forbiddenModels.join(', ')}`);
  }
  if (group.transientModels.length > 0) {
    lines.push(`⚠ 5xx/超时 (${group.transientModels.length}): ${group.transientModels.join(', ')}`);
  }
  return lines.join('\n');
}

function ModelGroupCapsule({ group }: { group: AiStudioModelGroupSummary }) {
  const Icon = group.key === 'gemini4' || group.key === 'flash' ? Gemini.Color : Sparkles;

  const barBg =
    group.tone === 'emerald'
      ? 'bg-emerald-500'
      : group.tone === 'amber'
        ? 'bg-amber-500'
        : group.tone === 'rose'
          ? 'bg-rose-500'
          : 'bg-gray-300 dark:bg-gray-600';

  const textColor =
    group.tone === 'emerald'
      ? 'text-emerald-600 dark:text-emerald-400'
      : group.tone === 'amber'
        ? 'text-amber-600 dark:text-amber-400'
        : group.tone === 'rose'
          ? 'text-rose-600 dark:text-rose-400'
          : 'text-gray-400 dark:text-gray-500';

  const capsuleBorder =
    group.tone === 'rose'
      ? 'border-rose-300/60 dark:border-rose-700/40 bg-rose-50/40 dark:bg-rose-950/20'
      : group.key === 'gemini4' && group.tone === 'emerald'
        ? 'border-indigo-300/50 dark:border-indigo-700/40 bg-indigo-50/25 dark:bg-indigo-950/25'
        : 'border-gray-100/80 dark:border-white/5 bg-gray-50/60 dark:bg-white/5';

  return (
    <div
      className={cn(
        'relative h-[22px] flex items-center px-1.5 rounded-md overflow-hidden border transition-all',
        capsuleBorder,
      )}
      title={formatGroupTooltip(group)}
    >
      <div className="absolute bottom-0 inset-x-0 h-[2.5px] bg-black/[0.05] dark:bg-white/[0.08] overflow-hidden">
        <div
          className={cn('h-full transition-all duration-500 ease-out rounded-r-full', barBg)}
          style={{ width: `${group.percentage}%` }}
        />
      </div>
      <div className="relative z-10 w-full flex items-center text-[10px] font-mono leading-none gap-1">
        <span className="flex-1 min-w-0 text-gray-700 dark:text-gray-200 font-bold truncate flex items-center gap-1">
          <Icon size={11} className="shrink-0" />
          <span className="truncate">{group.label}</span>
        </span>
        <span className={cn('font-bold shrink-0 text-right', textColor)}>{group.statusTag}</span>
      </div>
    </div>
  );
}

function AiStudioDetailsModal({
  account,
  onClose,
}: {
  account: AiStudioAccount | null;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<'probes' | 'catalog'>('probes');

  useEffect(() => {
    setTab('probes');
  }, [account?.id]);

  if (!account) return null;

  const probes = Object.values(account.probe_results || {});
  const availableSet = new Set(account.available_models || []);
  const groupedSections: Array<{
    title: string;
    badgeCls: string;
    items: AiStudioModelProbe[];
  }> = [
    {
      title: '可用模型 (HTTP 200)',
      badgeCls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
      items: probes.filter((p) => p.state === 'available'),
    },
    {
      title: '限流模型 (HTTP 429)',
      badgeCls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
      items: probes.filter((p) => p.state === 'rate_limited'),
    },
    {
      title: '无权限模型 (HTTP 401/403)',
      badgeCls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
      items: probes.filter((p) => p.state === 'forbidden'),
    },
    {
      title: '临时不可用 / 超时',
      badgeCls: 'bg-gray-200 dark:bg-base-300 text-gray-600 dark:text-gray-300',
      items: probes.filter(
        (p) => p.state !== 'available' && p.state !== 'rate_limited' && p.state !== 'forbidden',
      ),
    },
  ];

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-2xl bg-white dark:bg-base-100 border border-gray-200 dark:border-base-300 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-gray-100 dark:border-base-200">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <h3 className="text-base font-bold text-gray-900 dark:text-base-content truncate">
              {account.email || account.key_preview}
            </h3>
            {renderTierBadge(account.tier, account.tier_reason)}
            <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-base-200 text-gray-600 dark:text-gray-300">
              {account.key_preview}
            </span>
            {account.project_id && (
              <span className="font-mono text-[11px] text-gray-400">PID: {account.project_id}</span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-gray-400 hover:text-gray-600 hover:bg-gray-100 dark:hover:bg-base-200 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 切换标签 - 与 AccountDetailsDialog 一致 */}
        <div className="px-5 pt-3 flex items-center gap-2 border-b border-gray-100 dark:border-base-200 pb-2.5">
          <button
            type="button"
            onClick={() => setTab('probes')}
            className={cn(
              'px-3 py-1 rounded-lg text-xs font-semibold transition-colors',
              tab === 'probes'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-gray-100 dark:bg-base-200 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-base-300',
            )}
          >
            模型实测分组 ({probes.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('catalog')}
            className={cn(
              'px-3 py-1 rounded-lg text-xs font-semibold transition-colors',
              tab === 'catalog'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'bg-gray-100 dark:bg-base-200 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-base-300',
            )}
          >
            完整模型目录 ({account.catalog_models.length})
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {account.tier_reason && (
            <div className="text-xs px-3 py-2 rounded-lg bg-blue-50/70 dark:bg-blue-900/20 text-blue-700 dark:text-blue-300 border border-blue-200/70 dark:border-blue-800/40">
              分级判定：{account.tier_reason}
            </div>
          )}

          {account.last_error && (
            <div className="text-xs px-3 py-2 rounded-lg bg-rose-50/80 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border border-rose-200/70 dark:border-rose-800/40 font-mono break-all">
              {account.last_error}
            </div>
          )}

          {tab === 'probes' ? (
            probes.length === 0 ? (
              <div className="text-center py-10 text-xs text-gray-400">
                暂无核心模型探测记录，请点击「探测」发起实时识别
              </div>
            ) : (
              <div className="space-y-4">
                {groupedSections.map(
                  (sec) =>
                    sec.items.length > 0 && (
                      <div key={sec.title} className="space-y-1.5">
                        <h4 className="text-xs font-bold text-gray-700 dark:text-gray-200 flex items-center justify-between">
                          <span>{sec.title}</span>
                          <span className="font-mono text-[11px] text-gray-400">
                            {sec.items.length} 个
                          </span>
                        </h4>
                        <div className="space-y-1">
                          {sec.items.map((pr) => (
                            <div
                              key={pr.model}
                              className="flex items-center justify-between gap-3 px-3 py-1.5 rounded-lg bg-gray-50 dark:bg-base-200/70 border border-gray-100 dark:border-base-300/60 text-xs"
                            >
                              <span className="font-mono font-medium text-gray-800 dark:text-gray-200">
                                {pr.model}
                              </span>
                              <div className="flex items-center gap-2 min-w-0">
                                {pr.message && (
                                  <span
                                    className="text-[11px] text-gray-400 truncate max-w-[320px]"
                                    title={pr.message}
                                  >
                                    {pr.message}
                                  </span>
                                )}
                                <span
                                  className={cn(
                                    'px-2 py-0.5 rounded font-mono text-[10px] font-bold shrink-0',
                                    sec.badgeCls,
                                  )}
                                >
                                  HTTP {pr.status_code}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    ),
                )}
              </div>
            )
          ) : (
            <div className="flex flex-wrap gap-1.5 p-3 rounded-xl bg-gray-50 dark:bg-base-200/60 border border-gray-100 dark:border-base-300">
              {account.catalog_models.map((m) => (
                <span
                  key={m}
                  className={cn(
                    'px-2 py-0.5 rounded border font-mono text-[10px]',
                    availableSet.has(m)
                      ? 'bg-emerald-500/12 border-emerald-500/30 text-emerald-700 dark:text-emerald-300 font-semibold'
                      : 'bg-white dark:bg-base-100 border-gray-200 dark:border-base-300 text-gray-600 dark:text-gray-300',
                  )}
                >
                  {m}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export const AiStudioAccountsPanel: React.FC<AiStudioAccountsPanelProps> = ({ onCountChange }) => {
  const [accounts, setAccounts] = useState<AiStudioAccount[]>([]);
  const [loading, setLoading] = useState(false);
  const [probeJob, setProbeJob] = useState<AiStudioProbeJobStatus | null>(null);
  const lastCompletedRef = useRef<number>(0);
  const wasRunningRef = useRef<boolean>(false);

  const probingAll = Boolean(probeJob?.running);
  const probingIds = useMemo(() => {
    const ids = new Set<string>();
    if (probeJob?.running && probeJob.current_account_id) {
      ids.add(probeJob.current_account_id);
    }
    return ids;
  }, [probeJob]);

  const [searchQuery, setSearchQuery] = useState('');
  const [tierFilter, setTierFilter] = useState<AiStudioTierFilter>('all');
  const [capabilityFilter, setCapabilityFilter] = useState<AiStudioCapabilityFilter>('all');
  const [enabledFilter, setEnabledFilter] = useState<AiStudioEnabledFilter>('all');
  const [sortBy, setSortBy] = useState<AiStudioSortBy>('tier');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [viewMode, setViewMode] = useState<AiStudioViewMode>(() => {
    const saved = localStorage.getItem('aistudio_view_mode');
    return saved === 'list' || saved === 'grid' || saved === 'horizontal' ? saved : 'grid';
  });
  useEffect(() => {
    localStorage.setItem('aistudio_view_mode', viewMode);
  }, [viewMode]);

  const [isFilterBarOpen, setIsFilterBarOpen] = useState<boolean>(() => {
    const saved = localStorage.getItem('aistudio_filter_bar_open');
    return saved === null ? true : saved === 'true';
  });
  useEffect(() => {
    localStorage.setItem('aistudio_filter_bar_open', String(isFilterBarOpen));
  }, [isFilterBarOpen]);

  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(() => {
    const saved = localStorage.getItem('aistudio_page_size');
    const n = saved ? parseInt(saved, 10) : 50;
    return Number.isFinite(n) && n > 0 ? n : 50;
  });

  // Add modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [newApiKey, setNewApiKey] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newProjectId, setNewProjectId] = useState('');
  const [newNote, setNewNote] = useState('');
  const [addAutoProbe, setAddAutoProbe] = useState(true);
  const [submittingAdd, setSubmittingAdd] = useState(false);

  // Batch import modal state
  const [showImportModal, setShowImportModal] = useState(false);
  const [importRaw, setImportRaw] = useState('');
  const [importAutoProbe, setImportAutoProbe] = useState(true);
  const [submittingImport, setSubmittingImport] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Detail modal state
  const [detailAccount, setDetailAccount] = useState<AiStudioAccount | null>(null);

  const fetchList = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const list = await listAiStudioAccounts();
        setAccounts(list);
        onCountChange?.(list.length);
        setDetailAccount((prev) => (prev ? list.find((a) => a.id === prev.id) || prev : null));
      } catch (e) {
        if (!silent) showToast(`加载 AI Studio 账号失败: ${String(e)}`, 'error');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [onCountChange],
  );

  const syncProbeStatus = useCallback(async () => {
    try {
      const st = await getAiStudioProbeStatus();
      setProbeJob(st);
      if (st.running) {
        wasRunningRef.current = true;
        if (st.completed > lastCompletedRef.current) {
          lastCompletedRef.current = st.completed;
          void fetchList(true);
        }
      } else if (wasRunningRef.current) {
        wasRunningRef.current = false;
        lastCompletedRef.current = st.completed;
        await fetchList(true);
        showToast(
          st.last_error
            ? `后台探测完成 (${st.completed}/${st.total})，部分异常: ${st.last_error}`
            : `后台低并发探测完成：已更新 ${st.completed} 个凭证`,
          st.last_error ? 'warning' : 'success',
        );
      }
    } catch {
      // Ignore transient polling failures
    }
  }, [fetchList]);

  useEffect(() => {
    void fetchList();
    void syncProbeStatus();
  }, [fetchList, syncProbeStatus]);

  useEffect(() => {
    if (!probeJob?.running) return;
    const timer = setInterval(() => {
      void syncProbeStatus();
    }, 2500);
    return () => clearInterval(timer);
  }, [probeJob?.running, syncProbeStatus]);

  const counts = useMemo(() => computeAiStudioTierCounts(accounts), [accounts]);

  const enabledCounts = useMemo(
    () => ({
      all: accounts.length,
      enabled: accounts.filter((a) => a.enabled).length,
      disabled: accounts.filter((a) => !a.enabled).length,
    }),
    [accounts],
  );

  const filteredAccounts = useMemo(
    () =>
      filterAndSortAiStudioAccounts(accounts, {
        searchQuery,
        tierFilter,
        capabilityFilter,
        enabledFilter,
        sortBy,
      }),
    [accounts, searchQuery, tierFilter, capabilityFilter, enabledFilter, sortBy],
  );

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, tierFilter, capabilityFilter, enabledFilter, sortBy]);

  const paginatedAccounts = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredAccounts.slice(start, start + pageSize);
  }, [filteredAccounts, currentPage, pageSize]);

  const activeSubFilterCount =
    (enabledFilter !== 'all' ? 1 : 0) + (capabilityFilter !== 'all' ? 1 : 0);

  const handleCopyKey = async (acc: AiStudioAccount, e?: React.MouseEvent) => {
    e?.stopPropagation();
    const ok = await copyToClipboard(acc.api_key);
    if (ok) {
      setCopiedId(acc.id);
      showToast('已复制 AI Studio API Key', 'success');
      setTimeout(() => setCopiedId(null), 1500);
    }
  };

  const handleProbeSingle = async (id: string) => {
    if (probeJob?.running) {
      showToast('后台低并发探测正在进行中，刷新页面也不会中断，请等待当前任务完成', 'info');
      return;
    }
    try {
      lastCompletedRef.current = 0;
      wasRunningRef.current = true;
      const st = await startAiStudioProbeJob([id]);
      setProbeJob(st);
      showToast('已启动后台低并发探测（每模型仅尝试 1 次，刷新网页不会中断）', 'info');
    } catch (e) {
      wasRunningRef.current = false;
      showToast(`启动探测失败: ${String(e)}`, 'error');
    }
  };

  const handleProbeTargetSet = async () => {
    if (probeJob?.running) {
      showToast('后台低并发探测正在进行中，请稍候', 'info');
      return;
    }
    const targetIds = selectedIds.size > 0 ? Array.from(selectedIds) : undefined;
    if (!targetIds && accounts.length === 0) return;
    try {
      lastCompletedRef.current = 0;
      wasRunningRef.current = true;
      const st = await startAiStudioProbeJob(targetIds);
      setProbeJob(st);
      showToast(
        `已启动后台防风控低并发探测（共 ${st.total} 个凭证，单线程串行且每模型仅 1 次尝试，刷新网页不会断开）`,
        'info',
      );
    } catch (e) {
      wasRunningRef.current = false;
      showToast(`启动探测失败: ${String(e)}`, 'error');
    }
  };

  const handleToggleEnabled = async (acc: AiStudioAccount) => {
    try {
      const updated = await toggleAiStudioAccount(acc.id, !acc.enabled);
      setAccounts((prev) => prev.map((a) => (a.id === acc.id ? updated : a)));
      showToast(updated.enabled ? '已启用' : '已停用', 'success');
    } catch (e) {
      showToast(`状态切换失败: ${String(e)}`, 'error');
    }
  };

  const handleBatchToggleEnabled = async (enable: boolean) => {
    if (selectedIds.size === 0) return;
    const ids = Array.from(selectedIds);
    try {
      for (const id of ids) {
        const updated = await toggleAiStudioAccount(id, enable);
        setAccounts((prev) => prev.map((a) => (a.id === id ? updated : a)));
      }
      showToast(`已${enable ? '启用' : '停用'} ${ids.length} 个凭证`, 'success');
    } catch (e) {
      showToast(`批量操作失败: ${String(e)}`, 'error');
    }
  };

  const handleDeleteSingle = async (acc: AiStudioAccount) => {
    try {
      await deleteAiStudioAccount(acc.id);
      const next = accounts.filter((a) => a.id !== acc.id);
      setAccounts(next);
      onCountChange?.(next.length);
      setSelectedIds((prev) => {
        const copy = new Set(prev);
        copy.delete(acc.id);
        return copy;
      });
      showToast('已删除 AI Studio 凭证', 'success');
    } catch (e) {
      showToast(`删除失败: ${String(e)}`, 'error');
    }
  };

  const handleBatchDelete = async () => {
    if (selectedIds.size === 0) return;
    try {
      const ids = Array.from(selectedIds);
      await deleteAiStudioAccounts(ids);
      const next = accounts.filter((a) => !selectedIds.has(a.id));
      setAccounts(next);
      onCountChange?.(next.length);
      setSelectedIds(new Set());
      showToast(`已删除 ${ids.length} 个 AI Studio 凭证`, 'success');
    } catch (e) {
      showToast(`批量删除失败: ${String(e)}`, 'error');
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newApiKey.trim()) {
      showToast('请输入 AI Studio API Key', 'warning');
      return;
    }
    setSubmittingAdd(true);
    try {
      const created = await addAiStudioAccount({
        api_key: newApiKey.trim(),
        email: newEmail.trim() || undefined,
        project_id: newProjectId.trim() || undefined,
        note: newNote.trim() || undefined,
        auto_probe: addAutoProbe,
      });
      await fetchList();
      if (addAutoProbe) {
        lastCompletedRef.current = 0;
        wasRunningRef.current = true;
        void syncProbeStatus();
      }
      setShowAddModal(false);
      setNewApiKey('');
      setNewEmail('');
      setNewProjectId('');
      setNewNote('');
      showToast(
        addAutoProbe
          ? `已添加 ${created.email || created.key_preview}，后台低并发探测进行中（刷新网页不中断）`
          : '已添加 AI Studio Key',
        'success',
      );
    } catch (err) {
      showToast(`添加失败: ${String(err)}`, 'error');
    } finally {
      setSubmittingAdd(false);
    }
  };

  const handleImportSubmit = async () => {
    const entries = parseAiStudioBatchInput(importRaw);
    if (entries.length === 0) {
      showToast('未识别到有效的 Key 或 JSON 记录', 'warning');
      return;
    }
    setSubmittingImport(true);
    try {
      const res = await importAiStudioAccounts(entries, importAutoProbe);
      await fetchList();
      if (importAutoProbe) {
        lastCompletedRef.current = 0;
        wasRunningRef.current = true;
        void syncProbeStatus();
      }
      setShowImportModal(false);
      setImportRaw('');
      showToast(
        importAutoProbe
          ? `导入完成（新增 ${res.added}，更新 ${res.updated}，跳过 ${res.skipped}），已转入后台低并发防风控探测`
          : `导入完成：新增 ${res.added}，更新 ${res.updated}，跳过 ${res.skipped}`,
        'success',
      );
    } catch (err) {
      showToast(`导入失败: ${String(err)}`, 'error');
    } finally {
      setSubmittingImport(false);
    }
  };

  const handleExport = () => {
    const targetList =
      selectedIds.size > 0
        ? filteredAccounts.filter((a) => selectedIds.has(a.id))
        : filteredAccounts;
    const exportList = targetList.map((a) => ({
      api_key: a.api_key,
      email: a.email,
      project_id: a.project_id,
      note: a.note,
      enabled: a.enabled,
      tier: a.tier,
      capabilities: a.capabilities,
      available_models: a.available_models,
    }));
    const blob = new Blob([JSON.stringify(exportList, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `aistudio_accounts_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectPageAll = () => {
    const pageIds = paginatedAccounts.map((a) => a.id);
    const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
    if (allSelected) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        pageIds.forEach((id) => next.delete(id));
        return next;
      });
    } else {
      setSelectedIds((prev) => new Set([...prev, ...pageIds]));
    }
  };

  const tierTabs: { id: AiStudioTierFilter; label: string; count: number; restricted?: boolean }[] =
    [
      { id: 'all', label: '全部', count: counts.all },
      { id: 'paid_pro', label: 'PRO', count: counts.paid_pro },
      { id: 'free_g4', label: 'FREE+G4', count: counts.free_g4 },
      { id: 'free_flash', label: 'FREE', count: counts.free_flash },
      { id: 'restricted', label: '异常', count: counts.restricted, restricted: true },
      { id: 'unprobed', label: '待测', count: counts.unprobed },
    ];

  return (
    <div className="flex-1 flex flex-col gap-3 min-h-0">
      {/* 顶部工具栏 - 完全对齐 Antigravity 页风格 */}
      <div className="flex-none flex flex-wrap items-center gap-2">
        <div className="flex-none w-44 relative transition-all focus-within:w-52">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            type="text"
            placeholder="搜索邮箱/Key/模型..."
            className="w-full pl-9 pr-3 py-2 bg-white dark:bg-base-100 text-sm text-gray-900 dark:text-base-content border border-gray-200 dark:border-base-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent placeholder:text-gray-400 dark:placeholder:text-gray-500"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>

        {/* 视图切换按钮组 */}
        <div className="flex gap-1 bg-gray-100 dark:bg-base-200 p-1 rounded-lg shrink-0">
          <button
            type="button"
            className={cn(
              'px-2 py-1 rounded-md transition-all flex items-center gap-1 text-[11px] font-medium whitespace-nowrap',
              viewMode === 'list'
                ? 'bg-white dark:bg-base-100 text-blue-600 dark:text-blue-400 shadow-sm'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content',
            )}
            onClick={() => setViewMode('list')}
            title="列表视图"
          >
            <List className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">列表</span>
          </button>
          <button
            type="button"
            className={cn(
              'px-2 py-1 rounded-md transition-all flex items-center gap-1 text-[11px] font-medium whitespace-nowrap',
              viewMode === 'horizontal'
                ? 'bg-white dark:bg-base-100 text-blue-600 dark:text-blue-400 shadow-sm'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content',
            )}
            onClick={() => setViewMode('horizontal')}
            title="横向长卡视图"
          >
            <StretchHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">横卡</span>
          </button>
          <button
            type="button"
            className={cn(
              'px-2 py-1 rounded-md transition-all flex items-center gap-1 text-[11px] font-medium whitespace-nowrap',
              viewMode === 'grid'
                ? 'bg-white dark:bg-base-100 text-blue-600 dark:text-blue-400 shadow-sm'
                : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content',
            )}
            onClick={() => setViewMode('grid')}
            title="多列卡片视图"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">卡片</span>
          </button>
        </div>

        {/* 等级分层胶囊栏 - 与 Antigravity 页完全一致 */}
        <div className="flex gap-0.5 bg-gray-100/80 dark:bg-base-200 p-1 rounded-xl border border-gray-200/50 dark:border-white/5 shrink-0 flex-wrap">
          {tierTabs.map((tab) => {
            const isActive = tierFilter === tab.id;
            const isDanger = Boolean(tab.restricted);
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTierFilter(tab.id)}
                className={cn(
                  'px-2 md:px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-all flex items-center gap-1 md:gap-1.5 whitespace-nowrap shrink-0',
                  isActive
                    ? isDanger
                      ? 'bg-white dark:bg-base-100 text-rose-600 dark:text-rose-400 shadow-sm ring-1 ring-rose-500/20'
                      : 'bg-white dark:bg-base-100 text-blue-600 dark:text-blue-400 shadow-sm ring-1 ring-black/5'
                    : isDanger && tab.count > 0
                      ? 'text-rose-600 dark:text-rose-400 hover:text-rose-700 hover:bg-rose-50/50 dark:hover:bg-rose-950/20'
                      : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content hover:bg-white/40',
                )}
              >
                <span>{tab.label}</span>
                <span
                  className={cn(
                    'px-1.5 py-0.5 rounded-md text-[10px] font-bold transition-colors',
                    isActive
                      ? isDanger
                        ? 'bg-rose-100 dark:bg-rose-500/20 text-rose-600 dark:text-rose-400'
                        : 'bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400'
                      : isDanger && tab.count > 0
                        ? 'bg-rose-100/80 dark:bg-rose-900/40 text-rose-600 dark:text-rose-400'
                        : 'bg-gray-200 dark:bg-gray-700 text-gray-500 dark:text-gray-400',
                  )}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* 高级筛选折叠开关 */}
        <button
          type="button"
          onClick={() => setIsFilterBarOpen((prev) => !prev)}
          className={cn(
            'px-2.5 py-1.5 rounded-xl text-[11px] font-semibold border transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0',
            isFilterBarOpen || activeSubFilterCount > 0
              ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border-blue-200/80 dark:border-blue-800/60'
              : 'bg-gray-100/80 dark:bg-base-200 text-gray-600 dark:text-gray-300 border-gray-200/50 dark:border-white/5 hover:bg-white dark:hover:bg-base-100',
          )}
        >
          <Filter className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">筛选</span>
          {activeSubFilterCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-blue-600 text-white leading-none">
              {activeSubFilterCount}
            </span>
          )}
        </button>

        <div className="flex-1 min-w-[8px]" />

        {/* 动作按钮组 - 与 Antigravity 页对齐 */}
        <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
          <button
            type="button"
            onClick={() => setShowAddModal(true)}
            className="px-2.5 py-2 bg-white dark:bg-base-100 text-gray-700 dark:text-gray-200 border border-gray-200 dark:border-base-300 hover:bg-gray-50 dark:hover:bg-base-200 text-xs font-medium rounded-lg flex items-center gap-1.5 shadow-sm transition-colors"
            title="添加单个 AI Studio API Key"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">添加</span>
          </button>

          {selectedIds.size > 0 && (
            <>
              <button
                type="button"
                onClick={handleBatchDelete}
                className="px-2.5 py-2 bg-red-500 text-white text-xs font-medium rounded-lg hover:bg-red-600 transition-colors flex items-center gap-1.5 shadow-sm"
                title={`删除选中 (${selectedIds.size})`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">删除 ({selectedIds.size})</span>
              </button>
              <button
                type="button"
                onClick={() => handleBatchToggleEnabled(false)}
                className="px-2.5 py-2 bg-orange-500 text-white text-xs font-medium rounded-lg hover:bg-orange-600 transition-colors flex items-center gap-1.5 shadow-sm"
                title={`停用选中 (${selectedIds.size})`}
              >
                <ToggleLeft className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">停用 ({selectedIds.size})</span>
              </button>
              <button
                type="button"
                onClick={() => handleBatchToggleEnabled(true)}
                className="px-2.5 py-2 bg-green-500 text-white text-xs font-medium rounded-lg hover:bg-green-600 transition-colors flex items-center gap-1.5 shadow-sm"
                title={`启用选中 (${selectedIds.size})`}
              >
                <ToggleRight className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">启用 ({selectedIds.size})</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleProbeTargetSet}
            disabled={probingAll || accounts.length === 0}
            className="px-3 py-2 bg-blue-500 hover:bg-blue-600 disabled:opacity-50 text-white text-xs font-medium rounded-lg flex items-center gap-1.5 shadow-sm transition-colors"
            title={
              selectedIds.size > 0
                ? `探测选中 (${selectedIds.size})`
                : '一键探测所有 AI Studio 凭证分级与可用模型'
            }
          >
            <RefreshCw className={cn('w-3.5 h-3.5', (probingAll || probingIds.size > 0) && 'animate-spin')} />
            <span>
              {probingAll
                ? '探测中...'
                : selectedIds.size > 0
                  ? `探测 (${selectedIds.size})`
                  : '刷新全部'}
            </span>
          </button>

          <div className="w-px h-4 bg-gray-200 dark:bg-gray-700 self-center mx-1 shrink-0" />

          <button
            type="button"
            onClick={() => setShowImportModal(true)}
            className="px-2.5 py-2 border border-gray-200 dark:border-base-300 text-gray-700 dark:text-gray-300 text-xs font-medium rounded-lg hover:bg-gray-50 dark:hover:bg-base-200 transition-colors flex items-center gap-1.5"
            title="批量导入 Keys 或 vertex2openai JSON"
          >
            <Upload className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">导入</span>
          </button>

          <button
            type="button"
            onClick={handleExport}
            disabled={filteredAccounts.length === 0}
            className="px-2.5 py-2 border border-gray-200 dark:border-base-300 text-gray-700 dark:text-gray-300 text-xs font-medium rounded-lg hover:bg-gray-50 dark:hover:bg-base-200 disabled:opacity-50 transition-colors flex items-center gap-1.5"
            title={selectedIds.size > 0 ? `导出选中 (${selectedIds.size})` : '导出 JSON'}
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">
              {selectedIds.size > 0 ? `导出 (${selectedIds.size})` : '导出'}
            </span>
          </button>
        </div>
      </div>

      {/* 后台防风控低并发探测实时状态条 (刷新页面后自动恢复显示) */}
      {probeJob?.running && (
        <div className="flex-none flex items-center justify-between gap-3 px-3.5 py-2 rounded-xl bg-blue-50/90 dark:bg-blue-950/30 border border-blue-200/80 dark:border-blue-800/50 text-xs text-blue-700 dark:text-blue-300">
          <div className="flex items-center gap-2 min-w-0">
            <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
            <span className="font-semibold shrink-0">
              后台低并发探测中 ({probeJob.completed}/{probeJob.total})
            </span>
            {probeJob.current_account_label && (
              <span className="truncate font-mono text-[11px] text-blue-600 dark:text-blue-400">
                当前: {probeJob.current_account_label}
              </span>
            )}
          </div>
          <span className="text-[11px] text-blue-600/80 dark:text-blue-400/80 shrink-0 hidden sm:inline">
            逐凭证逐模型串行 · 每模型仅尝试 1 次 · 刷新网页不断开
          </span>
        </div>
      )}

      {/* 多维筛选条件栏 - 完全对齐 Antigravity 次级筛选栏 */}
      {isFilterBarOpen && (
        <div className="flex-none flex flex-wrap items-center gap-2 px-3 py-1.5 bg-white/90 dark:bg-base-100/90 rounded-xl border border-gray-200/70 dark:border-base-300/60 shadow-xs text-[11px]">
          <div className="flex items-center gap-1 bg-gray-100/80 dark:bg-base-200 p-0.5 rounded-lg border border-gray-200/40 dark:border-white/5 shrink-0">
            {(
              [
                { key: 'all', label: '全部状态', count: enabledCounts.all },
                { key: 'enabled', label: '已启用', count: enabledCounts.enabled },
                { key: 'disabled', label: '已停用', count: enabledCounts.disabled },
              ] as { key: AiStudioEnabledFilter; label: string; count: number }[]
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setEnabledFilter(opt.key)}
                className={cn(
                  'px-2 py-1 rounded-md font-medium transition-all flex items-center gap-1 whitespace-nowrap',
                  enabledFilter === opt.key
                    ? 'bg-white dark:bg-base-100 text-blue-600 dark:text-blue-400 shadow-xs'
                    : 'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-base-content',
                )}
              >
                <span>{opt.label}</span>
                <span
                  className={cn(
                    'px-1 rounded text-[10px] font-bold',
                    enabledFilter === opt.key
                      ? 'bg-blue-100 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400'
                      : 'bg-gray-200/80 dark:bg-gray-700 text-gray-500 dark:text-gray-400',
                  )}
                >
                  {opt.count}
                </span>
              </button>
            ))}
          </div>

          <select
            value={capabilityFilter}
            onChange={(e) => setCapabilityFilter(e.target.value as AiStudioCapabilityFilter)}
            className={cn(
              'px-2.5 py-1 rounded-lg border text-[11px] font-medium bg-white dark:bg-base-200 text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30 cursor-pointer',
              capabilityFilter !== 'all'
                ? 'border-blue-400 dark:border-blue-500 text-blue-600 dark:text-blue-400'
                : 'border-gray-200 dark:border-base-300',
            )}
          >
            <option value="all">模型能力: 全部</option>
            <option value="pro">支持 Pro (3.1-Pro)</option>
            <option value="image">支持生图 (Image)</option>
            <option value="gemini4">支持 Gemini 4</option>
            <option value="flash">支持 Flash 系列</option>
            <option value="gemma">支持 Gemma 4</option>
            <option value="embedding">支持 Embedding</option>
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as AiStudioSortBy)}
            className="px-2.5 py-1 rounded-lg border border-gray-200 dark:border-base-300 text-[11px] font-medium bg-white dark:bg-base-200 text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-blue-500/30 cursor-pointer"
          >
            <option value="tier">排序: 等级优先 (PRO → G4 → Flash)</option>
            <option value="model_count">排序: 可用模型数从多到少</option>
            <option value="last_probed">排序: 最近探测时间</option>
          </select>
        </div>
      )}

      {/* 内容视图区域 */}
      <div className="flex-1 min-h-0 flex flex-col">
        {loading && accounts.length === 0 ? (
          <div className="bg-white dark:bg-base-100 rounded-2xl p-12 shadow-sm border border-gray-100 dark:border-base-200 text-center text-sm text-gray-400">
            正在加载 AI Studio 凭证...
          </div>
        ) : filteredAccounts.length === 0 ? (
          <div className="bg-white dark:bg-base-100 rounded-2xl p-12 shadow-sm border border-gray-100 dark:border-base-200 text-center flex flex-col items-center">
            <KeyRound className="w-10 h-10 text-gray-300 dark:text-gray-600 mb-2" />
            <p className="text-gray-500 dark:text-gray-300 font-medium mb-1">
              {accounts.length === 0 ? '暂无 AI Studio 凭证' : '没有符合筛选条件的账号'}
            </p>
            <p className="text-xs text-gray-400 max-w-md mb-4">
              支持添加 Google AI Studio Key（<code>AQ.Ab8RN...</code> / <code>AIzaSy...</code>），也支持直接粘贴{' '}
              <code>vertex2openai</code> 的 <code>express_keys</code> JSON 批量导入与自动分层识别。
            </p>
            {accounts.length === 0 && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(true)}
                  className="px-3.5 py-2 bg-blue-500 hover:bg-blue-600 text-white text-xs font-medium rounded-lg"
                >
                  添加 Key
                </button>
                <button
                  type="button"
                  onClick={() => setShowImportModal(true)}
                  className="px-3.5 py-2 bg-gray-100 dark:bg-base-200 hover:bg-gray-200 dark:hover:bg-base-300 text-gray-700 dark:text-gray-200 text-xs font-medium rounded-lg"
                >
                  批量导入
                </button>
              </div>
            )}
          </div>
        ) : viewMode === 'list' ? (
          /* 列表视图 - 对齐 AccountTable */
          <div className="h-full overflow-y-auto">
            <div className="bg-white dark:bg-base-100 rounded-xl border border-gray-200 dark:border-base-300 shadow-sm overflow-x-auto">
              <table className="table w-full">
                <thead>
                  <tr className="bg-gray-50/90 dark:bg-base-200/80 border-b border-gray-200 dark:border-base-300 text-[11px] font-semibold text-gray-500 dark:text-gray-400">
                    <th className="w-10 py-2.5">
                      <input
                        type="checkbox"
                        className="checkbox checkbox-xs rounded border-2 border-gray-400 dark:border-gray-500 checked:border-blue-600 checked:bg-blue-600 [--chkbg:theme(colors.blue.600)] [--chkfg:white]"
                        checked={
                          paginatedAccounts.length > 0 &&
                          paginatedAccounts.every((a) => selectedIds.has(a.id))
                        }
                        onChange={toggleSelectPageAll}
                      />
                    </th>
                    <th className="py-2.5">账号 / 凭证 / 项目 ID</th>
                    <th className="py-2.5">等级与能力</th>
                    <th className="py-2.5 min-w-[260px]">模型组可用状态</th>
                    <th className="py-2.5">可用数</th>
                    <th className="py-2.5">最近探测</th>
                    <th className="py-2.5 text-right">操作</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-base-200 text-xs">
                  {paginatedAccounts.map((acc) => {
                    const isProbing = probingIds.has(acc.id);
                    const isSelected = selectedIds.has(acc.id);
                    const groupSummaries = buildAiStudioModelGroupSummaries(acc);
                    const timeTs = acc.last_probed_at || acc.created_at;
                    const timeStr = new Date(timeTs * 1000).toLocaleString([], {
                      month: '2-digit',
                      day: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                    });

                    return (
                      <tr
                        key={acc.id}
                        className={cn(
                          'hover:bg-blue-50/30 dark:hover:bg-base-200/40 transition-colors',
                          !acc.enabled && 'opacity-70',
                        )}
                      >
                        <td>
                          <input
                            type="checkbox"
                            className="checkbox checkbox-xs rounded border-2 border-gray-400 dark:border-gray-500 checked:border-blue-600 checked:bg-blue-600 [--chkbg:theme(colors.blue.600)] [--chkfg:white]"
                            checked={isSelected}
                            onChange={() => toggleSelectId(acc.id)}
                          />
                        </td>
                        <td>
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-semibold text-gray-900 dark:text-base-content truncate max-w-[200px]">
                              {acc.email || acc.key_preview}
                            </span>
                            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-gray-100 dark:bg-base-200 text-gray-500">
                              {acc.key_preview}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-gray-400">
                            {acc.project_id && <span className="font-mono">PID: {acc.project_id}</span>}
                            {acc.note && (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-orange-100/80 dark:bg-orange-900/30 text-orange-700 dark:text-orange-300 font-semibold">
                                <Tag className="w-2.5 h-2.5" />
                                {acc.note}
                              </span>
                            )}
                          </div>
                        </td>
                        <td>
                          <div className="flex items-center gap-1 flex-wrap max-w-[220px]">
                            {!acc.enabled && (
                              <span className="px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300 text-[9px] font-bold">
                                已停用
                              </span>
                            )}
                            {renderTierBadge(acc.tier, acc.tier_reason)}
                            {acc.capabilities.map((cap) => {
                              const cfg = CAPABILITY_BADGES[cap];
                              if (!cfg) return null;
                              return (
                                <span
                                  key={cap}
                                  className={cn(
                                    'px-1.5 py-0.5 rounded-md text-[9px] font-bold border',
                                    cfg.cls,
                                  )}
                                >
                                  {cfg.label}
                                </span>
                              );
                            })}
                          </div>
                        </td>
                        <td>
                          {acc.tier === 'restricted' && acc.last_error ? (
                            <div className="flex items-center gap-2 max-w-[320px] px-2.5 py-1.5 rounded-lg bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/70 dark:border-rose-800/40">
                              <Ban className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                              <span
                                className="text-[11px] font-medium text-rose-700 dark:text-rose-300 truncate flex-1"
                                title={acc.last_error}
                              >
                                {acc.tier_reason || acc.last_error}
                              </span>
                              <button
                                type="button"
                                onClick={() => setDetailAccount(acc)}
                                className="text-[10px] font-semibold text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                              >
                                详情
                              </button>
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 gap-1 max-w-[300px]">
                              {groupSummaries.map((g) => (
                                <ModelGroupCapsule key={g.key} group={g} />
                              ))}
                            </div>
                          )}
                        </td>
                        <td>
                          <button
                            type="button"
                            onClick={() => setDetailAccount(acc)}
                            className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline"
                          >
                            {acc.available_models.length}/{acc.catalog_models.length || '-'}
                          </button>
                        </td>
                        <td className="font-mono text-[10px] text-gray-400 whitespace-nowrap">
                          {timeStr}
                        </td>
                        <td>
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => handleProbeSingle(acc.id)}
                              disabled={isProbing}
                              className="p-1.5 rounded-lg hover:bg-emerald-50 dark:hover:bg-emerald-900/30 text-gray-500 hover:text-emerald-600 transition-colors"
                              title="探测模型"
                            >
                              <RefreshCw className={cn('w-3.5 h-3.5', isProbing && 'animate-spin')} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDetailAccount(acc)}
                              className="p-1.5 rounded-lg hover:bg-blue-50 dark:hover:bg-blue-900/30 text-gray-500 hover:text-blue-600 transition-colors"
                              title="查看详情"
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleEnabled(acc)}
                              className={cn(
                                'p-1.5 rounded-lg transition-colors',
                                acc.enabled
                                  ? 'hover:bg-amber-50 text-emerald-600'
                                  : 'hover:bg-emerald-50 text-amber-600',
                              )}
                              title={acc.enabled ? '停用' : '启用'}
                            >
                              <Power className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => handleCopyKey(acc, e)}
                              className="p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-base-200 text-gray-400 hover:text-blue-600 transition-colors"
                              title="复制完整 API Key"
                            >
                              {copiedId === acc.id ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500" />
                              ) : (
                                <BookCopy className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteSingle(acc)}
                              className="p-1.5 rounded-lg hover:bg-red-50 dark:hover:bg-red-950/30 text-gray-400 hover:text-red-600 transition-colors"
                              title="删除"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          /* 卡片 / 横卡视图 - 1:1 复刻 AccountCard + AccountGrid 布局 */
          <div className="h-full overflow-y-auto">
            <div
              className={
                viewMode === 'horizontal'
                  ? 'grid grid-cols-1 lg:grid-cols-2 2xl:grid-cols-3 gap-2.5 pb-2'
                  : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-2.5 pb-2'
              }
            >
              {paginatedAccounts.map((acc) => {
                const isProbing = probingIds.has(acc.id);
                const isSelected = selectedIds.has(acc.id);
                const isHorizontal = viewMode === 'horizontal';
                const groupSummaries = buildAiStudioModelGroupSummaries(acc);
                const timeTs = acc.last_probed_at || acc.created_at;
                const lastTimeText = new Date(timeTs * 1000).toLocaleString([], {
                  month: '2-digit',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                });

                const emailRow = (
                  <div className="flex items-center gap-1 min-w-0">
                    <h3
                      className={cn(
                        'font-semibold truncate flex-1 text-gray-900 dark:text-base-content',
                        isHorizontal ? 'text-xs' : 'text-sm',
                      )}
                      title={acc.email || acc.key_preview}
                    >
                      {acc.email || acc.key_preview}
                    </h3>
                    <button
                      type="button"
                      onClick={(e) => handleCopyKey(acc, e)}
                      className="p-0.5 rounded hover:bg-gray-100 dark:hover:bg-base-200 text-gray-400 hover:text-blue-600 dark:hover:text-blue-400 transition-colors shrink-0"
                      title="复制完整 API Key"
                    >
                      {copiedId === acc.id ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <BookCopy className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeleteSingle(acc);
                      }}
                      className="p-0.5 rounded hover:bg-red-50 dark:hover:bg-red-950/30 text-gray-400 hover:text-red-600 dark:hover:text-red-400 transition-colors shrink-0"
                      title="删除此凭证"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );

                const badgesContent = (
                  <div className="flex items-center gap-1 flex-wrap">
                    {!acc.enabled && (
                      <span className="px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300 text-[9px] font-bold flex items-center gap-1 shadow-sm border border-rose-200/50">
                        <Ban className="w-2.5 h-2.5" />
                        已停用
                      </span>
                    )}
                    {renderTierBadge(acc.tier, acc.tier_reason)}
                    <span
                      className="px-1.5 py-0.5 rounded-md bg-gray-100 dark:bg-white/10 text-gray-600 dark:text-gray-300 font-mono text-[9px] font-semibold"
                      title={acc.project_id ? `Project ID: ${acc.project_id}` : undefined}
                    >
                      {acc.key_preview}
                    </span>
                    {acc.project_id && (
                      <span className="px-1.5 py-0.5 rounded-md bg-gray-100 dark:bg-white/10 text-gray-500 dark:text-gray-400 font-mono text-[9px]">
                        PID:{acc.project_id.slice(-6)}
                      </span>
                    )}
                    {acc.note && (
                      <span
                        className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded-md font-bold bg-orange-100 text-orange-700 dark:bg-orange-900/40 dark:text-orange-300 border border-orange-200/50 dark:border-orange-800/50 max-w-[110px] truncate"
                        title={acc.note}
                      >
                        <Tag className="w-2.5 h-2.5 shrink-0" />
                        <span className="truncate">{acc.note}</span>
                      </span>
                    )}
                    {acc.capabilities.slice(0, isHorizontal ? 5 : 4).map((cap) => {
                      const cfg = CAPABILITY_BADGES[cap];
                      if (!cfg) return null;
                      return (
                        <span
                          key={cap}
                          className={cn(
                            'inline-flex items-center px-1.5 py-0.5 rounded-md text-[9px] font-bold border',
                            cfg.cls,
                          )}
                        >
                          {cfg.label}
                        </span>
                      );
                    })}
                  </div>
                );

                const quotaSection = (
                  <div
                    className={cn(
                      'min-w-0',
                      isHorizontal ? 'flex-1' : 'flex-1 px-0.5 mb-2 flex flex-col gap-1.5',
                    )}
                  >
                    {acc.tier === 'restricted' && acc.last_error ? (
                      <div
                        className={cn(
                          'flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center rounded-lg bg-red-50/40 dark:bg-red-900/10 border border-red-100/60 dark:border-red-900/20 px-2 py-2.5',
                          !isHorizontal && 'h-full',
                        )}
                      >
                        <div className="flex items-center gap-1 text-red-600 dark:text-red-400">
                          <Ban className="w-3.5 h-3.5 shrink-0" />
                          <span className="text-[11px] font-bold truncate max-w-[170px]" title={acc.last_error}>
                            {acc.tier_reason || '凭证异常/已停用'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setDetailAccount(acc);
                          }}
                          className="text-[10px] text-blue-600 dark:text-blue-400 hover:underline font-medium"
                        >
                          查看详情
                        </button>
                      </div>
                    ) : (
                      <>
                        <div
                          className={cn(
                            'grid gap-1.5',
                            isHorizontal ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-2',
                          )}
                        >
                          {groupSummaries.map((group) => (
                            <ModelGroupCapsule key={group.key} group={group} />
                          ))}
                        </div>
                        {!isHorizontal && (
                          <div className="flex items-center gap-1 flex-wrap pt-0.5">
                            {acc.available_models.length > 0 ? (
                              <>
                                {acc.available_models.slice(0, 2).map((m) => (
                                  <span
                                    key={m}
                                    className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20 font-mono text-[9px] truncate max-w-[125px]"
                                    title={m}
                                  >
                                    {m}
                                  </span>
                                ))}
                                {acc.available_models.length > 2 && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setDetailAccount(acc);
                                    }}
                                    className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-base-200 hover:bg-blue-50 dark:hover:bg-blue-900/30 text-gray-500 hover:text-blue-600 font-mono text-[9px] font-semibold transition-colors"
                                  >
                                    +{acc.available_models.length - 2} 模型
                                  </button>
                                )}
                              </>
                            ) : (
                              <span className="text-[10px] text-gray-400 italic">
                                {acc.tier === 'unprobed' ? '点击「探测」识别可用模型' : '暂无可用模型'}
                              </span>
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );

                const actionsBlock = (
                  <div
                    className={cn(
                      isHorizontal
                        ? 'flex items-center gap-1 shrink-0'
                        : 'grid grid-cols-4 gap-1 w-full pt-2 border-t border-gray-100 dark:border-base-200',
                    )}
                  >
                    <button
                      type="button"
                      disabled={isProbing}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleProbeSingle(acc.id);
                      }}
                      className={cn(
                        'flex items-center justify-center gap-1 px-1.5 py-1 rounded-lg text-[11px] font-medium transition-all',
                        isProbing
                          ? 'bg-gray-100 dark:bg-base-200 text-gray-400 cursor-not-allowed'
                          : 'bg-gray-50 hover:bg-emerald-50 dark:bg-base-200/50 dark:hover:bg-emerald-900/30 text-gray-700 dark:text-gray-300 hover:text-emerald-600 dark:hover:text-emerald-400 border border-gray-200/60 dark:border-base-300',
                      )}
                      title="实时探测可用模型与分层等级"
                    >
                      <RefreshCw className={cn('w-3 h-3 shrink-0', isProbing && 'animate-spin')} />
                      <span className="truncate">探测</span>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDetailAccount(acc);
                      }}
                      className="flex items-center justify-center gap-1 px-1.5 py-1 rounded-lg text-[11px] font-medium transition-all bg-gray-50 hover:bg-blue-50 dark:bg-base-200/50 dark:hover:bg-blue-900/30 text-gray-700 dark:text-gray-300 hover:text-blue-600 dark:hover:text-blue-400 border border-gray-200/60 dark:border-base-300"
                      title="查看完整模型探测报告与目录"
                    >
                      <Eye className="w-3 h-3 shrink-0" />
                      <span className="truncate">详情</span>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleToggleEnabled(acc);
                      }}
                      className={cn(
                        'flex items-center justify-center gap-1 px-1.5 py-1 rounded-lg text-[11px] font-medium transition-all',
                        !acc.enabled
                          ? 'bg-amber-50 hover:bg-amber-100 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border border-amber-200/80 dark:border-amber-800/50'
                          : 'bg-emerald-50 hover:bg-emerald-100 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/50',
                      )}
                      title={acc.enabled ? '停用凭证' : '启用凭证'}
                    >
                      <Power className="w-3 h-3 shrink-0" />
                      <span className="truncate">{acc.enabled ? '停用' : '启用'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={(e) => handleCopyKey(acc, e)}
                      className="flex items-center justify-center gap-1 px-1.5 py-1 rounded-lg text-[11px] font-medium transition-all bg-gray-50 hover:bg-indigo-50 dark:bg-base-200/50 dark:hover:bg-indigo-900/30 text-gray-700 dark:text-gray-300 hover:text-indigo-600 dark:hover:text-indigo-400 border border-gray-200/60 dark:border-base-300"
                      title="复制 API Key"
                    >
                      {copiedId === acc.id ? (
                        <Check className="w-3 h-3 shrink-0 text-emerald-500" />
                      ) : (
                        <Copy className="w-3 h-3 shrink-0" />
                      )}
                      <span className="truncate">{copiedId === acc.id ? '已复制' : '复制'}</span>
                    </button>
                  </div>
                );

                return (
                  <motion.div
                    key={acc.id}
                    whileHover={{ y: isHorizontal ? -1 : -2 }}
                    transition={{ duration: 0.15 }}
                    className={cn(
                      'flex flex-col rounded-xl border transition-all hover:shadow-md bg-white dark:bg-base-100',
                      isHorizontal ? 'gap-2 px-3 py-2' : 'p-2.5',
                      isSelected
                        ? 'border-blue-500 ring-1 ring-blue-500/30'
                        : 'border-gray-200 dark:border-base-300',
                      (isProbing || !acc.enabled) && 'opacity-70',
                    )}
                  >
                    {isHorizontal ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                          <div className="flex items-start gap-2 flex-1 min-w-[200px]">
                            <input
                              type="checkbox"
                              className="mt-0.5 checkbox checkbox-xs rounded border-2 border-gray-400 dark:border-gray-500 checked:border-blue-600 checked:bg-blue-600 [--chkbg:theme(colors.blue.600)] [--chkfg:white]"
                              checked={isSelected}
                              onChange={() => toggleSelectId(acc.id)}
                              onClick={(e) => e.stopPropagation()}
                            />
                            <div className="flex-1 min-w-0 flex flex-col gap-1">
                              <div className="flex items-center gap-2 min-w-0">
                                <div className="flex-1 min-w-0">{emailRow}</div>
                                <span className="text-[10px] text-gray-400 dark:text-gray-500 font-mono shrink-0 whitespace-nowrap">
                                  {lastTimeText}
                                </span>
                              </div>
                              {badgesContent}
                            </div>
                          </div>
                          {actionsBlock}
                        </div>
                        {quotaSection}
                      </>
                    ) : (
                      <>
                        <div className="flex-none flex items-start gap-2.5 mb-2">
                          <input
                            type="checkbox"
                            className="mt-1 checkbox checkbox-xs rounded border-2 border-gray-400 dark:border-gray-500 checked:border-blue-600 checked:bg-blue-600 [--chkbg:theme(colors.blue.600)] [--chkfg:white]"
                            checked={isSelected}
                            onChange={() => toggleSelectId(acc.id)}
                            onClick={(e) => e.stopPropagation()}
                          />
                          <div className="flex-1 min-w-0 flex flex-col gap-1">
                            {emailRow}
                            <div className="flex items-start justify-between w-full gap-1.5">
                              {badgesContent}
                              <span className="text-[10px] text-gray-400 dark:text-gray-500 font-mono shrink-0 whitespace-nowrap pt-0.5">
                                {lastTimeText}
                              </span>
                            </div>
                          </div>
                        </div>
                        {quotaSection}
                        {actionsBlock}
                      </>
                    )}
                  </motion.div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 底部分页条 - 与 Antigravity 页完全一致 */}
      {filteredAccounts.length > 0 && (
        <div className="flex-none">
          <Pagination
            currentPage={currentPage}
            totalPages={Math.max(1, Math.ceil(filteredAccounts.length / pageSize))}
            onPageChange={setCurrentPage}
            totalItems={filteredAccounts.length}
            itemsPerPage={pageSize}
            onPageSizeChange={(newSize) => {
              setPageSize(newSize);
              localStorage.setItem('aistudio_page_size', String(newSize));
              setCurrentPage(1);
            }}
            pageSizeOptions={[10, 20, 50, 100, 200]}
          />
        </div>
      )}

      {/* 添加单个 Key 弹窗 */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <form
            onSubmit={handleAddSubmit}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-base-100 border border-gray-200 dark:border-base-300 p-5 shadow-2xl space-y-3.5"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-gray-900 dark:text-base-content">
                添加 AI Studio Key
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 text-gray-400 hover:text-gray-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">
                API Key *
              </label>
              <input
                type="text"
                required
                placeholder="AQ.Ab8RN... 或 AIzaSy..."
                value={newApiKey}
                onChange={(e) => setNewApiKey(e.target.value)}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-gray-200 dark:border-base-300 bg-gray-50 dark:bg-base-200"
              />
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">
                  邮箱 (可选)
                </label>
                <input
                  type="text"
                  placeholder="user@gmail.com"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-gray-200 dark:border-base-300 bg-gray-50 dark:bg-base-200"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">
                  Project ID (可选)
                </label>
                <input
                  type="text"
                  placeholder="497970154521"
                  value={newProjectId}
                  onChange={(e) => setNewProjectId(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-gray-200 dark:border-base-300 bg-gray-50 dark:bg-base-200"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-600 dark:text-gray-300 mb-1">
                备注 (可选)
              </label>
              <input
                type="text"
                placeholder="如：免费层救回 / 付费 Pro"
                value={newNote}
                onChange={(e) => setNewNote(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-gray-200 dark:border-base-300 bg-gray-50 dark:bg-base-200"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
              <input
                type="checkbox"
                checked={addAutoProbe}
                onChange={(e) => setAddAutoProbe(e.target.checked)}
                className="checkbox checkbox-xs checkbox-primary"
              />
              添加后自动探测账号等级与可用模型列表
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-3.5 py-1.5 text-xs rounded-lg bg-gray-100 dark:bg-base-200 text-gray-600 dark:text-gray-300"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={submittingAdd}
                className="px-4 py-1.5 text-xs font-medium rounded-lg bg-blue-500 hover:bg-blue-600 text-white disabled:opacity-50"
              >
                {submittingAdd ? '处理中...' : '保存'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 批量导入弹窗 */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-base-100 border border-gray-200 dark:border-base-300 p-5 shadow-2xl space-y-3.5">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-gray-900 dark:text-base-content">
                批量导入 AI Studio 凭证
              </h3>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-1 text-gray-400 hover:text-gray-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              支持每行一个 Key（或 <code>email|key|project_id|note</code>），也支持直接粘贴或选择{' '}
              <code>vertex2openai</code> 的 <code>web_state.json</code>（自动读取{' '}
              <code>express_keys</code>）。
            </p>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.txt"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setImportRaw(await file.text());
                e.target.value = '';
              }}
            />
            <textarea
              rows={8}
              placeholder="在此粘贴 Key 列表或 JSON..."
              value={importRaw}
              onChange={(e) => setImportRaw(e.target.value)}
              className="w-full p-3 text-xs font-mono rounded-xl border border-gray-200 dark:border-base-300 bg-gray-50 dark:bg-base-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <div className="flex items-center justify-between flex-wrap gap-2">
              <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importAutoProbe}
                  onChange={(e) => setImportAutoProbe(e.target.checked)}
                  className="checkbox checkbox-xs checkbox-primary"
                />
                导入后立即自动识别等级与可用模型
              </label>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-2.5 py-1 text-xs rounded-lg border border-gray-200 dark:border-base-300 hover:bg-gray-100 dark:hover:bg-base-200"
              >
                从文件读取...
              </button>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="px-3.5 py-1.5 text-xs rounded-lg bg-gray-100 dark:bg-base-200 text-gray-600 dark:text-gray-300"
              >
                取消
              </button>
              <button
                type="button"
                onClick={handleImportSubmit}
                disabled={submittingImport}
                className="px-4 py-1.5 text-xs font-medium rounded-lg bg-blue-500 hover:bg-blue-600 text-white disabled:opacity-50"
              >
                {submittingImport ? '导入并探测中...' : '确认导入'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 详情弹窗 */}
      <AiStudioDetailsModal account={detailAccount} onClose={() => setDetailAccount(null)} />
    </div>
  );
};
