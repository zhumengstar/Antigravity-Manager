use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::{Mutex as AsyncMutex, RwLock as AsyncRwLock};

const AISTUDIO_ACCOUNTS_FILE: &str = "aistudio_accounts.json";
const AISTUDIO_BASE_URL: &str = "https://generativelanguage.googleapis.com/v1beta/models";
const AISTUDIO_HTTP_TIMEOUT_SECS: u64 = 120;
const AISTUDIO_CATALOG_TIMEOUT_SECS: u64 = 30;
const AISTUDIO_MODEL_PROBE_TIMEOUT_SECS: u64 = 90;
const AISTUDIO_MODEL_PACING_MS: u64 = 800;
const AISTUDIO_ACCOUNT_PACING_MS: u64 = 2000;

/// Representative AI Studio models probed to determine real callability and tier stratification.
/// Order places flagship/pro/image/gemini-4 probes first, followed by Flash, Gemma, and Embedding.
pub const PROBE_CORE_MODELS: &[(&str, bool)] = &[
    // (model_id, is_embedding)
    ("gemini-3.1-pro-preview", false),
    ("gemini-3-pro-image", false),
    ("gemini-3.1-flash-image", false),
    ("gemini-2.5-flash-image", false),
    ("gemini-4-hydrogen", false),
    ("gemini-4-argon", false),
    ("gemini-4-carbon", false),
    ("gemini-4-neon", false),
    ("gemini-3.8-flash", false),
    ("gemini-3.7-flash", false),
    ("gemini-3.6-flash", false),
    ("gemini-3.5-flash", false),
    ("gemini-3.5-flash-lite", false),
    ("gemini-3-flash-preview", false),
    ("gemini-3.1-flash-lite", false),
    ("gemma-4-31b-it", false),
    ("gemma-4-26b-a4b-it", false),
    ("gemini-3.5-transcribe", false),
    ("gemini-robotics-er-2-preview", false),
    ("gemini-embedding-2", true),
    ("gemini-embedding-001", true),
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum AiStudioProbeState {
    Available,
    RateLimited,
    Forbidden,
    Transient,
    Unsupported,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiStudioModelProbe {
    pub model: String,
    pub status_code: u16,
    pub state: AiStudioProbeState,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiStudioAccount {
    pub id: String,
    pub api_key: String,
    pub key_preview: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub project_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    #[serde(default = "default_true")]
    pub enabled: bool,
    /// Tier stratification: "paid_pro" | "free_g4" | "free_flash" | "restricted" | "unprobed"
    #[serde(default = "default_unprobed")]
    pub tier: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tier_reason: Option<String>,
    #[serde(default)]
    pub capabilities: Vec<String>,
    #[serde(default)]
    pub catalog_models: Vec<String>,
    #[serde(default)]
    pub available_models: Vec<String>,
    #[serde(default)]
    pub rate_limited_models: Vec<String>,
    #[serde(default)]
    pub forbidden_models: Vec<String>,
    #[serde(default)]
    pub temporary_unavailable_models: Vec<String>,
    #[serde(default)]
    pub probe_results: HashMap<String, AiStudioModelProbe>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_probed_at: Option<i64>,
    pub created_at: i64,
}

fn default_true() -> bool {
    true
}

fn default_unprobed() -> String {
    "unprobed".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct AiStudioStore {
    #[serde(default)]
    pub accounts: Vec<AiStudioAccount>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AiStudioImportEntry {
    #[serde(alias = "key", alias = "apiKey", alias = "token")]
    pub api_key: String,
    #[serde(default)]
    pub email: Option<String>,
    #[serde(default, alias = "projectId")]
    pub project_id: Option<String>,
    #[serde(default)]
    pub note: Option<String>,
    #[serde(default)]
    pub enabled: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
pub struct AiStudioImportResult {
    pub added: usize,
    pub updated: usize,
    pub skipped: usize,
    pub accounts: Vec<AiStudioAccount>,
}

pub fn mask_api_key(key: &str) -> String {
    let trimmed = key.trim();
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 12 {
        return "****".to_string();
    }
    let head: String = chars.iter().take(8).collect();
    let tail: String = chars[chars.len() - 4..].iter().collect();
    format!("{}...{}", head, tail)
}

pub fn redact_api_key(text: &str, api_key: &str) -> String {
    let trimmed = api_key.trim();
    if trimmed.is_empty() {
        return text.to_string();
    }
    text.replace(trimmed, &mask_api_key(trimmed))
}

fn aistudio_store_path() -> Result<PathBuf, String> {
    Ok(crate::modules::account::get_data_dir()?.join(AISTUDIO_ACCOUNTS_FILE))
}

static AISTUDIO_IO_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub fn load_aistudio_accounts() -> Result<Vec<AiStudioAccount>, String> {
    let _guard = AISTUDIO_IO_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    load_aistudio_accounts_unlocked()
}

fn load_aistudio_accounts_unlocked() -> Result<Vec<AiStudioAccount>, String> {
    let path = aistudio_store_path()?;
    if !path.exists() {
        return Ok(Vec::new());
    }
    let content = std::fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read aistudio accounts file: {}", e))?;
    if content.trim().is_empty() {
        return Ok(Vec::new());
    }
    let store: AiStudioStore = serde_json::from_str(&content)
        .map_err(|e| format!("Failed to parse aistudio accounts file: {}", e))?;
    Ok(store.accounts)
}

fn save_aistudio_accounts_unlocked(accounts: &[AiStudioAccount]) -> Result<(), String> {
    let path = aistudio_store_path()?;
    let store = AiStudioStore {
        accounts: accounts.to_vec(),
    };
    let json = serde_json::to_string_pretty(&store)
        .map_err(|e| format!("Failed to serialize aistudio accounts: {}", e))?;
    crate::utils::fs::write_atomic(&path, json.as_bytes())
}

pub fn upsert_aistudio_accounts(
    entries: Vec<AiStudioImportEntry>,
) -> Result<(AiStudioImportResult, Vec<String>), String> {
    let _guard = AISTUDIO_IO_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut accounts = load_aistudio_accounts_unlocked()?;
    let now = chrono::Utc::now().timestamp();
    let mut added = 0usize;
    let mut updated = 0usize;
    let mut skipped = 0usize;
    let mut touched_ids = Vec::new();
    let mut seen_keys = HashSet::new();

    for entry in entries {
        let key = entry.api_key.trim().to_string();
        if key.is_empty() || !seen_keys.insert(key.clone()) {
            skipped += 1;
            continue;
        }
        let email = entry
            .email
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        let project_id = entry
            .project_id
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        let note = entry
            .note
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());

        if let Some(existing) = accounts.iter_mut().find(|a| a.api_key == key) {
            if email.is_some() {
                existing.email = email;
            }
            if project_id.is_some() {
                existing.project_id = project_id;
            }
            if note.is_some() {
                existing.note = note;
            }
            if let Some(enabled) = entry.enabled {
                existing.enabled = enabled;
            }
            existing.key_preview = mask_api_key(&key);
            updated += 1;
            touched_ids.push(existing.id.clone());
        } else {
            let id = format!("ais_{}", uuid::Uuid::new_v4().simple());
            accounts.push(AiStudioAccount {
                id: id.clone(),
                api_key: key.clone(),
                key_preview: mask_api_key(&key),
                email,
                project_id,
                note,
                enabled: entry.enabled.unwrap_or(true),
                tier: "unprobed".to_string(),
                tier_reason: None,
                capabilities: Vec::new(),
                catalog_models: Vec::new(),
                available_models: Vec::new(),
                rate_limited_models: Vec::new(),
                forbidden_models: Vec::new(),
                temporary_unavailable_models: Vec::new(),
                probe_results: HashMap::new(),
                last_error: None,
                last_probed_at: None,
                created_at: now,
            });
            added += 1;
            touched_ids.push(id);
        }
    }

    save_aistudio_accounts_unlocked(&accounts)?;
    let touched_accounts = accounts
        .iter()
        .filter(|a| touched_ids.contains(&a.id))
        .cloned()
        .collect();
    Ok((
        AiStudioImportResult {
            added,
            updated,
            skipped,
            accounts: touched_accounts,
        },
        touched_ids,
    ))
}

pub fn toggle_aistudio_account(
    account_id: &str,
    enabled: Option<bool>,
) -> Result<AiStudioAccount, String> {
    let _guard = AISTUDIO_IO_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut accounts = load_aistudio_accounts_unlocked()?;
    let target = accounts
        .iter_mut()
        .find(|a| a.id == account_id)
        .ok_or_else(|| format!("AI Studio account not found: {}", account_id))?;
    target.enabled = enabled.unwrap_or(!target.enabled);
    let cloned = target.clone();
    save_aistudio_accounts_unlocked(&accounts)?;
    Ok(cloned)
}

pub fn delete_aistudio_accounts(account_ids: &[String]) -> Result<usize, String> {
    let _guard = AISTUDIO_IO_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let id_set: HashSet<&str> = account_ids.iter().map(|s| s.as_str()).collect();
    let mut accounts = load_aistudio_accounts_unlocked()?;
    let before = accounts.len();
    accounts.retain(|a| !id_set.contains(a.id.as_str()));
    let deleted = before.saturating_sub(accounts.len());
    save_aistudio_accounts_unlocked(&accounts)?;
    Ok(deleted)
}

/// Pure tier & capability classifier derived from verified AI Studio probe outcomes.
pub fn classify_aistudio_probes(
    probes: &[AiStudioModelProbe],
    catalog_ok: bool,
) -> (
    String,
    String,
    Vec<String>,
    Vec<String>,
    Vec<String>,
    Vec<String>,
    Vec<String>,
) {
    let mut available = Vec::new();
    let mut rate_limited = Vec::new();
    let mut forbidden = Vec::new();
    let mut transient = Vec::new();

    for p in probes {
        match p.state {
            AiStudioProbeState::Available => available.push(p.model.clone()),
            AiStudioProbeState::RateLimited => rate_limited.push(p.model.clone()),
            AiStudioProbeState::Forbidden => forbidden.push(p.model.clone()),
            AiStudioProbeState::Transient => transient.push(p.model.clone()),
            AiStudioProbeState::Unsupported => {}
        }
    }

    let has_pro = available
        .iter()
        .any(|m| m.contains("-pro") && !m.contains("image"));
    let has_image = available.iter().any(|m| m.contains("-image"));
    let has_g4 = available.iter().any(|m| m.starts_with("gemini-4"));
    let has_flash = available
        .iter()
        .any(|m| m.contains("-flash") && !m.contains("image") && !m.contains("tts"));
    let has_gemma = available.iter().any(|m| m.starts_with("gemma"));
    let has_embedding = available.iter().any(|m| m.contains("embedding"));

    let mut capabilities = Vec::new();
    if has_pro {
        capabilities.push("pro".to_string());
    }
    if has_image {
        capabilities.push("image".to_string());
    }
    if has_g4 {
        capabilities.push("gemini4".to_string());
    }
    if has_flash {
        capabilities.push("flash".to_string());
    }
    if has_gemma {
        capabilities.push("gemma".to_string());
    }
    if has_embedding {
        capabilities.push("embedding".to_string());
    }

    let (tier, reason) = if !catalog_ok && available.is_empty() {
        (
            "restricted".to_string(),
            "Key 无效或无法访问 AI Studio 模型目录".to_string(),
        )
    } else if available.is_empty() {
        (
            "restricted".to_string(),
            "核心模型探针全部受限/不可用".to_string(),
        )
    } else if has_pro || has_image {
        let mut parts = Vec::new();
        if has_pro {
            parts.push("Pro");
        }
        if has_image {
            parts.push("生图 Image");
        }
        (
            "paid_pro".to_string(),
            format!(
                "付费/高配额层：支持 {} 与 Flash/向量模型",
                parts.join(" + ")
            ),
        )
    } else if has_g4 {
        (
            "free_g4".to_string(),
            "免费增强层：支持 Gemini 4 系列及 Flash/Gemma".to_string(),
        )
    } else {
        (
            "free_flash".to_string(),
            "免费基础层：支持 Flash / Lite / Gemma / 向量模型".to_string(),
        )
    };

    (
        tier,
        reason,
        capabilities,
        available,
        rate_limited,
        forbidden,
        transient,
    )
}

fn extract_google_error_message(body: &str) -> Option<String> {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| {
            v.get("error")
                .and_then(|e| e.get("message"))
                .and_then(|m| m.as_str())
                .map(|s| s.trim().chars().take(240).collect::<String>())
        })
        .or_else(|| {
            let trimmed = body.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(trimmed.chars().take(240).collect())
            }
        })
}

pub fn diagnose_aistudio_catalog_error(status: u16, detail: &str) -> String {
    let lower = detail.to_lowercase();
    if lower.contains("bound service account is deleted or disabled")
        || lower.contains("account_state_invalid")
    {
        return "HTTP 401：Key 绑定的服务账号 (Service Account) 已被 Google 停用或删除，需重新启用或换绑新 Key".to_string();
    }
    if lower.contains("api key not valid") || lower.contains("api_key_invalid") {
        return format!("HTTP {}：API Key 无效或已被吊销", status);
    }
    if lower.contains("billing") || lower.contains("permission_denied") || status == 403 {
        return format!(
            "HTTP {}：账号/关联 GCP 项目受限或无权访问 AI Studio API",
            status
        );
    }
    if status == 401 {
        return "HTTP 401：身份鉴权失败，Key 已失效或服务账号不可用".to_string();
    }
    format!("目录请求失败 (HTTP {}): {}", status, detail)
}

fn classify_http_probe(model: &str, status: u16, body: &str) -> AiStudioModelProbe {
    let parsed_msg = extract_google_error_message(body);

    let state = match status {
        200 => AiStudioProbeState::Available,
        429 => AiStudioProbeState::RateLimited,
        401 | 403 => AiStudioProbeState::Forbidden,
        408 | 500 | 502 | 503 | 504 => AiStudioProbeState::Transient,
        _ => AiStudioProbeState::Unsupported,
    };

    AiStudioModelProbe {
        model: model.to_string(),
        status_code: status,
        state,
        message: if status == 200 { None } else { parsed_msg },
    }
}

async fn probe_single_model(
    client: &rquest::Client,
    api_key: &str,
    model: &str,
    is_embedding: bool,
) -> AiStudioModelProbe {
    let endpoint = if is_embedding {
        "embedContent"
    } else {
        "generateContent"
    };
    let url = format!("{}/{}:{}", AISTUDIO_BASE_URL, model, endpoint);
    let body = if is_embedding {
        serde_json::json!({
            "content": { "parts": [{ "text": "hi" }] }
        })
    } else {
        serde_json::json!({
            "contents": [{ "role": "user", "parts": [{ "text": "1" }] }],
            "generationConfig": { "maxOutputTokens": 4 }
        })
    };

    let fut = client
        .post(&url)
        .header("Content-Type", "application/json")
        .header("x-goog-api-key", api_key)
        .json(&body)
        .send();

    match tokio::time::timeout(
        std::time::Duration::from_secs(AISTUDIO_MODEL_PROBE_TIMEOUT_SECS),
        fut,
    )
    .await
    {
        Ok(Ok(resp)) => {
            let status = resp.status().as_u16();
            let text = resp.text().await.unwrap_or_default();
            let mut probe = classify_http_probe(model, status, &text);
            probe.message = probe.message.map(|m| redact_api_key(&m, api_key));
            probe
        }
        Ok(Err(e)) => AiStudioModelProbe {
            model: model.to_string(),
            status_code: 0,
            state: AiStudioProbeState::Transient,
            message: Some(redact_api_key(&format!("Request error: {}", e), api_key)),
        },
        Err(_) => AiStudioModelProbe {
            model: model.to_string(),
            status_code: 408,
            state: AiStudioProbeState::Transient,
            message: Some(format!(
                "Timeout after {}s (single attempt, not retried)",
                AISTUDIO_MODEL_PROBE_TIMEOUT_SECS
            )),
        },
    }
}

async fn resolve_aistudio_http_client(account_id: &str) -> Result<rquest::Client, String> {
    if let Some(pool) = crate::proxy::proxy_pool::get_global_proxy_pool() {
        return pool
            .try_get_effective_standard_client(Some(account_id), AISTUDIO_HTTP_TIMEOUT_SECS)
            .await;
    }

    if let Ok(app_cfg) = crate::modules::config::load_app_config() {
        let pool_cfg = &app_cfg.proxy.proxy_pool;
        let strict = crate::proxy::config::effective_proxy_pool_strict_mode(pool_cfg);

        if pool_cfg.enabled {
            let bound_entry = pool_cfg
                .account_bindings
                .get(account_id)
                .and_then(|pid| pool_cfg.proxies.iter().find(|p| p.id == *pid && p.enabled));
            let fallback_entry = pool_cfg.proxies.iter().find(|p| p.enabled && p.is_healthy);
            if let Some(entry) = bound_entry.or(fallback_entry) {
                if let Ok(proxy_cfg) =
                    crate::proxy::proxy_pool::build_proxy_config_from_entry(entry)
                {
                    return rquest::Client::builder()
                        .connect_timeout(std::time::Duration::from_secs(15))
                        .pool_idle_timeout(std::time::Duration::from_secs(90))
                        .timeout(std::time::Duration::from_secs(AISTUDIO_HTTP_TIMEOUT_SECS))
                        .proxy(proxy_cfg.proxy)
                        .build()
                        .map_err(|e| {
                            format!(
                                "Failed to build AI Studio proxy client '{}': {}",
                                entry.id, e
                            )
                        });
                }
            }
        }

        let up = &app_cfg.proxy.upstream_proxy;
        if up.enabled && !up.url.trim().is_empty() {
            let redacted = crate::proxy::proxy_pool::ProxyPoolManager::redact_proxy_url(&up.url);
            let proxy = rquest::Proxy::all(&up.url)
                .map_err(|e| format!("Invalid global upstream proxy '{}': {}", redacted, e))?;
            return rquest::Client::builder()
                .connect_timeout(std::time::Duration::from_secs(15))
                .pool_idle_timeout(std::time::Duration::from_secs(90))
                .timeout(std::time::Duration::from_secs(AISTUDIO_HTTP_TIMEOUT_SECS))
                .proxy(proxy)
                .build()
                .map_err(|e| {
                    format!(
                        "Failed to build AI Studio upstream proxy client '{}': {}",
                        redacted, e
                    )
                });
        }

        if strict {
            return Err(format!(
                "[Strict Proxy] 严格代理模式已开启，AI Studio 凭证 {} 未解析到可用全局代理或节点，已禁止直连防风控",
                account_id
            ));
        }
    }

    rquest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(15))
        .pool_idle_timeout(std::time::Duration::from_secs(90))
        .timeout(std::time::Duration::from_secs(AISTUDIO_HTTP_TIMEOUT_SECS))
        .build()
        .map_err(|e| format!("Failed to build fallback AI Studio HTTP client: {}", e))
}

#[derive(Debug, Clone, Serialize, Default)]
pub struct AiStudioProbeJobStatus {
    pub running: bool,
    pub total: usize,
    pub completed: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_account_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_account_label: Option<String>,
    pub target_account_ids: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub finished_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
}

static AISTUDIO_PROBE_MUTEX: Lazy<AsyncMutex<()>> = Lazy::new(|| AsyncMutex::new(()));
static AISTUDIO_PROBE_STATUS: Lazy<Arc<AsyncRwLock<AiStudioProbeJobStatus>>> =
    Lazy::new(|| Arc::new(AsyncRwLock::new(AiStudioProbeJobStatus::default())));

pub async fn get_aistudio_probe_status() -> AiStudioProbeJobStatus {
    AISTUDIO_PROBE_STATUS.read().await.clone()
}

/// Starts a detached background probe job (`tokio::spawn`) that probes target accounts
/// serially (1 account at a time, 1 model at a time, single attempt per model) so browser
/// reloads/closures never interrupt probing and burst rate-limit/risk triggers are avoided.
pub async fn start_background_probe_job(
    account_ids: Option<Vec<String>>,
) -> Result<AiStudioProbeJobStatus, String> {
    {
        let current = AISTUDIO_PROBE_STATUS.read().await;
        if current.running {
            return Ok(current.clone());
        }
    }

    let all_accounts = load_aistudio_accounts()?;
    let target_accounts: Vec<AiStudioAccount> = match account_ids {
        Some(ids) if !ids.is_empty() => {
            let wanted: HashSet<String> = ids.into_iter().collect();
            all_accounts
                .into_iter()
                .filter(|a| wanted.contains(&a.id))
                .collect()
        }
        _ => all_accounts,
    };

    let target_ids: Vec<String> = target_accounts.iter().map(|a| a.id.clone()).collect();
    if target_ids.is_empty() {
        return Ok(AiStudioProbeJobStatus::default());
    }

    let now = chrono::Utc::now().timestamp();
    let initial = AiStudioProbeJobStatus {
        running: true,
        total: target_accounts.len(),
        completed: 0,
        current_account_id: target_accounts.first().map(|a| a.id.clone()),
        current_account_label: target_accounts
            .first()
            .map(|a| a.email.clone().unwrap_or_else(|| a.key_preview.clone())),
        target_account_ids: target_ids,
        started_at: Some(now),
        finished_at: None,
        last_error: None,
    };

    {
        let mut guard = AISTUDIO_PROBE_STATUS.write().await;
        if guard.running {
            return Ok(guard.clone());
        }
        *guard = initial.clone();
    }

    let status_holder = AISTUDIO_PROBE_STATUS.clone();
    tokio::spawn(async move {
        let mut last_err: Option<String> = None;
        let total = target_accounts.len();

        for (idx, acc) in target_accounts.into_iter().enumerate() {
            let label = acc.email.clone().unwrap_or_else(|| acc.key_preview.clone());
            {
                let mut guard = status_holder.write().await;
                guard.current_account_id = Some(acc.id.clone());
                guard.current_account_label = Some(label);
            }

            if idx > 0 {
                tokio::time::sleep(std::time::Duration::from_millis(AISTUDIO_ACCOUNT_PACING_MS))
                    .await;
            }

            if let Err(e) = probe_aistudio_account(&acc.id).await {
                tracing::warn!("[AIStudio] Background probe failed for {}: {}", acc.id, e);
                last_err = Some(e);
            }

            let mut guard = status_holder.write().await;
            guard.completed = (idx + 1).min(total);
        }

        let mut guard = status_holder.write().await;
        guard.running = false;
        guard.current_account_id = None;
        guard.current_account_label = None;
        guard.finished_at = Some(chrono::Utc::now().timestamp());
        guard.last_error = last_err;
    });

    Ok(initial)
}

pub async fn probe_aistudio_account(account_id: &str) -> Result<AiStudioAccount, String> {
    // Serialize probing strictly (1 account at a time) to avoid burst risk triggers.
    let _probe_lock = AISTUDIO_PROBE_MUTEX.lock().await;

    let account = {
        let accounts = load_aistudio_accounts()?;
        accounts
            .into_iter()
            .find(|a| a.id == account_id)
            .ok_or_else(|| format!("AI Studio account not found: {}", account_id))?
    };

    let client = resolve_aistudio_http_client(&account.id).await?;
    let list_url = format!("{}?pageSize=200", AISTUDIO_BASE_URL);

    let mut catalog_models = Vec::new();
    let mut catalog_ok = false;
    let mut last_error: Option<String> = None;
    let mut catalog_diagnosis: Option<String> = None;

    match tokio::time::timeout(
        std::time::Duration::from_secs(AISTUDIO_CATALOG_TIMEOUT_SECS),
        client
            .get(&list_url)
            .header("x-goog-api-key", &account.api_key)
            .send(),
    )
    .await
    {
        Ok(Ok(resp)) => {
            let status = resp.status().as_u16();
            let body = resp.text().await.unwrap_or_default();
            if status == 200 {
                catalog_ok = true;
                if let Ok(json) = serde_json::from_str::<serde_json::Value>(&body) {
                    if let Some(arr) = json.get("models").and_then(|v| v.as_array()) {
                        for item in arr {
                            if let Some(name) = item.get("name").and_then(|n| n.as_str()) {
                                catalog_models.push(name.trim_start_matches("models/").to_string());
                            }
                        }
                    }
                }
            } else {
                let extracted = extract_google_error_message(&body)
                    .unwrap_or_else(|| format!("HTTP {}", status));
                let redacted_msg = redact_api_key(&extracted, &account.api_key);
                catalog_diagnosis = Some(diagnose_aistudio_catalog_error(status, &redacted_msg));
                last_error = Some(format!("Catalog HTTP {}: {}", status, redacted_msg));
            }
        }
        Ok(Err(e)) => {
            let msg = redact_api_key(&format!("Catalog request error: {}", e), &account.api_key);
            catalog_diagnosis = Some(msg.clone());
            last_error = Some(msg);
        }
        Err(_) => {
            let msg = format!(
                "Catalog request timed out after {}s",
                AISTUDIO_CATALOG_TIMEOUT_SECS
            );
            catalog_diagnosis = Some(msg.clone());
            last_error = Some(msg);
        }
    }

    let mut probes = Vec::new();
    if catalog_ok {
        let catalog_set: HashSet<&str> = catalog_models.iter().map(|s| s.as_str()).collect();
        let mut seen_models = HashSet::new();
        let target_models: Vec<(&str, bool)> = PROBE_CORE_MODELS
            .iter()
            .copied()
            .filter(|(m, _)| {
                (catalog_set.is_empty() || catalog_set.contains(m)) && seen_models.insert(*m)
            })
            .collect();

        // Low-concurrency sequential probing: 1 model at a time, 1 attempt per model,
        // calm pacing interval between requests to avoid anti-abuse/risk-control spikes.
        for (idx, (model, is_emb)) in target_models.into_iter().enumerate() {
            if idx > 0 {
                tokio::time::sleep(std::time::Duration::from_millis(AISTUDIO_MODEL_PACING_MS))
                    .await;
            }
            let probe = probe_single_model(&client, &account.api_key, model, is_emb).await;
            probes.push(probe);
        }
    }

    let (
        tier,
        tier_reason,
        capabilities,
        available_models,
        rate_limited_models,
        forbidden_models,
        temporary_unavailable_models,
    ) = classify_aistudio_probes(&probes, catalog_ok);

    let probe_results: HashMap<String, AiStudioModelProbe> =
        probes.into_iter().map(|p| (p.model.clone(), p)).collect();
    let now = chrono::Utc::now().timestamp();

    let _guard = AISTUDIO_IO_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut accounts = load_aistudio_accounts_unlocked()?;
    let updated = accounts
        .iter_mut()
        .find(|a| a.id == account_id)
        .ok_or_else(|| format!("AI Studio account disappeared: {}", account_id))?;

    updated.tier = tier;
    updated.tier_reason = if !catalog_ok {
        catalog_diagnosis.or(Some(tier_reason))
    } else {
        Some(tier_reason)
    };
    updated.capabilities = capabilities;
    updated.catalog_models = catalog_models;
    updated.available_models = available_models;
    updated.rate_limited_models = rate_limited_models;
    updated.forbidden_models = forbidden_models;
    updated.temporary_unavailable_models = temporary_unavailable_models;
    updated.probe_results = probe_results;
    updated.last_error = last_error;
    updated.last_probed_at = Some(now);

    let cloned = updated.clone();
    save_aistudio_accounts_unlocked(&accounts)?;
    Ok(cloned)
}

pub async fn test_model_as_warmup_response(
    account_id: &str,
    model: &str,
) -> Result<crate::proxy::handlers::warmup::WarmupResponse, String> {
    let account = load_aistudio_accounts()?
        .into_iter()
        .find(|a| a.id == account_id)
        .ok_or_else(|| format!("AI Studio account not found: {}", account_id))?;

    let client = resolve_aistudio_http_client(&account.id).await?;
    let is_embedding = model.to_lowercase().contains("embedding");
    let started = std::time::Instant::now();
    let probe = probe_single_model(&client, &account.api_key, model, is_embedding).await;
    let elapsed_ms = started.elapsed().as_millis() as u64;
    let success = probe.state == AiStudioProbeState::Available;

    let display_account = account
        .email
        .clone()
        .filter(|e| !e.trim().is_empty())
        .unwrap_or_else(|| account.key_preview.clone());

    let msg = if success {
        format!("AI Studio 可用 (HTTP {})", probe.status_code)
    } else if let Some(ref detail) = probe.message {
        format!("AI Studio HTTP {}: {}", probe.status_code, detail)
    } else {
        format!("AI Studio HTTP {}", probe.status_code)
    };

    Ok(crate::proxy::handlers::warmup::WarmupResponse {
        success,
        message: msg,
        log_id: None,
        duration_ms: Some(elapsed_ms),
        status: if probe.status_code > 0 {
            Some(probe.status_code)
        } else {
            None
        },
        account_email: Some(display_account),
        account_id: Some(account.id),
        is_retired: None,
        error: if success { None } else { probe.message },
        is_server_error: Some(probe.status_code >= 500 || probe.status_code == 0),
        error_type: None,
    })
}

pub async fn probe_all_aistudio_accounts() -> Result<Vec<AiStudioAccount>, String> {
    let ids: Vec<String> = load_aistudio_accounts()?
        .into_iter()
        .map(|a| a.id)
        .collect();

    for (idx, id) in ids.into_iter().enumerate() {
        if idx > 0 {
            tokio::time::sleep(std::time::Duration::from_millis(AISTUDIO_ACCOUNT_PACING_MS)).await;
        }
        if let Err(e) = probe_aistudio_account(&id).await {
            tracing::warn!("[AIStudio] Probe account failed: {}", e);
        }
    }

    load_aistudio_accounts()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk_probe(model: &str, status_code: u16, state: AiStudioProbeState) -> AiStudioModelProbe {
        AiStudioModelProbe {
            model: model.to_string(),
            status_code,
            state,
            message: None,
        }
    }

    #[test]
    fn test_classify_aistudio_tiers_distinguishes_paid_pro_free_g4_free_flash_and_restricted() {
        // 1. trd815137-style paid/pro+image profile (even with gemini-4 403)
        let paid_probes = vec![
            mk_probe("gemini-3.1-pro-preview", 200, AiStudioProbeState::Available),
            mk_probe("gemini-3-pro-image", 200, AiStudioProbeState::Available),
            mk_probe("gemini-4-hydrogen", 403, AiStudioProbeState::Forbidden),
            mk_probe("gemini-3.6-flash", 200, AiStudioProbeState::Available),
            mk_probe("gemini-embedding-2", 200, AiStudioProbeState::Available),
        ];
        let (tier, _, caps, avail, _, forbid, _) = classify_aistudio_probes(&paid_probes, true);
        assert_eq!(tier, "paid_pro");
        assert!(caps.contains(&"pro".to_string()));
        assert!(caps.contains(&"image".to_string()));
        assert!(!caps.contains(&"gemini4".to_string()));
        assert_eq!(avail.len(), 4);
        assert_eq!(forbid, vec!["gemini-4-hydrogen".to_string()]);

        // 2. banjaravinod826-style free+g4 profile
        let g4_probes = vec![
            mk_probe(
                "gemini-3.1-pro-preview",
                429,
                AiStudioProbeState::RateLimited,
            ),
            mk_probe("gemini-3-pro-image", 429, AiStudioProbeState::RateLimited),
            mk_probe("gemini-4-hydrogen", 200, AiStudioProbeState::Available),
            mk_probe("gemini-3.6-flash", 200, AiStudioProbeState::Available),
            mk_probe("gemma-4-31b-it", 200, AiStudioProbeState::Available),
        ];
        let (tier2, _, caps2, _, rl2, _, _) = classify_aistudio_probes(&g4_probes, true);
        assert_eq!(tier2, "free_g4");
        assert!(caps2.contains(&"gemini4".to_string()));
        assert!(caps2.contains(&"flash".to_string()));
        assert!(caps2.contains(&"gemma".to_string()));
        assert_eq!(rl2.len(), 2);

        // 3. Flash-only free profile
        let flash_probes = vec![
            mk_probe(
                "gemini-3.1-pro-preview",
                429,
                AiStudioProbeState::RateLimited,
            ),
            mk_probe("gemini-4-hydrogen", 429, AiStudioProbeState::RateLimited),
            mk_probe("gemini-3.5-flash", 200, AiStudioProbeState::Available),
        ];
        let (tier3, _, _, _, _, _, _) = classify_aistudio_probes(&flash_probes, true);
        assert_eq!(tier3, "free_flash");

        // 4. Restricted / invalid profile
        let bad_probes = vec![mk_probe(
            "gemini-3.5-flash",
            403,
            AiStudioProbeState::Forbidden,
        )];
        let (tier4, _, _, _, _, _, _) = classify_aistudio_probes(&bad_probes, false);
        assert_eq!(tier4, "restricted");
    }

    #[test]
    fn test_mask_api_key() {
        assert_eq!(mask_api_key("AQ.Ab8RN6K-VYWmN8lSbslA"), "AQ.Ab8RN...bslA");
        assert_eq!(mask_api_key("short"), "****");
    }

    #[test]
    fn test_redact_api_key_removes_secret_from_error_text() {
        let key = "AQ.Ab8RN6K-VYWmN8lSbslA";
        let raw = format!(
            "Request error: error sending request for url (https://example.com?key={})",
            key
        );
        let cleaned = redact_api_key(&raw, key);
        assert!(!cleaned.contains(key));
        assert!(cleaned.contains("AQ.Ab8RN...bslA"));
    }
}
