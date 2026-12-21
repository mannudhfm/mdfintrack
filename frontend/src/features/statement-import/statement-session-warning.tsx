import { useEffect, useState } from "react";
import { workspaceApi } from "@/app/api";

const minute = 60_000;
const warningWindow = 5 * minute;

export function StatementSessionWarning() {
  const { currentData } = workspaceApi.useSessionsQuery(undefined, {
    refetchOnMountOrArgChange: true,
    refetchOnFocus: false,
    refetchOnReconnect: false,
  });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 15_000);
    window.addEventListener("focus", update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, []);

  const session = currentData?.sessions.find(({ current }) => current);
  if (!session) return null;
  const remaining = Date.parse(session.expires_at) - now;
  if (!Number.isFinite(remaining) || remaining > warningWindow) return null;

  const minutesLeft = Math.ceil(remaining / minute);
  const notice =
    remaining <= 0
      ? "Your session has expired. Sign in again to continue."
      : "Your session expires in " +
        minutesLeft +
        (minutesLeft === 1 ? " minute." : " minutes.");

  return (
    <div className="panel statement-session-warning">
      <p role="status">{notice}</p>
    </div>
  );
}
