import "server-only";

const API = "https://console.neon.tech/api/v2";

export type NeonProject = {
  id: string;
  name: string;
  region_id: string;
  pg_version: number;
  history_retention_seconds: number;
  synthetic_storage_size: number;
  compute_last_active_at?: string;
  default_endpoint_settings?: {
    autoscaling_limit_min_cu?: number;
    autoscaling_limit_max_cu?: number;
    suspend_timeout_seconds?: number;
  };
};

export type NeonBranch = {
  id: string;
  name: string;
  current_state?: string;
  primary?: boolean;
  protected?: boolean;
  created_at?: string;
};

export type NeonEndpoint = {
  id: string;
  branch_id: string;
  type: "read_write" | "read_only";
  current_state?: string;
  autoscaling_limit_min_cu?: number;
  autoscaling_limit_max_cu?: number;
  suspend_timeout_seconds?: number;
  last_active?: string;
};

export type NeonLive = {
  project: NeonProject;
  branches: NeonBranch[];
  endpoints: NeonEndpoint[];
  readAt: number;
};

const configured = () => ({ key: process.env.NEON_API_KEY?.trim(), projectId: process.env.NEON_PROJECT_ID?.trim() });

async function read<T>(path: string, key: string): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    headers: { accept: "application/json", authorization: `Bearer ${key}` },
    cache: "no-store",
    signal: AbortSignal.timeout(5_000),
  });
  if (!response.ok) throw new Error(`Neon answered ${response.status}.`);
  return response.json() as Promise<T>;
}

/** Read-only control-plane status for Ops. The key and connection details never leave the server. */
export async function neonLive(): Promise<{ data?: NeonLive; problem?: string; configured: boolean }> {
  const { key, projectId } = configured();
  if (!key || !projectId) return { configured: false, problem: "Connect a project-scoped Neon API key to show control-plane settings. FloorTest uses it only for read requests." };
  try {
    const [project, branchData, endpointData] = await Promise.all([
      read<{ project: NeonProject }>(`/projects/${encodeURIComponent(projectId)}`, key),
      read<{ branches: NeonBranch[] }>(`/projects/${encodeURIComponent(projectId)}/branches`, key),
      read<{ endpoints: NeonEndpoint[] }>(`/projects/${encodeURIComponent(projectId)}/endpoints`, key),
    ]);
    return { configured: true, data: { project: project.project, branches: branchData.branches, endpoints: endpointData.endpoints, readAt: Date.now() } };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Neon could not be read.";
    return { configured: true, problem: message.replace(/Bearer\s+\S+/gi, "Bearer [redacted]") };
  }
}
