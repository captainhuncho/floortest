import { currentSessionHash, requireRole, viewingAs } from "@/lib/auth";
import { hashToken } from "@/lib/token-hash";
import { OriginalFiles } from "./OriginalFiles";

// Keep the file handles only while moving between Send and its full history in this tab.
export default async function SendLayout({ children }: { children: React.ReactNode }) {
  const user = await requireRole("admin");
  const session = await currentSessionHash();
  if (!session || !user.email_verified_at || user.actor_id !== user.id || await viewingAs()) return children;
  const scope = hashToken(`sent-original:${session}`);
  return <OriginalFiles key={scope} scope={scope}>{children}</OriginalFiles>;
}
