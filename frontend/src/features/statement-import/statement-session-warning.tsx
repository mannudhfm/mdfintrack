import { useEffect, useState } from "react";
import { apiError, workspaceApi } from "@/app/api";
import { Button } from "@/components/ui/button";

const minute = 60_000;
const warningWindow = 5 * minute;

export function StatementSessionWarning() {
  const { currentData, error, isFetching, refetch } =
    workspaceApi.useSessionsQuery(undefined, {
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
  const idleDeadline = Date.parse(session.idle_expires_at);
  const hardDeadline = Date.parse(session.expires_at);
  const remaining = Math.min(idleDeadline, hardDeadline) - now;
  if (!Number.isFinite(remaining) || remaining > warningWindow) return null;

  const minutesLeft = Math.ceil(remaining / minute);
  const renew = remaining > 0 && hardDeadline > idleDeadline;
  const notice =
    remaining <= 0
      ? "The last checked sign-in deadline has passed. Signing in again closes this review."
      : "Your sign-in may expire in " +
        minutesLeft +
        (minutesLeft === 1 ? " minute." : " minutes.");

  return (
    <div className="panel statement-session-warning">
      <div>
        <p role="status">{notice}</p>
        {error && <small role="alert">{apiError(error).message}</small>}
      </div>
      {renew && (
        <Button disabled={isFetching} onClick={() => void refetch()}>
          {isFetching ? "Checking session\u2026" : "Keep session active"}
        </Button>
      )}
    </div>
  );
}
