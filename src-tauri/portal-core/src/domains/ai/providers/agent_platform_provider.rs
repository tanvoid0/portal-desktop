use crate::domains::ai::catalog::{CatalogQuery, PlatformCatalog};
use crate::domains::ai::context_usage::{
    parse_context_usage, parse_llm_usage, ContextUsage, LlmUsage,
};
use crate::domains::ai::message::ChatMessage;
use crate::domains::ai::platform_config::DEFAULT_PLATFORM_BASE;
use crate::domains::ai::providers::{
    AIError, AIProvider, ConfigurationStatus, GenerationOptions, GenerationResult, ProviderConfig,
    ProviderType,
};
use futures_util::StreamExt;
use reqwest::Client;
use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use std::time::Instant;

type ChunkSink = Box<dyn FnMut(String) -> Result<(), AIError> + Send>;

/// Turn a 401 body from agent-platform into a message that says which check
/// rejected the request.
///
/// The daemon distinguishes a missing header (`AUTH_REQUIRED`) from a rejected
/// secret (`TOKEN_INVALID`, `TOKEN_EXPIRED`) and from a missing AI entitlement
/// (`APP_ID_REQUIRED`, `APP_ID_UNKNOWN`). Those need completely different
/// fixes, and reporting all of them as a bad token sends every investigation to
/// the token first — which is what QA-087 cost.
fn auth_failure_detail(body: String) -> String {
    let code = serde_json::from_str::<Value>(&body)
        .ok()
        .and_then(|v| {
            v.pointer("/error/code")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .filter(|c| !c.is_empty());
    match code.as_deref() {
        Some("AUTH_REQUIRED") => {
            "agent-platform rejected the request: no Authorization header was sent. \
             Set the AgentPlatform api_key in Settings -> AI."
                .to_string()
        }
        Some(c @ ("TOKEN_INVALID" | "TOKEN_EXPIRED")) => format!(
            "agent-platform rejected the saved token ({c}). Issue a fresh agp_ token and \
             re-save it in Settings -> AI."
        ),
        Some(c @ ("APP_ID_REQUIRED" | "APP_ID_UNKNOWN")) => format!(
            "agent-platform accepted the token but refused the request ({c}): this client \
             has no AI entitlement. The token is not the problem."
        ),
        Some(c) => format!("agent-platform returned 401 {c}"),
        None => {
            let snippet: String = body.chars().take(300).collect();
            if snippet.trim().is_empty() {
                "agent-platform returned 401 with no body".to_string()
            } else {
                format!("agent-platform returned 401: {snippet}")
            }
        }
    }
}

/// What a consumed SSE completion stream yielded.
struct StreamOutcome {
    content: String,
    model: String,
    tokens_used: Option<u32>,
    context_usage: Option<ContextUsage>,
    llm_usage: Option<LlmUsage>,
    finish_reason: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AgentPlatformProvider {
    config: ProviderConfig,
    client: Client,
}

impl AgentPlatformProvider {
    pub fn new(config: ProviderConfig) -> Self {
        Self {
            config,
            client: Client::new(),
        }
    }

    fn base_url(&self) -> String {
        self.config
            .base_url
            .clone()
            .unwrap_or_else(|| DEFAULT_PLATFORM_BASE.to_string())
            .trim_end_matches('/')
            .to_string()
    }

    fn api_token(&self) -> Option<String> {
        self.config
            .api_key
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
    }

    fn model_for(&self, options: &GenerationOptions) -> Result<String, AIError> {
        options
            .model
            .clone()
            .or_else(|| {
                if self.config.model.is_empty() {
                    None
                } else {
                    Some(self.config.model.clone())
                }
            })
            .ok_or_else(|| {
                AIError::ConfigurationIncomplete(ConfigurationStatus {
                    is_configured: false,
                    missing_fields: vec!["model".to_string()],
                    warnings: vec![],
                })
            })
    }

    fn authed(&self, req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        let req = req.header(
            "X-Agent-Platform-Client",
            super::super::platform_config::DESKTOP_CLIENT_ID,
        );
        match self.api_token() {
            Some(token) => req.bearer_auth(token),
            None => req,
        }
    }

    pub async fn fetch_catalog(&self, query: CatalogQuery) -> Result<PlatformCatalog, AIError> {
        let url = format!("{}/v1/catalog", self.base_url());
        let mut req = self.authed(self.client.get(&url));

        if let Some(providers) = &query.providers {
            for provider in providers {
                req = req.query(&[("providers", provider.as_str())]);
            }
        }
        if let Some(live) = query.live {
            req = req.query(&[("live", if live { "true" } else { "false" })]);
        }
        if let Some(probe) = query.probe_capabilities {
            req = req.query(&[("probe_capabilities", if probe { "true" } else { "false" })]);
        }

        let response = req
            .timeout(std::time::Duration::from_secs(30))
            .send()
            .await
            .map_err(|e| {
                if e.is_timeout() {
                    AIError::TimeoutError("Catalog request timed out".to_string())
                } else if e.is_connect() {
                    AIError::NetworkError(format!(
                        "Cannot reach agent-platform at {}. Is it running?",
                        self.base_url()
                    ))
                } else {
                    AIError::NetworkError(format!("Failed to fetch catalog: {}", e))
                }
            })?;

        if response.status() == reqwest::StatusCode::UNAUTHORIZED {
            return Err(AIError::AuthenticationError(auth_failure_detail(
                response.text().await.unwrap_or_default(),
            )));
        }
        if !response.status().is_success() {
            let status = response.status();
            let error_text = response
                .text()
                .await
                .unwrap_or_else(|_| "Unknown error".to_string());
            return Err(AIError::InvalidResponse(format!(
                "agent-platform catalog returned status {}: {}",
                status, error_text
            )));
        }

        response
            .json::<PlatformCatalog>()
            .await
            .map_err(|e| AIError::InvalidResponse(format!("Invalid catalog response: {}", e)))
    }

    /// Authenticated JSON request to an agent-platform API path (e.g.
    /// `/api/v1/model-ops/projects`). Reuses the catalog fetch's auth and error
    /// mapping so every proxied call reports a 401 the same way. `path` is an
    /// absolute path with a leading slash; it is appended to the base URL.
    pub(crate) async fn request_json<T: DeserializeOwned>(
        &self,
        method: reqwest::Method,
        path: &str,
        body: Option<Value>,
        timeout_s: u64,
    ) -> Result<T, AIError> {
        let url = format!("{}{}", self.base_url(), path);
        let mut req = self.authed(self.client.request(method, &url));
        if let Some(body) = body {
            req = req.json(&body);
        }

        let response = req
            .timeout(std::time::Duration::from_secs(timeout_s))
            .send()
            .await
            .map_err(|e| {
                if e.is_timeout() {
                    AIError::TimeoutError(format!("Request to {path} timed out"))
                } else if e.is_connect() {
                    AIError::NetworkError(format!(
                        "Cannot reach agent-platform at {}. Is it running?",
                        self.base_url()
                    ))
                } else {
                    AIError::NetworkError(format!("Request to {path} failed: {e}"))
                }
            })?;

        if response.status() == reqwest::StatusCode::UNAUTHORIZED {
            return Err(AIError::AuthenticationError(auth_failure_detail(
                response.text().await.unwrap_or_default(),
            )));
        }
        if !response.status().is_success() {
            let status = response.status();
            let error_text = response
                .text()
                .await
                .unwrap_or_else(|_| "Unknown error".to_string());
            return Err(AIError::InvalidResponse(format!(
                "agent-platform {path} returned status {status}: {error_text}"
            )));
        }

        response
            .json::<T>()
            .await
            .map_err(|e| AIError::InvalidResponse(format!("Invalid response from {path}: {e}")))
    }

    async fn chat_completion(
        &self,
        messages: Vec<Value>,
        options: &GenerationOptions,
        stream: bool,
    ) -> Result<reqwest::Response, AIError> {
        let model = self.model_for(options)?;
        let url = format!("{}/v1/chat/completions", self.base_url());
        let mut body = json!({
            "model": model,
            "messages": messages,
            "stream": stream,
        });
        if let Some(temp) = options.temperature {
            body["temperature"] = json!(temp);
        }
        if let Some(max_tokens) = options.max_tokens {
            body["max_tokens"] = json!(max_tokens);
        }
        if let Some(provider) = options
            .llm_provider
            .as_ref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            body["provider"] = json!(provider);
        }
        if stream {
            // OpenAI-compatible upstreams only report usage when asked to.
            body["stream_options"] = json!({ "include_usage": true });
        }
        // Sampling knobs the UI sends verbatim (top_k, min_p, stop, …).
        if let Some(Value::Object(extra)) = options.extra_options.as_ref() {
            for (key, value) in extra {
                body[key.as_str()] = value.clone();
            }
        }

        let timeout = std::time::Duration::from_millis(options.timeout_ms.unwrap_or(120_000));
        let response = self
            .authed(self.client.post(&url).json(&body))
            .timeout(timeout)
            .send()
            .await
            .map_err(|e| {
                if e.is_timeout() {
                    AIError::TimeoutError(format!("Request timed out after {:?}", timeout))
                } else if e.is_connect() {
                    AIError::NetworkError(format!(
                        "Cannot reach agent-platform at {}. Is it running?",
                        self.base_url()
                    ))
                } else {
                    AIError::NetworkError(format!("Network error: {}", e))
                }
            })?;

        if response.status() == reqwest::StatusCode::UNAUTHORIZED {
            return Err(AIError::AuthenticationError(auth_failure_detail(
                response.text().await.unwrap_or_default(),
            )));
        }
        if !response.status().is_success() {
            let status = response.status();
            let error_text = response
                .text()
                .await
                .unwrap_or_else(|_| "Unknown error".to_string());
            return Err(AIError::InvalidResponse(format!(
                "agent-platform returned status {}: {}",
                status, error_text
            )));
        }
        Ok(response)
    }

    fn parse_completion(response: Value) -> Result<(String, String, Option<u32>), AIError> {
        let content = response
            .get("choices")
            .and_then(|c| c.get(0))
            .and_then(|c| c.get("message"))
            .and_then(|m| m.get("content"))
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let model = response
            .get("model")
            .and_then(Value::as_str)
            .unwrap_or("unknown")
            .to_string();
        let tokens = response
            .get("usage")
            .and_then(|u| u.get("total_tokens"))
            .and_then(Value::as_u64)
            .map(|n| n as u32);
        Ok((content, model, tokens))
    }

    async fn consume_sse_stream(
        &self,
        response: reqwest::Response,
        mut on_chunk: Option<ChunkSink>,
    ) -> Result<StreamOutcome, AIError> {
        let mut content = String::new();
        let mut model = String::new();
        let mut context_usage = None;
        let mut llm_usage = None;
        let mut finish_reason = None;
        // Reasoning arrives on its own delta field; fold it into the text as a
        // `<think>` block so the UI has one stream to render.
        let mut in_reasoning = false;
        let mut buf: Vec<u8> = Vec::new();
        let mut stream = response.bytes_stream();

        while let Some(chunk) = stream.next().await {
            let bytes = chunk.map_err(|e| AIError::NetworkError(format!("Stream error: {}", e)))?;
            buf.extend_from_slice(&bytes);

            while let Some(pos) = buf.iter().position(|&b| b == b'\n') {
                let line: Vec<u8> = buf.drain(..=pos).collect();
                let line = String::from_utf8_lossy(&line);
                let line = line.trim();
                let payload = match line.strip_prefix("data:") {
                    Some(p) => p.trim(),
                    None => continue,
                };
                if payload == "[DONE]" {
                    continue;
                }
                let Ok(value) = serde_json::from_str::<Value>(payload) else {
                    continue;
                };
                if let Some(m) = value.get("model").and_then(Value::as_str) {
                    model = m.to_string();
                }
                // Usage arrives on a trailing frame, if the platform sends it.
                if let Some(usage) = value.get("context_usage").and_then(parse_context_usage) {
                    context_usage = Some(usage);
                }
                if let Some(usage) = value.get("usage").and_then(parse_llm_usage) {
                    llm_usage = Some(usage);
                }
                let choice = value.get("choices").and_then(|c| c.get(0));
                if let Some(reason) = choice
                    .and_then(|c| c.get("finish_reason"))
                    .and_then(Value::as_str)
                {
                    finish_reason = Some(reason.to_string());
                }

                let delta = choice.and_then(|c| c.get("delta"));
                if let Some(reasoning) = delta
                    .and_then(|d| d.get("reasoning_content").or_else(|| d.get("reasoning")))
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                {
                    let mut piece = String::new();
                    if !in_reasoning {
                        in_reasoning = true;
                        piece.push_str("<think>");
                    }
                    piece.push_str(reasoning);
                    content.push_str(&piece);
                    if let Some(cb) = on_chunk.as_mut() {
                        cb(piece)?;
                    }
                }

                if let Some(text) = delta
                    .and_then(|d| d.get("content"))
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                {
                    let mut piece = String::new();
                    if in_reasoning {
                        in_reasoning = false;
                        piece.push_str("</think>");
                    }
                    piece.push_str(text);
                    content.push_str(&piece);
                    if let Some(cb) = on_chunk.as_mut() {
                        cb(piece)?;
                    }
                }
            }
        }

        // A stream that ended mid-thought still needs the block closed.
        if in_reasoning {
            content.push_str("</think>");
            if let Some(cb) = on_chunk.as_mut() {
                cb("</think>".to_string())?;
            }
        }

        Ok(StreamOutcome {
            content,
            model,
            tokens_used: llm_usage.as_ref().map(|u| u.total_tokens as u32),
            context_usage,
            llm_usage,
            finish_reason,
        })
    }
}

#[async_trait::async_trait]
impl AIProvider for AgentPlatformProvider {
    fn provider_type(&self) -> ProviderType {
        ProviderType::AgentPlatform
    }

    fn name(&self) -> &str {
        "Agent Platform"
    }

    async fn is_available(&self) -> Result<bool, AIError> {
        let url = format!("{}/v1/health/readiness", self.base_url());
        let response = self
            .client
            .get(&url)
            .timeout(std::time::Duration::from_secs(5))
            .send()
            .await
            .map_err(|e| AIError::NetworkError(e.to_string()))?;
        Ok(response.status().is_success())
    }

    async fn test_connection(&self) -> Result<(), AIError> {
        let status = self.check_configuration();
        if !status.is_configured {
            return Err(AIError::ConfigurationIncomplete(status));
        }

        // Prefer /v1/catalog when a token is set — validates auth + upstream.
        if self.api_token().is_some() {
            if self.fetch_catalog(CatalogQuery::default()).await.is_ok() {
                return Ok(());
            }

            let url = format!("{}/v1/models", self.base_url());
            let response = self
                .authed(self.client.get(&url))
                .timeout(std::time::Duration::from_secs(15))
                .send()
                .await
                .map_err(|e| AIError::NetworkError(e.to_string()))?;
            if response.status().is_success() {
                return Ok(());
            }
            if response.status() == reqwest::StatusCode::UNAUTHORIZED {
                return Err(AIError::AuthenticationError(
                    "Invalid agent-platform API token".to_string(),
                ));
            }
        }

        self.is_available().await?.then_some(()).ok_or_else(|| {
            AIError::ProviderNotAvailable(format!(
                "agent-platform is not reachable at {}",
                self.base_url()
            ))
        })
    }

    async fn generate(
        &self,
        prompt: &str,
        options: &GenerationOptions,
    ) -> Result<GenerationResult, AIError> {
        let start = Instant::now();
        let messages = vec![json!({"role": "user", "content": prompt})];
        let response = self.chat_completion(messages, options, false).await?;
        let value: Value = response
            .json()
            .await
            .map_err(|e| AIError::InvalidResponse(e.to_string()))?;
        let (content, model, tokens_used) = Self::parse_completion(value)?;
        Ok(GenerationResult {
            content,
            model,
            tokens_used,
            generation_time_ms: Some(start.elapsed().as_millis() as u64),
            context_usage: None,
            llm_usage: None,
            finish_reason: None,
        })
    }

    async fn generate_stream(
        &self,
        prompt: &str,
        options: &GenerationOptions,
        on_chunk: Box<dyn FnMut(String) -> Result<(), AIError> + Send>,
    ) -> Result<GenerationResult, AIError> {
        let start = Instant::now();
        let messages = vec![json!({"role": "user", "content": prompt})];
        let response = self.chat_completion(messages, options, true).await?;
        let outcome = self.consume_sse_stream(response, Some(on_chunk)).await?;
        Ok(GenerationResult {
            content: outcome.content,
            model: outcome.model,
            tokens_used: outcome.tokens_used,
            generation_time_ms: Some(start.elapsed().as_millis() as u64),
            context_usage: outcome.context_usage,
            llm_usage: outcome.llm_usage,
            finish_reason: outcome.finish_reason,
        })
    }

    async fn generate_with_system(
        &self,
        system_message: &str,
        user_message: &str,
        options: &GenerationOptions,
    ) -> Result<GenerationResult, AIError> {
        let start = Instant::now();
        let messages = vec![
            json!({"role": "system", "content": system_message}),
            json!({"role": "user", "content": user_message}),
        ];
        let response = self.chat_completion(messages, options, false).await?;
        let value: Value = response
            .json()
            .await
            .map_err(|e| AIError::InvalidResponse(e.to_string()))?;
        let (content, model, tokens_used) = Self::parse_completion(value)?;
        Ok(GenerationResult {
            content,
            model,
            tokens_used,
            generation_time_ms: Some(start.elapsed().as_millis() as u64),
            context_usage: None,
            llm_usage: None,
            finish_reason: None,
        })
    }

    async fn generate_chat(
        &self,
        messages: &[ChatMessage],
        options: &GenerationOptions,
    ) -> Result<GenerationResult, AIError> {
        let start = Instant::now();
        let api_messages: Vec<Value> = messages
            .iter()
            .map(|m| json!({"role": m.role, "content": m.content}))
            .collect();
        let response = self.chat_completion(api_messages, options, false).await?;
        let value: Value = response
            .json()
            .await
            .map_err(|e| AIError::InvalidResponse(e.to_string()))?;
        let (content, model, tokens_used) = Self::parse_completion(value)?;
        Ok(GenerationResult {
            content,
            model,
            tokens_used,
            generation_time_ms: Some(start.elapsed().as_millis() as u64),
            context_usage: None,
            llm_usage: None,
            finish_reason: None,
        })
    }

    async fn generate_chat_stream(
        &self,
        messages: &[ChatMessage],
        options: &GenerationOptions,
        on_chunk: Box<dyn FnMut(String) -> Result<(), AIError> + Send>,
    ) -> Result<GenerationResult, AIError> {
        let start = Instant::now();
        let api_messages: Vec<Value> = messages
            .iter()
            .map(|m| json!({"role": m.role, "content": m.content}))
            .collect();
        let response = self.chat_completion(api_messages, options, true).await?;
        let outcome = self.consume_sse_stream(response, Some(on_chunk)).await?;
        Ok(GenerationResult {
            content: outcome.content,
            model: outcome.model,
            tokens_used: outcome.tokens_used,
            generation_time_ms: Some(start.elapsed().as_millis() as u64),
            context_usage: outcome.context_usage,
            llm_usage: outcome.llm_usage,
            finish_reason: outcome.finish_reason,
        })
    }

    async fn get_available_models(&self) -> Result<Vec<String>, AIError> {
        let catalog = match self.fetch_catalog(CatalogQuery::all_aliases()).await {
            Ok(catalog) => catalog,
            Err(_) => self.fetch_catalog(CatalogQuery::default()).await?,
        };

        let mut ids: Vec<String> = catalog
            .providers
            .iter()
            .flat_map(|p| p.models.iter().map(|m| m.id.clone()))
            .collect();
        ids.sort();
        ids.dedup();
        Ok(ids)
    }

    fn default_model(&self) -> &str {
        &self.config.model
    }

    fn check_configuration(&self) -> ConfigurationStatus {
        let mut missing_fields = Vec::new();
        let mut warnings = Vec::new();

        if self.config.base_url.is_none() {
            warnings.push(format!(
                "Base URL not set, using default: {}",
                DEFAULT_PLATFORM_BASE
            ));
        }

        if self.config.model.is_empty() {
            missing_fields.push("model".to_string());
        }

        if self.api_token().is_none() {
            warnings.push(
                "No API token set in Settings — required when agent-platform enforces authentication"
                    .to_string(),
            );
        }

        ConfigurationStatus {
            is_configured: missing_fields.is_empty(),
            missing_fields,
            warnings,
        }
    }

    fn update_config(&mut self, config: ProviderConfig) -> Result<(), AIError> {
        if config.provider_type != ProviderType::AgentPlatform {
            return Err(AIError::GenericError("Provider type mismatch".to_string()));
        }
        self.config = config;
        self.client = Client::new();
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::auth_failure_detail;

    fn body(code: &str) -> String {
        format!(r#"{{"error":{{"message":"blah","code":"{code}"}}}}"#)
    }

    #[test]
    fn names_the_check_that_rejected_the_request() {
        // A missing header and a refused entitlement need opposite fixes, so
        // the two messages must not read the same.
        let missing = auth_failure_detail(body("AUTH_REQUIRED"));
        let entitlement = auth_failure_detail(body("APP_ID_UNKNOWN"));
        assert!(missing.contains("no Authorization header"), "{missing}");
        assert!(entitlement.contains("APP_ID_UNKNOWN"), "{entitlement}");
        assert!(
            entitlement.contains("not the problem"),
            "an entitlement refusal must not blame the token: {entitlement}"
        );
        assert!(auth_failure_detail(body("TOKEN_EXPIRED")).contains("TOKEN_EXPIRED"));
    }

    #[test]
    fn falls_back_to_the_raw_body() {
        assert!(auth_failure_detail("not json".into()).contains("not json"));
        assert!(auth_failure_detail(String::new()).contains("no body"));
        // An unknown code is still reported rather than swallowed.
        assert!(auth_failure_detail(body("SOMETHING_NEW")).contains("SOMETHING_NEW"));
    }
}
