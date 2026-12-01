import { Suspense } from "react";
import { DashboardShell } from "@/components/dashboard/DashboardShell";

// The command center is gated on the client (the access token lives only in
// memory) and loads its data in the browser, so navigations into it are
// allowed to block on that load: opt this segment out of instant validation.
export const instant = false;

function ShellFallback() {
  return (
    <div className="flex min-h-svh items-center justify-center" aria-busy="true">
      <p className="label-mono">Loading command center…</p>
    </div>
  );
}

export default function DashboardLayout({ children }: LayoutProps<"/dashboard">) {
  // The shell reads the pathname, which is unknown at prerender time for
  // dynamic routes (e.g. /dashboard/history/[id]): keep it inside Suspense.
  return (
    <Suspense fallback={<ShellFallback />}>
      <DashboardShell>{children}</DashboardShell>
    </Suspense>
  );
}
