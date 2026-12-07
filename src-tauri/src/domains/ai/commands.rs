use crate::database::DatabaseManager;
use crate::domains::ai::catalog::{CatalogQuery, PlatformCatalog};
use crate::domains::ai::chat;
use crate::domains::ai::chat_title::{
    fallback_title_from_message, generate_smart_title, is_placeholder_title,
    should_apply_generated_title, smart_titles_enabled, PLACEHOLDER_CHAT,
};
use crate::domains::ai::conversation::{
    Conversation, ConversationMessage, ConversationWithMessages,
};
use crate::domains::ai::logging::{AILog, LogFilters};
use crate::domains::ai::message::ChatMessage;
use crate::domains::ai::model_ops::{ModelBuildJob, ModelProject, ModelRegistryEntry};
use crate::domains::ai::platform_admin::{self, PairResult, PlatformHealth, StartResult};
use crate::domains::ai::platform_config::PlatformConfig;
use crate::domains::ai::platform_system;
use crate::domains::ai::providers::{
    AIError, AgentPlatformProvider, ConfigurationStatus, GenerationOptions, GenerationResult,
    ProviderConfig, ProviderType,
};
use crate::domains::ai::services::{AIService, AISettingsService};
use reqwest::Client;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, EntityTrait, PaginatorTrait, QueryFilter, QueryOrder,
    QuerySelect, Set,
};
use std::collections::HashSet;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, OnceLock};
use tauri::State;

use crate::events::{EventSinkExt, Events};
// Use the centralized logger from utils
use crate::domains::ai::entities::ai_conversation::Column as ConversationColumn;
use crate::domains::ai::entities::ai_conversation_message::Column as ConversationMessageColumn;
use crate::domains::ai::entities::{
    AILogColumn, AILogEntity, ConversationActiveModel, ConversationEntity,
    ConversationMessageActiveModel, ConversationMessageEntity, TrainingDataEntity,
};

// Import logger macros
use crate::{log_debug, log_error, log_info};

/// Get configuration status for a provider
#[portal_rpc_macro::rpc]
pub async fn get_ai_provider_config_status(
    provider_type: ProviderType,
    ai_service: State<'_, Arc<AIService>>,
) -> Result<ConfigurationStatus, String> {
    ai_service
        .check_provider_configuration(Some(provider_type))
        .await
        .map_err(|e| e.to_string())
}

