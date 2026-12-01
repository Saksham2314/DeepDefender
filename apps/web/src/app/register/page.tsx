"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { AuthShell } from "@/components/auth/AuthShell";
import { Button, ErrorNote, Input } from "@/components/ui/primitives";
import { ApiError, cdd } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export default function RegisterPage() {
  const router = useRouter();
  const { signIn } = useAuth();
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const email = String(f.get("email"));
    const password = String(f.get("password"));
    if (password !== String(f.get("confirm"))) {
      setError(new ApiError(422, "password_mismatch", "Passwords do not match."));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await cdd.register(email, password, String(f.get("display_name") || "") || undefined);
      await signIn(email, password);
      router.replace("/dashboard");
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, "unknown", "Registration failed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      title="Create your account"
      subtitle="Your protection settings, history and extension, in one place."
      footer={<>Already protected? <Link className="text-cyan underline underline-offset-2 hover:text-ink" href="/login">Sign in</Link></>}
    >
      <form onSubmit={onSubmit} className="space-y-5" noValidate>
        {error && <ErrorNote title="Could not create account" message={error.message} code={error.code} />}
        <Input label="Display name (optional)" name="display_name" autoComplete="nickname" maxLength={80} />
        <Input label="Email" name="email" type="email" autoComplete="email" required />
        <Input label="Password" name="password" type="password" autoComplete="new-password" minLength={10} required hint="At least 10 characters." />
        <Input label="Confirm password" name="confirm" type="password" autoComplete="new-password" required />
        <p className="text-xs leading-relaxed text-mist">
          CDD stores counts of what it detected, never the text of the pages you read. You can erase your history at any time.
        </p>
        <Button type="submit" loading={busy} className="w-full">Create account</Button>
      </form>
    </AuthShell>
  );
}
