import type { AiStudioAccount, AiStudioImportEntry, AiStudioTier } from '../types/aistudio';

export type AiStudioTierFilter = 'all' | AiStudioTier;
export type AiStudioCapabilityFilter =
  | 'all'
  | 'pro'
  | 'image'
  | 'gemini4'
  | 'flash'
  | 'gemma'
  | 'embedding';
export type AiStudioEnabledFilter = 'all' | 'enabled' | 'disabled';
export type AiStudioSortBy = 'tier' | 'model_count' | 'last_probed';

export interface AiStudioFilterOptions {
  searchQuery: string;
  tierFilter: AiStudioTierFilter;
  capabilityFilter: AiStudioCapabilityFilter;
  enabledFilter: AiStudioEnabledFilter;
  sortBy: AiStudioSortBy;
}

export interface AiStudioTierCounts {
  all: number;
  paid_pro: number;
  free_g4: number;
  free_flash: number;
  restricted: number;
  unprobed: number;
}

const TIER_PRIORITY: Record<AiStudioTier, number> = {
  paid_pro: 0,
  free_g4: 1,
  free_flash: 2,
  unprobed: 3,
  restricted: 4,
};

export function getAiStudioTierOrder(tier: AiStudioTier | string): number {
  return TIER_PRIORITY[tier as AiStudioTier] ?? 99;
}

export function computeAiStudioTierCounts(accounts: AiStudioAccount[]): AiStudioTierCounts {
  const counts: AiStudioTierCounts = {
    all: accounts.length,
    paid_pro: 0,
    free_g4: 0,
    free_flash: 0,
    restricted: 0,
    unprobed: 0,
  };
  for (const acc of accounts) {
    if (acc.tier === 'paid_pro') counts.paid_pro += 1;
    else if (acc.tier === 'free_g4') counts.free_g4 += 1;
    else if (acc.tier === 'free_flash') counts.free_flash += 1;
    else if (acc.tier === 'restricted') counts.restricted += 1;
    else counts.unprobed += 1;
  }
  return counts;
}

