import { useCallback, useEffect, useRef, useState } from "react";
import { type DragEndEvent } from "@dnd-kit/core";
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
  arrayMove,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { activeProjects, archivedProjects, reorderUpdates, selectList, todayLocalISO, type Project, type SmartList } from "@balu/domain";
import type { Snapshot } from "@balu/sync-client";
import { getSync } from "../lib/clients.js";
import { dragKind, projectRowData, setDragResolver } from "../lib/drag.js";
import { archivedViewProjectId } from "../lib/quickadd.js";
import { canWrite, roleIn, useMyRole } from "../lib/role.js";
import { useT } from "../lib/useT.js";
import { useApp } from "../store/app.js";
import type { TranslationKey } from "../i18n/index.js";
import { SidebarItem } from "../components/SidebarItem.js";
import { Button } from "../components/Button.js";
import { IconButton } from "../components/IconButton.js";
import { Icon } from "../components/Icon.js";
import type { MenuAnchor } from "../components/Menu.js";
import { ProjectMenu } from "./ProjectMenu.js";
import { WorkspaceSwitcher } from "./WorkspaceSwitcher.js";

const SMART: Array<[SmartList, string, TranslationKey]> = [
  ["inbox", "inbox", "nav.inbox"],
  ["today", "star", "nav.today"],
  ["upcoming", "calendar", "nav.upcoming"],
  ["anytime", "layers", "nav.anytime"],
  ["someday", "archive", "nav.someday"],
  ["logbook", "check-circle", "nav.logbook"],
];

/** Touch devices have no hover, so a reveal-on-hover control would stay invisible
 *  while still being tappable. Evaluated once - the input type does not change. */
const NO_HOVER = typeof globalThis.matchMedia === "function" && globalThis.matchMedia("(hover: none)").matches;

/** A project row with its hover-revealed "..." trigger and right-click menu. "..." toggles the menu and right-click opens it; `menu` is absent for viewers. */
function ProjectItem({ project, active, onClick, menu }: { project: Project; active: boolean; onClick: () => void; menu?: { open(anchor: MenuAnchor): void; toggle(anchor: MenuAnchor, opener: HTMLElement): void } }) {
  const { t } = useT();
  const [hover, setHover] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <div
      style={{ position: "relative" }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      onContextMenu={menu ? (e) => { e.preventDefault(); menu.open({ x: e.clientX, y: e.clientY }); } : undefined}
    >
      <SidebarItem
        projectColor={`var(--project-${project.color})`}
        label={project.name}
        active={active}
        onClick={onClick}
        style={menu ? { paddingRight: 36 } : undefined}
      />
      {menu && (
        <IconButton
          icon="ellipsis"
          size="sm"
          label={t("project.actions")}
          data-menu-trigger=""
          onClick={(e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            const anchor = { x: r.left, y: r.bottom + 4 };
            // Left-click toggles (the menu's outside-mousedown close fires
            // before this click, so a plain open would immediately reopen);
            // right-click always opens. Pass the button itself as the return
            // focus target: Safari and Firefox on macOS do not focus buttons
            // on mousedown, so the menu cannot recover it from activeElement.
            menu.toggle(anchor, e.currentTarget);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          style={{
            position: "absolute",
            right: 4,
            top: 3,
            opacity: hover || focused || NO_HOVER ? 1 : 0,
            transition: "opacity var(--duration-fast) var(--ease-standard), background var(--duration-fast) var(--ease-standard), color var(--duration-fast) var(--ease-standard)",
          }}
        />
      )}
    </div>
  );
}

function SortableProject({ project, active, onClick, draggable, menu }: { project: Project; active: boolean; onClick: () => void; draggable: boolean; menu?: { open(anchor: MenuAnchor): void; toggle(anchor: MenuAnchor, opener: HTMLElement): void } }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging, isOver, active: dragActive } = useSortable({
    id: project.id,
    disabled: !draggable,
    data: projectRowData(project.id),
  });
  // The same dashed-outline idiom as the task surfaces: a project row lights
  // up only for a *task* drag over it (a project reorder drag never counts).
  const isMoveTarget = isOver && dragKind(dragActive?.data.current) === "task";
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.5 : 1,
        borderRadius: "var(--radius-card)",
        outline: isMoveTarget ? "2px dashed var(--accent)" : "2px dashed transparent",
        outlineOffset: 2,
      }}
      {...(draggable ? { ...attributes, ...listeners } : {})}
    >
      <ProjectItem project={project} active={active} onClick={onClick} menu={menu} />
    </div>
  );
}

