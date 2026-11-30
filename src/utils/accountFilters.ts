import {
    Account,
    getAccountTier,
    hasAccountFlagshipCapability,
} from '../types/account';
import { isAccountAbnormal } from './accountStatus';
import { getGroupQuotaSummaries } from './quotaDisplay';

export type TierFilterType =
    | 'all'
    | 'pro'
    | 'ultra'
    | 'enterprise'
    | 'free'
    | 'abnormal';

export type ProxyFilterType =
    | 'all'
    | 'proxy_active'
    | 'proxy_disabled'
    | 'disabled';

export type QuotaFilterType = 'all' | 'available' | 'full' | 'exhausted';

export type CapabilityFilterType = 'all' | 'flagship' | 'claude_55' | 'claude_46';

export type AccountSortType =
    | 'default'
    | 'claude_desc'
    | 'gemini_desc'
    | 'priority_asc'
    | 'last_used_desc';

export interface AccountSubFilterState {
    proxyFilter: ProxyFilterType;
    claudeFilter: QuotaFilterType;
    geminiFilter: QuotaFilterType;
    capabilityFilter: CapabilityFilterType;
    sortBy: AccountSortType;
}

export const DEFAULT_ACCOUNT_SUB_FILTERS: AccountSubFilterState = {
    proxyFilter: 'all',
    claudeFilter: 'all',
    geminiFilter: 'all',
    capabilityFilter: 'all',
    sortBy: 'default',
};

export interface AccountQuotaSnapshot {
    tier: ReturnType<typeof getAccountTier>;
    claudePct: number | null;
    geminiPct: number | null;
    flagship: boolean;
    hasClaude55: boolean;
    hasClaude46: boolean;
}

/**
 * Matches an account against free-text search across email, custom label, and display name.
 */
export function matchesAccountSearch(account: Account, query: string): boolean {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    if (account.email.toLowerCase().includes(q)) return true;
    if (account.custom_label && account.custom_label.toLowerCase().includes(q)) return true;
    if (account.name && account.name.toLowerCase().includes(q)) return true;
    return false;
}

/**
 * Computes normalized quota percentages and model capabilities once per account for O(N) filtering & sorting.
 */
export function getAccountQuotaSnapshot(account: Account): AccountQuotaSnapshot {
    const tier = getAccountTier(account);
    const summaries = getGroupQuotaSummaries(
        account.quota?.quota_groups,
        account.quota?.models,
        tier
    );
    const claudeGroup = summaries.find((s) => s.key === 'claude');
    const geminiGroup = summaries.find((s) => s.key === 'gemini');

    const claudePct =
        claudeGroup?.fiveHour?.percentage ?? claudeGroup?.weekly?.percentage ?? null;
    const geminiPct =
        geminiGroup?.fiveHour?.percentage ?? geminiGroup?.weekly?.percentage ?? null;

    const claudeModels = (
        claudeGroup?.supportedModels?.length
            ? claudeGroup.supportedModels
            : (account.quota?.models || []).map((m) => m.name)
    ).map((n) => n.toLowerCase());

    return {
        tier,
        claudePct,
        geminiPct,
        flagship: hasAccountFlagshipCapability(account),
        hasClaude55: claudeModels.some((n) => n.includes('claude') && (n.includes('5-5') || n.includes('5.5'))),
        hasClaude46: claudeModels.some((n) => n.includes('claude') && (n.includes('4-6') || n.includes('4.6'))),
    };
}

export function buildQuotaSnapshotMap(accounts: Account[]): Map<string, AccountQuotaSnapshot> {
    const map = new Map<string, AccountQuotaSnapshot>();
    for (const account of accounts) {
        map.set(account.id, getAccountQuotaSnapshot(account));
    }
    return map;
}

export function matchesTierFilter(account: Account, tierFilter: TierFilterType): boolean {
    if (tierFilter === 'all') return true;
    if (tierFilter === 'abnormal') return isAccountAbnormal(account);
    return getAccountTier(account) === tierFilter;
}

export function matchesProxyFilter(account: Account, proxyFilter: ProxyFilterType): boolean {
    switch (proxyFilter) {
        case 'all':
            return true;
        case 'proxy_active':
            return !account.disabled && !account.proxy_disabled && !isAccountAbnormal(account);
        case 'proxy_disabled':
            return Boolean(account.proxy_disabled);
        case 'disabled':
            return Boolean(account.disabled);
    }
}

export function matchesQuotaFilter(pct: number | null, filter: QuotaFilterType): boolean {
    switch (filter) {
        case 'all':
            return true;
        case 'available':
            return pct !== null && pct > 0;
        case 'full':
            return pct !== null && pct >= 100;
        case 'exhausted':
            return pct === null || pct <= 0;
    }
}

export function matchesCapabilityFilter(
    snapshot: AccountQuotaSnapshot,
    capability: CapabilityFilterType
): boolean {
    switch (capability) {
        case 'all':
            return true;
        case 'flagship':
            return snapshot.flagship;
        case 'claude_55':
            return snapshot.hasClaude55;
        case 'claude_46':
            return snapshot.hasClaude46;
    }
}

export function countActiveSubFilters(state: AccountSubFilterState): number {
    let count = 0;
    if (state.proxyFilter !== 'all') count++;
    if (state.claudeFilter !== 'all') count++;
    if (state.geminiFilter !== 'all') count++;
    if (state.capabilityFilter !== 'all') count++;
    if (state.sortBy !== 'default') count++;
    return count;
}

/**
 * Applies secondary filters (proxy status, Claude/Gemini quota, capability) and optional sorting.
 */
export function applyAccountSubFiltersAndSort(
    accounts: Account[],
    state: AccountSubFilterState,
    snapshotMap: Map<string, AccountQuotaSnapshot>
): Account[] {
    const filtered = accounts.filter((account) => {
        if (!matchesProxyFilter(account, state.proxyFilter)) return false;
        const snap = snapshotMap.get(account.id) ?? getAccountQuotaSnapshot(account);
        if (!matchesQuotaFilter(snap.claudePct, state.claudeFilter)) return false;
        if (!matchesQuotaFilter(snap.geminiPct, state.geminiFilter)) return false;
        if (!matchesCapabilityFilter(snap, state.capabilityFilter)) return false;
        return true;
    });

    if (state.sortBy === 'default') {
        return filtered;
    }

    const sorted = [...filtered];
    sorted.sort((a, b) => {
        const snapA = snapshotMap.get(a.id) ?? getAccountQuotaSnapshot(a);
        const snapB = snapshotMap.get(b.id) ?? getAccountQuotaSnapshot(b);

        switch (state.sortBy) {
            case 'claude_desc': {
                const cDiff = (snapB.claudePct ?? -1) - (snapA.claudePct ?? -1);
                if (cDiff !== 0) return cDiff;
                return (snapB.geminiPct ?? -1) - (snapA.geminiPct ?? -1);
            }
            case 'gemini_desc': {
                const gDiff = (snapB.geminiPct ?? -1) - (snapA.geminiPct ?? -1);
                if (gDiff !== 0) return gDiff;
                return (snapB.claudePct ?? -1) - (snapA.claudePct ?? -1);
            }
            case 'priority_asc': {
                // Priority 1 is highest, default is 50
                const pA = a.priority ?? 50;
                const pB = b.priority ?? 50;
                if (pA !== pB) return pA - pB;
                return (snapB.claudePct ?? -1) - (snapA.claudePct ?? -1);
            }
            case 'last_used_desc':
                return (b.last_used || 0) - (a.last_used || 0);
            default:
                return 0;
        }
    });
    return sorted;
}
