import { describe, expect, it, vi, beforeEach } from "vitest";
import { writingContextApi } from "../apiModules/writingContextApi";

const mockGet = vi.fn();

vi.mock("../apiClient", () => ({
  api: { get: (...args: unknown[]) => mockGet(...args) },
}));

describe("writingContextApi", () => {
  beforeEach(() => vi.clearAllMocks());

  it("requests project context with query and focus file", async () => {
    mockGet.mockResolvedValue({ items: [], refs: [], total_available: 0, returned: 0, token_estimate: 0 });
    const controller = new AbortController();
    await writingContextApi.get("project/1", {
      query: "  角色  ",
      fileId: "file/2",
      limit: 16,
      signal: controller.signal,
    });

    expect(mockGet).toHaveBeenCalledWith(
      "/api/v1/projects/project/1/writing-context?query=%E8%A7%92%E8%89%B2&file_id=file%2F2&limit=16",
      { signal: controller.signal },
    );
  });

  it("omits empty optional parameters", async () => {
    mockGet.mockResolvedValue({ items: [], refs: [], total_available: 0, returned: 0, token_estimate: 0 });
    await writingContextApi.get("project-1");
    expect(mockGet).toHaveBeenCalledWith("/api/v1/projects/project-1/writing-context", undefined);
  });
});

