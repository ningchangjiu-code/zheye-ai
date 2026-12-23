import { ThreadActivity } from "../components/chat/ThreadActivity";
import React, { useState, useEffect, useMemo, useRef, useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { logger } from "../lib/logger";
import { Book, Sparkles } from "../components/icons";
import { DashboardPageHeader } from "../components/dashboard/DashboardPageHeader";
import { DashboardSearchBar } from "../components/dashboard/DashboardSearchBar";
import { DashboardEmptyState } from "../components/dashboard/DashboardEmptyState";
import { ProjectCard } from "../components/dashboard/ProjectCard";
import { ProjectDeleteConfirmDialog } from "../components/dashboard/ProjectDeleteConfirmDialog";
import { filterAndSortProjects, useProjectDeleteDialog } from "../hooks/useProjectList";
import { Button } from "../components/ui/Button";
import { ApiError } from "../lib/apiClient";
import { handleApiError } from "../lib/errorHandler";
import { toast } from "../lib/toast";
import { useAuth } from "../contexts/AuthContext";
import { useProject } from "../contexts/ProjectContext";
import { useProjectsProgress } from "../hooks/useProjectsProgress";
import { preloadRoute } from "../hooks/usePreloadRoute";
import { getLastOpenedFile } from "../lib/lastOpenedFile";
import {
  BOOTSTRAP_DEFAULT_CHAT_LIMIT,
  isProjectBootstrapAvailable,
  startProjectBootstrap,
} from "../lib/workbenchBootstrap";
import type { Project, ProjectType } from "../types";
import { useIsMobile, useIsTablet } from "../hooks/useMediaQuery";
import { reportActivationEvent } from "../lib/activationEvents";
import { FirstWorkEntry } from "../components/dashboard/FirstWorkEntry";
import { untouchedFirstWork, useFirstWork } from "../hooks/useFirstWork";
import { firstWorkQueryKey, type FirstWorkState } from "../lib/firstWorkApi";
import { MAX_AGENT_MESSAGE_CHARS } from "../lib/agentLimits";
import { UploadProgressBar } from "../components/UploadProgressBar";
import { DRAFT_IMPORT_ACCEPT, useDraftImport } from "../hooks/useDraftImport";
import { requestChatOnOpen } from "../lib/pendingInspiration";
import { Upload } from "lucide-react";
import { DashboardBannerSlot } from "../components/announcements/DashboardBannerSlot";

/** A default name the author already uses gets the next number (「我的小说 2」), so the list never shows twins. */
function uniqueWorkName(base: string, projects: ReadonlyArray<{ name: string }>): string {
  const taken = new Set(projects.map((project) => project.name.trim()));
  if (!taken.has(base)) return base;
  let number = 2;
  while (taken.has(`${base} ${number}`)) number += 1;
  return `${base} ${number}`;
}

interface DashboardInspirationComposerProps {
  isMobile: boolean;
  projects: Project[];
  activeTab: ProjectType;
  startInFirstWork: { projectId: string; fileId: string } | null;
  contextCreateProject: (name: string, description?: string, projectType?: ProjectType) => Promise<Project>;
}

/**
 * Isolated composer holding `inspiration` keystroke state so typing in the
 * textarea never re-renders the Dashboard header or ProjectCard grid.
 */
const DashboardInspirationComposer = React.memo(function DashboardInspirationComposer({
  isMobile,
  projects,
  activeTab,
  startInFirstWork,
  contextCreateProject,
}: DashboardInspirationComposerProps) {
  const { t } = useTranslation(['dashboard', 'home', 'common', 'chat', 'materials']);
  const navigate = useNavigate();

  const [isQuickCreating, setIsQuickCreating] = useState(false);
  const draftInputRef = useRef<HTMLInputElement>(null);
  const { importFiles: importDrafts, isImporting: isImportingDrafts, progress: draftProgress } = useDraftImport();
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  const [inspiration, setInspiration] = useState("");
  const inspirationTooLong = inspiration.length > MAX_AGENT_MESSAGE_CHARS;

  /**
   * Import a manuscript as a new work without a model call. Picking happens first, so cancelling the
   * file picker creates nothing.
   */
  const handleImportDrafts = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (picked.length === 0 || isQuickCreating || isImportingDrafts) return;
    setIsQuickCreating(true);
    const stem = picked[0].name.replace(/\.(txt|md)$/i, "").trim().slice(0, 40);
    const name = uniqueWorkName(stem || t('defaults.untitled'), projects);
    try {
      const project = await contextCreateProject(name, undefined, activeTab);
      if (!project.id) {
        logger.error("Create project succeeded but missing project id:", project);
        toast.error(t('common:operationFailed'));
        return;
      }
      const { files: created } = await importDrafts(project.id, picked, "dashboard");
      // The author already went elsewhere: do not pull them back to the new work.
      if (!mountedRef.current) return;
      // A failed upload still opens the new work, where the empty state offers the import again.
      navigate(created.length ? `/project/${project.id}?file=${encodeURIComponent(created[0].id)}` : `/project/${project.id}`);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) toast.error(handleApiError(error));
    } finally {
      setIsQuickCreating(false);
    }
  };

  /** ChatPanel sends this as the work's first message when it opens (see lib/pendingInspiration). */
  const storeInspiration = (projectId: string, content: string) => {
    localStorage.setItem(
      `zenstory_inspiration_${projectId}`,
      JSON.stringify({ content, projectType: activeTab, timestamp: Date.now() })
    );
  };

  const handleQuickCreate = async () => {
    if (isQuickCreating || inspirationTooLong) return;

    const insp = inspiration.trim();
    if (startInFirstWork) {
      const { projectId, fileId } = startInFirstWork;
      try {
        if (insp) storeInspiration(projectId, insp);
        else if (isMobile) requestChatOnOpen(projectId);
      } catch (error) {
        // Storage full or blocked: keep the idea in the box rather than open without it.
        toast.error(handleApiError(error));
        return;
      }
      setInspiration("");
      navigate(`/project/${projectId}?file=${encodeURIComponent(fileId)}`);
      return;
    }

    setIsQuickCreating(true);
    const defaultName = uniqueWorkName(
      t('defaults.untitled'),
      projects,
    );

    try {
      // Use ProjectContext's createProject for unified state management
      const project = await contextCreateProject(defaultName, undefined, activeTab);
      const projectId = project.id;

      if (!projectId) {
        logger.error("Create project succeeded but missing project id:", project);
        toast.error(t('common:operationFailed'));
        return;
      }

      // No idea: phones open the new work on the AI tab, where its starter cards are.
      if (!insp && isMobile) requestChatOnOpen(projectId);

      // Store inspiration to localStorage for ChatPanel auto-send (if provided)
      if (insp) storeInspiration(projectId, insp);

      // Clean up form state
      setInspiration("");

      navigate(`/project/${projectId}`);
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 401)) toast.error(handleApiError(error));
    } finally {
      setIsQuickCreating(false);
    }
  };

  const resolvedInspirationPlaceholder = t("dashboard:inspiration.freeformPlaceholder", {
    defaultValue: "写下一点灵感，也可以直接开始写作",
  });

  return (
    <>
      {/* One quiet surface accepts an idea or starts a blank work. */}
      <div className="dashboard-composer" data-testid="dashboard-composer">
        <textarea
          placeholder={resolvedInspirationPlaceholder}
          data-testid="dashboard-inspiration-input"
          disabled={isQuickCreating}
          aria-label={t('inspiration.title')}
          aria-invalid={inspirationTooLong}
          aria-describedby={inspirationTooLong ? 'dashboard-inspiration-too-long' : undefined}
          className="dashboard-idea w-full resize-none bg-transparent text-base leading-7 text-[hsl(var(--text-primary))] placeholder:text-[hsl(var(--text-secondary))] disabled:cursor-not-allowed disabled:opacity-60"
          value={inspiration}
          onChange={(e) => setInspiration(e.target.value)}
          onKeyDown={(e) => {
            // Phones: the keyboard's return key adds a line instead of creating a half-written work.
            if (!isMobile && e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
              e.preventDefault();
              void handleQuickCreate();
            }
          }}
        />
        {inspirationTooLong && (
          <p id="dashboard-inspiration-too-long" role="alert" className="px-1 pb-3 text-sm tabular-nums text-[hsl(var(--error-text))] motion-error-shake">
            {t('chat:input.tooLong', { count: inspiration.length, max: MAX_AGENT_MESSAGE_CHARS })}
          </p>
        )}
        <div className="dashboard-composer-footer justify-end">
          <Button
            onClick={() => void handleQuickCreate()}
            isLoading={isQuickCreating}
            disabled={inspirationTooLong}
            loadingText={t('common.creatingProject', { defaultValue: '正在创建项目…' })}
            size={isMobile ? "touch" : "md"}
            leftIcon={<Sparkles className="h-4 w-4" />}
            className="dashboard-create-action shrink-0 min-w-[128px]"
            data-testid="create-project-button"
          >
            {t('common.createButton')}
          </Button>
        </div>
      </div>

      <UploadProgressBar progress={draftProgress} />
      {/* Authors who arrive with a manuscript start from it instead of an idea. */}
      <div className="mt-3 mb-8 flex items-center justify-start">
        <input
          ref={draftInputRef}
          type="file"
          accept={DRAFT_IMPORT_ACCEPT}
          multiple
          className="hidden"
          aria-label={t('importDrafts')}
          data-testid="dashboard-import-input"
          onChange={(event) => { void handleImportDrafts(event); }}
        />
        <button
          type="button"
          data-testid="dashboard-import-drafts"
          onClick={() => draftInputRef.current?.click()}
          disabled={isQuickCreating || isImportingDrafts}
          className="inline-flex min-h-[44px] md:min-h-0 md:py-1.5 items-center gap-1.5 rounded-lg px-2 text-xs text-[hsl(var(--text-secondary))] hover:bg-[hsl(var(--bg-tertiary))] hover:text-[hsl(var(--text-primary))] transition-colors disabled:opacity-50"
        >
          <Upload className="h-3.5 w-3.5 shrink-0" />
          {t('importDrafts')}
        </button>
        <button
          type="button"
          onClick={() => navigate("/dashboard/materials")}
          className="inline-flex min-h-[44px] md:min-h-0 md:py-1.5 items-center gap-1.5 rounded-lg px-2 text-xs text-[hsl(var(--text-secondary))] hover:bg-[hsl(var(--bg-tertiary))] hover:text-[hsl(var(--text-primary))] transition-colors"
        >
          <Book className="h-3.5 w-3.5 shrink-0" />
          {t("materials:title", { defaultValue: "素材库" })}
        </button>
      </div>

    </>
  );
});

