/**
 * Unit tests for AI Studio account parsing, tier stratification, and filtering utilities.
 * Run: npx tsx src/utils/__tests__/aistudioFilters.test.ts
 */
import type { AiStudioAccount } from '../../types/aistudio';
import {
  buildAiStudioModelGroupSummaries,
  computeAiStudioPoolStats,
  computeAiStudioTierCounts,
  filterAndSortAiStudioAccounts,
  parseAiStudioBatchInput,
} from '../aistudioFilters';

let passed = 0;
let failed = 0;

function assertEqual<T>(actual: T, expected: T, msg?: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${msg ? msg + ': ' : ''}expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

async function test(description: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`  PASS: ${description}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL: ${description} — ${(err as Error).message}`);
  }
}

function mkAcc(overrides: Partial<AiStudioAccount>): AiStudioAccount {
  return {
    id: 'ais_1',
    api_key: 'AQ.Ab8RN_test_key',
    key_preview: 'AQ.Ab8RN..._key',
    enabled: true,
    tier: 'free_flash',
    capabilities: ['flash'],
    catalog_models: [],
    available_models: ['gemini-3.6-flash'],
    rate_limited_models: [],
    forbidden_models: [],
    temporary_unavailable_models: [],
    probe_results: {},
    created_at: 100,
    ...overrides,
  };
}

