import { createFileRoute, Link, Outlet, redirect, useNavigate } from "@tanstack/react-router";
import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { Activity, BarChart3, Bell, BookMarked, BookOpen, Database, Download, FileQuestion, FileSearch, Headphones, Images, Inbox, ScrollText, Tags, LayoutDashboard, LibraryBig, Users, UsersRound, FolderOpen, ClipboardList, Settings, LogOut, Trash2 } from "lucide-react";
import { getWhoAmI } from "@/lib/teacher.functions";
import { supabase } from "@/integrations/supabase/client";
import { brandingQuery } from "@/routes/__root";
import { LanguageSelect } from "@/components/app/common";
import { useI18n } from "@/lib/i18n";

export const Route = createFileRoute("/_authenticated/teacher")({
  beforeLoad: async () => {
    const me = await getWhoAmI();
    if (me.role !== "teacher") throw redirect({ to: me.role === "student" ? "/student" : "/" });
    return { me };
  },
  head: () => ({ meta: [{ title: "Teacher panel" }, { name: "robots", content: "noindex" }] }),
  component: TeacherLayout,
});

const NAV = [
  { to: "/teacher", key: "dashboard", icon: LayoutDashboard, exact: true },
  { to: "/subjects", key: "subject_portal", icon: UsersRound },
  { to: "/teacher/students", key: "students", icon: Users },
  { to: "/teacher/groups", key: "groups", icon: UsersRound },
  { to: "/teacher/questions", key: "questions_bank", icon: FileQuestion },
  { to: "/teacher/vocabulary", key: "vocabulary", icon: BookOpen },
  { to: "/teacher/readings", key: "readings", icon: LibraryBig },
  { to: "/teacher/listenings", key: "listenings", icon: Headphones },
  { to: "/teacher/media", key: "media_library", icon: Images },
  { to: "/teacher/library", key: "library", icon: BookMarked },
  { to: "/teacher/sources", key: "sources_imports", icon: FileSearch },
  { to: "/teacher/topics", key: "topics", icon: Tags },
  { to: "/teacher/catalogs", key: "catalogs", icon: FolderOpen },
  { to: "/teacher/exams", key: "exams", icon: ClipboardList },
  { to: "/teacher/reviews", key: "student_questions_box", icon: Inbox },
  { to: "/teacher/notifications", key: "notifications", icon: Bell },
  { to: "/teacher/monitoring", key: "exam_monitoring", icon: Activity },
  { to: "/teacher/analytics", key: "analytics", icon: BarChart3 },
  { to: "/teacher/logs", key: "logs", icon: ScrollText },
  { to: "/teacher/trash", key: "trash", icon: Trash2 },
  { to: "/teacher/exports", key: "export_center", icon: Download },
  { to: "/teacher/backups", key: "backup_restore", icon: Database },
  { to: "/teacher/settings", key: "settings", icon: Settings },
] as const;

function TeacherLayout() {
  const { t } = useI18n();
  const { data: b } = useSuspenseQuery(brandingQuery);
  const qc = useQueryClient();
  const navigate = useNavigate();

  async function signOut() {
    await qc.cancelQueries();
    qc.clear();
    await supabase.auth.signOut();
    navigate({ to: "/teacher-login", replace: true });
  }

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <aside className="border-b border-border bg-sidebar md:sticky md:top-0 md:flex md:h-screen md:w-64 md:shrink-0 md:flex-col md:overflow-hidden md:border-b-0 md:border-r">
        <div className="flex shrink-0 items-center justify-between gap-2 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            {b.logo_url && (
              <img
                src={b.logo_url}
                alt=""
                className="h-8 w-8 shrink-0 object-contain"
              />
            )}
            <span className="truncate font-bold">
              {b.short_name || b.system_name}
            </span>
          </div>
          <button onClick={signOut} className="text-muted-foreground md:hidden" aria-label={t("sign_out")}><LogOut className="h-5 w-5" /></button>
        </div>
        <nav className="flex gap-1 overflow-x-auto px-2 pb-2 md:min-h-0 md:flex-1 md:flex-col md:overflow-x-hidden md:overflow-y-auto md:overscroll-contain md:pb-3">
          {NAV.map((n) => (
            <Link
              key={n.to}
              to={n.to}
              activeOptions={{ exact: "exact" in n }}
              className="flex min-w-0 shrink-0 items-start gap-2 rounded-md px-3 py-2 text-sm text-sidebar-foreground hover:bg-sidebar-accent"
              activeProps={{ className: "bg-sidebar-accent font-semibold text-primary" }}
            >
              <n.icon className="mt-0.5 h-4 w-4 shrink-0" /><span className="min-w-0 break-words leading-tight">{t(n.key)}</span>
            </Link>
          ))}
        </nav>
        <div className="hidden shrink-0 space-y-2 border-t border-sidebar-border bg-sidebar px-3 py-3 md:block">
          <LanguageSelect />
          <button onClick={signOut} className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"><LogOut className="h-4 w-4" />{t("sign_out")}</button>
        </div>
      </aside>
      <main className="min-w-0 flex-1 px-4 py-5 md:px-8 md:py-8"><Outlet /></main>
    </div>
  );
}