type RowHome = "live" | "archived";

/**
 * Where a project's row is rendered: the live list, the archive list (only while it is
 * expanded) or nowhere. A rename input unmounts when its project leaves that spot
 * (archived or deleted on another device); the unmount fires blur, which must cancel
 * rather than commit a half-typed name.
 */
function rowHomeOf(projects: ReadonlyArray<Project>, showArchived: boolean, id: string): RowHome | null {
  if (activeProjects(projects).some((p) => p.id === id)) return "live";
  if (showArchived && archivedProjects(projects).some((p) => p.id === id)) return "archived";
  return null;
}

/** Whether the user may write right now, read from the store: unlike a render-time value it is current inside an unmount blur. */
function writableNow(): boolean {
  return canWrite(roleIn(useApp.getState()));
}

export function Sidebar({ snapshot }: { snapshot: Snapshot }) {
  const { t } = useT();
  const view = useApp((s) => s.view);
  const setView = useApp((s) => s.setView);
  const setQuickAdd = useApp((s) => s.setQuickAdd);
  const role = useMyRole();
  const writable = canWrite(role);
  // A role downgrade unmounts the inline inputs *during* the commit, before
  // effects run, so their blur handlers fire while the closure still holds the
  // stale writable=true. finishRename and finishCreate therefore read the role
  // from the store at call time (see writableNow) instead of from the closure.
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [menu, setMenu] = useState<{ projectId: string; anchor: MenuAnchor; returnFocus?: HTMLElement | null } | null>(null);
  // The project being renamed and the spot (live list or archive list) its row was in
  // when the rename started.
  const [renaming, setRenaming] = useState<{ id: string; home: RowHome | null } | null>(null);
  const renamingId = renaming?.id ?? null;
  const [renameValue, setRenameValue] = useState("");
  // Guards against the unmount blur re-committing a rename that Enter or
  // Escape already settled (unmounting the focused input fires blur).
  const renameDone = useRef(false);
  // Same guard for the new-project input: Enter creates, then the unmount
  // blur would create a second copy; Escape would create what it discards.
  const createDone = useRef(false);

  const user = useApp((s) => s.user);
  const today = todayLocalISO();
  const counts: Partial<Record<SmartList, number>> = {
    inbox: selectList(snapshot.tasks, snapshot.projects, "inbox", today).length,
    today: selectList(snapshot.tasks, snapshot.projects, "today", today).length,
  };

  // "Assigned to me" surfaces only in shared workspaces (contract §4).
  const shared = snapshot.members.filter((m) => !m.is_deleted).length > 1;
  const assignedCount = shared && user ? selectList(snapshot.tasks, snapshot.projects, "assigned", today, user.id).length : 0;

  const projects = activeProjects(snapshot.projects);
  const archived = archivedProjects(snapshot.projects);
  // Like mobile: no add button on an archived project's view (Cmd-N explains why).
  const archivedView = archivedViewProjectId(view, snapshot.projects, snapshot.idAliases) !== null;

  function startAdding() {
    createDone.current = false;
    setAdding(true);
  }

  function finishCreate(save: boolean) {
    if (createDone.current) return;
    createDone.current = true;
    const trimmed = name.trim();
    if (save && writableNow() && trimmed) {
      const colors = ["blue", "violet", "green", "amber", "rose", "teal", "indigo", "orange"] as const;
      const color = colors[projects.length % colors.length]!;
      getSync()?.mutate({ type: "project_add", args: { name: trimmed, color } });
    }
    setName("");
    setAdding(false);
  }

  function startRename(p: Project) {
    renameDone.current = false;
    setRenameValue(p.name);
    setRenaming({ id: p.id, home: rowHomeOf(snapshot.projects, showArchived, p.id) });
  }

  function finishRename(p: Project, save: boolean) {
    if (renameDone.current) return;
    renameDone.current = true;
    const trimmed = renameValue.trim();
    // The row left the spot it was renamed in: this blur is the unmount, not the user.
    // The unmount blur may run before this closure's snapshot is replaced, so read the
    // replica's current projects.
    const stillThere = rowHomeOf(getSync()?.getSnapshot().projects ?? snapshot.projects, showArchived, p.id) === renaming?.home;
    if (save && stillThere && writableNow() && trimmed && trimmed !== p.name) getSync()?.mutate({ type: "project_update", args: { id: p.id, name: trimmed } });
    setRenaming(null);
  }

  const closeMenu = useCallback(() => setMenu(null), []);
  const menuFor = writable
    ? (p: Project) => ({
        open: (anchor: MenuAnchor) => setMenu({ projectId: p.id, anchor }),
        toggle: (anchor: MenuAnchor, opener: HTMLElement) => setMenu((m) => (m?.projectId === p.id ? null : { projectId: p.id, anchor, returnFocus: opener })),
      })
    : undefined;

  const menuProject = menu ? snapshot.projects.find((x) => x.id === menu.projectId && !x.is_deleted) : undefined;

  // Stale UI state is cleared while rendering (not in effects), so it never paints.
  // A viewer (role revoked while the menu or an inline edit is live) must not keep a
  // menu full of write actions or an editable input. writableNow blocks the blur
  // mutation (the input unmounts during the commit); this only clears UI state.
  if (!writable && (menu || renaming || adding || name)) {
    setMenu(null);
    setRenaming(null);
    setAdding(false);
    setName("");
  }
  // The menu's project can vanish underneath it (deleted elsewhere in the
  // snapshot); drop the dangling state instead of silently rendering nothing.
  if (menu && !menuProject) setMenu(null);
  // The renamed row left the spot it was renamed in without a blur (deleted,
  // archived, or the archive list was hidden): clear the state so the input
  // cannot reappear with a stale value.
  if (renaming && rowHomeOf(snapshot.projects, showArchived, renaming.id) !== renaming.home) setRenaming(null);

  // Project reorder → per-project `project_update` sort_order (contract §5.4 has
  // no project_reorder command; sort_order patches are the sanctioned path).
  function onProjectDragEnd(e: DragEndEvent) {
    const overId = e.over ? String(e.over.id) : null;
    const activeId = String(e.active.id);
    if (!overId || overId === activeId) return;
    const ids = projects.map((p) => p.id);
    const from = ids.indexOf(activeId);
    const to = ids.indexOf(overId);
    if (from < 0 || to < 0) return;
    const ordered = arrayMove(ids, from, to);
    const sync = getSync();
    if (!sync) return;
    for (const { id, sort_order } of reorderUpdates(projects, ordered)) {
      sync.mutate({ type: "project_update", args: { id, sort_order } });
    }
  }

  // Same as TaskListSurface: the handler closes over `projects` rebuilt each
  // render, so re-register every render instead of risking a stale closure.
  useEffect(() => {
    setDragResolver("project", onProjectDragEnd);
    return () => setDragResolver("project", null);
  });

  // Same input as "new project", reused for an inline rename. Rendered outside
  // the sortable wrapper on purpose: text selection inside an element carrying
  // dnd-kit listeners would start a drag.
  function renameInput(p: Project) {
    return (
      <input
        key={p.id}
        autoFocus
        value={renameValue}
        onChange={(e) => setRenameValue(e.target.value)}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={() => finishRename(p, true)}
        onKeyDown={(e) => {
          if (e.key === "Enter") finishRename(p, true);
          if (e.key === "Escape") finishRename(p, false);
        }}
        maxLength={200}
        style={{
          height: 34,
          margin: "0 2px",
          padding: "0 10px",
          borderRadius: "var(--radius-control)",
          border: "1px solid var(--accent)",
          background: "var(--surface)",
          color: "var(--text-primary)",
          fontSize: 15,
          outline: "none",
        }}
      />
    );
  }

  return (
    <aside
      style={{
        width: "var(--sidebar-width)",
        flex: "none",
        background: "var(--surface)",
        borderRight: "1px solid var(--border)",
        display: "flex",
        flexDirection: "column",
        height: "100%",
      }}
    >
      <div style={{ padding: "18px 16px 12px", display: "flex", alignItems: "center", gap: 8 }}>
        <span
          style={{
            width: 26,
            height: 26,
            borderRadius: 8,
            background: "var(--balu-gradient)",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flex: "none",
          }}
        >
          <Icon name="check" size={16} color="#fff" strokeWidth={3} />
        </span>
        <span style={{ fontSize: 18, fontWeight: 700, letterSpacing: "-0.5px", color: "var(--text-primary)" }}>balu</span>
      </div>

      <nav style={{ padding: "4px 8px", display: "flex", flexDirection: "column", gap: 1 }}>
        {SMART.map(([id, icon, key]) => (
          <SidebarItem
            key={id}
            icon={icon}
            label={t(key)}
            count={counts[id]}
            active={view.kind === "list" && view.list === id}
            onClick={() => setView({ kind: "list", list: id })}
          />
        ))}
        {shared && (
          <SidebarItem
            icon="user-check"
            label={t("nav.assigned")}
            count={assignedCount}
            active={view.kind === "list" && view.list === "assigned"}
            onClick={() => setView({ kind: "list", list: "assigned" })}
          />
        )}
      </nav>

      <div
        style={{
          padding: "16px 20px 4px",
          fontSize: 11,
          fontWeight: 500,
          letterSpacing: "0.4px",
          textTransform: "uppercase",
          color: "var(--text-tertiary)",
        }}
      >
        {t("section.projects")}
      </div>
      <nav style={{ padding: "0 8px", display: "flex", flexDirection: "column", gap: 1, overflowY: "auto" }}>
        {writable ? (
          <SortableContext items={projects.map((p) => p.id)} strategy={verticalListSortingStrategy}>
            {projects.map((p) =>
              renamingId === p.id ? (
                renameInput(p)
              ) : (
                <SortableProject
                  key={p.id}
                  project={p}
                  active={view.kind === "project" && view.projectId === p.id}
                  onClick={() => setView({ kind: "project", projectId: p.id })}
                  draggable
                  menu={menuFor?.(p)}
                />
              ),
            )}
          </SortableContext>
        ) : (
          projects.map((p) => (
            <ProjectItem
              key={p.id}
              project={p}
              active={view.kind === "project" && view.projectId === p.id}
              onClick={() => setView({ kind: "project", projectId: p.id })}
            />
          ))
        )}
        {writable &&
          (adding ? (
            <input
              autoFocus
              value={name}
              placeholder={t("project.newProjectName")}
              onChange={(e) => setName(e.target.value)}
              onBlur={() => finishCreate(true)}
              onKeyDown={(e) => {
                if (e.key === "Enter") finishCreate(true);
                if (e.key === "Escape") finishCreate(false);
              }}
              maxLength={200}
              style={{
                height: 34,
                margin: "0 2px",
                padding: "0 10px",
                borderRadius: "var(--radius-control)",
                border: "1px solid var(--accent)",
                background: "var(--surface)",
                color: "var(--text-primary)",
                fontSize: 15,
                outline: "none",
              }}
            />
          ) : (
            <SidebarItem icon="plus" label={t("project.newProject")} onClick={startAdding} />
          ))}
        {archived.length > 0 && (
          <>
            <button
              type="button"
              aria-expanded={showArchived}
              onClick={() => setShowArchived((v) => !v)}
              style={{
                display: "flex", alignItems: "center", gap: 4,
                padding: "14px 12px 4px", background: "none", border: "none", cursor: "pointer",
                fontFamily: "var(--font-sans)", fontSize: 11, fontWeight: 500, letterSpacing: "0.4px",
                textTransform: "uppercase", color: "var(--text-tertiary)", textAlign: "left",
              }}
            >
              <Icon name={showArchived ? "chevron-down" : "chevron-right"} size={12} />
              {t("project.archivedProjects")} ({archived.length})
            </button>
            {showArchived &&
              archived.map((p) =>
                writable && renamingId === p.id ? (
                  renameInput(p)
                ) : (
                  <ProjectItem
                    key={p.id}
                    project={p}
                    active={view.kind === "project" && view.projectId === p.id}
                    onClick={() => setView({ kind: "project", projectId: p.id })}
                    menu={menuFor?.(p)}
                  />
                ),
              )}
          </>
        )}
      </nav>

      <div style={{ marginTop: "auto", padding: 12, borderTop: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 10 }}>
        {writable && !archivedView && (
          <Button variant="secondary" icon="plus" fullWidth onClick={() => setQuickAdd(true)}>
            {t("quickadd.add")}
            <span style={{ marginLeft: "auto", fontSize: 12, color: "var(--text-tertiary)", fontWeight: 400 }}>⌘N</span>
          </Button>
        )}
        <WorkspaceSwitcher />
      </div>
      {menu && menuProject && writable && <ProjectMenu key={menuProject.id} project={menuProject} anchor={menu.anchor} returnFocus={menu.returnFocus} onClose={closeMenu} onRename={() => startRename(menuProject)} />}
    </aside>
  );
}
