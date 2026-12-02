import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import type { z } from "zod";
import { apiError, workspaceApi, type ActiveSession } from "@/app/api";
import { Button } from "@/components/ui/button";
import { ConfirmAction, PageHeader } from "@/components/common/finance-ui";
import { PasswordToggle } from "./session-ui";
import { changePasswordSchema, useSessionBoundary } from "./session";

export function SecurityPage() {
  const nav = useNavigate(),
    clear = useSessionBoundary();
  const { currentData: identity } = workspaceApi.useSessionQuery();
  const sessions = workspaceApi.useSessionsQuery();
  const [changePassword, changing] = workspaceApi.useChangePasswordMutation();
  const [logout, loggingOut] = workspaceApi.useLogoutMutation();
  const [revoke, revoking] = workspaceApi.useRevokeMutation();
  const [visible, setVisible] = useState(false),
    [problem, setProblem] = useState(""),
    [message, setMessage] = useState("");
  const [choice, setChoice] = useState<ActiveSession | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof changePasswordSchema>>({
    resolver: zodResolver(changePasswordSchema),
  });
  function signedOut() {
    clear();
    nav("/login", { replace: true });
  }
  async function signOut() {
    setProblem("");
    try {
      await logout().unwrap();
      signedOut();
    } catch {
      setProblem(
        "Could not confirm sign-out with the server. Try again when connected.",
      );
    }
  }
  async function revokeSession() {
    if (!choice || revoking.isLoading) return;
    setProblem("");
    try {
      await revoke(choice.id).unwrap();
      setChoice(null);
      if (choice.current) signedOut();
      else setMessage("Session revoked.");
    } catch (error) {
      setProblem(apiError(error).message);
    }
  }
  return (
    <div className="finance-page">
      <PageHeader
        title="Account and security"
        description="Manage your password and active sessions."
      >
        <Button asChild>
          <Link to="/settings">Preferences</Link>
        </Button>
        <Button onClick={() => void signOut()} disabled={loggingOut.isLoading}>
          {loggingOut.isLoading ? "Signing out…" : "Sign out"}
        </Button>
      </PageHeader>
      {problem && (
        <p role="alert" className="negative">
          {problem}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <section className="panel finance-section">
        <h2>Your account</h2>
        <p>{identity?.user.name}</p>
        <p className="empty-text">{identity?.user.email}</p>
      </section>
      <section className="panel finance-section">
        <h2>Change password</h2>
        <form
          className="finance-form"
          onSubmit={handleSubmit(async (values) => {
            setProblem("");
            setMessage("");
            try {
              await changePassword(values).unwrap();
              reset();
              setMessage("Password changed. Other sessions have been revoked.");
            } catch (error) {
              setProblem(apiError(error).message);
            }
          })}
        >
          <label>
            Current password
            <input
              type={visible ? "text" : "password"}
              autoComplete="current-password"
              {...register("currentPassword")}
            />
            {errors.currentPassword && (
              <span role="alert">{errors.currentPassword.message}</span>
            )}
          </label>
          <label>
            New password
            <input
              type={visible ? "text" : "password"}
              autoComplete="new-password"
              {...register("password")}
            />
            {errors.password && (
              <span role="alert">{errors.password.message}</span>
            )}
          </label>
          <label>
            Confirm new password
            <input
              type={visible ? "text" : "password"}
              autoComplete="new-password"
              {...register("confirmPassword")}
            />
            {errors.confirmPassword && (
              <span role="alert">{errors.confirmPassword.message}</span>
            )}
          </label>
          <small>
            Use 12 to 128 characters. Changing your password revokes your other
            sessions.
          </small>
          <div className="finance-inline">
            <PasswordToggle
              visible={visible}
              onClick={() => setVisible(!visible)}
            />
            <Button
              type="submit"
              variant="primary"
              disabled={isSubmitting || changing.isLoading}
            >
              Update password
            </Button>
          </div>
        </form>
      </section>
      <section className="panel finance-section">
        <h2>Active sessions</h2>
        {sessions.isLoading && <p role="status">Loading active sessions…</p>}
        {sessions.isError && (
          <Button onClick={() => void sessions.refetch()}>
            Could not load sessions. Retry
          </Button>
        )}
        {sessions.currentData?.sessions.map((item) => (
          <div className="event-data-row" key={item.id}>
            <div>
              <strong>{item.current ? "This session" : "Other session"}</strong>
              <p className="empty-text">
                Last active {new Date(item.last_seen_at).toLocaleString()}
              </p>
            </div>
            <Button onClick={() => setChoice(item)}>
              {item.current ? "End this session" : "Revoke session"}
            </Button>
          </div>
        ))}
      </section>
      {choice && (
        <ConfirmAction
          title="End session?"
          description={
            choice.current
              ? "This device will return to the sign-in screen."
              : "The other session will have to sign in again."
          }
          label={revoking.isLoading ? "Revoking…" : "Revoke session"}
          onClose={() => setChoice(null)}
          onConfirm={() => void revokeSession()}
        />
      )}
    </div>
  );
}
