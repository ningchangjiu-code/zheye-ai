import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ModelApiPanel } from "../ModelApiPanel";

const apiState = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  listModels: vi.fn(),
}));

vi.mock("../../../lib/api", () => ({
  authApi: {
    getModelConnection: apiState.get,
    updateModelConnection: apiState.update,
    listConnectionModels: apiState.listModels,
  },
}));

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ i18n: { resolvedLanguage: "zh" } }),
}));

describe("ModelApiPanel", () => {
  beforeEach(() => {
    apiState.get.mockReset();
    apiState.update.mockReset();
    apiState.listModels.mockReset();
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

  it("saves a first connection without a provider label and lets the author replace a partial model ID", async () => {
    apiState.get.mockResolvedValue({ provider: null, base_url: null, model: null, api_key_set: false });
    apiState.listModels.mockResolvedValue({ models: ["gpt-one", "gpt-two"] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><ModelApiPanel /></QueryClientProvider>);

    fireEvent.change(await screen.findByLabelText("Base URL"), { target: { value: "https://gateway.example.com" } });
    fireEvent.change(screen.getByLabelText("API Key"), { target: { value: "sk-new-key" } });
    fireEvent.change(screen.getByLabelText("模型名称"), { target: { value: "GPT" } });
    fireEvent.click(screen.getByRole("button", { name: "测试连接并获取模型" }));
    await screen.findByText(/获取到 2 个模型/);

    const submit = screen.getByRole("button", { name: "保存模型连接" });
    expect(submit).toBeEnabled();
    expect(screen.getByLabelText(/服务商/)).not.toBeRequired();
    const models = screen.getByRole("combobox", { name: "模型名称" });
    expect(models).toHaveValue("GPT");
    fireEvent.change(models, { target: { value: "gpt-two" } });
    fireEvent.click(submit);
    await screen.findByText("模型连接已保存。");
    expect(apiState.update).toHaveBeenCalledWith({
      provider: "gateway.example.com",
      base_url: "https://gateway.example.com",
      model: "gpt-two",
      api_key: "sk-new-key",
      clear_api_key: false,
    });
    expect(screen.getByLabelText("API Key")).toHaveValue("");
  });

  it("checks an unsaved endpoint with the entered key and offers returned model IDs", async () => {
    apiState.listModels.mockResolvedValue({ models: ["deepseek-chat", "deepseek-reasoner"] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><ModelApiPanel /></QueryClientProvider>);

    fireEvent.change(await screen.findByLabelText("API Key"), { target: { value: "sk-new-key" } });
    fireEvent.click(screen.getByRole("button", { name: "测试连接并获取模型" }));

    await waitFor(() => expect(apiState.listModels).toHaveBeenCalledWith({
      base_url: "https://api.deepseek.com/v1",
      api_key: "sk-new-key",
    }));
    expect(await screen.findByRole("option", { name: "deepseek-reasoner" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/服务商/), { target: { value: "other" } });
    fireEvent.click(screen.getByRole("button", { name: "手动填写" }));
    fireEvent.change(screen.getByLabelText("模型名称"), { target: { value: "private-id" } });
    fireEvent.click(screen.getByRole("button", { name: "保存模型连接" }));
    await screen.findByText("模型连接已保存。");
    expect(apiState.update).toHaveBeenCalledWith(expect.objectContaining({ model: "private-id" }));
  });

  it("invalidates the list and requires a fresh key when changing a saved endpoint", async () => {
    apiState.listModels.mockResolvedValue({ models: ["deepseek-chat"] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><ModelApiPanel /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole("button", { name: "测试连接并获取模型" }));
    await screen.findByRole("option", { name: "deepseek-chat" });
    fireEvent.change(screen.getByLabelText("Base URL"), { target: { value: "https://other.example.com" } });
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存模型连接" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "测试连接并获取模型" })).toBeDisabled();
  });

  it("guards an unsaved key until saving succeeds, including a failed attempt", async () => {
    const onDraftState = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><ModelApiPanel onDraftState={onDraftState} /></QueryClientProvider>);
    const key = await screen.findByLabelText("API Key");
    const leaving = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    expect(leaving()).toBe(true);
    fireEvent.change(key, { target: { value: "sk-new-key" } });
    expect(onDraftState).toHaveBeenLastCalledWith("dirty");
    expect(leaving()).toBe(false);
    apiState.update.mockRejectedValueOnce(new Error("Offline"));
    const submit = screen.getByRole("button", { name: "保存模型连接" });
    fireEvent.click(submit);
    await screen.findByRole("alert");
    expect(onDraftState).toHaveBeenLastCalledWith("dirty");
    expect(key).toHaveValue("sk-new-key");
    fireEvent.click(submit);
    await screen.findByText("模型连接已保存。");
    expect(onDraftState).toHaveBeenLastCalledWith("clean");
    expect(leaving()).toBe(true);
  });
});
