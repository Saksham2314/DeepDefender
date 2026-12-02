import Link from "next/link";
import { AuthShell } from "@/components/auth/AuthShell";
import { ExtensionDownload } from "@/components/extension/ExtensionDownload";

export const metadata = { title: "Download the extension · CodeMix DeepDefender" };

export default function DownloadPage() {
  return (
    <AuthShell
      title="Get the CDD extension"
      subtitle="Protects every page you open: abusive, swear and 18+ words in text and images are checked before you see them."
      footer={
        <>
          Need an account? <Link href="/register" className="text-cyan underline underline-offset-2 hover:text-ink">Create one</Link> · Already set up?{" "}
          <Link href="/dashboard/extension" className="text-cyan underline underline-offset-2 hover:text-ink">See your devices</Link>
        </>
      }
    >
      <ExtensionDownload />
    </AuthShell>
  );
}
