use super::super::CredentialError;
use base64::{engine::general_purpose, Engine as _};
/**
 * Encryption Service - Handles credential encryption/decryption
 */
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
use ring::rand::{SecureRandom, SystemRandom};
use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// PBKDF2 rounds for deriving a key from the master password. Recovery-key
/// wraps use HKDF instead (see `hkdf_key`) since that input is already
/// high-entropy and doesn't need the iteration cost.
pub const PBKDF2_ITERATIONS: u32 = 600_000;

#[derive(Debug, Clone)]
pub struct EncryptionService {
    rng: Arc<SystemRandom>,
}

impl Default for EncryptionService {
    fn default() -> Self {
        Self::new()
    }
}

impl EncryptionService {
    pub fn new() -> Self {
        Self {
            rng: Arc::new(SystemRandom::new()),
        }
    }

    /// Encrypt a plaintext value
    pub fn encrypt(
        &self,
        plaintext: &str,
        key: &[u8],
    ) -> Result<EncryptionResult, CredentialError> {
        let unbound_key = UnboundKey::new(&AES_256_GCM, key)
            .map_err(|e| CredentialError::EncryptionFailed(e.to_string()))?;

        let nonce_bytes = self.generate_nonce()?;
        let nonce = Nonce::try_assume_unique_for_key(&nonce_bytes)
            .map_err(|e| CredentialError::EncryptionFailed(e.to_string()))?;

        let less_safe_key = LessSafeKey::new(unbound_key);
        let mut ciphertext = plaintext.as_bytes().to_vec();
        let tag = less_safe_key
            .seal_in_place_separate_tag(nonce, Aad::empty(), &mut ciphertext)
            .map_err(|e| CredentialError::EncryptionFailed(e.to_string()))?;

        ciphertext.extend_from_slice(tag.as_ref());

        Ok(EncryptionResult {
            encrypted: general_purpose::STANDARD.encode(&ciphertext),
            iv: general_purpose::STANDARD.encode(nonce_bytes),
            tag: general_purpose::STANDARD.encode(tag.as_ref()),
            algorithm: "AES-256-GCM".to_string(),
        })
    }

    /// Decrypt an encrypted value
    pub fn decrypt(&self, request: DecryptionRequest) -> Result<String, CredentialError> {
        let unbound_key = UnboundKey::new(&AES_256_GCM, &request.key)
            .map_err(|e| CredentialError::DecryptionFailed(e.to_string()))?;

        let nonce_bytes = general_purpose::STANDARD
            .decode(&request.iv)
            .map_err(|e| CredentialError::DecryptionFailed(e.to_string()))?;
        let nonce = Nonce::try_assume_unique_for_key(&nonce_bytes)
            .map_err(|e| CredentialError::DecryptionFailed(e.to_string()))?;

        let less_safe_key = LessSafeKey::new(unbound_key);
        let mut ciphertext = general_purpose::STANDARD
            .decode(&request.encrypted)
            .map_err(|e| CredentialError::DecryptionFailed(e.to_string()))?;

        let plaintext = less_safe_key
            .open_in_place(nonce, Aad::empty(), &mut ciphertext)
            .map_err(|e| CredentialError::DecryptionFailed(e.to_string()))?;

        String::from_utf8(plaintext.to_vec())
            .map_err(|e| CredentialError::DecryptionFailed(e.to_string()))
    }

    /// Generate a random nonce
    fn generate_nonce(&self) -> Result<[u8; 12], CredentialError> {
        let mut nonce = [0u8; 12];
        self.rng
            .fill(&mut nonce)
            .map_err(|e| CredentialError::EncryptionFailed(e.to_string()))?;
        Ok(nonce)
    }

    /// Derive key from password using PBKDF2
    pub fn derive_key(
        &self,
        password: &str,
        salt: &[u8],
        iterations: u32,
    ) -> Result<[u8; 32], CredentialError> {
        use ring::pbkdf2;

        let mut key = [0u8; 32];
        pbkdf2::derive(
            pbkdf2::PBKDF2_HMAC_SHA256,
            std::num::NonZeroU32::new(iterations).unwrap(),
            salt,
            password.as_bytes(),
            &mut key,
        );

        Ok(key)
    }

    /// Generate a random 32-byte salt.
    pub fn generate_salt(&self) -> Result<[u8; 32], CredentialError> {
        let bytes = self.generate_bytes(32)?;
        let mut salt = [0u8; 32];
        salt.copy_from_slice(&bytes);
        Ok(salt)
    }

    /// Generate `len` cryptographically random bytes.
    pub fn generate_bytes(&self, len: usize) -> Result<Vec<u8>, CredentialError> {
        let mut bytes = vec![0u8; len];
        self.rng
            .fill(&mut bytes)
            .map_err(|e| CredentialError::EncryptionFailed(e.to_string()))?;
        Ok(bytes)
    }

    /// Derive a 32-byte key via HKDF-SHA256 (extract-then-expand). Used to
    /// wrap the master key under the recovery key.
    pub fn hkdf_key(
        &self,
        ikm: &[u8],
        salt: &[u8],
        info: &[u8],
    ) -> Result<[u8; 32], CredentialError> {
        use ring::hkdf;

        struct Len32;
        impl hkdf::KeyType for Len32 {
            fn len(&self) -> usize {
                32
            }
        }

        let prk = hkdf::Salt::new(hkdf::HKDF_SHA256, salt).extract(ikm);
        let info = [info];
        let okm = prk
            .expand(&info, Len32)
            .map_err(|e| CredentialError::EncryptionFailed(e.to_string()))?;
        let mut key = [0u8; 32];
        okm.fill(&mut key)
            .map_err(|e| CredentialError::EncryptionFailed(e.to_string()))?;
        Ok(key)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EncryptionResult {
    pub encrypted: String,
    pub iv: String,
    pub tag: String,
    pub algorithm: String,
}

#[derive(Debug, Clone)]
#[allow(dead_code)] // tag and algorithm are stored but not used in current decrypt implementation
pub struct DecryptionRequest {
    pub encrypted: String,
    pub iv: String,
    pub tag: String,
    pub algorithm: String,
    pub key: [u8; 32],
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypt_decrypt_round_trip() {
        let service = EncryptionService::new();
        let key: [u8; 32] = *b"01234567890123456789012345678901";
        let plaintext = "portal-desktop-secret";

        let encrypted = service
            .encrypt(plaintext, &key)
            .expect("encrypt should succeed");

        let decrypted = service
            .decrypt(DecryptionRequest {
                encrypted: encrypted.encrypted,
                iv: encrypted.iv,
                tag: encrypted.tag,
                algorithm: encrypted.algorithm,
                key,
            })
            .expect("decrypt should succeed");

        assert_eq!(decrypted, plaintext);
    }

    #[test]
    fn derive_key_is_deterministic_for_same_inputs() {
        let service = EncryptionService::new();
        let salt = [1u8; 32];

        let key_a = service
            .derive_key("password", &salt, 10_000)
            .expect("derive key");
        let key_b = service
            .derive_key("password", &salt, 10_000)
            .expect("derive key");

        assert_eq!(key_a, key_b);
    }
}
