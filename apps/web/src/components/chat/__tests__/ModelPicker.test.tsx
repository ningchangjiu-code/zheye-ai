import React from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, expect, it, vi } from "vitest";
import { useAgentStream } from "../../../hooks/useAgentStream";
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

vi.mock("../../../lib/api", () => ({ authApi: { getModelConnection: async () => data } }));

function Harness() {
  const { startStream } = useAgentStream("project");
  return <>
    <ModelPicker isMobile={false} sessionId="session" />
    <button onClick={() => startStream({ message: "hello", metadata: { entry: "typed" } })}>send test</button>
  </>;
}

afterEach(() => vi.unstubAllGlobals());

it("sends the chosen connection and effort to the real stream endpoint and receives usage", async () => {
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
