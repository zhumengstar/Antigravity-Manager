import { request as invoke } from '../utils/request';
import type {
  AiStudioAccount,
  AiStudioImportEntry,
  AiStudioImportResult,
  AiStudioProbeJobStatus,
} from '../types/aistudio';

export async function listAiStudioAccounts(): Promise<AiStudioAccount[]> {
  return await invoke<AiStudioAccount[]>('list_aistudio_accounts');
}

export async function addAiStudioAccount(params: {
  api_key: string;
  email?: string;
  project_id?: string;
  note?: string;
  auto_probe?: boolean;
}): Promise<AiStudioAccount> {
  return await invoke<AiStudioAccount>('add_aistudio_account', params);
}

export async function importAiStudioAccounts(
  entries: AiStudioImportEntry[],
  auto_probe: boolean = true,
): Promise<AiStudioImportResult> {
  return await invoke<AiStudioImportResult>('import_aistudio_accounts', {
    entries,
    auto_probe,
  });
}

export async function probeAiStudioAccount(accountId: string): Promise<AiStudioAccount> {
  return await invoke<AiStudioAccount>('probe_aistudio_account', { accountId });
}

export async function probeAllAiStudioAccounts(): Promise<AiStudioAccount[]> {
  return await invoke<AiStudioAccount[]>('probe_all_aistudio_accounts');
}

export async function startAiStudioProbeJob(
  accountIds?: string[],
): Promise<AiStudioProbeJobStatus> {
  return await invoke<AiStudioProbeJobStatus>('start_aistudio_probe_job', {
    accountIds: accountIds && accountIds.length > 0 ? accountIds : undefined,
  });
}

export async function getAiStudioProbeStatus(): Promise<AiStudioProbeJobStatus> {
  return await invoke<AiStudioProbeJobStatus>('get_aistudio_probe_status');
}

export async function toggleAiStudioAccount(
  accountId: string,
  enabled?: boolean,
): Promise<AiStudioAccount> {
  return await invoke<AiStudioAccount>('toggle_aistudio_account', { accountId, enabled });
}

export async function deleteAiStudioAccount(accountId: string): Promise<{ deleted: number } | number> {
  return await invoke('delete_aistudio_account', { accountId });
}

export async function deleteAiStudioAccounts(accountIds: string[]): Promise<{ deleted: number } | number> {
  return await invoke('delete_aistudio_accounts', { accountIds });
}