async function runTests() {
  console.log('--- Starting AI Studio Filter Tests ---');

  await test('1. Parses vertex2openai web_state.json express_keys payload', () => {
    const payload = JSON.stringify({
      express_keys: [
        {
          key: 'AQ.Ab8RN_key_1',
          email: 'trd815137@gmail.com',
          project_id: '497970154521',
          key_type: 'aistudio',
          note: '[AIS-免费层救回]',
          enabled: true,
        },
        {
          key: 'AIzaSy_key_2',
          email: 'banjaravinod826@gmail.com',
          project_id: '245858574383',
          note: '[AIS-重测成功激活]',
          enabled: false,
        },
      ],
    });
    const parsed = parseAiStudioBatchInput(payload);
    assertEqual(parsed.length, 2);
    assertEqual(parsed[0].api_key, 'AQ.Ab8RN_key_1');
    assertEqual(parsed[0].email, 'trd815137@gmail.com');
    assertEqual(parsed[0].project_id, '497970154521');
    assertEqual(parsed[1].enabled, false);
  });

  await test('2. Parses line-delimited keys and pipe-separated email/project/note', () => {
    const raw = [
      '# comment line',
      'AIzaSyDirectKeyOnly123',
      'trd815137@gmail.com|AQ.Ab8RN_pipe_key|497970154521|稳定在服',
    ].join('\n');
    const parsed = parseAiStudioBatchInput(raw);
    assertEqual(parsed.length, 2);
    assertEqual(parsed[0].api_key, 'AIzaSyDirectKeyOnly123');
    assertEqual(parsed[1].api_key, 'AQ.Ab8RN_pipe_key');
    assertEqual(parsed[1].email, 'trd815137@gmail.com');
    assertEqual(parsed[1].project_id, '497970154521');
    assertEqual(parsed[1].note, '稳定在服');
  });

  await test('3. Computes tier counts and filters/sorts stratified accounts cleanly', () => {
    const accounts = [
      mkAcc({
        id: 'flash1',
        email: 'flash@example.com',
        tier: 'free_flash',
        capabilities: ['flash'],
        available_models: ['gemini-3.6-flash'],
      }),
      mkAcc({
        id: 'pro1',
        email: 'trd815137@gmail.com',
        tier: 'paid_pro',
        capabilities: ['pro', 'image', 'flash'],
        available_models: ['gemini-3.1-pro-preview', 'gemini-3-pro-image', 'gemini-3.6-flash'],
      }),
      mkAcc({
        id: 'g4_1',
        email: 'banjaravinod826@gmail.com',
        tier: 'free_g4',
        capabilities: ['gemini4', 'flash'],
        available_models: ['gemini-4-hydrogen', 'gemini-3.6-flash'],
      }),
      mkAcc({
        id: 'bad1',
        email: 'dead@example.com',
        tier: 'restricted',
        capabilities: [],
        available_models: [],
      }),
    ];

    const counts = computeAiStudioTierCounts(accounts);
    assertEqual(counts, {
      all: 4,
      paid_pro: 1,
      free_g4: 1,
      free_flash: 1,
      restricted: 1,
      unprobed: 0,
    });

    // Tier sort order: paid_pro -> free_g4 -> free_flash -> restricted
    const sorted = filterAndSortAiStudioAccounts(accounts, {
      searchQuery: '',
      tierFilter: 'all',
      capabilityFilter: 'all',
      enabledFilter: 'all',
      sortBy: 'tier',
    });
    assertEqual(
      sorted.map((a) => a.id),
      ['pro1', 'g4_1', 'flash1', 'bad1'],
    );

    // Search by available model name matches matching accounts
    const byModel = filterAndSortAiStudioAccounts(accounts, {
      searchQuery: 'gemini-4-hydrogen',
      tierFilter: 'all',
      capabilityFilter: 'all',
      enabledFilter: 'all',
      sortBy: 'tier',
    });
    assertEqual(
      byModel.map((a) => a.id),
      ['g4_1'],
    );

    // Capability filter for image
    const byCap = filterAndSortAiStudioAccounts(accounts, {
      searchQuery: '',
      tierFilter: 'all',
      capabilityFilter: 'image',
      enabledFilter: 'all',
      sortBy: 'tier',
    });
    assertEqual(
      byCap.map((a) => a.id),
      ['pro1'],
    );
  });

  await test('4. Builds Antigravity-style model group summaries and pool stats', () => {
    const proAcc = mkAcc({
      id: 'pro1',
      tier: 'paid_pro',
      capabilities: ['pro', 'image', 'flash', 'gemma', 'embedding'],
      available_models: ['gemini-3.1-pro-preview', 'gemini-3-pro-image', 'gemini-3.6-flash', 'gemini-embedding-2'],
      probe_results: {
        'gemini-3.1-pro-preview': { model: 'gemini-3.1-pro-preview', status_code: 200, state: 'available' },
        'gemini-3-pro-image': { model: 'gemini-3-pro-image', status_code: 200, state: 'available' },
        'gemini-4-hydrogen': { model: 'gemini-4-hydrogen', status_code: 403, state: 'forbidden' },
        'gemini-3.6-flash': { model: 'gemini-3.6-flash', status_code: 200, state: 'available' },
        'gemini-embedding-2': { model: 'gemini-embedding-2', status_code: 200, state: 'available' },
      },
    });
    const groups = buildAiStudioModelGroupSummaries(proAcc);
    assertEqual(groups.length, 4);
    assertEqual(groups[0].key, 'pro_image');
    assertEqual(groups[0].percentage, 100);
    assertEqual(groups[0].statusTag, '2/2');
    assertEqual(groups[1].key, 'gemini4');
    assertEqual(groups[1].statusTag, '403');
    assertEqual(groups[1].tone, 'rose');

    const pool = computeAiStudioPoolStats([
      proAcc,
      mkAcc({ id: 'rest1', tier: 'restricted', enabled: true, capabilities: [], available_models: [] }),
    ]);
    assertEqual(pool.total, 2);
    assertEqual(pool.paidPro, 1);
    assertEqual(pool.restricted, 1);
    assertEqual(pool.proCapableCount, 1);
    assertEqual(pool.imageCapableCount, 1);
    assertEqual(pool.uniqueAvailableModels.length, 4);

    const restrictedGroups = buildAiStudioModelGroupSummaries(
      mkAcc({ id: 'rest2', tier: 'restricted', capabilities: [], available_models: [] }),
    );
    assertEqual(restrictedGroups[0].statusTag, '异常');
    assertEqual(restrictedGroups[0].tone, 'rose');
  });

  console.log(`\nAI Studio Filter Tests Summary: ${passed} passed, ${failed} failed.\n`);
  if (failed > 0) {
    throw new Error(`AI Studio filter tests failed: ${failed}`);
  }
}

runTests();
