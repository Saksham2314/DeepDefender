"use client";

import Link from "next/link";
import { Guardian, TAGLINE } from "@/components/guardian/Guardian";
import { Logo } from "@/components/landing/ui";

export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle?: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <div className="grid min-h-svh lg:grid-cols-[1.05fr_1fr]">
      <aside className="grain relative hidden overflow-hidden border-r border-line bg-[radial-gradient(ellipse_at_50%_35%,#101c33_0%,#080b12_65%)] lg:flex lg:flex-col lg:justify-between lg:p-12">
        <Link href="/" aria-label="Home"><Logo /></Link>
        <div className="mx-auto w-full max-w-sm">
          <Guardian still className="mx-auto w-64" />
          <p className="mt-8 text-balance text-center font-display text-2xl font-medium leading-snug text-ink/90">“{TAGLINE}”</p>
        </div>
        <p className="label-mono">Protect the user · not silence the internet</p>
      </aside>
      <main id="main" className="flex flex-col justify-center px-6 py-12 sm:px-12">
        <div className="mx-auto w-full max-w-md">
          <Link href="/" className="lg:hidden" aria-label="Home"><Logo /></Link>
          <h1 className="mt-10 font-display text-3xl font-semibold tracking-tight lg:mt-0">{title}</h1>
          {subtitle && <p className="mt-2 text-mist">{subtitle}</p>}
          <div className="mt-8">{children}</div>
          {footer && <div className="mt-8 border-t border-line pt-6 text-sm text-mist">{footer}</div>}
        </div>
      </main>
    </div>
  );
}
