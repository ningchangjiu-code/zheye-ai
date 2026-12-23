import { getApiBase, getCurrentRequestLanguage, readApiError } from "../apiClient";
import type { Acquisition } from "../acquisition";
import type { LocaleLanguage } from "../localeNamespaces";
import { api } from "../apiClient";

/**
 * Authentication API endpoints.
 *
 * Handles user registration, login, OAuth flows, and email verification.
 * These endpoints do not require authentication (except token refresh).
 */
export const authApi = {
  getModelConnection: async () => {
    return api.get<ModelConnectionPreferences>("/api/auth/me/model-connection");
  },

  updateModelConnection: async (data: UpdateModelConnectionPreferences) => {
    return api.put<ModelConnectionPreferences>("/api/auth/me/model-connection", data);
  },

  deleteModelConnection: async (id: string) => {
    return api.delete<ModelConnectionPreferences>(`/api/auth/me/model-connection/${encodeURIComponent(id)}`);
  },

  listConnectionModels: async (data: ListConnectionModelsRequest) => {
    return api.post<ConnectionModelsResponse>("/api/auth/me/model-connection/models", data);
  },

  correctRegistrationEmail: async (data: {
    email: string;
    password: string;
    new_email: string;
    language: LocaleLanguage;
  }) => {
    const response = await fetch(`${getApiBase()}/api/auth/registration-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!response.ok) {
      throw await readApiError(response);
    }
    return response.json() as Promise<{ email: string; verification_sent: boolean }>;
  },

  register: async (data: {
    username?: string;
    email: string;
    password: string;
    language?: LocaleLanguage;
    acquisition?: Acquisition;
  }) => {
    const response = await fetch(`${getApiBase()}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!response.ok) {
      throw await readApiError(response);
    }
    return response.json();
  },

  login: async (username: string, password: string) => {
    const formData = new FormData();
    formData.append("username", username);
    formData.append("password", password);
    const response = await fetch(`${getApiBase()}/api/auth/login`, {
      method: "POST",
      body: formData,
    });
    if (!response.ok) {
      throw await readApiError(response);
    }
    return response.json();
  },

  verifyEmail: async (email: string, code: string) => {
    const response = await fetch(`${getApiBase()}/api/auth/verify-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, code }),
    });
    if (!response.ok) {
      throw await readApiError(response);
    }
    return response.json();
  },

  resendVerification: async (email: string, language?: LocaleLanguage) => {
    const resolvedLanguage = language ?? getCurrentRequestLanguage();
    const response = await fetch(`${getApiBase()}/api/auth/resend-verification`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept-Language": resolvedLanguage,
      },
      body: JSON.stringify({ email, language: resolvedLanguage }),
    });
    if (!response.ok) {
      throw await readApiError(response);
    }
    return response.json();
  },

  checkVerification: async (email: string) => {
    const response = await fetch(
      `${getApiBase()}/api/auth/check-verification?email=${encodeURIComponent(email)}`,
    );
    if (!response.ok) {
      throw await readApiError(response);
    }
    return response.json();
  },
};

export interface ModelCapabilities {
  supports_tools: boolean;
  supports_vision: boolean;
  reasoning_efforts: string[];
  context_window: number | null;
}

export interface ModelOption extends ModelCapabilities {
  available_models?: Record<string, ModelCapabilities>;
  id: string;
  provider: string;
  model: string;
  base_url: string | null;
  api_key_set: boolean;
  api_key_hint: string | null;
}

export interface ModelConnectionPreferences {
  active_id?: string | null;
  profiles?: ModelOption[];
  deployed?: ModelOption[];
  provider: string | null;
  base_url: string | null;
  model: string | null;
  api_key_set: boolean;
  api_key_hint: string | null;
  updated_at: string | null;
}

export interface UpdateModelConnectionPreferences {
  available_models?: string[];
  connection_id?: string;
  supports_tools?: boolean;
  supports_vision?: boolean;
  context_window?: number;
  provider: string;
  base_url: string;
  model: string;
  api_key?: string | null;
  clear_api_key?: boolean;
}

export interface ListConnectionModelsRequest {
  connection_id?: string;
  base_url: string;
  api_key?: string;
}

export interface ConnectionModelsResponse {
  models: string[];
}
