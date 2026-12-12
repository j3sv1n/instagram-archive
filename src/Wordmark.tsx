import "@fontsource/space-grotesk/latin-700.css";

export function Wordmark() {
  return (
    <span className="wordmark">
      <span>Instagram</span> <small>Archive</small>
    </span>
  );
}

export function Splash() {
  return (
    <div
      className="splash"
      role="status"
      aria-label="Loading Instagram Archive"
    >
      <img alt="" width="76" height="76" src="/192.png" />
      <Wordmark />
      <div className="splash-track" aria-hidden="true" />
    </div>
  );
}
