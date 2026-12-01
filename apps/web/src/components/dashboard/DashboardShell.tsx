"use client";

import { FlaskConical, Globe, History, LayoutDashboard, LogOut, Menu, Puzzle, Settings, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Logo } from "@/components/landing/ui";
import { Skeleton } from "@/components/ui/primitives";
import { useAuth } from "@/lib/auth";

const NAV = [
  { href: "/dashboard", label: "Overview", icon: LayoutDashboard },
  { href: "/dashboard/lab", label: "Detection Laboratory", icon: FlaskConical },
  { href: "/dashboard/history", label: "Protection History", icon: History },
  { href: "/dashboard/analytics", label: "Website Analytics", icon: Globe },
  { href: "/dashboard/extension", label: "Extension", icon: Puzzle },
  { href: "/dashboard/settings", label: "Settings", icon: Settings },
];

export function DashboardShell({ children }: { children: React.ReactNode }) {
  const { status, user, signOut } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  // The mobile menu belongs to the page it was opened on, so navigating closes it.
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pathname;

  useEffect(() => {
    if (status === "anonymous") router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [status, pathname, router]);

  if (status !== "authenticated") {
    // The page segment is still rendered (hidden, inert) so Next.js keeps it
    // in the tree; its API calls simply wait for the session refresh.
    return (
      <>
        <div className="flex min-h-svh items-center justify-center" aria-busy="true">
          <div className="w-64 space-y-3">
            <Skeleton className="h-4" />
            <Skeleton className="h-4 w-2/3" />
            <p className="label-mono text-center">Verifying session…</p>
          </div>
        </div>
        <div hidden inert>{children}</div>
      </>
    );
  }

  const nav = (
    <nav aria-label="Command center" className="space-y-1">
      {NAV.map(({ href, label, icon: Icon }) => {
        const active = href === "/dashboard" ? pathname === href : pathname.startsWith(href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={`flex items-center gap-3 rounded-[4px] px-3 py-2.5 text-sm transition ${
              active ? "bg-pulse/15 text-ink shadow-[inset_2px_0_0_#38BDF8]" : "text-mist hover:bg-panel/60 hover:text-ink"
            }`}
          >
            <Icon className="h-4 w-4" />
            {label}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="min-h-svh lg:grid lg:grid-cols-[264px_1fr]">
      {/* sidebar (desktop) */}
      <aside className="sticky top-0 hidden h-svh flex-col border-r border-line bg-deep/60 p-5 lg:flex">
        <Link href="/" aria-label="Home"><Logo /></Link>
        <p className="label-mono mt-8 mb-3">Command center</p>
        {nav}
        <div className="mt-auto space-y-3 border-t border-line pt-4">
          <p className="truncate text-sm text-ink">{user?.display_name || user?.email}</p>
          <button onClick={() => signOut().then(() => router.replace("/"))} className="flex items-center gap-2 text-sm text-mist hover:text-ink">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </aside>

      {/* top bar (mobile / tablet) */}
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-line bg-void/90 px-4 py-3 backdrop-blur lg:hidden">
        <Link href="/" aria-label="Home"><Logo /></Link>
        <button onClick={() => setOpenOn(open ? null : pathname)} aria-expanded={open} aria-label="Toggle navigation" className="rounded p-2 text-mist hover:text-ink">
          {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
      </header>
      {open && (
        <div className="border-b border-line bg-deep p-4 lg:hidden">
          {nav}
          <button onClick={() => signOut().then(() => router.replace("/"))} className="mt-3 flex items-center gap-2 px-3 text-sm text-mist">
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      )}

      <main id="main" className="min-w-0 px-4 py-8 sm:px-8 lg:px-10">{children}</main>
    </div>
  );
}
