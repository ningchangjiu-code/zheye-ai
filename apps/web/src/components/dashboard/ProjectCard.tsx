import React from "react";
import { useTranslation } from "react-i18next";
import { Trash2 } from "../icons";
import { IconButton } from "../ui/IconButton";
import { ProjectProgressLine } from "../ProjectProgressLine";
import { RelativeTime } from "../RelativeTime";
import type { Project, ProjectProgress } from "../../types";

export interface ProjectCardProps {
  project: Project;
  progress: ProjectProgress | undefined;
  onOpen: (projectId?: string) => void;
  onDelete: (projectId?: string) => void;
  /** Optional intent-prefetch callback fired on primary pointer down. */
  onPrefetch?: (projectId: string) => void;
  /** Phones and tablets have no hover, so the delete button stays visible there. */
  alwaysShowDelete: boolean;
  "data-testid"?: string;
}

/**
 * The project card on the dashboard home and on "我的项目".
 *
 * A project title and its writing activity are the only visible metadata here. The
 * backend project type is retained for legacy folder and export behavior, but it does
 * not define a creative format that the author has to commit to in the interface.
 */
export const ProjectCard = React.memo(function ProjectCard({
  project,
  progress,
  onOpen,
  onDelete,
  onPrefetch,
  alwaysShowDelete,
  "data-testid": testId,
}: ProjectCardProps) {
  const { t } = useTranslation(["dashboard"]);
  const handlePointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !onPrefetch || !project.id) return;
    onPrefetch(project.id);
  };

  return (
    <article
      onClick={() => onOpen(project.id)}
      onPointerDown={handlePointerDown}
      className="group relative flex flex-col border-b border-[hsl(var(--separator-color))] px-1 py-4 cursor-pointer transition-colors duration-[var(--duration-fast)] ease-[var(--ease-standard)] hover:bg-[hsl(var(--bg-tertiary)/0.38)] first:border-t"
      data-testid={testId}
    >
      <button
        type="button"
        onClick={(event) => { event.stopPropagation(); onOpen(project.id); }}
        aria-label={t("dashboard:projects.openProject", { defaultValue: "打开项目「{{name}}」", name: project.name })}
        className="absolute inset-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[hsl(var(--accent-primary)/0.5)]"
      />
      <div className="relative pointer-events-none flex flex-1 flex-col">
        <div className="flex items-center justify-between gap-2">
          <IconButton
            label={t("projects.deleteProject")}
            tone="danger"
            icon={<Trash2 className="w-4 h-4" />}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onDelete(project.id);
            }}
            className={`relative pointer-events-auto -mr-1.5 -my-1.5 ${
              alwaysShowDelete ? "opacity-100" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
            }`}
          />
        </div>

        <h3
          title={project.name}
          className="line-clamp-2 text-[15px] font-medium leading-snug tracking-[-0.01em] text-[hsl(var(--text-primary))]"
        >
          {project.name}
        </h3>

        {project.description && (
          <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[hsl(var(--text-secondary))]">
            {project.description}
          </p>
        )}

        <div
          data-testid="project-card-footer"
          className="pt-2"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <ProjectProgressLine progress={progress} projectType={project.project_type} />
            </div>
            <span className="shrink-0 text-xs tabular-nums text-[hsl(var(--text-secondary))]">
              <RelativeTime value={project.updated_at} />
            </span>
          </div>
        </div>
      </div>
    </article>
  );
});
