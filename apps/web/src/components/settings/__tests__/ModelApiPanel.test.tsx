import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ModelApiPanel } from "../ModelApiPanel";

const apiState = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
}));

vi.mock("../../../lib/api", () => ({
  authApi: {
    getModelConnection: apiState.get,
    updateModelConnection: apiState.update,
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { resolvedLanguage: "zh" } }),
}));

describe("ModelApiPanel", () => {
  beforeEach(() => {
    apiState.get.mockReset();
    apiState.update.mockReset();
    apiState.get.mockResolvedValue({
      provider: "deepseek",
      base_url: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      api_key_set: true,
      api_key_hint: "sk-a…b123",
      updated_at: "2026-12-22T00:00:00Z",
    });
    apiState.update.mockImplementation(async (value) => ({
      provider: value.provider,
      base_url: value.base_url,
      model: value.model,
      api_key_set: Boolean(value.api_key) || !value.clear_api_key,
      api_key_hint: value.api_key ? "sk-n…key1" : "sk-a…b123",
      updated_at: "2026-12-22T00:01:00Z",
    }));
  });

  it("loads saved connection details and persists edits without resending the masked key", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><ModelApiPanel /></QueryClientProvider>);

    const provider = await screen.findByDisplayValue("deepseek");
    fireEvent.change(provider, { target: { value: "my-gateway" } });
    fireEvent.click(screen.getByRole("button", { name: "保存模型连接" }));

    await waitFor(() => expect(apiState.update).toHaveBeenCalledWith({
      provider: "my-gateway",
      base_url: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
      clear_api_key: false,
    }));
    expect(screen.getByText("模型连接已保存。")).toBeInTheDocument();
  });
});
