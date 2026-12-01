"use client";

import Link from "next/link";
import { useState } from "react";
import { AuthShell } from "@/components/auth/AuthShell";
import { Button, ErrorNote, Input } from "@/components/ui/primitives";
import { ApiError, cdd } from "@/lib/api";

export default function ForgotPasswordPage() {
  const [state, setState] = useState<"form" | "sent">("form");
  const [delivery, setDelivery] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await cdd.requestPasswordReset(String(new FormData(e.currentTarget).get("email")));
      setDelivery(res.email_delivery);
      setState("sent");
    } catch (err) {
      setError(err instanceof ApiError ? err : new ApiError(0, "unknown", "Request failed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Reset your password" subtitle="We will send a single-use link that expires in 30 minutes." footer={<Link className="text-cyan underline underline-offset-2 hover:text-ink" href="/login">Back to sign in</Link>}>
      {state === "sent" ? (
        <div className="space-y-3 rounded-[4px] border border-line-strong p-5 text-sm leading-relaxed">
          <p className="text-ink">If an account exists for that email, a reset link has been issued.</p>
          {delivery === "not_configured" && (
            <p className="text-warn">
              Development server: email delivery is not configured yet, so the link is written to the API server log instead.
            </p>
          )}
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-5">
          {error && <ErrorNote message={error.message} code={error.code} />}
          <Input label="Email" name="email" type="email" autoComplete="email" required />
          <Button type="submit" loading={busy} className="w-full">Send reset link</Button>
        </form>
      )}
    </AuthShell>
  );
}
