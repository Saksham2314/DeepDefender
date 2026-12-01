"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { AuthShell } from "@/components/auth/AuthShell";
import { Button, ErrorNote, Input } from "@/components/ui/primitives";
import { ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";

function safeNext(next: string | null) {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard";
}

function LoginForm() {
  const { signIn, status } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (status === "authenticated") router.replace(next);
  }, [status, next, router]);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await signIn(String(f.get("email")), String(f.get("password")));
      router.replace(next);
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, "unknown", "Sign-in failed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
      {params.get("registered") && <p className="rounded-[4px] border border-safe/40 bg-safe/5 p-3 text-sm text-ink">Account created. Sign in to continue.</p>}
      {error && <ErrorNote title="Could not sign in" message={error.message} code={error.code} />}
      <Input label="Email" name="email" type="email" autoComplete="email" required />
      <Input label="Password" name="password" type="password" autoComplete="current-password" required />
      <div className="flex items-center justify-between">
        <Link href="/forgot-password" className="text-sm text-mist hover:text-ink">Forgot password?</Link>
        <Button type="submit" loading={busy}>Enter command center</Button>
      </div>
    </form>
  );
}

export default function LoginPage() {
  return (
    <AuthShell title="Sign in" subtitle="Access your protection command center." footer={<>New to CDD? <Link className="text-cyan underline underline-offset-2 hover:text-ink" href="/register">Create an account</Link></>}>
      <Suspense fallback={null}>
        <LoginForm />
      </Suspense>
    </AuthShell>
  );
}
