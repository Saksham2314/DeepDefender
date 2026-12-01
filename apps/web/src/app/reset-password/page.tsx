"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { AuthShell } from "@/components/auth/AuthShell";
import { Button, ErrorNote, Input } from "@/components/ui/primitives";
import { ApiError, cdd } from "@/lib/api";

function ResetForm() {
  const token = useSearchParams().get("token") ?? "";
  const [done, setDone] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  if (!token) return <ErrorNote title="Missing token" message="Open the reset link from your email (or server log) again." />;
  if (done)
    return (
      <p className="rounded-[4px] border border-safe/40 bg-safe/5 p-4 text-sm">
        Password updated. All other sessions were signed out. <Link href="/login" className="text-cyan underline underline-offset-2 hover:text-ink">Sign in</Link>
      </p>
    );

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get("password") !== f.get("confirm")) {
      setError(new ApiError(422, "password_mismatch", "Passwords do not match."));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await cdd.confirmPasswordReset(token, String(f.get("password")));
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, "unknown", "Reset failed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      {error && <ErrorNote message={error.message} code={error.code} />}
      <Input label="New password" name="password" type="password" autoComplete="new-password" minLength={10} required />
      <Input label="Confirm new password" name="confirm" type="password" autoComplete="new-password" required />
      <Button type="submit" loading={busy} className="w-full">Set new password</Button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <AuthShell title="Choose a new password">
      <Suspense fallback={null}>
        <ResetForm />
      </Suspense>
    </AuthShell>
  );
}
