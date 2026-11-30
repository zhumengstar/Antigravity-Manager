/**
 * Unit tests for multi-dimensional account filtering and sorting helpers.
 * Run: npx tsx src/utils/__tests__/accountFilters.test.ts
 */
import type { Account } from '../../types/account';
import {
    applyAccountSubFiltersAndSort,
    buildQuotaSnapshotMap,
    countActiveSubFilters,
    DEFAULT_ACCOUNT_SUB_FILTERS,
    matchesAccountSearch,
    matchesTierFilter,
} from '../accountFilters';

let passed = 0;
let failed = 0;

function test(description: string, fn: () => void): void {
    try {
        fn();
        passed++;
    } catch (err) {
        failed++;
        console.error(`  FAIL: ${description} — ${(err as Error).message}`);
    }
}

function assertEqual<T>(actual: T, expected: T, msg?: string): void {
    if (actual !== expected) {
        throw new Error(`${msg ? msg + ': ' : ''}expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
}

const makeAccount = (overrides: Partial<Account> & { id: string; email: string }): Account => ({
    token: {
        access_token: 'at',
        refresh_token: '1//rt',
        expires_in: 3600,
        expiry_timestamp: 9999999999,
        token_type: 'Bearer',
    },
    created_at: 1000,
    last_used: 1000,
    ...overrides,
});

const proDisabledClaude0 = makeAccount({
    id: 'pro-1',
    email: 'zgh1378484330@gmail.com',
    custom_label: '主力PRO',
    priority: 10,
    proxy_disabled: true,
    proxy_disabled_reason: 'quota_protection',
    last_used: 3000,
    quota: {
        last_updated: 1,
        subscription_tier: 'g1-pro-tier',
        models: [
            { name: 'claude-sonnet-5-5-medium', percentage: 0, reset_time: '' },
            { name: 'gemini-4-neon-medium', percentage: 40, reset_time: '' },
            { name: 'gemini-3.8-flash-medium', percentage: 40, reset_time: '' },
        ],
    },
});

const freeActiveClaude100 = makeAccount({
    id: 'free-1',
    email: 'anisah0681a@gmail.com',
    priority: 50,
    last_used: 2000,
    quota: {
        last_updated: 1,
        subscription_tier: 'free-tier',
        models: [
            { name: 'claude-sonnet-4-6', percentage: 100, reset_time: '' },
            { name: 'gemini-3.8-flash-medium', percentage: 100, reset_time: '' },
        ],
    },
});

const freeActiveClaude0 = makeAccount({
    id: 'free-2',
    email: 'rambilashm990@gmail.com',
    priority: 60,
    last_used: 5000,
    quota: {
        last_updated: 1,
        subscription_tier: 'free-tier',
        models: [
            { name: 'claude-sonnet-4-6', percentage: 0, reset_time: '' },
            { name: 'gemini-3.8-flash-medium', percentage: 94, reset_time: '' },
        ],
    },
});

const abnormalBanned = makeAccount({
    id: 'ban-1',
    email: 'banned@gmail.com',
    priority: 50,
    disabled: true,
    proxy_disabled: true,
    quota: {
        last_updated: 1,
        subscription_tier: 'free-tier',
        is_forbidden: true,
        models: [],
    },
});

const allAccounts = [proDisabledClaude0, freeActiveClaude100, freeActiveClaude0, abnormalBanned];
const snapMap = buildQuotaSnapshotMap(allAccounts);

test('matchesAccountSearch matches email and custom_label', () => {
    assertEqual(matchesAccountSearch(proDisabledClaude0, 'zgh137'), true);
    assertEqual(matchesAccountSearch(proDisabledClaude0, '主力PRO'), true);
    assertEqual(matchesAccountSearch(freeActiveClaude100, '主力'), false);
});

test('proxy_active excludes disabled, proxy_disabled, and abnormal accounts', () => {
    const res = applyAccountSubFiltersAndSort(
        allAccounts,
        { ...DEFAULT_ACCOUNT_SUB_FILTERS, proxyFilter: 'proxy_active' },
        snapMap
    );
    assertEqual(res.map((a) => a.id).join(','), 'free-1,free-2');
});

test('proxy_disabled returns accounts with proxy_disabled flag', () => {
    const res = applyAccountSubFiltersAndSort(
        allAccounts,
        { ...DEFAULT_ACCOUNT_SUB_FILTERS, proxyFilter: 'proxy_disabled' },
        snapMap
    );
    assertEqual(res.map((a) => a.id).join(','), 'pro-1,ban-1');
});

test('claudeFilter available / full / exhausted works accurately', () => {
    const avail = applyAccountSubFiltersAndSort(
        allAccounts,
        { ...DEFAULT_ACCOUNT_SUB_FILTERS, claudeFilter: 'available' },
        snapMap
    );
    assertEqual(avail.map((a) => a.id).join(','), 'free-1');

    const exhausted = applyAccountSubFiltersAndSort(
        allAccounts,
        { ...DEFAULT_ACCOUNT_SUB_FILTERS, claudeFilter: 'exhausted' },
        snapMap
    );
    assertEqual(exhausted.map((a) => a.id).join(','), 'pro-1,free-2,ban-1');
});

test('geminiFilter available & capability flagship / claude_55 / claude_46 work', () => {
    const flagshipOnly = applyAccountSubFiltersAndSort(
        allAccounts,
        { ...DEFAULT_ACCOUNT_SUB_FILTERS, capabilityFilter: 'flagship' },
        snapMap
    );
    assertEqual(flagshipOnly.map((a) => a.id).join(','), 'pro-1');

    const c55 = applyAccountSubFiltersAndSort(
        allAccounts,
        { ...DEFAULT_ACCOUNT_SUB_FILTERS, capabilityFilter: 'claude_55' },
        snapMap
    );
    assertEqual(c55.map((a) => a.id).join(','), 'pro-1');

    const c46 = applyAccountSubFiltersAndSort(
        allAccounts,
        { ...DEFAULT_ACCOUNT_SUB_FILTERS, capabilityFilter: 'claude_46' },
        snapMap
    );
    assertEqual(c46.map((a) => a.id).join(','), 'free-1,free-2');
});

test('sorting by claude_desc, gemini_desc, priority_asc, and last_used_desc', () => {
    const byClaude = applyAccountSubFiltersAndSort(
        allAccounts,
        { ...DEFAULT_ACCOUNT_SUB_FILTERS, sortBy: 'claude_desc' },
        snapMap
    );
    assertEqual(byClaude[0].id, 'free-1');

    const byGemini = applyAccountSubFiltersAndSort(
        allAccounts,
        { ...DEFAULT_ACCOUNT_SUB_FILTERS, sortBy: 'gemini_desc' },
        snapMap
    );
    assertEqual(byGemini.map((a) => a.id).join(','), 'free-1,free-2,pro-1,ban-1');

    const byPrio = applyAccountSubFiltersAndSort(
        allAccounts,
        { ...DEFAULT_ACCOUNT_SUB_FILTERS, sortBy: 'priority_asc' },
        snapMap
    );
    assertEqual(byPrio[0].id, 'pro-1');

    const byRecent = applyAccountSubFiltersAndSort(
        allAccounts,
        { ...DEFAULT_ACCOUNT_SUB_FILTERS, sortBy: 'last_used_desc' },
        snapMap
    );
    assertEqual(byRecent[0].id, 'free-2');
});

test('tier filter & active sub-filter count', () => {
    assertEqual(matchesTierFilter(proDisabledClaude0, 'pro'), true);
    assertEqual(matchesTierFilter(abnormalBanned, 'abnormal'), true);
    assertEqual(countActiveSubFilters(DEFAULT_ACCOUNT_SUB_FILTERS), 0);
    assertEqual(
        countActiveSubFilters({
            ...DEFAULT_ACCOUNT_SUB_FILTERS,
            proxyFilter: 'proxy_active',
            claudeFilter: 'available',
            sortBy: 'claude_desc',
        }),
        3
    );
});

console.log(`accountFilters tests: ${passed} passed, ${failed} failed`);
if (failed > 0) {
    throw new Error(`${failed} accountFilters tests failed`);
}
