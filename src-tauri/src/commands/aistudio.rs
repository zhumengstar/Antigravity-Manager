use crate::modules::aistudio::{
    self, AiStudioAccount, AiStudioImportEntry, AiStudioImportResult, AiStudioProbeJobStatus,
};

#[tauri::command]
pub async fn list_aistudio_accounts() -> Result<Vec<AiStudioAccount>, String> {
    tokio::task::spawn_blocking(aistudio::load_aistudio_accounts)
        .await
        .unwrap_or_else(|_| Err("Task panicked".to_string()))
}

#[tauri::command]
pub async fn add_aistudio_account(
    api_key: String,
    email: Option<String>,
    project_id: Option<String>,
    note: Option<String>,
    auto_probe: Option<bool>,
) -> Result<AiStudioAccount, String> {
    let entry = AiStudioImportEntry {
        api_key,
        email,
        project_id,
        note,
        enabled: Some(true),
    };
    let (res, touched_ids) =
        tokio::task::spawn_blocking(move || aistudio::upsert_aistudio_accounts(vec![entry]))
            .await
            .unwrap_or_else(|_| Err("Task panicked".to_string()))?;

    let account = res
        .accounts
        .into_iter()
        .next()
        .ok_or_else(|| "API Key 不能为空".to_string())?;

    if auto_probe.unwrap_or(true) {
        if let Some(id) = touched_ids.into_iter().next() {
            let _ = aistudio::start_background_probe_job(Some(vec![id])).await;
        }
    }
    Ok(account)
}

#[tauri::command]
pub async fn import_aistudio_accounts(
    entries: Vec<AiStudioImportEntry>,
    auto_probe: Option<bool>,
) -> Result<AiStudioImportResult, String> {
    let (result, touched_ids) =
        tokio::task::spawn_blocking(move || aistudio::upsert_aistudio_accounts(entries))
            .await
            .unwrap_or_else(|_| Err("Task panicked".to_string()))?;

    if auto_probe.unwrap_or(false) && !touched_ids.is_empty() {
        let _ = aistudio::start_background_probe_job(Some(touched_ids)).await;
    }
    Ok(result)
}

#[tauri::command]
pub async fn probe_aistudio_account(account_id: String) -> Result<AiStudioAccount, String> {
    aistudio::probe_aistudio_account(&account_id).await
}

#[tauri::command]
pub async fn probe_all_aistudio_accounts() -> Result<Vec<AiStudioAccount>, String> {
    aistudio::probe_all_aistudio_accounts().await
}

#[tauri::command]
pub async fn start_aistudio_probe_job(
    account_ids: Option<Vec<String>>,
) -> Result<AiStudioProbeJobStatus, String> {
    aistudio::start_background_probe_job(account_ids).await
}

#[tauri::command]
pub async fn get_aistudio_probe_status() -> Result<AiStudioProbeJobStatus, String> {
    Ok(aistudio::get_aistudio_probe_status().await)
}

#[tauri::command]
pub async fn toggle_aistudio_account(
    account_id: String,
    enabled: Option<bool>,
) -> Result<AiStudioAccount, String> {
    tokio::task::spawn_blocking(move || aistudio::toggle_aistudio_account(&account_id, enabled))
        .await
        .unwrap_or_else(|_| Err("Task panicked".to_string()))
}

#[tauri::command]
pub async fn delete_aistudio_account(account_id: String) -> Result<usize, String> {
    tokio::task::spawn_blocking(move || aistudio::delete_aistudio_accounts(&[account_id]))
        .await
        .unwrap_or_else(|_| Err("Task panicked".to_string()))
}

#[tauri::command]
pub async fn delete_aistudio_accounts(account_ids: Vec<String>) -> Result<usize, String> {
    tokio::task::spawn_blocking(move || aistudio::delete_aistudio_accounts(&account_ids))
        .await
        .unwrap_or_else(|_| Err("Task panicked".to_string()))
}
