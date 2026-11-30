export type AiStudioTier = 'paid_pro' | 'free_g4' | 'free_flash' | 'restricted' | 'unprobed';

export type AiStudioProbeState =
  | 'available'
  | 'rate_limited'
  | 'forbidden'
  | 'transient'
  | 'unsupported';

export interface AiStudioModelProbe {
  model: string;
  status_code: number;
  state: AiStudioProbeState;
  message?: string | null;
}

export interface AiStudioAccount {
  id: string;
  api_key: string;
  key_preview: string;
  email?: string | null;
  project_id?: string | null;
  note?: string | null;
  enabled: boolean;
  tier: AiStudioTier;
  tier_reason?: string | null;
  capabilities: string[];
  catalog_models: string[];
  available_models: string[];
  rate_limited_models: string[];
  forbidden_models: string[];
  temporary_unavailable_models: string[];
  probe_results: Record<string, AiStudioModelProbe>;
  last_error?: string | null;
  last_probed_at?: number | null;
  created_at: number;
}

export interface AiStudioImportEntry {
  api_key: string;
  email?: string | null;
  project_id?: string | null;
  note?: string | null;
  enabled?: boolean;
}

export interface AiStudioImportResult {
  added: number;
  updated: number;
  skipped: number;
  accounts: AiStudioAccount[];
}

export interface AiStudioProbeJobStatus {
  running: boolean;
  total: number;
  completed: number;
  current_account_id?: string | null;
  current_account_label?: string | null;
  target_account_ids: string[];
  started_at?: number | null;
  finished_at?: number | null;
  last_error?: string | null;
}