/// Get all configured AI providers
#[portal_rpc_macro::rpc]
pub async fn get_ai_providers(
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<Vec<ProviderConfig>, String> {
    settings_service.get_all_providers()
}

/// Get default AI provider
#[portal_rpc_macro::rpc]
pub async fn get_default_ai_provider(
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<Option<ProviderType>, String> {
    settings_service.get_default_provider()
}

/// Set default AI provider
#[portal_rpc_macro::rpc]
pub async fn set_default_ai_provider(
    provider_type: ProviderType,
    settings_service: State<'_, Arc<AISettingsService>>,
    ai_service: State<'_, Arc<AIService>>,
) -> Result<(), String> {
    settings_service
        .set_default_provider(provider_type.clone())
        .map_err(|e| e.to_string())?;

    ai_service
        .set_default_provider(provider_type)
        .await
        .map_err(|e| e.to_string())
}

/// Save provider configuration.
///
/// `local_only`: the config carries the gateway token, and the daemon has no auth,
/// so no HTTP client may write or read it. The settings UI reaches it by IPC.
#[portal_rpc_macro::rpc(local_only)]
pub async fn save_ai_provider_config(
    config: ProviderConfig,
    settings_service: State<'_, Arc<AISettingsService>>,
    ai_service: State<'_, Arc<AIService>>,
) -> Result<(), String> {
    settings_service
        .save_provider_config(config.clone())
        .map_err(|e| e.to_string())?;

    ai_service
        .update_provider_config(config)
        .await
        .map_err(|e| e.to_string())
}

/// Get provider configuration, including the API key. `local_only` for the same
/// reason as `save_ai_provider_config`.
#[portal_rpc_macro::rpc(local_only)]
pub async fn get_ai_provider_config(
    provider_type: ProviderType,
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<ProviderConfig, String> {
    settings_service.get_provider_config(provider_type)
}

/// Test provider connection
#[portal_rpc_macro::rpc]
pub async fn test_ai_provider(
    provider_type: ProviderType,
    ai_service: State<'_, Arc<AIService>>,
) -> Result<(), String> {
    ai_service
        .test_provider(provider_type)
        .await
        .map_err(|e| e.to_string())
}

/// Get available models for a provider (installed models)
#[portal_rpc_macro::rpc]
pub async fn get_ai_provider_models(
    provider_type: Option<ProviderType>,
    ai_service: State<'_, Arc<AIService>>,
) -> Result<Vec<String>, String> {
    ai_service
        .get_available_models(provider_type)
        .await
        .map_err(|e| e.to_string())
}

/// Fetch agent-platform provider/model catalog (`GET /v1/catalog`).
#[portal_rpc_macro::rpc]
pub async fn get_ai_platform_catalog(
    providers: Option<Vec<String>>,
    live: Option<bool>,
    probe_capabilities: Option<bool>,
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<PlatformCatalog, String> {
    let config = settings_service
        .get_provider_config(ProviderType::AgentPlatform)
        .map_err(|e| e.to_string())?;
    let platform = AgentPlatformProvider::new(config);
    let query = CatalogQuery {
        providers,
        live,
        probe_capabilities,
    };
    platform
        .fetch_catalog(query)
        .await
        .map_err(|e| e.to_string())
}

// ----- Model ops (proxied to agent-platformd `/api/v1/model-ops/*`) -----

/// Build the agent-platform provider from the saved config, for the model-ops
/// proxy commands below.
fn model_ops_platform(
    settings_service: &AISettingsService,
) -> Result<AgentPlatformProvider, String> {
    let config = settings_service
        .get_provider_config(ProviderType::AgentPlatform)
        .map_err(|e| e.to_string())?;
    Ok(AgentPlatformProvider::new(config))
}

/// Fine-tune projects, each with its registered adapter versions.
#[portal_rpc_macro::rpc]
pub async fn ai_model_projects(
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<Vec<ModelProject>, String> {
    model_ops_platform(&settings_service)?
        .model_projects()
        .await
        .map_err(|e| e.to_string())
}

/// Create a new fine-tune project.
#[portal_rpc_macro::rpc]
pub async fn ai_create_model_project(
    name: String,
    description: Option<String>,
    base_model: Option<String>,
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<ModelProject, String> {
    model_ops_platform(&settings_service)?
        .create_model_project(name, description, base_model)
        .await
        .map_err(|e| e.to_string())
}

/// Local models Ollama has on this machine (raw rows: `name`, `size`, …).
#[portal_rpc_macro::rpc]
pub async fn ai_ollama_models(
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<Vec<serde_json::Value>, String> {
    model_ops_platform(&settings_service)?
        .ollama_models()
        .await
        .map_err(|e| e.to_string())
}

/// Pull an Ollama model; returns a build job to poll.
#[portal_rpc_macro::rpc]
pub async fn ai_pull_ollama_model(
    name: String,
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<ModelBuildJob, String> {
    model_ops_platform(&settings_service)?
        .pull_ollama_model(name)
        .await
        .map_err(|e| e.to_string())
}

/// Adapters registered from completed builds.
#[portal_rpc_macro::rpc]
pub async fn ai_model_registry(
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<Vec<ModelRegistryEntry>, String> {
    model_ops_platform(&settings_service)?
        .model_registry()
        .await
        .map_err(|e| e.to_string())
}

/// Make a registry entry the active adapter for its project.
#[portal_rpc_macro::rpc]
pub async fn ai_activate_registry_entry(
    entry_id: i64,
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<ModelRegistryEntry, String> {
    model_ops_platform(&settings_service)?
        .activate_registry_entry(entry_id)
        .await
        .map_err(|e| e.to_string())
}

/// Start a build pipeline for a project; returns the launched job.
#[portal_rpc_macro::rpc]
pub async fn ai_start_model_build(
    project: String,
    stages: Vec<String>,
    register_alias: Option<String>,
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<ModelBuildJob, String> {
    let stages = crate::domains::ai::model_ops::ordered_stages(&stages);
    model_ops_platform(&settings_service)?
        .start_model_build(project, stages, register_alias)
        .await
        .map_err(|e| e.to_string())
}

/// Poll a build job's status, progress and log tail.
#[portal_rpc_macro::rpc]
pub async fn ai_model_build_job(
    job_id: i64,
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<ModelBuildJob, String> {
    model_ops_platform(&settings_service)?
        .model_build_job(job_id)
        .await
        .map_err(|e| e.to_string())
}

/// Cancel a running build job.
#[portal_rpc_macro::rpc]
pub async fn ai_cancel_model_build_job(
    job_id: i64,
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<ModelBuildJob, String> {
    model_ops_platform(&settings_service)?
        .cancel_model_build_job(job_id)
        .await
        .map_err(|e| e.to_string())
}

/// Reachability + auth state of the local agent-platform server. A rejected
/// token on the local daemon is re-paired here before answering.
#[portal_rpc_macro::rpc(local_only)]
pub async fn ai_platform_health(
    settings_service: State<'_, Arc<AISettingsService>>,
    ai_service: State<'_, Arc<AIService>>,
) -> Result<PlatformHealth, String> {
    static RELOAD_PENDING: AtomicBool = AtomicBool::new(false);
    let health = platform_admin::platform_health(&settings_service).await;
    let paired = platform_admin::self_pair(&settings_service, &health).await;
    let reload = reload_platform_provider(&settings_service, &ai_service);
    if let Err(e) = platform_admin::reload_until_ok(&RELOAD_PENDING, paired, reload).await {
        log_error!("AI", "Provider reload after pairing failed: {}", e);
    }
    if !paired {
        return Ok(health);
    }
    Ok(platform_admin::platform_health(&settings_service).await)
}

/// Re-register the live provider with the saved config.
async fn reload_platform_provider(
    settings_service: &AISettingsService,
    ai_service: &AIService,
) -> Result<(), String> {
    let config = settings_service
        .get_provider_config(ProviderType::AgentPlatform)
        .map_err(|e| e.to_string())?;
    ai_service
        .update_provider_config(config)
        .await
        .map_err(|e| e.to_string())
}

/// Attach to the agent-platform daemon on the platform port, or spawn the
/// bundled `agent-platformd` sidecar if nothing is there.
#[portal_rpc_macro::rpc(local_only)]
pub async fn start_agent_platform(
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<StartResult, String> {
    Ok(platform_admin::start_platform(&settings_service, super::platform_sidecar::spawn).await)
}

/// Daemon status aggregate (`GET /api/v1/system/status`): version, uptime,
/// readiness, process counts, paths. Free-form; the Status screen normalizes it.
#[portal_rpc_macro::rpc(local_only)]
pub async fn get_platform_system_status(
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<serde_json::Value, String> {
    platform_system::system_status(&settings_service).await
}

/// Recent daemon log lines (`GET /api/v1/system/logs`). Poll with the `next`
/// cursor from the previous response to tail only what is new.
#[portal_rpc_macro::rpc(local_only)]
pub async fn get_platform_system_logs(
    after: Option<u64>,
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<serde_json::Value, String> {
    platform_system::system_logs(&settings_service, after.unwrap_or(0)).await
}

/// Mint a workspace token with the master key and save it. The key is used for
/// the two requests only; it is never logged, stored or echoed back.
#[portal_rpc_macro::rpc(local_only)]
pub async fn pair_agent_platform(
    master_key: String,
    settings_service: State<'_, Arc<AISettingsService>>,
    ai_service: State<'_, Arc<AIService>>,
) -> Result<PairResult, String> {
    let result = platform_admin::pair_platform(&settings_service, &master_key).await;
    if result.ok {
        reload_platform_provider(&settings_service, &ai_service).await?;
    }
    Ok(result)
}

/// Generate text using AI
#[portal_rpc_macro::rpc]
pub async fn generate_ai_text(
    prompt: String,
    options: Option<GenerationOptions>,
    provider_type: Option<ProviderType>,
    ai_service: State<'_, Arc<AIService>>,
) -> Result<GenerationResult, String> {
    ai_service
        .generate(&prompt, options, provider_type)
        .await
        .map_err(|e| match e {
            AIError::ConfigurationIncomplete(status) => {
                format!(
                    "Configuration incomplete. Missing fields: {}. Warnings: {}",
                    status.missing_fields.join(", "),
                    status.warnings.join(", ")
                )
            }
            _ => e.to_string(),
        })
}

/// Generate text with system message
#[portal_rpc_macro::rpc]
pub async fn generate_ai_text_with_system(
    system_message: String,
    user_message: String,
    options: Option<GenerationOptions>,
    provider_type: Option<ProviderType>,
    ai_service: State<'_, Arc<AIService>>,
) -> Result<GenerationResult, String> {
    ai_service
        .generate_with_system(&system_message, &user_message, options, provider_type)
        .await
        .map_err(|e| match e {
            AIError::ConfigurationIncomplete(status) => {
                format!(
                    "Configuration incomplete. Missing fields: {}. Warnings: {}",
                    status.missing_fields.join(", "),
                    status.warnings.join(", ")
                )
            }
            _ => e.to_string(),
        })
}

/// Send a message to AI (chat) - non-streaming
#[portal_rpc_macro::rpc]
pub async fn ai_send_message(
    message: String,
    history: Vec<ChatMessage>,
    provider: Option<ProviderType>,
    conversation_id: Option<String>,
    temperature: Option<f64>,
    max_tokens: Option<u32>,
    model: Option<String>,
    llm_provider: Option<String>,
    extra_options: Option<serde_json::Value>,
    ai_service: State<'_, Arc<AIService>>,
) -> Result<String, String> {
    let request = chat::SendMessageRequest {
        message,
        history,
        provider,
        conversation_id,
        temperature,
        max_tokens,
        model,
        llm_provider,
        extra_options,
    };
    chat::send_message(request, &ai_service).await
}

/// Marker error used to unwind a stream that the user stopped.
const STREAM_CANCELLED: &str = "__portal_stream_cancelled__";

/// Stream ids the UI has asked to stop mid-generation.
fn cancelled_streams() -> &'static Mutex<HashSet<String>> {
    static CANCELLED: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    CANCELLED.get_or_init(|| Mutex::new(HashSet::new()))
}

fn take_cancelled(stream_id: &str) -> bool {
    let mut set = cancelled_streams()
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    set.remove(stream_id)
}

/// Stop an in-flight streaming response. The next chunk aborts the SSE read.
#[portal_rpc_macro::rpc]
pub async fn ai_cancel_stream(stream_id: String) -> Result<(), String> {
    cancelled_streams()
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(stream_id);
    Ok(())
}

/// Send a message to AI (chat) with streaming support
#[portal_rpc_macro::rpc]
pub async fn ai_send_message_stream(
    message: String,
    history: Vec<ChatMessage>,
    provider: Option<ProviderType>,
    conversation_id: Option<String>,
    temperature: Option<f64>,
    max_tokens: Option<u32>,
    model: Option<String>,
    llm_provider: Option<String>,
    extra_options: Option<serde_json::Value>,
    stream_id: String, // Unique ID for this stream
    events: State<'_, Events>,
    ai_service: State<'_, Arc<AIService>>,
    db_manager: State<'_, Arc<DatabaseManager>>,
    settings_service: State<'_, Arc<AISettingsService>>,
) -> Result<String, String> {
    let sink = events.sink();
    let is_first_user = history.iter().filter(|m| m.role == "user").count() == 0;
    let fallback_title = if is_first_user {
        Some(fallback_title_from_message(&message, PLACEHOLDER_CHAT))
    } else {
        None
    };

    if let (Some(conv_id), Some(fb)) = (&conversation_id, &fallback_title) {
        let db = db_manager.get_connection();
        if let Ok(Some(conv_model)) = ConversationEntity::find_by_id(conv_id).one(db).await {
            if is_placeholder_title(&conv_model.title) {
                let mut conversation: ConversationActiveModel = conv_model.into();
                conversation.title = Set(fb.clone());
                conversation.updated_at = Set(chrono::Utc::now().to_rfc3339());
                let _ = conversation.update(db).await;
                sink.emit(
                    &format!("ai-stream-title-{stream_id}"),
                    serde_json::json!({ "conversation_id": conv_id, "title": fb }),
                );

                if smart_titles_enabled() {
                    let title_sink = sink.clone();
                    let sid = stream_id.clone();
                    let cid = conv_id.clone();
                    let fb_clone = fb.clone();
                    let msg = message.clone();
                    let cfg = PlatformConfig::resolve(settings_service.inner());
                    let db_arc = db_manager.inner().clone();
                    tauri::async_runtime::spawn(async move {
                        let client = Client::new();
                        let Ok(smart) = generate_smart_title(&client, &cfg, &msg).await else {
                            return;
                        };
                        if smart == fb_clone {
                            return;
                        }
                        let db = db_arc.get_connection();
                        let Ok(Some(conv_model)) =
                            ConversationEntity::find_by_id(&cid).one(db).await
                        else {
                            return;
                        };
                        if !should_apply_generated_title(&conv_model.title, &fb_clone) {
                            return;
                        }
                        let mut conversation: ConversationActiveModel = conv_model.into();
                        conversation.title = Set(smart.clone());
                        conversation.updated_at = Set(chrono::Utc::now().to_rfc3339());
                        if conversation.update(db).await.is_ok() {
                            title_sink.emit(
                                &format!("ai-stream-title-{sid}"),
                                serde_json::json!({ "conversation_id": cid, "title": smart }),
                            );
                        }
                    });
                }
            }
        }
    }

    let options = GenerationOptions {
        temperature,
        max_tokens,
        timeout_ms: None,
        model,
        llm_provider,
        extra_options,
    };

    let mut messages = history;
    messages.push(ChatMessage {
        role: "user".to_string(),
        content: message,
    });

    let provider_type = provider;

    // Shared so the partial text survives a cancelled stream.
    let full_response = Arc::new(Mutex::new(String::new()));
    let response_sink = full_response.clone();
    let chunk_sink = sink.clone();
    let stream_id_clone = stream_id.clone();
    let result = ai_service
        .generate_chat_stream(
            &messages,
            Some(options),
            provider_type,
            Box::new(move |chunk: String| {
                if take_cancelled(&stream_id_clone) {
                    return Err(AIError::GenericError(STREAM_CANCELLED.to_string()));
                }
                response_sink
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .push_str(&chunk);
                if !chunk_sink.emit(&format!("ai-stream-chunk-{}", stream_id_clone), &chunk) {
                    return Err(AIError::GenericError(
                        "no client is receiving this stream".to_string(),
                    ));
                }
                Ok(())
            }),
        )
        .await;

    // Drop a cancel that landed after the stream already finished.
    take_cancelled(&stream_id);

    let final_title = if let Some(conv_id) = &conversation_id {
        let db = db_manager.get_connection();
        ConversationEntity::find_by_id(conv_id)
            .one(db)
            .await
            .ok()
            .flatten()
            .map(|m| m.title)
    } else {
        None
    };

    let (content, cancelled, usage) = match result {
        Ok(gen_result) => (
            gen_result.content,
            false,
            Some((
                gen_result.context_usage,
                gen_result.llm_usage,
                gen_result.finish_reason,
            )),
        ),
        Err(e) if e.to_string().contains(STREAM_CANCELLED) => (
            full_response
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .clone(),
            true,
            None,
        ),
        Err(e) => return Err(format!("AI generation error: {}", e)),
    };

    let mut complete_payload = serde_json::json!({ "content": content, "cancelled": cancelled });
    if let Some(title) = final_title {
        complete_payload["title"] = serde_json::json!(title);
    }
    if let Some((context_usage, llm_usage, finish_reason)) = usage {
        complete_payload["context_usage"] = serde_json::json!(context_usage);
        complete_payload["llm_usage"] = serde_json::json!(llm_usage);
        complete_payload["finish_reason"] = serde_json::json!(finish_reason);
    }
    if !sink.emit(
        &format!("ai-stream-complete-{}", stream_id),
        &complete_payload,
    ) {
        return Err("no client is receiving this stream".to_string());
    }
    Ok(content)
}

/// Create a new conversation
#[portal_rpc_macro::rpc]
pub async fn ai_create_conversation(
    title: String,
    provider: ProviderType,
    model: Option<String>,
    db_manager: State<'_, Arc<DatabaseManager>>,
) -> Result<Conversation, String> {
    log_info!(
        "AI",
        "Creating new conversation: title='{}', provider={:?}",
        title,
        provider
    );

    let conversation = Conversation::new(title.clone(), format!("{:?}", provider), model);
    log_debug!("AI", "Generated conversation ID: {}", conversation.id);

    let db = db_manager.get_connection();

    let active_model = ConversationActiveModel {
        id: Set(conversation.id.clone()),
        title: Set(conversation.title.clone()),
        provider: Set(conversation.provider.clone()),
        model: Set(conversation.model.clone()),
        created_at: Set(conversation.created_at.clone()),
        updated_at: Set(conversation.updated_at.clone()),
    };

    // Insert the conversation
    // Note: For SQLite with string primary keys, insert() tries to return the inserted record
    // which can fail with "RecordNotFound" even though the insert succeeded.
    // We handle this by checking if the error is RecordNotFound and verifying the insert succeeded.
    log_info!("AI", "Inserting conversation into database...");
    match active_model.insert(db).await {
        Ok(inserted_model) => {
            // Insert succeeded and record was returned
            log_info!(
                "AI",
                "Successfully created conversation with ID: {}",
                inserted_model.id
            );
            Ok(Conversation::from(inserted_model))
        }
        Err(e) => {
            let error_str = e.to_string();
            // If error is RecordNotFound, the insert likely succeeded but SeaORM
            // couldn't retrieve it (SQLite limitation). Verify it exists.
            if error_str.contains("RecordNotFound")
                || error_str.contains("Failed to find inserted item")
            {
                log_debug!(
                    "AI",
                    "Insert returned RecordNotFound, verifying conversation exists with ID: {}",
                    conversation.id
                );
                // Verify the insert actually succeeded
                let inserted_model = ConversationEntity::find_by_id(&conversation.id)
                    .one(db)
                    .await
                    .map_err(|e| {
                        log_error!("AI", "Failed to verify conversation insert: {}", e);
                        format!("Failed to verify created conversation: {}", e)
                    })?
                    .ok_or_else(|| {
                        let err_msg = format!(
                            "Failed to find inserted conversation with id: {} after insert",
                            conversation.id
                        );
                        log_error!("AI", "{}", err_msg);
                        err_msg
                    })?;

                log_info!(
                    "AI",
                    "Successfully created conversation with ID: {} (verified after RecordNotFound)",
                    inserted_model.id
                );
                Ok(Conversation::from(inserted_model))
            } else {
                // Real error, return it
                log_error!("AI", "Failed to insert conversation: {}", e);
                Err(format!("Failed to create conversation: {}", e))
            }
        }
    }
}

/// Save conversation messages
#[portal_rpc_macro::rpc]
pub async fn ai_save_conversation(
    id: String,
    messages: Vec<ConversationMessage>,
    db_manager: State<'_, Arc<DatabaseManager>>,
) -> Result<(), String> {
    let db = db_manager.get_connection();

    // Delete existing messages for this conversation
    ConversationMessageEntity::delete_many()
        .filter(ConversationMessageColumn::ConversationId.eq(&id))
        .exec(db)
        .await
        .map_err(|e| format!("Failed to delete existing messages: {}", e))?;

    // Insert new messages
    // Note: For SQLite with string primary keys, insert() tries to return the inserted record
    // which can fail with "RecordNotFound" even though the insert succeeded.
    // We handle this by checking if the error is RecordNotFound and verifying the insert succeeded.
    for msg in messages {
        let active_model = ConversationMessageActiveModel {
            id: Set(msg.id.clone()),
            conversation_id: Set(msg.conversation_id.clone()),
            role: Set(msg.role.clone()),
            content: Set(msg.content.clone()),
            timestamp: Set(msg.timestamp.clone()),
            sequence: Set(msg.sequence),
        };

        // Attempt insert - may fail with RecordNotFound even if insert succeeded
        match active_model.insert(db).await {
            Ok(_) => {
                // Insert succeeded and record was returned
            }
            Err(e) => {
                let error_str = e.to_string();
                // If error is RecordNotFound, the insert likely succeeded but SeaORM
                // couldn't retrieve it (SQLite limitation). Verify it exists.
                if error_str.contains("RecordNotFound")
                    || error_str.contains("Failed to find inserted item")
                {
                    // Verify the insert actually succeeded
                    let exists = ConversationMessageEntity::find_by_id(&msg.id)
                        .one(db)
                        .await
                        .map_err(|e| format!("Failed to verify message insert: {}", e))?
                        .is_some();

                    if !exists {
                        return Err(
                            "Failed to save message: insert failed - record not found after insert"
                                .to_string(),
                        );
                    }
                    // Insert succeeded, continue to next message
                } else {
                    // Real error, return it
                    return Err(format!("Failed to save message: {}", e));
                }
            }
        }
    }

    // Update conversation updated_at
    let mut conversation: ConversationActiveModel = ConversationEntity::find_by_id(&id)
        .one(db)
        .await
        .map_err(|e| format!("Failed to find conversation: {}", e))?
        .ok_or_else(|| "Conversation not found".to_string())?
        .into();

    conversation.updated_at = Set(chrono::Utc::now().to_rfc3339());
    conversation
        .update(db)
        .await
        .map_err(|e| format!("Failed to update conversation: {}", e))?;

    Ok(())
}

/// Load conversation by ID
#[portal_rpc_macro::rpc]
pub async fn ai_load_conversation(
    id: String,
    db_manager: State<'_, Arc<DatabaseManager>>,
) -> Result<ConversationWithMessages, String> {
    let db = db_manager.get_connection();

    let conversation_model = ConversationEntity::find_by_id(&id)
        .one(db)
        .await
        .map_err(|e| format!("Failed to load conversation: {}", e))?
        .ok_or_else(|| "Conversation not found".to_string())?;

    let messages_models = ConversationMessageEntity::find()
        .filter(ConversationMessageColumn::ConversationId.eq(&id))
        .order_by_asc(ConversationMessageColumn::Sequence)
        .all(db)
        .await
        .map_err(|e| format!("Failed to load messages: {}", e))?;

    Ok(ConversationWithMessages {
        conversation: Conversation::from(conversation_model),
        messages: messages_models
            .into_iter()
            .map(ConversationMessage::from)
            .collect(),
    })
}

/// List all conversations
#[portal_rpc_macro::rpc]
pub async fn ai_list_conversations(
    db_manager: State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<Conversation>, String> {
    let db = db_manager.get_connection();

    let conversations = ConversationEntity::find()
        .order_by_desc(ConversationColumn::UpdatedAt)
        .all(db)
        .await
        .map_err(|e| format!("Failed to list conversations: {}", e))?;

    // Calculate message count for each conversation
    let mut result = Vec::new();
    for conv_model in conversations {
        let message_count: u64 = ConversationMessageEntity::find()
            .filter(ConversationMessageColumn::ConversationId.eq(&conv_model.id))
            .count(db)
            .await
            .map_err(|e| format!("Failed to count messages: {}", e))?;

        let mut conversation: Conversation = Conversation::from(conv_model);
        conversation.message_count = Some(message_count as i32);
        result.push(conversation);
    }

    Ok(result)
}

/// Delete conversation
#[portal_rpc_macro::rpc]
pub async fn ai_delete_conversation(
    id: String,
    db_manager: State<'_, Arc<DatabaseManager>>,
) -> Result<(), String> {
    let db = db_manager.get_connection();

    // Messages will be deleted automatically due to CASCADE foreign key
    ConversationEntity::delete_by_id(&id)
        .exec(db)
        .await
        .map_err(|e| format!("Failed to delete conversation: {}", e))?;

    Ok(())
}

/// Update conversation title
#[portal_rpc_macro::rpc]
pub async fn ai_update_conversation_title(
    id: String,
    title: String,
    db_manager: State<'_, Arc<DatabaseManager>>,
) -> Result<(), String> {
    let db = db_manager.get_connection();

    let mut conversation: ConversationActiveModel = ConversationEntity::find_by_id(&id)
        .one(db)
        .await
        .map_err(|e| format!("Failed to find conversation: {}", e))?
        .ok_or_else(|| "Conversation not found".to_string())?
        .into();

    conversation.title = Set(title);
    conversation.updated_at = Set(chrono::Utc::now().to_rfc3339());

    conversation
        .update(db)
        .await
        .map_err(|e| format!("Failed to update conversation title: {}", e))?;

    Ok(())
}

/// Update the model used for a conversation (allows mid-thread switching).
#[portal_rpc_macro::rpc]
pub async fn ai_update_conversation_model(
    id: String,
    model: Option<String>,
    db_manager: State<'_, Arc<DatabaseManager>>,
) -> Result<(), String> {
    let db = db_manager.get_connection();

    let mut conversation: ConversationActiveModel = ConversationEntity::find_by_id(&id)
        .one(db)
        .await
        .map_err(|e| format!("Failed to find conversation: {}", e))?
        .ok_or_else(|| "Conversation not found".to_string())?
        .into();

    conversation.model = Set(model);
    conversation.updated_at = Set(chrono::Utc::now().to_rfc3339());

    conversation
        .update(db)
        .await
        .map_err(|e| format!("Failed to update conversation model: {}", e))?;

    Ok(())
}

/// Get AI logs with filters
#[portal_rpc_macro::rpc]
pub async fn ai_get_logs(
    filters: LogFilters,
    db_manager: State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<AILog>, String> {
    let db = db_manager.get_connection();

    let mut query = AILogEntity::find();

    if let Some(provider) = &filters.provider {
        query = query.filter(AILogColumn::Provider.eq(provider));
    }
    if let Some(log_type) = &filters.log_type {
        query = query.filter(AILogColumn::LogType.eq(log_type));
    }
    if let Some(date_from) = &filters.date_from {
        query = query.filter(AILogColumn::Timestamp.gte(date_from));
    }
    if let Some(date_to) = &filters.date_to {
        query = query.filter(AILogColumn::Timestamp.lte(date_to));
    }

    let logs = query
        .order_by_desc(AILogColumn::Timestamp)
        .limit(1000)
        .all(db)
        .await
        .map_err(|e| format!("Failed to get logs: {}", e))?;

    Ok(logs.into_iter().map(AILog::from).collect())
}

/// Search AI logs
#[portal_rpc_macro::rpc]
pub async fn ai_search_logs(
    query: String,
    filters: LogFilters,
    db_manager: State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<AILog>, String> {
    let db = db_manager.get_connection();
    let search_pattern = format!("%{}%", query);

    let mut db_query = AILogEntity::find().filter(
        AILogColumn::RequestData
            .like(&search_pattern)
            .or(AILogColumn::ResponseData.like(&search_pattern))
            .or(AILogColumn::ErrorMessage.like(&search_pattern)),
    );

    if let Some(provider) = &filters.provider {
        db_query = db_query.filter(AILogColumn::Provider.eq(provider));
    }
    if let Some(log_type) = &filters.log_type {
        db_query = db_query.filter(AILogColumn::LogType.eq(log_type));
    }
    if let Some(date_from) = &filters.date_from {
        db_query = db_query.filter(AILogColumn::Timestamp.gte(date_from));
    }
    if let Some(date_to) = &filters.date_to {
        db_query = db_query.filter(AILogColumn::Timestamp.lte(date_to));
    }

    let logs = db_query
        .order_by_desc(AILogColumn::Timestamp)
        .limit(1000)
        .all(db)
        .await
        .map_err(|e| format!("Failed to search logs: {}", e))?;

    Ok(logs.into_iter().map(AILog::from).collect())
}

/// Export logs to file
#[portal_rpc_macro::rpc]
pub async fn ai_export_logs(
    filters: LogFilters,
    db_manager: State<'_, Arc<DatabaseManager>>,
) -> Result<String, String> {
    let logs = ai_get_logs(filters, db_manager).await?;
    let json = serde_json::to_string_pretty(&logs)
        .map_err(|e| format!("Failed to serialize logs: {}", e))?;

    // For now, return JSON string - proper implementation would write to file
    Ok(json)
}

/// List training data
#[portal_rpc_macro::rpc]
pub async fn ai_list_training_data(
    db_manager: State<'_, Arc<DatabaseManager>>,
) -> Result<Vec<serde_json::Value>, String> {
    let db = db_manager.get_connection();

    let training_data = TrainingDataEntity::find()
        .all(db)
        .await
        .map_err(|e| format!("Failed to list training data: {}", e))?;

    Ok(training_data
        .into_iter()
        .map(|td| {
            serde_json::json!({
                "id": td.id,
                "name": td.name,
                "type": td.type_,
                "content": td.content,
                "metadata": td.metadata,
                "created_at": td.created_at,
                "updated_at": td.updated_at,
            })
        })
        .collect())
}

/// Delete training data
#[portal_rpc_macro::rpc]
pub async fn ai_delete_training_data(
    id: String,
    db_manager: State<'_, Arc<DatabaseManager>>,
) -> Result<(), String> {
    let db = db_manager.get_connection();

    TrainingDataEntity::delete_by_id(&id)
        .exec(db)
        .await
        .map_err(|e| format!("Failed to delete training data: {}", e))?;

    Ok(())
}
