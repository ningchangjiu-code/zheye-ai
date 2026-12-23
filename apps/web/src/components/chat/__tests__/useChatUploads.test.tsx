import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { useChatUploads } from "../useChatUploads";

const upload = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/apiClient", () => ({
  authenticatedFetch: upload,
  readApiError: async () => new Error("损坏"),
}));

function Panel({ project, scope }: {project: string; scope?: string}) {
  const uploads = useChatUploads(project, "alice", scope);
  return (
    <div data-testid="surface" {...uploads.events}>
      <input placeholder="message" />
      <span>{uploads.dragging ? "drop" : ""}</span>
      {uploads.items.map(item => <button key={item.key} onClick={() => uploads.remove(item)}>
        {item.file.name} {item.error || item.parsed?.id}
      </button>)}
    </div>
  );
}

it("finishes an upload in its original conversation while another session is open", async () => {
  const { rerender } = render(<Panel project="book" scope="one" />);
  let finish!: (value: unknown) => void;
  upload.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const surface = screen.getByTestId("surface");
  fireEvent.drop(surface, { dataTransfer: { types: ["Files"], files: [new File(["情节"], "a.md")] } });
  rerender(<Panel project="book" scope="two" />);
  await act(async () => finish({ ok: true, json: async () => ({ id: "ready", entries: [] }) }));
  expect(screen.queryByText("a.md ready")).toBeNull();
  rerender(<Panel project="book" scope="one" />);
  expect(screen.getByText("a.md ready")).toBeVisible();
});

it("accepts multi-drop and clipboard files, ignores text and isolates a late response", async () => {
  const { rerender } = render(<Panel project="p" />);
  let finish!: (value: unknown) => void;
  const delayed = new Promise(resolve => { finish = resolve; });
  upload.mockImplementationOnce(() => delayed)
    .mockResolvedValueOnce({ ok: false })
    .mockResolvedValue({ ok: true, json: async () => ({ id: "stored", entries: [] }) });
  const surface = screen.getByTestId("surface");
  const dataTransfer = { types: ["Files"], files: [new File(["a"], "a.md"), new File(["b"], "b.md")] };
  fireEvent.dragEnter(surface, { dataTransfer });
  expect(screen.getByText("drop")).toBeTruthy();
  fireEvent.drop(surface, { dataTransfer });
  expect(screen.queryByText("drop")).toBeNull();
  await waitFor(() => expect(screen.getByText("b.md 损坏")).toBeTruthy());
  const input = screen.getByPlaceholderText("message");
  expect(fireEvent.paste(input, { clipboardData: { files: [], items: [] } })).toBe(true);
  expect(fireEvent.paste(input, { clipboardData: { files: [new File(["c"], "c.png")] } })).toBe(false);
  await waitFor(() => expect(screen.getByText("c.png stored")).toBeTruthy());
  fireEvent.click(screen.getByText("b.md 损坏"));
  rerender(<Panel project="q" />);
  await act(async () => finish({ ok: true, json: async () => ({ id: "late", entries: [] }) }));
  expect(screen.queryAllByRole("button")).toHaveLength(0);
});
