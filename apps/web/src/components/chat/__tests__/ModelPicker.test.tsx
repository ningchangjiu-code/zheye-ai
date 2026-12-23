import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { useAgentStream } from "../../../hooks/useAgentStream";
import { modelMetadata } from "../../../lib/modelSelection";
import { ModelPicker } from "../ModelPicker";

const data = {
  active_id: "first",
  profiles: [
    { id: "first", model: "demo", provider: "local", api_key_set: true, reasoning_efforts: [] },
    {
      id: "second", model: "gpt-5", provider: "custom", api_key_set: true, reasoning_efforts: ["medium", "high"],
      supports_vision: true, supports_tools: true, context_window: 400000,
    },
  ],
};

const api = vi.hoisted(() => ({ getModelConnection: vi.fn(), listConnectionModels: vi.fn() }));
vi.mock("../../../lib/api", () => ({ authApi: api }));

function Harness() {
  const { startStream } = useAgentStream("project");
  return <>
    <ModelPicker isMobile={false} sessionId="session" />
    <button onClick={() => startStream({ message: "hello", metadata: { entry: "typed" } })}>send test</button>
  </>;
}

afterEach(() => vi.unstubAllGlobals());

it("sends the chosen connection and effort to the real stream endpoint and receives usage", async () => {
  api.getModelConnection.mockResolvedValue(data);
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => new Response(
    'event: done\ndata: {"session_id":"session","prompt_tokens":426,"served_model":"gpt-5"}\n\n',
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  ));
  vi.stubGlobal("fetch", fetch);
  render(<QueryClientProvider client={new QueryClient()}><Harness /></QueryClientProvider>);
  fireEvent.click(await screen.findByText("demo"));
  fireEvent.click(screen.getByText("gpt-5"));
  fireEvent.change(await screen.findByTestId("model-effort"), { target: { value: "medium" } });
  await act(async () => { fireEvent.click(screen.getByText("send test")); });
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  const request = fetch.mock.calls.find(([url]) => String(url).endsWith("/api/v1/agent/stream"));
  expect(JSON.parse(String(request?.[1].body)).metadata).toMatchObject({
    entry: "typed", model_connection_id: "second", model_provider: "custom", model: "gpt-5", reasoning_effort: "medium",
  });
  expect(await screen.findByText(/426/)).toBeInTheDocument();
});


it("refreshes a saved alias and selects a returned model on the same connection", async () => {
  const client = new QueryClient();
  const legacy = { ...data.profiles[0], supports_tools: false, id: "legacy", model: "GPT", base_url: "https://example.com/v1" };
  const available = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [
    "gateway-" + i, { supports_tools: i === 9, supports_vision: false, reasoning_efforts: [] },
  ]));
  api.getModelConnection.mockResolvedValueOnce({ profiles: [legacy] })
    .mockResolvedValue({ profiles: [{ ...legacy, available_models: available }] });
  api.listConnectionModels.mockResolvedValue({ models: Object.keys(available) });
  render(<QueryClientProvider client={client}><ModelPicker isMobile={false} /></QueryClientProvider>);
  fireEvent.click(await screen.findByText("GPT"));
  expect(screen.getByText(/^(仅对话|Chat only)$/)).toBeVisible();
  expect(screen.getByText(/仅能对话，无法读写作品文件|cannot use tools/)).toBeVisible();
  fireEvent.click(screen.getByTestId("model-refresh"));
  fireEvent.click(await screen.findByText("gateway-9"));
  expect(api.listConnectionModels).toHaveBeenCalledWith({ connection_id: "legacy", base_url: legacy.base_url });
  expect(modelMetadata(client)).toMatchObject({ model_connection_id: "legacy", model: "gateway-9" });
  expect(screen.getByText("gateway-0")).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByText(/^(仅对话|Chat only)$/)).toBeNull());
});
