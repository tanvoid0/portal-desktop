import { invoke } from '$lib/backend';

export const podApi = {
  getLogs(params: {
    namespace: string;
    podName: string;
    container?: string | null;
    follow?: boolean;
    tailLines?: number | null;
  }) {
    return invoke<string>('k8s_get_pod_logs', {
      namespace: params.namespace,
      podName: params.podName,
      container: params.container ?? null,
      follow: params.follow ?? false,
      tailLines: params.tailLines ?? null,
    });
  },

  getYaml(namespace: string, podName: string) {
    return invoke<string>('k8s_get_pod_yaml', { namespace, podName });
  },

  getMetrics(namespace: string, podName: string) {
    return invoke<unknown>('k8s_get_pod_metrics', { namespace, podName });
  },

  deletePod(namespace: string, podName: string) {
    return invoke('k8s_delete_pod', { namespace, podName });
  },

  startPortForward(params: {
    namespace: string;
    podName: string;
    localPort: number;
    remotePort: number;
  }) {
    return invoke('k8s_start_port_forward', params);
  },

  stopPortForward(id: string) {
    return invoke('k8s_stop_port_forward', { id });
  },

  listPortForwards() {
    return invoke<unknown[]>('k8s_list_port_forwards');
  },
};
