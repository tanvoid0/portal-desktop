import { invoke } from '$lib/backend';

export interface OllamaServiceStatus {
  running: boolean;
  version?: string;
  port?: number;
}

export const ollamaApi = {
  getServiceStatus() {
    return invoke<OllamaServiceStatus>('get_service_status', {
      sdkType: 'ollama',
    });
  },

  getVersions() {
    return invoke<string[]>('get_ollama_versions');
  },

  getModels() {
    return invoke<unknown[]>('get_ollama_models');
  },

  /** Model families keyed by category — the Rust side returns a map, not a list. */
  getAvailableModels() {
    return invoke<Record<string, unknown[]>>('get_available_ollama_models');
  },

  installModel(modelName: string) {
    return invoke('install_ollama_model', { modelName });
  },

  removeModel(modelName: string) {
    return invoke('remove_ollama_model', { modelName });
  },

  startService() {
    return invoke('start_service', { sdkType: 'ollama' });
  },

  stopService() {
    return invoke('stop_service', { sdkType: 'ollama' });
  },

  checkUpdates() {
    return invoke('check_ollama_updates');
  },

  update() {
    return invoke('update_ollama');
  },
};
