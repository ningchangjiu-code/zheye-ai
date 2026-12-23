import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ResourceExplorer } from "../ResourceExplorer";

const mock = vi.hoisted(() => ({
  update: vi.fn().mockResolvedValue({}),
  refresh: vi.fn(),
  add: vi.fn().mockReturnValue(true),
}));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh" } }),
}));
vi.mock("../../../lib/api", () => ({ fileApi: { update: mock.update } }));
vi.mock("../../../contexts/ProjectContext", () => ({
  useProject: () => ({ currentProjectId: "work", currentProject: { name: "示例作品" } }),
}));
vi.mock("../../../contexts/FileSearchContext", () => ({
  useFileSearchContext: () => ({ isSearchOpen: false, closeSearch: vi.fn() }),
}));
vi.mock("../../../contexts/MaterialAttachmentContext", () => ({
  useMaterialAttachment: () => ({ addMaterial: mock.add, isMaterialAttached: () => false }),
}));
vi.mock("../../../hooks/useFileTree", () => ({
  useFileTree: () => ({
    tree: [
      { id: "folder", title: "人物", file_type: "folder", children: [
        { id: "character", title: "陈安", file_type: "character", metadata: { folio_status: "candidate" } },
      ] },
      { id: "old-folder", title: "章节", file_type: "folder", metadata: { folder_type: "draft" }, children: [
        { id: "chapter", title: "生日快乐", file_type: "draft" },
      ] },
    ],
    expandedFolders: new Set(["folder", "old-folder"]),
    loadData: mock.refresh,
  }),
}));

describe("workspace resources", () => {
  it("recognizes old manuscript folders and exposes imports in the embedded sidebar", () => {
    render(<ResourceExplorer view="chapters" />);
    expect(screen.getByText("生日快乐")).toBeVisible();
    expect(screen.getByLabelText("editor:resourceExplorer.importZip")).toBeEnabled();
    expect(screen.getByLabelText("editor:resourceExplorer.importFolder")).toBeEnabled();
    expect(screen.getByLabelText("editor:resourceExplorer.batchSelect")).toBeEnabled();
  });

  it("updates only the selected file's status and reloads its tree", async () => {
    render(<ResourceExplorer view="all" />);
    expect(screen.queryByText("生日快乐")).toBeNull();
    fireEvent.click(screen.getAllByLabelText("editor:resourceExplorer.moreActions")[1]);
    const status = screen.getByRole("combobox", { name: "资料状态" });
    expect(status).toHaveValue("candidate");
    fireEvent.change(status, { target: { value: "discussion" } });
    expect(mock.update).toHaveBeenCalledWith("character", { metadata: { folio_status: "discussion" } }, { includeContent: false });
    await waitFor(() => expect(mock.refresh).toHaveBeenCalled());
  });

  it("attaches a folder to chat using its project file ID", () => {
    render(<ResourceExplorer view="all" />);
    fireEvent.click(screen.getAllByLabelText("editor:resourceExplorer.moreActions")[0]);
    fireEvent.click(screen.getByRole("menuitem", { name: "和 AI 讨论" }));
    expect(mock.add).toHaveBeenCalledWith("folder", "人物");
  });
});
