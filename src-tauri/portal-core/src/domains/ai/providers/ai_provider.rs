use crate::domains::ai::message::ChatMessage;
use serde::{Deserialize, Serialize};
use std::error::Error;

/// AI provider types supported by the system
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub enum ProviderType {
    AgentPlatform,
}

/// Configuration options for AI generation
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenerationOptions {
    /// Temperature for generation (0.0 to 2.0)
    pub temperature: Option<f64>,
    /// Maximum tokens to generate
    pub max_tokens: Option<u32>,
    /// Timeout in milliseconds
    pub timeout_ms: Option<u64>,
    /// Model to use (provider-specific)
    pub model: Option<String>,
    /// agent-platform backend id (ollama, lm_studio, gemini, …)
    pub llm_provider: Option<String>,
    /// Additional provider-specific options
    pub extra_options: Option<serde_json::Value>,
}

impl Default for GenerationOptions {
    fn default() -> Self {
        Self {
            temperature: Some(0.7),
            max_tokens: Some(2048),
            timeout_ms: Some(60000),
            model: None,
            llm_provider: None,
            extra_options: None,
        }
    }
}

/// Result of AI generation
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenerationResult {
    /// Generated text content
    pub content: String,
    /// Model used for generation
    pub model: String,
    /// Tokens used (if available)
    pub tokens_used: Option<u32>,
    /// Generation time in milliseconds
    pub generation_time_ms: Option<u64>,
    /// Estimated input context breakdown, when the platform reports it
    #[serde(default)]
    pub context_usage: Option<crate::domains::ai::context_usage::ContextUsage>,
    /// Token/cost usage for this turn, when the platform reports it
    #[serde(default)]
    pub llm_usage: Option<crate::domains::ai::context_usage::LlmUsage>,
    /// Why generation stopped, as reported upstream (`stop`, `length`, …)
    #[serde(default)]
    pub finish_reason: Option<String>,
}

/// Provider configuration
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ProviderConfig {
    pub provider_type: ProviderType,
    pub base_url: Option<String>,
    pub api_key: Option<String>,
    pub model: String,
    pub default_options: GenerationOptions,
    pub enabled: bool,
}

impl ProviderConfig {
    /// Create a default configuration for a provider type
    pub fn default_for_type(provider_type: ProviderType) -> Self {
        let _ = provider_type;
        Self {
            provider_type: ProviderType::AgentPlatform,
            // A managed port, so it is resolved per channel at use time rather
            // than pinning a row written by one build onto another's daemon.
            base_url: Some(crate::domains::ai::platform_daemon::default_base()),
            api_key: None,
            model: "llama3".to_string(),
            default_options: GenerationOptions::default(),
            enabled: true,
        }
    }
}

/// Configuration validation result
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ConfigurationStatus {
    /// Whether the provider is fully configured
    pub is_configured: bool,
    /// Missing required configuration fields
    pub missing_fields: Vec<String>,
    /// Optional configuration warnings
    pub warnings: Vec<String>,
}

/// Custom error types for AI operations
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum AIError {
    /// Provider not available or not configured
    ProviderNotAvailable(String),
    /// Configuration incomplete - includes what's missing
    ConfigurationIncomplete(ConfigurationStatus),
    /// Network error
    NetworkError(String),
    /// Timeout error
    TimeoutError(String),
    /// Invalid response from provider
    InvalidResponse(String),
    /// Authentication error
    AuthenticationError(String),
    /// Rate limit error
    RateLimitError(String),
    /// Generic error
    GenericError(String),
}

impl std::fmt::Display for AIError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            AIError::ProviderNotAvailable(msg) => write!(f, "Provider not available: {}", msg),
            AIError::ConfigurationIncomplete(status) => {
                write!(
                    f,
                    "Configuration incomplete. Missing: {}",
                    status.missing_fields.join(", ")
                )
            }
            AIError::NetworkError(msg) => write!(f, "Network error: {}", msg),
            AIError::TimeoutError(msg) => write!(f, "Timeout: {}", msg),
            AIError::InvalidResponse(msg) => write!(f, "Invalid response: {}", msg),
            AIError::AuthenticationError(msg) => write!(f, "Authentication error: {}", msg),
            AIError::RateLimitError(msg) => write!(f, "Rate limit: {}", msg),
            AIError::GenericError(msg) => write!(f, "Error: {}", msg),
        }
    }
}

impl Error for AIError {}

/// Trait that all AI providers must implement
#[async_trait::async_trait]
pub trait AIProvider: Send + Sync {
    /// Get the provider type
    fn provider_type(&self) -> ProviderType;

    /// Get the provider name
    fn name(&self) -> &str;

    /// Check if the provider is available and configured
    async fn is_available(&self) -> Result<bool, AIError>;

    /// Test the connection to the provider
    async fn test_connection(&self) -> Result<(), AIError>;

    /// Generate text from a prompt (non-streaming)
    async fn generate(
        &self,
        prompt: &str,
        options: &GenerationOptions,
    ) -> Result<GenerationResult, AIError>;

    /// Generate text from a prompt with streaming support
    /// The callback is called for each chunk of text as it arrives
    async fn generate_stream(
        &self,
        prompt: &str,
        options: &GenerationOptions,
        mut on_chunk: Box<dyn FnMut(String) -> Result<(), AIError> + Send>,
    ) -> Result<GenerationResult, AIError> {
        // Default implementation falls back to non-streaming
        let result = self.generate(prompt, options).await?;
        // Call callback with full result for compatibility
        on_chunk(result.content.clone())?;
        Ok(result)
    }

    /// Generate text with system message (for chat-like interactions)
    async fn generate_with_system(
        &self,
        system_message: &str,
        user_message: &str,
        options: &GenerationOptions,
    ) -> Result<GenerationResult, AIError> {
        // Default implementation combines system and user messages
        let combined_prompt = format!("System: {}\n\nUser: {}", system_message, user_message);
        self.generate(&combined_prompt, options).await
    }

    /// Multi-turn chat using OpenAI-style message roles.
    async fn generate_chat(
        &self,
        messages: &[ChatMessage],
        options: &GenerationOptions,
    ) -> Result<GenerationResult, AIError> {
        let mut prompt = String::new();
        for msg in messages {
            prompt.push_str(&format!("{}: {}\n", msg.role, msg.content));
        }
        self.generate(&prompt, options).await
    }

    /// Streaming multi-turn chat.
    async fn generate_chat_stream(
        &self,
        messages: &[ChatMessage],
        options: &GenerationOptions,
        on_chunk: Box<dyn FnMut(String) -> Result<(), AIError> + Send>,
    ) -> Result<GenerationResult, AIError> {
        let mut prompt = String::new();
        for msg in messages {
            prompt.push_str(&format!("{}: {}\n", msg.role, msg.content));
        }
        self.generate_stream(&prompt, options, on_chunk).await
    }

    /// Get available models for this provider
    async fn get_available_models(&self) -> Result<Vec<String>, AIError>;

    /// Get the default model for this provider
    fn default_model(&self) -> &str;

    /// Check configuration status - returns what's missing
    fn check_configuration(&self) -> ConfigurationStatus;

    /// Update configuration dynamically
    fn update_config(&mut self, config: ProviderConfig) -> Result<(), AIError>;
}