export function filterAndSortAiStudioAccounts(
  accounts: AiStudioAccount[],
  opts: AiStudioFilterOptions,
): AiStudioAccount[] {
  const q = opts.searchQuery.trim().toLowerCase();

  const filtered = accounts.filter((acc) => {
    if (opts.tierFilter !== 'all' && acc.tier !== opts.tierFilter) {
      return false;
    }
    if (opts.enabledFilter === 'enabled' && !acc.enabled) {
      return false;
    }
    if (opts.enabledFilter === 'disabled' && acc.enabled) {
      return false;
    }
    if (opts.capabilityFilter !== 'all') {
      if (!acc.capabilities?.includes(opts.capabilityFilter)) {
        return false;
      }
    }
    if (q) {
      const haystacks = [
        acc.email || '',
        acc.project_id || '',
        acc.note || '',
        acc.key_preview || '',
        acc.tier_reason || '',
        ...(acc.available_models || []),
      ];
      const matched = haystacks.some((val) => val.toLowerCase().includes(q));
      if (!matched) {
        return false;
      }
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (opts.sortBy === 'model_count') {
      const diff = (b.available_models?.length || 0) - (a.available_models?.length || 0);
      if (diff !== 0) return diff;
      return getAiStudioTierOrder(a.tier) - getAiStudioTierOrder(b.tier);
    }
    if (opts.sortBy === 'last_probed') {
      const diff = (b.last_probed_at || 0) - (a.last_probed_at || 0);
      if (diff !== 0) return diff;
    }
    const tierDiff = getAiStudioTierOrder(a.tier) - getAiStudioTierOrder(b.tier);
    if (tierDiff !== 0) return tierDiff;
    const availDiff = (b.available_models?.length || 0) - (a.available_models?.length || 0);
    if (availDiff !== 0) return availDiff;
    return (b.created_at || 0) - (a.created_at || 0);
  });
}

function isLikelyGoogleKey(val: string): boolean {
  const trimmed = val.trim();
  return trimmed.startsWith('AQ.') || trimmed.startsWith('AIza');
}

function mapRawJsonRecord(item: any): AiStudioImportEntry | null {
  if (!item || typeof item !== 'object') return null;
  const key = String(item.api_key ?? item.key ?? item.apiKey ?? item.token ?? '').trim();
  if (!key) return null;
  return {
    api_key: key,
    email: item.email ? String(item.email).trim() : null,
    project_id: item.project_id || item.projectId ? String(item.project_id || item.projectId).trim() : null,
    note: item.note ? String(item.note).trim() : null,
    enabled: typeof item.enabled === 'boolean' ? item.enabled : true,
  };
}

/**
 * Parses bulk input in either:
 * 1) JSON array/object (supports vertex2openai `web_state.json` `express_keys`, `accounts`, or bare array)
 * 2) Line-delimited text: `api_key`, `key|email|note`, `email|key|project_id|note`, etc.
 */
export function parseAiStudioBatchInput(raw: string): AiStudioImportEntry[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      const list: any[] = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.express_keys)
          ? parsed.express_keys
          : Array.isArray(parsed?.accounts)
            ? parsed.accounts
            : [parsed];
      const entries = list.map(mapRawJsonRecord).filter((x): x is AiStudioImportEntry => x !== null);
      if (entries.length > 0) return entries;
    } catch {
      // Fallback to line parsing if input starts with '{' accidentally
    }
  }

  const out: AiStudioImportEntry[] = [];
  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.split(/[|,\t]/).map((p) => p.trim());
    if (parts.length === 1) {
      out.push({ api_key: parts[0], enabled: true });
      continue;
    }

    // Detect which column holds the key vs email
    const keyIdx = parts.findIndex(isLikelyGoogleKey);
    const resolvedKeyIdx = keyIdx >= 0 ? keyIdx : 0;
    const api_key = parts[resolvedKeyIdx];
    if (!api_key) continue;

    let email: string | null = null;
    let project_id: string | null = null;
    const notes: string[] = [];

    parts.forEach((part, idx) => {
      if (idx === resolvedKeyIdx || !part) return;
      if (!email && part.includes('@')) {
        email = part;
      } else if (!project_id && /^\d{6,}$/.test(part)) {
        project_id = part;
      } else {
        notes.push(part);
      }
    });

    out.push({
      api_key,
      email,
      project_id,
      note: notes.length > 0 ? notes.join(' ') : null,
      enabled: true,
    });
  }
  return out;
}

export interface AiStudioModelGroupSummary {
  key: 'pro_image' | 'gemini4' | 'flash' | 'gemma_embed';
  label: string;
  availableModels: string[];
  rateLimitedModels: string[];
  forbiddenModels: string[];
  transientModels: string[];
  totalProbed: number;
  percentage: number;
  statusTag: string;
  tone: 'emerald' | 'amber' | 'rose' | 'gray';
}

function classifyModelGroupKey(model: string): AiStudioModelGroupSummary['key'] {
  const m = model.toLowerCase();
  if (m.includes('pro') || m.includes('image')) return 'pro_image';
  if (m.startsWith('gemini-4')) return 'gemini4';
  if (m.startsWith('gemma-') || m.includes('embedding')) return 'gemma_embed';
  return 'flash';
}

const GROUP_DEFS: Array<{ key: AiStudioModelGroupSummary['key']; label: string }> = [
  { key: 'pro_image', label: 'Pro / 生图' },
  { key: 'gemini4', label: 'Gemini 4' },
  { key: 'flash', label: 'Flash 系列' },
  { key: 'gemma_embed', label: 'Gemma / 向量' },
];

/**
 * Summarizes an AI Studio account's probed model states into 4 uniform Antigravity-style
 * group capsules (`Pro / 生图`, `Gemini 4`, `Flash 系列`, `Gemma / 向量`).
 */