export default function DashboardHome() {
  const { t } = useTranslation(['dashboard', 'home', 'common', 'chat']);
  const navigate = useNavigate();
  const { user } = useAuth();
  const {
    projects,
    loading: projectsLoading,
    error: projectsError,
    createProject: contextCreateProject,
    deleteProject: contextDeleteProject,
    refreshProjects,
  } = useProject();
  const projectProgress = useProjectsProgress(projects.length);

  // Mobile and tablet detection
  const isMobile = useIsMobile();
  const isTablet = useIsTablet();
  const showDeleteAction = isMobile || isTablet;
  const userId = user?.id ?? null;

  // New-user funnel: the account reached the home page. The helper sends it once per account
  // (a later layout change does not resend) and stays silent on failure.
  useEffect(() => {
    void reportActivationEvent(userId, { event_name: "dashboard_viewed", is_mobile: isMobile });
  }, [userId, isMobile]);

  const queryClient = useQueryClient();
  // Keep the server-created first work's actual type when it is untouched.
  // Every later blank creation uses the general novel project type without asking the author to
  // classify an idea before they can write.
  const firstWork = useFirstWork(userId);
  const untouched = untouchedFirstWork(firstWork.data);
  // The server's type for the first work decides, so a click right after initialization (before
  // the project list has refreshed) still opens it; older servers omit it and the list decides.
  const untouchedType = untouched
    ? untouched.projectType ?? projects.find((project) => project.id === untouched.projectId)?.project_type ?? null
    : null;
  const activeTab: ProjectType = untouchedType ?? "novel";
  const startInFirstWork = untouched;
  const [searchQuery, setSearchQuery] = useState("");
  const {
    pendingDeleteProjectId,
    setPendingDeleteProjectId,
    deletingProject,
    closeDeleteDialog,
    confirmDelete,
  } = useProjectDeleteDialog(contextDeleteProject, {
    onDeleted: (projectId) => {
      if (firstWork.data?.project_id === projectId) {
        // A deleted first work must not keep 「开始创作」 pointing at it; the server state follows.
        queryClient.setQueryData<FirstWorkState>(firstWorkQueryKey(userId), (state) =>
          state ? { ...state, available: false } : state);
        void queryClient.invalidateQueries({ queryKey: firstWorkQueryKey(userId) });
      }
    },
  });

  const recentProjects = useMemo(
    () => filterAndSortProjects(projects, searchQuery),
    [projects, searchQuery],
  );

  const handleOpenProject = useCallback((projectId?: string) => {
    if (projectId) navigate(`/project/${projectId}`);
  }, [navigate]);

  const handleDeleteProject = useCallback((projectId?: string) => {
    if (projectId) {
      setPendingDeleteProjectId(projectId);
    }
  }, [setPendingDeleteProjectId]);

  const handlePrefetchProject = useCallback((projectId: string) => {
    preloadRoute(() => import("./ProjectEditor"), "/project");
    if (userId && isProjectBootstrapAvailable()) {
      void startProjectBootstrap(queryClient, {
        userId,
        projectId,
        fileId: getLastOpenedFile(userId, projectId),
        chatLimit: BOOTSTRAP_DEFAULT_CHAT_LIMIT,
      }).catch(() => {});
    }
  }, [queryClient, userId]);

  return (
    <>
      <section className="dashboard-start" aria-label={t("inspiration.title")}>
        {userId && <DashboardBannerSlot accountId={userId} />}
        {/* Header Section */}
        <DashboardPageHeader
          title={t('hero.greeting', { name: user?.nickname || user?.username || t('hero.defaultName') })}
          subtitle={t('hero.question')}
        />

        {/* No stored or picked type on this device: the server chooses from the onboarding persona. */}
        <FirstWorkEntry key={userId} userId={userId} preferredType={null}
          ideaGoesHere={Boolean(startInFirstWork)} onCreated={refreshProjects} />

        <DashboardInspirationComposer
          isMobile={isMobile}
          projects={projects}
          activeTab={activeTab}
          startInFirstWork={startInFirstWork}
          contextCreateProject={contextCreateProject}
        />
      </section>

      <ThreadActivity home />
      {/* Recent Projects Section */}
      <div className="mb-7">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-[hsl(var(--text-primary))]">
              {t('projects.recent')}
            </h2>
            <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-[hsl(var(--accent-primary)/0.1)] text-[hsl(var(--accent-primary))]">
              {searchQuery ? recentProjects.length : projects.length}
            </span>
          </div>
        </div>

        {projectsLoading ? (
          <div className={`grid ${isMobile ? "grid-cols-1" : isTablet ? "grid-cols-2" : "lg:grid-cols-3"} gap-3.5`}>
            {Array.from({ length: isMobile ? 2 : 3 }).map((_, index) => (
              <div
                key={`project-skeleton-${index}`}
                className="rounded-2xl border border-[hsl(var(--border-color))] bg-[hsl(var(--bg-secondary))] p-4"
              >
                <div className="h-4 w-2/3 rounded bg-[hsl(var(--bg-tertiary))] animate-pulse mb-3" />
                <div className="h-3 w-full rounded bg-[hsl(var(--bg-tertiary))] animate-pulse mb-2" />
                <div className="h-3 w-4/5 rounded bg-[hsl(var(--bg-tertiary))] animate-pulse" />
              </div>
            ))}
          </div>
        ) : projectsError ? (
          // A failed load must not read as "no projects yet" and invite a duplicate.
          <div role="alert" className="rounded-2xl border border-[hsl(var(--error)/0.3)] bg-[hsl(var(--error)/0.08)] p-6 text-center">
            <p className="mb-4 text-[hsl(var(--text-primary))]">{projectsError}</p>
            <Button variant="secondary" size={isMobile ? "touch" : "md"} onClick={() => void refreshProjects()}>
              {t('common.retry')}
            </Button>
          </div>
        ) : projects.length === 0 ? (
          <DashboardEmptyState
            icon={Book}
            title={t('projects.empty')}
            description={t('projects.emptyHint')}
          />
        ) : (
          <>
            {/* Search Bar (only show if more than 6 projects) */}
            {projects.length > 6 && (
              <DashboardSearchBar
                value={searchQuery}
                onChange={setSearchQuery}
                placeholder={t('projects.searchPlaceholder')}
                className="mb-5"
              />
            )}

            {recentProjects.length === 0 && (
              <DashboardEmptyState
                icon={Book}
                title={t('projects.noMatch')}
                description={t('projects.tryDifferent')}
                action={
                  searchQuery ? (
                    <Button
                      variant="secondary"
                      size={isMobile ? "touch" : "md"}
                      onClick={() => setSearchQuery("")}
                    >
                      {t('common:clearSearch')}
                    </Button>
                  ) : undefined
                }
              />
            )}

            {/* Project Cards Grid */}
            <div className={`grid ${isMobile ? "grid-cols-1" : isTablet ? "grid-cols-2" : "lg:grid-cols-3"} gap-3.5`}>
              {recentProjects.map((project) => (
                <ProjectCard
                  key={project.id}
                  project={project}
                  progress={project.id ? projectProgress.get(project.id) : undefined}
                  onOpen={handleOpenProject}
                  onDelete={handleDeleteProject}
                  onPrefetch={handlePrefetchProject}
                  alwaysShowDelete={showDeleteAction}
                  data-testid="project-card"
                />
              ))}
            </div>
          </>
        )}
      </div>

      <ProjectDeleteConfirmDialog
        open={pendingDeleteProjectId !== null}
        loading={deletingProject}
        onClose={closeDeleteDialog}
        onConfirm={confirmDelete}
      />

    </>
  );
}
