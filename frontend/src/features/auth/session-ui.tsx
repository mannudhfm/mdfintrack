import { useEffect, useState, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import {
  Link,
  Navigate,
  Outlet,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { apiError, workspaceApi } from "@/app/api";
import { useAppDispatch, useAppSelector, toggleTheme } from "@/app/store";
import { Button } from "@/components/ui/button";
import {
  strongPassword,
  useSessionBoundary,
  validatedDestination,
} from "./session";
import { useTheme } from "@/features/theme/use-theme";
import { writePreference } from "@/features/theme/preferences";

const email = z.string().trim().email("Enter a valid email address.").max(254);
const signInSchema = z.object({
  email,
  password: z.string().min(1, "Enter your password.").max(128),
});
const registrationSchema = z
  .object({
    name: z.string().trim().min(1, "Enter your full name.").max(80),
    email,
    password: strongPassword,
    confirmPassword: z.string().min(1, "Confirm your password."),
  })
  .refine((form) => form.password === form.confirmPassword, {
    path: ["confirmPassword"],
    message: "The passwords must match.",
  });
export function AuthFrame({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  const mode = useTheme(),
    dispatch = useAppDispatch();
  const theme = useAppSelector((state) => state.workspace.theme);
  useEffect(() => {
    document.documentElement.dataset.theme = mode;
    writePreference("theme", theme);
  }, [mode, theme]);
  return (
    <main className="auth-layout" data-theme={mode}>
      <section className="panel auth-panel" aria-labelledby="auth-title">
        <div className="auth-brand">
          <ShieldCheck size={23} aria-hidden="true" /> MD FinTrack
          <Button variant="ghost" onClick={() => dispatch(toggleTheme())}>
            Use {mode === "dark" ? "light" : "dark"} theme
          </Button>
        </div>
        <h1 id="auth-title">{title}</h1>
        <p className="empty-text">{description}</p>
        {children}
      </section>
    </main>
  );
}

export function PasswordToggle({
  visible,
  onClick,
}: {
  visible: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      className="icon-button"
      aria-label={visible ? "Hide password" : "Show password"}
      onClick={onClick}
    >
      {visible ? <EyeOff size={17} /> : <Eye size={17} />}
    </Button>
  );
}
export function CredentialsPage({
  registration = false,
}: {
  registration?: boolean;
}) {
  const navigate = useNavigate(),
    { state } = useLocation();
  const expired = useAppSelector((state) => state.security.expired);
  const establish = useSessionBoundary();
  const [signIn, login] = workspaceApi.useSignInMutation();
  const [registerUser, signUp] = workspaceApi.useRegisterUserMutation();
  const [show, setShow] = useState(false),
    [problem, setProblem] = useState("");
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<RegisterFields>({
    resolver: zodResolver(registration ? registrationSchema : signInSchema),
  });
  const pending = isSubmitting || login.isLoading || signUp.isLoading;
  async function submit({
    name,
    email,
    password,
    confirmPassword,
  }: RegisterFields) {
    setProblem("");
    try {
      if (registration)
        await registerUser({
          name: name ?? "",
          email,
          password,
          confirmPassword: confirmPassword ?? "",
        }).unwrap();
      else await signIn({ email, password }).unwrap();
      establish();
      navigate(validatedDestination(state?.returnTo), { replace: true });
    } catch (error) {
      const info = apiError(error);
      setProblem(
        info.status === 429
          ? "Too many attempts. Wait a few minutes and try again."
          : registration && info.status === 409
            ? "Could not create the account with these details. If you already have an account, sign in."
            : info.message,
      );
    }
  }
  return (
    <AuthFrame
      title={
        registration
          ? "Create your account"
          : expired
            ? "Your session expired"
            : "Sign in"
      }
      description={
        registration
          ? "Start with an empty personal finance workspace."
          : expired
            ? "Sign in again to continue with your workspace."
            : "Open your personal finance workspace."
      }
    >
      <form
        className="finance-form auth-form"
        onSubmit={handleSubmit(submit)}
        noValidate
      >
        {registration && (
          <label>
            Full name
            <input
              autoComplete="name"
              {...register("name")}
              aria-invalid={Boolean(errors.name)}
            />
            <span role={errors.name ? "alert" : undefined}>
              {errors.name?.message}
            </span>
          </label>
        )}
        <label>
          Email
          <input
            type="email"
            autoComplete="username"
            {...register("email")}
            aria-invalid={Boolean(errors.email)}
          />
          <span role={errors.email ? "alert" : undefined}>
            {errors.email?.message}
          </span>
        </label>
        <div className="auth-password">
          <label>
            Password
            <input
              type={show ? "text" : "password"}
              autoComplete={registration ? "new-password" : "current-password"}
              {...register("password")}
              aria-invalid={Boolean(errors.password)}
              aria-describedby={registration ? "password-guide" : undefined}
            />
          </label>
          <PasswordToggle visible={show} onClick={() => setShow(!show)} />
        </div>
        {registration && (
          <small id="password-guide">Use 12 to 128 characters.</small>
        )}
        {errors.password && (
          <small role="alert">{errors.password.message}</small>
        )}
        {registration && (
          <label>
            Confirm password
            <input
              type={show ? "text" : "password"}
              autoComplete="new-password"
              {...register("confirmPassword")}
              aria-invalid={Boolean(errors.confirmPassword)}
            />
            <span role={errors.confirmPassword ? "alert" : undefined}>
              {errors.confirmPassword?.message}
            </span>
          </label>
        )}
        {problem && (
          <p role="alert" className="negative">
            {problem}
          </p>
        )}
        <Button type="submit" variant="primary" disabled={pending}>
          {pending
            ? "Please wait…"
            : registration
              ? "Create account"
              : "Sign in"}
        </Button>
      </form>
      <div className="auth-links">
        <Link to={registration ? "/login" : "/register"} state={state}>
          {registration ? "Sign in" : "Create account"}
        </Link>
        <a href="/demo">Explore demo</a>
      </div>
    </AuthFrame>
  );
}
type RegisterFields = {
  name?: string;
  email: string;
  password: string;
  confirmPassword?: string;
};

export function SessionGate() {
  const location = useLocation();
  const expired = useAppSelector((state) => state.security.expired);
  const session = workspaceApi.useSessionQuery(undefined, {
    refetchOnMountOrArgChange: true,
    skip: expired,
  });
  const workspace = workspaceApi.useWorkspaceQuery(undefined, {
    skip: !session.currentData || expired,
  });
  if (expired || apiError(session.error).status === 401)
    return (
      <Navigate
        to="/login"
        state={{
          returnTo: location.pathname + location.search + location.hash,
        }}
        replace
      />
    );
  if (session.isError || workspace.isError)
    return (
      <AuthFrame
        title="Connection unavailable"
        description="Your workspace could not be loaded."
      >
        <p role="alert">{apiError(session.error ?? workspace.error).message}</p>
        <Button
          onClick={() =>
            void (session.isError ? session.refetch() : workspace.refetch())
          }
        >
          Try again
        </Button>
        <a href="/demo">Explore demo</a>
      </AuthFrame>
    );
  if (!session.currentData || !workspace.currentData)
    return (
      <AuthFrame
        title="Opening your workspace"
        description="Checking your session."
      >
        <p role="status">Loading…</p>
      </AuthFrame>
    );
  if (workspace.currentData.data.id !== session.currentData.user.workspaceId)
    return (
      <AuthFrame
        title="Session changed"
        description="Reload the application to open your current workspace."
      >
        <Button onClick={() => window.location.reload()}>Reload</Button>
      </AuthFrame>
    );
  return <Outlet key={session.currentData.user.id} />;
}