export function buildAiStudioModelGroupSummaries(account: AiStudioAccount): AiStudioModelGroupSummary[] {
  const buckets = new Map<
    AiStudioModelGroupSummary['key'],
    {
      availableModels: string[];
      rateLimitedModels: string[];
      forbiddenModels: string[];
      transientModels: string[];
    }
  >();

  for (const def of GROUP_DEFS) {
    buckets.set(def.key, {
      availableModels: [],
      rateLimitedModels: [],
      forbiddenModels: [],
      transientModels: [],
    });
  }

  const probes = Object.values(account.probe_results || {});
  if (probes.length > 0) {
    for (const p of probes) {
      const target = buckets.get(classifyModelGroupKey(p.model));
      if (!target) continue;
      if (p.state === 'available') target.availableModels.push(p.model);
      else if (p.state === 'rate_limited') target.rateLimitedModels.push(p.model);
      else if (p.state === 'forbidden') target.forbiddenModels.push(p.model);
      else target.transientModels.push(p.model);
    }
  } else {
    for (const m of account.available_models || []) {
      buckets.get(classifyModelGroupKey(m))?.availableModels.push(m);
    }
    for (const m of account.rate_limited_models || []) {
      buckets.get(classifyModelGroupKey(m))?.rateLimitedModels.push(m);
    }
    for (const m of account.forbidden_models || []) {
      buckets.get(classifyModelGroupKey(m))?.forbiddenModels.push(m);
    }
    for (const m of account.temporary_unavailable_models || []) {
      buckets.get(classifyModelGroupKey(m))?.transientModels.push(m);
    }
  }

  return GROUP_DEFS.map(({ key, label }) => {
    const b = buckets.get(key)!;
    const totalProbed =
      b.availableModels.length +
      b.rateLimitedModels.length +
      b.forbiddenModels.length +
      b.transientModels.length;
    const percentage = totalProbed > 0 ? Math.round((b.availableModels.length / totalProbed) * 100) : 0;

    let statusTag = '待测';
    let tone: AiStudioModelGroupSummary['tone'] = 'gray';

    if (account.tier === 'restricted' && totalProbed === 0) {
      statusTag = '异常';
      tone = 'rose';
    } else if (account.tier === 'unprobed' || totalProbed === 0) {
      statusTag = '待测';
      tone = 'gray';
    } else if (b.availableModels.length > 0) {
      statusTag = `${b.availableModels.length}/${totalProbed}`;
      tone = percentage >= 50 ? 'emerald' : 'amber';
    } else if (b.rateLimitedModels.length > 0) {
      statusTag = '429';
      tone = 'amber';
    } else if (b.forbiddenModels.length > 0) {
      statusTag = '403';
      tone = 'rose';
    } else {
      statusTag = '异常';
      tone = 'rose';
    }

    return {
      key,
      label,
      ...b,
      totalProbed,
      percentage,
      statusTag,
      tone,
    };
  });
}

export interface AiStudioPoolStats {
  total: number;
  enabled: number;
  paidPro: number;
  freeG4: number;
  freeFlash: number;
  restricted: number;
  unprobed: number;
  proCapableCount: number;
  imageCapableCount: number;
  g4CapableCount: number;
  flashCapableCount: number;
  uniqueAvailableModels: string[];
}

export function computeAiStudioPoolStats(accounts: AiStudioAccount[]): AiStudioPoolStats {
  const tierCounts = computeAiStudioTierCounts(accounts);
  const availSet = new Set<string>();
  let enabled = 0;
  let proCapableCount = 0;
  let imageCapableCount = 0;
  let g4CapableCount = 0;
  let flashCapableCount = 0;

  for (const acc of accounts) {
    if (acc.enabled) enabled += 1;
    for (const m of acc.available_models || []) {
      availSet.add(m);
    }
    if (acc.enabled && acc.tier !== 'restricted') {
      if (acc.capabilities?.includes('pro')) proCapableCount += 1;
      if (acc.capabilities?.includes('image')) imageCapableCount += 1;
      if (acc.capabilities?.includes('gemini4')) g4CapableCount += 1;
      if (acc.capabilities?.includes('flash')) flashCapableCount += 1;
    }
  }

  return {
    total: tierCounts.all,
    enabled,
    paidPro: tierCounts.paid_pro,
    freeG4: tierCounts.free_g4,
    freeFlash: tierCounts.free_flash,
    restricted: tierCounts.restricted,
    unprobed: tierCounts.unprobed,
    proCapableCount,
    imageCapableCount,
    g4CapableCount,
    flashCapableCount,
    uniqueAvailableModels: Array.from(availSet),
  };
}
