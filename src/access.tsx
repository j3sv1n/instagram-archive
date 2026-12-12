import { Wordmark } from "./Wordmark";
import {
  useEffect,
  useState,
  useRef,
  type ReactNode,
  type FormEvent,
} from "react";
import { LockKeyhole, Eye, EyeOff, LogOut, RefreshCw } from "lucide-react";
type Status = {
  clientSalt?: string;
  setup: boolean;
  signedIn: boolean;
  username: string;
};

async function request(path: string, body?: unknown) {
  const res = await fetch(
    "/api/" + path,
    body === undefined
      ? { cache: "no-store" }
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const data = (await res.json()) as { error?: string };
  if (!res.ok) throw Error(data.error || "Request failed.");
  return data;
}
function notifyTabs() {
  localStorage.setItem("archive-session-changed", String(Date.now()));
}
async function credential(password: FormDataEntryValue | null, salt?: string) {
  if (!salt || typeof password !== "string") return password;
  if (!password.trim() || password.length < 12)
    throw Error("Use at least 12 characters.");
  const enc = new TextEncoder();
  const material = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const key = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      iterations: 600000,
      salt: enc.encode(salt),
    },
    material,
    256,
  );
  return Array.from(new Uint8Array(key), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
function PasswordForm({ mode }: { mode: "setup" | "login" | "change" }) {
  const [visible, show] = useState(false),
    [busy, wait] = useState(false),
    [error, fail] = useState(""),
    [success, done] = useState(false);
  const login = mode === "login",
    change = mode === "change";
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget,
      fields = new FormData(form);
    const password = fields.get("password");
    fail("");
    done(false);
    if (!login && password !== fields.get("confirm")) {
      fail("Passwords do not match.");
      return;
    }
    wait(true);
    try {
      const { clientSalt } = (await request("auth/status")) as Status;
      await request("auth/" + mode, {
        password: await credential(password, clientSalt),
        current: await credential(fields.get("current"), clientSalt),
      });
      form.reset();
      show(false);
      done(true);
      notifyTabs();
      if (!change) location.reload();
    } catch (err) {
      fail(err instanceof Error ? err.message : "Unable to connect.");
    } finally {
      wait(false);
    }
  }
  return (
    <form className="password-form" onSubmit={submit}>
      {change && (
        <input
          name="current"
          type="password"
          autoComplete="current-password"
          placeholder="Current password"
          aria-label="Current password"
          required
          maxLength={256}
        />
      )}
      <div className="password-field">
        <input
          required
          name="password"
          type={visible ? "text" : "password"}
          placeholder={login ? "Password" : "New password"}
          aria-label={login ? "Password" : "New password"}
          minLength={login ? 1 : 12}
          maxLength={256}
          autoComplete={login ? "current-password" : "new-password"}
        />
        <button
          type="button"
          aria-label={visible ? "Hide password" : "Show password"}
          onClick={() => show(!visible)}
        >
          {visible ? <EyeOff size={19} /> : <Eye size={19} />}
        </button>
      </div>
      {!login && (
        <>
          <input
            type="password"
            name="confirm"
            required
            placeholder="Confirm new password"
            aria-label="Confirm new password"
            autoComplete="new-password"
            maxLength={256}
          />
          <small>
            Use at least 12 characters. Save this archive password in your
            password manager.
          </small>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {change && success && (
        <p role="status">
          Password changed. Other sessions have been signed out.
        </p>
      )}
      <button type="submit" className="primary" disabled={busy}>
        {busy
          ? "Please wait…"
          : change
            ? "Change password"
            : login
              ? "Log in"
              : "Set password"}
      </button>
    </form>
  );
}

export function Access({ children }: { children: ReactNode }) {
  const [status, set] = useState<Status>(),
    [failed, fail] = useState(false);
  useEffect(() => {
    let active = true;
    async function check() {
      try {
        const s = (await request("auth/status")) as Status;
        if (active) {
          set(s);
          fail(false);
        }
      } catch {
        if (active) {
          fail(true);
          set(undefined);
        }
      }
    }
    const storage = (e: StorageEvent) => {
      if (e.key === "archive-session-changed") location.reload();
    };
    const visible = () => {
      if (!document.hidden) check();
    };
    check();
    const timer = setInterval(check, 60000);
    window.addEventListener("storage", storage);
    window.addEventListener("pageshow", check);
    document.addEventListener("visibilitychange", visible);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("storage", storage);
      window.removeEventListener("pageshow", check);
      document.removeEventListener("visibilitychange", visible);
    };
  }, []);
  if (!status)
    return (
      <p className="empty">
        {failed
          ? "Unable to reach the archive. Please reload."
          : "Opening archive…"}
      </p>
    );
  if (status.signedIn) return <>{children}</>;
  return (
    <div className="lockscreen">
      <section className="login">
        <img alt="" src="/192.png" width={58} height={58} />
        <h1>
          <Wordmark />
        </h1>
        {status.username && <strong>@{status.username}</strong>}
        <h2>{status.setup ? "Protect your archive" : "Welcome back"}</h2>
        {status.setup && (
          <p>
            Create a password for this private archive. Use a different password
            from your Instagram account.
          </p>
        )}
        <PasswordForm mode={status.setup ? "setup" : "login"} />
        <small>
          <LockKeyhole size={14} />
          Private archive
        </small>
      </section>
    </div>
  );
}

export function Security() {
  const [error, fail] = useState(false);
  async function logout() {
    try {
      await request("auth/logout", {});
      notifyTabs();
      location.replace(location.pathname);
      location.reload();
    } catch {
      fail(true);
    }
  }
  return (
    <>
      <h2>Security</h2>
      <details>
        <summary>Change password</summary>
        <PasswordForm mode="change" />
      </details>
      <button type="button" className="signout" onClick={logout}>
        <LogOut size={18} />
        Log out
      </button>
      {error && (
        <p role="alert">
          Couldn’t log out. Check your connection and try again.
        </p>
      )}
    </>
  );
}
type Stats = {
  total: number;
  cached: number;
  pending: number;
  latest: number | null;
  configured: boolean;
  batchSize: number;
};
export function PhotoSettings() {
  const [stats, set] = useState<Stats>(),
    [busy, wait] = useState(false),
    [note, tell] = useState("");
  const stop = useRef(false);
  useEffect(() => {
    stop.current = false;
    request("portraits/status")
      .then((s) => set(s as Stats))
      .catch(() => tell("Unable to load photo settings."));
    return () => {
      stop.current = true;
    };
  }, []);
  async function sync(mode: "new" | "refresh" | "sample") {
    if (!stats) return;
    const n =
      mode === "sample" ? 1 : mode === "new" ? stats.pending : stats.total;
    if (
      !confirm(
        "Send " +
          n +
          " public usernames to your configured Apify actor in up to " +
          Math.ceil(n / stats.batchSize) +
          " requests? Maximum actor usage is $" +
          (n * 0.0026).toFixed(4) +
          " of free credit. A $0.25 reserve is required.",
      )
    )
      return;
    wait(true);
    stop.current = false;
    let cursor = "",
      processed = 0,
      saved = 0;
    try {
      do {
        tell("Checking photos · " + processed + " of " + n);
        const response = (await request(
          "portraits/sync?mode=" +
            mode +
            "&cursor=" +
            encodeURIComponent(cursor),
          {},
        )) as { processed: number; saved: number; next: string };
        processed += response.processed;
        saved += response.saved;
        cursor = response.next;
        if (cursor && !stop.current)
          await new Promise((resolve) => setTimeout(resolve, 3200));
      } while (cursor && !stop.current);
      tell(
        (stop.current ? "Stopped. " : "") +
          saved +
          " photos saved from " +
          processed +
          " usernames.",
      );
    } catch (e) {
      tell(e instanceof Error ? e.message : "Sync failed.");
    } finally {
      wait(false);
      request("portraits/status")
        .then((s) => set(s as Stats))
        .catch(() => {});
    }
  }
  return (
    <section className="portraits">
      <h2>Contact photos</h2>
      {stats && (
        <>
          <p>
            {stats.cached} cached · {stats.total} usernames · {stats.pending}{" "}
            unchecked
          </p>
          {stats.latest && (
            <small>
              Latest photo retrieved {new Date(stats.latest).toLocaleString()}
            </small>
          )}
          <p>
            Current public photos may belong to a different person. Manual
            pictures take priority. Link a username in chat details to use its
            cached photo.
          </p>
          {!stats.configured ? (
            <p className="muted">
              To enable lookups, configure APIFY_ACTOR and APIFY_TOKEN in the
              server’s private environment and restart. No usernames have been
              sent by this screen.
            </p>
          ) : (
            <>
              <p>
                Only usernames are sent to Apify. Try one profile first. Keep
                this screen open during sync. Unavailable photos are retried on
                refresh.
              </p>
              {busy ? (
                <button
                  type="button"
                  className="blue"
                  onClick={() => {
                    stop.current = true;
                    tell("Stopping after the current batch…");
                  }}
                >
                  Stop
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="blue refresh"
                    disabled={!stats.pending}
                    onClick={() => sync("sample")}
                  >
                    Try one profile
                  </button>
                  <button
                    type="button"
                    className="primary"
                    disabled={!stats.pending}
                    onClick={() => sync("new")}
                  >
                    Fetch new photos
                  </button>
                  <button
                    type="button"
                    className="blue refresh"
                    disabled={!stats.total}
                    onClick={() => sync("refresh")}
                  >
                    <RefreshCw size={16} />
                    Refresh all
                  </button>
                </>
              )}
            </>
          )}
        </>
      )}
      <p role="status">{note}</p>
    </section>
  );
}
export function LinkHandle({
  id,
  handle,
}: {
  id: string;
  handle: string | null;
}) {
  const [error, fail] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        try {
          await request("portraits/link", { id, handle: fields.get("handle") });
          location.reload();
        } catch {
          fail("Could not link that username.");
        }
      }}
    >
      <label>
        Public username{" "}
        <input
          name="handle"
          placeholder="@username"
          defaultValue={handle || ""}
          maxLength={31}
        />
      </label>{" "}
      <button className="blue" type="submit">
        Save username
      </button>
      <p className="muted">
        Used for photo sync in Settings. Leave blank to unlink.
      </p>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
