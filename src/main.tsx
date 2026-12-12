import type { Memory } from "./dashboard";
import { relations } from "./contacts";
import { Splash, Wordmark } from "./Wordmark";
import {
  useCallback,
  useState,
  useEffect,
  useRef,
  useLayoutEffect,
} from "react";
import { createRoot } from "react-dom/client";
import { hc } from "hono/client";
import type { App, Entry, Thread } from "./api";
import {
  House,
  History,
  Shuffle,
  ArrowUpRight,
  ArrowRight,
  Users,
  MessageCircle,
  Activity,
  Search,
  Send,
  Archive,
  Bookmark,
  Heart,
  Settings,
  UserRound,
  ChevronLeft,
  ChevronRight,
  X,
  Info,
  Images,
  Menu,
  ImageOff,
  ExternalLink,
  Film,
} from "lucide-react";
import { Access, Security, PhotoSettings, LinkHandle } from "./access";
import "./style.css";
const api = hc<App>("/").api;
const profile = async () => {
  const res = await api.profile.$get();
  if (!res.ok) throw Error();
  return res.json();
};
type Data = Awaited<ReturnType<typeof profile>>;
type Query = Record<string, string>;
type Asset = { id: string; mime: string };
const media = (r: Entry): Asset[] => JSON.parse(r.media);
const url = (id: string) => "/api/media/" + id;
const label = (s: string) =>
  s.replaceAll("_", " ").replace(/^./, (x) => x.toUpperCase());
const date = (ts: number) =>
  ts
    ? new Date(ts).toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      })
    : "Unknown date";
const clock = (ts: number) =>
  ts
    ? new Date(ts).toLocaleTimeString(undefined, {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "UTC",
      })
    : "";
const links = (r: Entry): string[] => JSON.parse(r.links);
const nav = [
  ["home", House],
  ["search", Search],
  ["messages", Send],
  ["stories", Archive],
  ["saved", Bookmark],
  ["activity", Heart],
  ["profile", UserRound],
  ["settings", Settings],
] as const;
const content = [
  "posts",
  "reels",
  "stories",
  "highlights",
  "profile_photos",
  "archived_posts",
  "tagged_posts",
  "saved_posts",
  "saved_collections",
  "messages",
];
function Avatar({
  id = "",
  size = 44,
  currentPhoto = false,
}: {
  id?: string;
  size?: number;
  currentPhoto?: boolean;
}) {
  return (
    <span
      className="avatar"
      title={
        currentPhoto ? "Current public photo · identity unverified" : undefined
      }
      style={{ width: size, height: size }}
    >
      {id ? <img alt="" src={url(id)} /> : <UserRound size={size * 0.55} />}
    </span>
  );
}
function AssetView({ file, thumb = false }: { file: Asset; thumb?: boolean }) {
  const [bad, fail] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [show, set] = useState(false);
  useEffect(() => {
    const ob = new IntersectionObserver((e) => set(e[0].isIntersecting), {
      rootMargin: "300px",
    });
    if (ref.current) ob.observe(ref.current);
    return () => ob.disconnect();
  }, []);
  const props = { src: url(file?.id), onError: () => fail(true) };
  return (
    <div ref={ref} className="asset">
      {!file?.id || bad ? (
        <span className="missing">
          <ImageOff />
          Unavailable
        </span>
      ) : file.mime.startsWith("video") ? (
        show && (
          <video
            {...props}
            playsInline
            muted={thumb}
            controls={!thumb}
            preload="metadata"
            src={props.src + "#t=0.1"}
          />
        )
      ) : file.mime.startsWith("audio") ? (
        <audio {...props} controls preload="none" />
      ) : (
        <img {...props} loading="lazy" alt="Archived media" />
      )}
    </div>
  );
}
function Links({ item }: { item: Entry }) {
  const [all, set] = useState(false);
  const list = links(item).filter((x) => /^https?:\/\//i.test(x));
  return (
    <>
      {list.slice(0, all ? undefined : 1).map((x, i) => (
        <a
          className="external"
          key={x}
          rel="noreferrer"
          target="_blank"
          href={x}
        >
          Open original {i ? i + 1 : ""} <ExternalLink size={13} />
        </a>
      ))}
      {list.length > 1 && !all && (
        <button type="button" className="blue" onClick={() => set(true)}>
          +{list.length - 1} links
        </button>
      )}
    </>
  );
}
function useDelay(value: string) {
  const [q, set] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => set(value), 250);
    return () => clearTimeout(t);
  }, [value]);
  return q;
}
async function records(query: Query) {
  const data = await (await api.records.$get({ query })).json();
  if (!("items" in data)) throw Error();
  return data.items;
}
function usePage(query: Query, chat = false) {
  const [items, set] = useState<Entry[]>([]),
    [busy, loading] = useState(true),
    [error, fail] = useState(false);
  const [older, more] = useState(false),
    [newer, recent] = useState(false);
  const scroll = useRef<HTMLDivElement>(null),
    move = useRef<(() => void) | null>(null);
  const params = JSON.stringify(query);
  useLayoutEffect(() => {
    move.current?.();
    move.current = null;
  });
  useEffect(() => {
    let active = true;
    loading(true);
    fail(false);
    set([]);
    const { jump, ...args } = JSON.parse(params);
    const start = jump
      ? Promise.all([
          records({ id: jump }),
          records({ ...args, before: jump }),
          records({ ...args, after: jump }),
        ]).then(([hit, a, b]) => [...b.reverse(), ...hit, ...a])
      : records(args);
    start
      .then((rows) => {
        if (active) {
          set(rows);
          more(rows.length >= 40);
          recent(!!jump);
          move.current = () => {
            if (scroll.current) {
              scroll.current.scrollTop = scroll.current.scrollHeight;
              if (jump)
                document
                  .getElementById(jump)
                  ?.scrollIntoView({ block: "center" });
            }
          };
        }
      })
      .catch(() => active && fail(true))
      .finally(() => active && loading(false));
    return () => {
      active = false;
    };
  }, [params]);
  async function next(forward = false) {
    if (busy || !items.length) return;
    loading(true);
    try {
      const { jump, ...filters } = query;
      const rows = await records({
        ...filters,
        [forward ? "after" : "before"]:
          items[forward ? 0 : items.length - 1].id,
      });
      const el = scroll.current;
      if (el && chat) {
        const end = el.scrollHeight - el.scrollTop,
          top = el.scrollTop;
        move.current = () => {
          el.scrollTop = forward ? top : el.scrollHeight - end;
        };
      }
      if (forward) {
        recent(rows.length === 40);
        more(true);
        set([...rows.reverse(), ...items].slice(0, 160));
      } else {
        more(rows.length === 40);
        const list = [...items, ...rows];
        if (chat && list.length > 160) recent(true);
        set(chat ? list.slice(-160) : list);
      }
    } catch {
      fail(true);
    } finally {
      loading(false);
    }
  }
  const status = error
    ? "Couldn’t load the archive."
    : busy
      ? "Loading…"
      : !items.length
        ? "Nothing found in this export."
        : "";
  return {
    items,
    scroll,
    status: status && <p className="empty">{status}</p>,
    older: older && !!items.length && (
      <button type="button" className="load" onClick={() => next()}>
        {chat ? "Older messages" : "Show more"}
      </button>
    ),
    newer: newer && (
      <button type="button" className="load" onClick={() => next(true)}>
        Newer messages
      </button>
    ),
  };
}
function Input({
  value,
  onChange,
  placeholder = "Search",
}: {
  value: string;
  onChange: (s: string) => void;
  placeholder?: string;
}) {
  return (
    <label className="input">
      <Search size={18} />
      <input
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button type="button" aria-label="Clear" onClick={() => onChange("")}>
          <X size={16} />
        </button>
      )}
    </label>
  );
}
function Tabs({
  names,
  current,
  change,
}: {
  names: string[];
  current: string;
  change: (s: string) => void;
}) {
  return (
    <div className="tabs">
      {names.map((s) => (
        <button
          type="button"
          key={s}
          className={s === current ? "chosen" : ""}
          onClick={() => change(s)}
        >
          {label(s)}
        </button>
      ))}
    </div>
  );
}
let data!: Data;
let save!: (id: string, value: string) => Promise<void>;
function Mark({ r }: { r: Entry }) {
  const key = "mark-" + r.id,
    marked = data.prefs[key] === "1";
  return (
    <button
      type="button"
      title="Archive bookmark"
      onClick={() => save(key, marked ? "" : "1")}
    >
      <Bookmark size={21} fill={marked ? "currentColor" : "none"} />
    </button>
  );
}
function Slide({ item, open }: { item: Entry; open?: () => void }) {
  const [index, set] = useState(0),
    files = media(item);
  return (
    <div className="slide">
      {open && files[index]?.mime?.startsWith("image") ? (
        <button type="button" className="enlarge" onClick={open}>
          <AssetView key={index} file={files[index]} />
        </button>
      ) : (
        <AssetView key={index} file={files[index]} />
      )}
      {files.length > 1 && (
        <>
          <button
            type="button"
            className="prev"
            onClick={() => set((index + files.length - 1) % files.length)}
          >
            <ChevronLeft />
          </button>
          <button
            type="button"
            className="next"
            onClick={() => set((index + 1) % files.length)}
          >
            <ChevronRight />
          </button>
          <small>
            {index + 1} / {files.length}
          </small>
        </>
      )}
    </div>
  );
}
function useViewer() {
  const [index, set] = useState(-1);
  useEffect(() => {
    const close = () => set(-1);
    window.addEventListener("popstate", close);
    return () => window.removeEventListener("popstate", close);
  }, []);
  function select(i: number) {
    if (i < 0 && history.state?.viewer) {
      history.back();
      return;
    }
    if (i >= 0 && index < 0)
      history.pushState({ viewer: true }, "", location.href);
    set(i);
  }
  return [index, select] as const;
}
function Viewer({
  rows,
  index,
  select,
}: {
  rows: Entry[];
  index: number;
  select: (n: number) => void;
}) {
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key === "Escape") select(-1);
      if (e.key === "ArrowLeft" && index) select(index - 1);
      if (e.key === "ArrowRight" && index < rows.length - 1) select(index + 1);
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  const r = rows[index];
  if (!r) return null;
  return (
    <div role="dialog" className="overlay">
      <button
        type="button"
        className="close"
        title="Close"
        onClick={() => select(-1)}
      >
        <X />
      </button>
      {index > 0 && (
        <button
          type="button"
          title="Previous"
          onClick={() => select(index - 1)}
        >
          <ChevronLeft />
        </button>
      )}
      <article>
        {!relations.includes(r.category) ? (
          <Slide key={r.id} item={r} />
        ) : (
          <Avatar
            size={96}
            id={data.prefs["avatar-" + r.id] || r.portrait || ""}
            currentPhoto={!!r.portrait && !data.prefs["avatar-" + r.id]}
          />
        )}
        <footer>
          <Mark r={r} />
          <b>{r.author || data.user?.username}</b> · {r.raw}
          <p>{r.body}</p>
          <Links item={r} />
          {relations.includes(r.category) && (
            <PhotoAssign pref={"avatar-" + r.id} />
          )}
        </footer>
      </article>
      {index < rows.length - 1 && (
        <button type="button" title="Next" onClick={() => select(index + 1)}>
          <ChevronRight />
        </button>
      )}
    </div>
  );
}
function ThreadLink({
  t,
  current,
  compact = false,
}: {
  t: Thread;
  current?: string;
  compact?: boolean;
}) {
  return (
    <a
      href={"#messages/" + t.id}
      className={"thread " + (current === t.id ? "active" : "")}
    >
      <Avatar
        id={data.prefs["avatar-" + t.id] || t.portrait || ""}
        currentPhoto={!!t.portrait && !data.prefs["avatar-" + t.id]}
        size={compact ? 42 : 54}
      />
      <span>
        <strong>{data.prefs["alias-" + t.id] || t.title}</strong>
        <small>{t.preview}</small>
      </span>
      <time>{compact ? date(t.latest) : date(t.latest).slice(0, 6)}</time>
    </a>
  );
}
function Threads({
  current,
  q,
  kind = "",
}: {
  current: string;
  q: string;
  kind?: string;
}) {
  const [rows, set] = useState<Thread[]>([]),
    [more, show] = useState(false);
  const request = useRef(0);
  const fetchRows = useCallback(
    async (offset: number) => {
      const ticket = ++request.current;
      const res = await (
        await api.threads.$get({ query: { q, kind, offset: String(offset) } })
      ).json();
      if (ticket === request.current && "items" in res) {
        set((prev) => (offset ? [...prev, ...res.items] : res.items));
        show(res.items.length === 40);
      }
    },
    [q, kind],
  );
  useEffect(() => {
    fetchRows(0);
  }, [fetchRows]);
  return (
    <>
      {rows.map((t) => (
        <ThreadLink key={t.id} t={t} current={current} />
      ))}
      {more && (
        <button
          type="button"
          className="load"
          onClick={() => fetchRows(rows.length)}
        >
          More chats
        </button>
      )}
    </>
  );
}
function Chat({ id, jump }: { id: string; jump: string }) {
  const [meta, set] = useState<{
      items: Thread[];
      people: string[];
      aliases: string[];
    }>(),
    [panel, toggle] = useState(""),
    [q, search] = useState(""),
    [day, choose] = useState(""),
    [person, who] = useState(""),
    [view, select] = useViewer();
  useEffect(() => {
    api.threads
      .$get({ query: { id } })
      .then(async (r) => await r.json())
      .then((x) => {
        if ("items" in x) set(x);
      });
  }, [id]);
  const delayed = useDelay(q);
  const filter = panel === "find" && (delayed || person || day);
  const page = usePage(
    {
      thread: id,
      ...(filter
        ? { q: delayed, person, ...dateQuery(day) }
        : panel === "media"
          ? { media: "1" }
          : { jump: jump || "" }),
    },
    true,
  );
  const t = meta?.items[0];
  const title = data.prefs["alias-" + id] || t?.title;
  const rows = [...page.items].reverse();
  return (
    <section className="chat">
      <header>
        <a className="back" href="#messages">
          <ChevronLeft />
        </a>
        <Avatar
          id={data.prefs["avatar-" + id] || t?.portrait || ""}
          currentPhoto={!!t?.portrait && !data.prefs["avatar-" + id]}
        />
        <b className="truncate">{title}</b>
        <div className="grow" />
        {(
          [
            ["find", Search],
            ["media", Images],
            ["details", Info],
          ] as const
        ).map(([key, Icon]) => (
          <button
            type="button"
            title={label(key)}
            key={key}
            onClick={() => toggle(key === panel ? "" : key)}
          >
            <Icon size={22} />
          </button>
        ))}
      </header>
      {panel === "find" && (
        <div className="filters">
          <Input value={q} onChange={search} placeholder="Search in chat" />
          <input
            aria-label="Jump to date"
            type="date"
            value={day}
            onChange={(e) => choose(e.target.value)}
          />
          <select
            aria-label="Participant"
            value={person}
            onChange={(e) => who(e.target.value)}
          >
            <option value="">Everyone</option>
            {meta?.people.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>
      )}
      {panel === "details" && (
        <div className="details">
          <b>Participants</b>
          <p>{meta?.people.join(" · ")}</p>
          <p>Exported titles · {meta?.aliases.join(" · ")}</p>
          <label>
            Local name{" "}
            <input
              defaultValue={data.prefs["alias-" + id]}
              placeholder={t?.title}
              onBlur={(e) => save("alias-" + id, e.target.value)}
            />
          </label>
          <PhotoAssign pref={"avatar-" + id} />
          {t && t.kind !== "group" && <LinkHandle id={id} handle={t.handle} />}
        </div>
      )}
      <div className="history" ref={page.scroll}>
        {page.older}
        {page.status}
        {panel === "media" ? (
          <Grid rows={rows} select={select} />
        ) : (
          rows.map((r, i) => {
            const mine = !!r.mine;
            const reactions: string[] = JSON.parse(r.reactions);
            const start =
              !i ||
              date(rows[i - 1].ts) !== date(r.ts) ||
              r.ts - rows[i - 1].ts > 3600000;
            const system =
              /^(started a (video |audio )?call|ended the call|missed .*call|added .* to the group|left the group)/i.test(
                r.body,
              );
            return (
              <div key={r.id} id={r.id} className={jump === r.id ? "hit" : ""}>
                {start && (
                  <div className="divider">
                    {date(r.ts)} · {clock(r.ts)}
                  </div>
                )}
                <div
                  className={system ? "system" : mine ? "line mine" : "line"}
                >
                  {!mine && !system && (
                    <Avatar
                      size={28}
                      id={data.prefs["avatar-" + id] || t?.portrait || ""}
                      currentPhoto={
                        !!t?.portrait && !data.prefs["avatar-" + id]
                      }
                    />
                  )}
                  <div className="bubblewrap">
                    {!mine && (t?.kind === "group" || start) && (
                      <small>{r.author}</small>
                    )}
                    {media(r).length > 0 && (
                      <Slide
                        item={r}
                        open={() => {
                          if (
                            !media(r)[0]?.mime?.startsWith("audio") &&
                            !media(r)[0]?.mime?.startsWith("video")
                          )
                            select(i);
                        }}
                      />
                    )}
                    {(r.body || links(r).length > 0 || !media(r).length) && (
                      <div className="bubble">
                        {r.body ||
                          (!links(r).length ? "Unavailable message" : "")}
                        <Links item={r} />
                      </div>
                    )}
                    {reactions.length > 0 && (
                      <div className="reaction" title={reactions.join("\n")}>
                        {reactions
                          .map(
                            (x) =>
                              new Intl.Segmenter()
                                .segment(x)
                                [Symbol.iterator]()
                                .next().value?.segment,
                          )
                          .join(" ")}
                      </div>
                    )}
                  </div>
                  <div className="actions">
                    <time title={r.raw}>{clock(r.ts)}</time>
                    <Mark r={r} />
                  </div>
                  {filter && (
                    <a
                      className="blue"
                      onClick={() => toggle("")}
                      href={"#messages/" + id + "/" + r.id}
                    >
                      Jump
                    </a>
                  )}
                </div>
              </div>
            );
          })
        )}
        {page.newer}
      </div>
      <Viewer rows={rows} index={view} select={select} />
    </section>
  );
}
function Inbox({ id, jump }: { id: string; jump: string }) {
  const [q, search] = useState(""),
    [kind, change] = useState("all");
  return (
    <div className={"inbox " + (id ? "opened" : "")}>
      <aside>
        <h2>{data.user?.username || "Messages"}</h2>
        <Input value={q} onChange={search} placeholder="Search conversations" />
        <Tabs
          names={["all", "direct", "group", "request"]}
          current={kind}
          change={change}
        />
        <div className="chats">
          <Threads
            current={id}
            q={useDelay(q)}
            kind={kind === "all" ? "" : kind}
          />
        </div>
      </aside>
      {id ? (
        <Chat key={id + jump} id={id} jump={jump} />
      ) : (
        <section className="welcome">
          <span>
            <Send size={44} />
          </span>
          <h2>Your messages</h2>
          <p>Select a conversation to revisit.</p>
          <a href="#search/messages" className="blue">
            Search all messages
          </a>
        </section>
      )}
    </div>
  );
}
function Grid({
  rows,
  select,
}: {
  rows: Entry[];
  select: (i: number) => void;
}) {
  return (
    <div className="tiles">
      {rows.map((r, i) => (
        <button
          type="button"
          key={r.id}
          title={r.raw}
          onClick={() => select(i)}
        >
          <AssetView thumb file={media(r)[0]} />
          {media(r).length > 1 ? (
            <Images />
          ) : media(r)[0]?.mime?.startsWith("video") ? (
            <Film />
          ) : null}
          {r.category === "stories" && <strong>{date(r.ts)}</strong>}
        </button>
      ))}
    </div>
  );
}
function dateQuery(day: string): Query {
  return day
    ? {
        day: String(Date.parse(day)),
        until: String(Date.parse(day) + 86400000),
      }
    : {};
}
function PhotoAssign({ pref }: { pref: string }) {
  return (
    <label className="photo">
      Local photo{" "}
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (!f) return;
          const res = await fetch("/api/photo", { method: "POST", body: f });
          if (res.ok)
            await save(pref, ((await res.json()) as { id: string }).id);
          else alert("Choose a JPEG, PNG or WebP up to 5 MB.");
        }}
      />
      <button type="button" className="blue" onClick={() => save(pref, "")}>
        Reset
      </button>
    </label>
  );
}
function Me() {
  const { user: u, prefs: p, stats } = data;
  const snapshot = data.imports[0] ? JSON.parse(data.imports[0].summary) : {};
  return (
    <div className="me">
      <Avatar size={140} id={p.photo || u?.photo} />
      <div>
        <div className="flex items-center gap-4">
          <h2>{u?.username || "Profile unavailable"}</h2>
          <a href="#settings" title="Settings">
            <Settings />
          </a>
        </div>
        <div className="counts">
          {["posts", "followers", "following"].map((k) => (
            <a key={k} href={k === "posts" ? "#profile" : "#contacts/" + k}>
              <b>
                {(k === "posts" ? stats[k] : snapshot[k])?.toLocaleString() ??
                  "—"}
              </b>{" "}
              {k}
            </a>
          ))}
        </div>
        <b>{p.name || u?.name}</b>
        <p>{u?.bio}</p>
        {u?.website &&
          (/^https?:\/\//.test(u.website) ? (
            <a
              className="blue"
              href={u.website}
              rel="noreferrer"
              target="_blank"
            >
              {u.website}
            </a>
          ) : (
            u.website
          ))}
        <a className="muted block mt-2" href="#contacts/followers">
          Historical connections
        </a>
      </div>
    </div>
  );
}
function StoryCalendar({
  day,
  choose,
}: {
  day: string;
  choose: (day: string) => void;
}) {
  const [month, setMonth] = useState(day.slice(0, 7));
  const [calendar, set] = useState<{
    active: string;
    months: string[];
    days: { day: number; total: number }[];
  }>();
  useEffect(() => {
    let active = true;
    async function load() {
      const info = await (await api.calendar.$get({ query: { month } })).json();
      if (active && "active" in info) set(info);
    }
    load();
    return () => {
      active = false;
    };
  }, [month]);
  if (!calendar?.active) return null;
  const date = new Date(calendar.active + "-01T00:00:00Z");
  const offset = date.getUTCDay();
  const size = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0),
  ).getUTCDate();
  return (
    <details className="calendar">
      <summary>Browse by month</summary>
      <select
        aria-label="Story month"
        value={calendar.active}
        onChange={(e) => setMonth(e.target.value)}
      >
        {calendar.months.map((x) => (
          <option key={x} value={x}>
            {new Date(x + "-01").toLocaleDateString(undefined, {
              year: "numeric",
              month: "long",
              timeZone: "UTC",
            })}
          </option>
        ))}
      </select>
      <div>
        {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((x) => (
          <small key={x}>{x}</small>
        ))}
        {Array.from({ length: size }, (_, i) => {
          const key = calendar.active + "-" + String(i + 1).padStart(2, "0");
          const n = calendar.days.find((d) => d.day === i + 1)?.total;
          return (
            <button
              type="button"
              key={key}
              disabled={!n}
              className={key === day ? "picked" : ""}
              title={n ? n + " stories" : undefined}
              style={i === 0 ? { gridColumnStart: offset + 1 } : {}}
              onClick={() => choose(day === key ? "" : key)}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      {day && (
        <button type="button" className="blue" onClick={() => choose("")}>
          All dates
        </button>
      )}
    </details>
  );
}
const likes = ["liked_posts", "liked_comments", "story_likes"];
const comments = ["post_comments", "reels_comments"];
function activityTypes() {
  return Object.keys(data.stats).filter(
    (x) => !content.includes(x) && !relations.includes(x),
  );
}
const memoryLabels: Record<string, string> = {
  stories: "Story",
  posts: "Post",
  archived_posts: "Archived post",
  reels: "Reel",
};
function MemoryCard() {
  const [memory, set] = useState<{
      item: Memory | null;
      anniversary: boolean;
    }>(),
    [busy, loading] = useState(true),
    [error, fail] = useState(false),
    [single, exhausted] = useState(false),
    [rows, show] = useState<Entry[]>([]),
    [index, select] = useViewer();
  const load = useCallback(async (skip = "", signal?: AbortSignal) => {
    loading(true);
    fail(false);
    try {
      const result = await (
        await api.memory.$get({ query: { skip } }, { init: { signal } })
      ).json();
      if (!("item" in result)) throw Error();
      if (skip && !result.item) exhausted(true);
      else set(result);
    } catch {
      if (!signal?.aborted) fail(true);
    } finally {
      if (!signal?.aborted) loading(false);
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    load("", controller.signal);
    return () => controller.abort();
  }, [load]);
  const item = memory?.item;
  const kind = item && memoryLabels[item.category];
  const years =
    item && memory?.anniversary
      ? new Date().getUTCFullYear() - new Date(item.ts).getUTCFullYear()
      : 0;
  const preview =
    item && rows[0]?.id === item.id
      ? media(rows[0]).find(
          (file) => file.id && /^(image|video)\//.test(file.mime),
        )
      : undefined;
  useEffect(() => {
    if (!item || !kind) return;
    let active = true;
    records({ id: item.id })
      .then((result) => {
        if (active) show(result);
      })
      .catch(() => {
        /* Opening the viewer retries the request. */
      });
    return () => {
      active = false;
    };
  }, [item, kind]);
  async function open(item: Memory) {
    if (item.thread) {
      location.hash = "messages/" + item.thread + "/" + item.id;
      return;
    }
    try {
      const result =
        rows[0]?.id === item.id ? rows : await records({ id: item.id });
      if (!result.length) throw Error();
      show(result);
      select(0);
    } catch {
      fail(true);
    }
  }
  if (memory && !item)
    return (
      <section className="memory-card">
        <h2>From the archive</h2>
        <p>Import dated stories, posts or interactions to see memories here.</p>
      </section>
    );
  return (
    <>
      <section className="memory-card" aria-label="Memories" aria-busy={busy}>
        <div className="dash-heading">
          <h2>
            <History size={18} />
            {memory?.anniversary ? "On this day" : "From the archive"}
          </h2>
          {!single && (
            <button
              type="button"
              disabled={busy}
              title="Shuffle memories"
              aria-label="Shuffle memories"
              onClick={() => load(item?.id)}
            >
              <Shuffle size={18} />
            </button>
          )}
        </div>
        {item && (
          <button
            type="button"
            className={preview ? "memory-link with-preview" : "memory-link"}
            onClick={() => open(item)}
          >
            {preview &&
              (preview.mime.startsWith("video/") ? (
                <video
                  key={preview.id}
                  src={url(preview.id) + "#t=0.1"}
                  muted
                  playsInline
                  preload="metadata"
                  aria-label="Video preview"
                />
              ) : (
                <img src={url(preview.id)} alt="" />
              ))}
            {kind ? (
              <>
                <strong className="memory-age">
                  {years
                    ? `${years} ${years === 1 ? "year" : "years"} ago`
                    : date(item.ts)}
                </strong>
                {years > 0 && (
                  <time dateTime={new Date(item.ts).toISOString()}>
                    {date(item.ts)}
                  </time>
                )}
                {item.body && <p className="memory-caption">{item.body}</p>}
              </>
            ) : (
              <>
                <time>
                  {date(item.ts)} ·{" "}
                  {item.thread
                    ? data.prefs["alias-" + item.thread] ||
                      item.title ||
                      "Conversation"
                    : label(item.category)}
                </time>
                <strong>
                  {item.body ||
                    (item.thread
                      ? "Shared an attachment"
                      : item.author || "Archived interaction")}
                </strong>
              </>
            )}
            <span>
              {item.thread
                ? "Open conversation"
                : kind
                  ? "View " + kind.toLowerCase()
                  : "View interaction"}
              <ArrowUpRight size={15} />
            </span>
          </button>
        )}
        {error && <p role="alert">Couldn’t load this memory. Try again.</p>}
        {!item && busy && <p>Finding a memory…</p>}
      </section>
      {index >= 0 && <Viewer rows={rows} index={index} select={select} />}
    </>
  );
}

async function loadOverview(signal: AbortSignal) {
  const response = await api.dashboard.$get({}, { init: { signal } });
  if (!response.ok) throw Error();
  return response.json();
}
function Dashboard({ onSearch }: { onSearch: (text: string) => void }) {
  const [summary, set] = useState<Awaited<ReturnType<typeof loadOverview>>>(),
    [failed, fail] = useState(false),
    [text, change] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    loadOverview(controller.signal)
      .then(set)
      .catch(() => {
        if (!controller.signal.aborted) fail(true);
      });
    return () => controller.abort();
  }, []);
  const { user, prefs, stats } = data;
  const latest = data.imports.length ? JSON.parse(data.imports[0].summary) : {};
  const sum = (keys: string[]) => keys.reduce((n, k) => n + (stats[k] ?? 0), 0);
  const shortcuts = [
    ["Messages", "messages", Send, stats.messages ?? 0],
    ["Connections", "contacts", Users, sum(relations)],
    ["Saved", "saved", Bookmark, sum(["saved_posts", "saved_collections"])],
    ["Likes", "activity/likes", Heart, sum(likes)],
    ["Comments", "activity/comments", MessageCircle, sum(comments)],
    ["Activity", "activity", Activity, sum(activityTypes())],
  ] as const;
  const best = summary?.busiest;
  const span = summary?.span;
  const days =
    span?.first && span.last
      ? Math.floor(span.last / 86400000) - Math.floor(span.first / 86400000) + 1
      : 0;
  return (
    <main className="dashboard" aria-label="Archive dashboard">
      <div className="dash-intro">
        <a href="#profile" className="dash-person">
          <Avatar id={prefs.photo || user?.photo} size={60} />
          <div>
            <h1>
              {prefs.name || user?.name || user?.username || "Your archive"}
            </h1>
            {user?.username && <span className="muted">@{user.username}</span>}
          </div>
        </a>
        <div className="dash-counts">
          {["posts", "followers", "following"].map((key) => (
            <a
              key={key}
              href={key === "posts" ? "#profile" : "#contacts/" + key}
            >
              <b>
                {(key === "posts"
                  ? (stats[key] ?? 0)
                  : (latest[key] ?? stats[key] ?? 0)
                ).toLocaleString()}
              </b>
              {key}
            </a>
          ))}
        </div>
      </div>
      <search>
        <form
          className="dash-search"
          onSubmit={(e) => {
            e.preventDefault();
            onSearch(text.trim());
          }}
        >
          <Input
            value={text}
            onChange={change}
            placeholder="Search your archive"
          />
          <button type="submit" aria-label="Search archive">
            <ArrowRight size={19} />
          </button>
        </form>
      </search>
      <div className="dash-grid">
        <MemoryCard />
        <section className="shortcuts">
          <h2>Your archive</h2>
          <div>
            {shortcuts.map(([name, path, Icon, n]) => (
              <a key={path} href={"#" + path}>
                <Icon size={19} />
                <span>{name}</span>
                <b>{n.toLocaleString()}</b>
              </a>
            ))}
          </div>
        </section>
        {failed && (
          <p role="alert">
            Couldn’t load conversations and insights. Reload to try again.
          </p>
        )}
        {summary && (
          <>
            <section className="dash-recent">
              <div className="dash-heading">
                <h2>Recent conversations</h2>
                <a className="blue" href="#messages">
                  See all
                </a>
              </div>
              {summary.recent.map((t) => (
                <ThreadLink key={t.id} t={t} compact />
              ))}
              {!summary.recent.length && (
                <p className="muted">No conversations in this export.</p>
              )}
            </section>
            <section className="insights">
              <h2>Archive insights</h2>
              <dl>
                <div>
                  <dt>Messages exchanged</dt>
                  <dd>{(stats.messages ?? 0).toLocaleString()}</dd>
                </div>
                {best && (
                  <div>
                    <dt>Most active chat</dt>
                    <dd>
                      <a href={"#messages/" + best.id}>
                        {prefs["alias-" + best.id] ||
                          best.title ||
                          "Conversation"}
                      </a>
                      <small>{best.total.toLocaleString()} messages</small>
                    </dd>
                  </div>
                )}
                {!!span?.first && (
                  <div>
                    <dt>Oldest record</dt>
                    <dd>{date(span.first)}</dd>
                  </div>
                )}
                {!!days && (
                  <div>
                    <dt>Time covered</dt>
                    <dd>
                      {days.toLocaleString()} {days === 1 ? "day" : "days"}
                    </dd>
                  </div>
                )}
              </dl>
            </section>
          </>
        )}
      </div>
    </main>
  );
}
function Browse({
  screen,
  initial,
  term,
}: {
  screen: string;
  initial: string;
  term: string;
}) {
  const [q, search] = useState(screen === "search" ? term : ""),
    [day, choose] = useState(""),
    [index, select] = useViewer(),
    [batch, snapshot] = useState(""),
    [person, who] = useState("");
  const types = Object.keys(data.stats);
  const groups: Record<string, string[]> = {
    likes,
    comments,
    all_activity: activityTypes(),
  };
  const lists: Record<string, string[]> = {
    profile: [
      "posts",
      "reels",
      "tagged_posts",
      "highlights",
      "archived_posts",
      "profile_photos",
    ],
    stories: ["stories", "highlights"],
    contacts: relations,
    saved: ["saved_posts", "saved_collections", "bookmarks"],
    activity: ["all_activity", "likes", "comments", ...activityTypes()],
    search: ["all", ...types],
  };
  const names = lists[screen] || lists.search;
  const [cat, change] = useState(initial || names[0] || "all");
  const query = useDelay(q);
  const page = usePage({
    category:
      cat === "all" || cat === "bookmarks"
        ? ""
        : screen === "activity" && Object.hasOwn(groups, cat)
          ? groups[cat].join(",") || "no_activity"
          : cat,
    q: query,
    person: useDelay(person),
    ...dateQuery(day),
    batch,
    marks: cat === "bookmarks" ? "1" : "",
  });
  const grid = screen === "profile" || screen === "stories";

  const title: Record<string, string> = {
    activity: "Your activity",
    contacts: "Connections",
    saved: "Saved",
    stories: "Stories archive",
    search: "Search",
  };
  return (
    <main className="browse">
      {screen === "profile" ? <Me /> : <h1>{title[screen]}</h1>}
      {screen === "contacts" && (
        <p className="muted">
          Search any part of a username. Dots and underscores are optional.
          Usernames may have changed hands since export.
        </p>
      )}
      <div className="filters">
        {!grid && (
          <Input
            value={q}
            onChange={search}
            placeholder={
              screen === "search"
                ? "Search the archive"
                : "Search " + label(cat)
            }
          />
        )}
        {screen === "search" && (
          <input
            placeholder="Author"
            value={person}
            onChange={(e) => who(e.target.value)}
          />
        )}
        {screen !== "profile" && (
          <input
            type="date"
            aria-label="Date"
            value={day}
            onChange={(e) => choose(e.target.value)}
          />
        )}
        {screen === "contacts" && (
          <select value={batch} onChange={(e) => snapshot(e.target.value)}>
            <option value="">All imports</option>
            {data.imports.map((x) => (
              <option value={x.id} key={x.id}>
                {date(x.created)} {clock(x.created)}
              </option>
            ))}
          </select>
        )}
        {names.length > 7 && (
          <select
            aria-label="Content type"
            value={cat}
            onChange={(e) => change(e.target.value)}
          >
            {names.map((x) => (
              <option key={x} value={x}>
                {label(x)}
              </option>
            ))}
          </select>
        )}
      </div>
      {screen === "stories" && cat === "stories" && (
        <StoryCalendar day={day} choose={choose} />
      )}
      {names.length <= 7 && (
        <Tabs current={cat} change={change} names={names} />
      )}
      {screen === "search" && cat === "all" && query && (
        <Threads current="" q={query} />
      )}
      {page.status}
      {grid ? (
        <Grid rows={page.items} select={select} />
      ) : (
        page.items.map((r, i) => (
          <div className="row" key={r.id}>
            {relations.includes(r.category) ? (
              <Avatar
                id={data.prefs["avatar-" + r.id] || r.portrait || ""}
                currentPhoto={!!r.portrait && !data.prefs["avatar-" + r.id]}
              />
            ) : media(r)[0]?.id ? (
              <button type="button" className="mini" onClick={() => select(i)}>
                <AssetView file={media(r)[0]} thumb />
              </button>
            ) : r.category === "saved_posts" ? (
              <span className="mini">
                <ImageOff />
              </span>
            ) : null}
            <div className="grow min-w-0">
              <small>
                {label(r.category)} · {r.raw || date(r.ts)}
              </small>
              <a
                className="block"
                href={
                  r.thread ? "#messages/" + r.thread + "/" + r.id : undefined
                }
                onClick={() => !r.thread && select(i)}
              >
                <b>{r.author}</b>
                <p className="line-clamp-3">{r.body}</p>
              </a>
              {r.category === "saved_posts" && !media(r).length && (
                <small>Media unavailable</small>
              )}{" "}
              <Links item={r} />
            </div>
            <Mark r={r} />
          </div>
        ))
      )}
      {page.older}
      <Viewer rows={page.items} index={index} select={select} />
    </main>
  );
}
function Options() {
  return (
    <main className="browse options">
      <h1>Settings</h1>
      <Security />
      <h2>Appearance</h2>
      <Tabs
        names={["system", "light", "dark"]}
        current={data.prefs.theme || "system"}
        change={(s) => save("theme", s)}
      />
      <h2>Profile corrections</h2>
      <label>
        Display name{" "}
        <input
          placeholder={data.user?.name}
          defaultValue={data.prefs.name}
          onBlur={(e) => save("name", e.target.value)}
        />
      </label>
      <PhotoAssign pref="photo" />
      <PhotoSettings />
      <h2>About your archive</h2>
      <p>
        Private, read-only copy of exported Instagram content. External links
        open live sites. Times shown in UTC. Names and photos assigned here
        apply only to this archive.
      </p>
      <p>
        {data.threads} conversations · {data.storage.objects} media files ·{" "}
        {(data.storage.bytes / 1048576).toFixed(1)} MB
      </p>
      <h2>Import history</h2>
      {data.imports.map((x) => (
        <details key={x.id}>
          <summary>
            {date(x.created)} · {clock(x.created)}
          </summary>
          {Object.entries(JSON.parse(x.summary)).map(([k, n]) => (
            <p key={k}>
              {label(k)} · {String(n)}
            </p>
          ))}
        </details>
      ))}
    </main>
  );
}
function AppView() {
  const [state, set] = useState<Data>(),
    [route, go] = useState(location.hash),
    [term, setTerm] = useState(""),
    [compact, collapse] = useState<boolean>(),
    [error, fail] = useState(false);
  useEffect(() => {
    profile()
      .then(set)
      .catch(() => fail(true));
    const change = () => {
      if (location.hash !== "#search") setTerm("");
      go(location.hash);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", change);
    return () => window.removeEventListener("hashchange", change);
  }, []);
  if (!state)
    return error ? (
      <p className="empty" role="alert">
        Archive unavailable. Please check your connection and reload.
      </p>
    ) : (
      <Splash />
    );
  data = state;
  save = async (id, value) => {
    const res = await fetch("/api/preferences", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, value }),
    });
    if (res.ok)
      set((prev) => prev && { ...prev, prefs: { ...prev.prefs, [id]: value } });
    else alert("Correction could not be saved.");
  };
  const [screen = "home", id = "", jump = ""] = (
    route.slice(1) || "home"
  ).split("/");
  document.documentElement.dataset.theme = data.prefs.theme || "system";
  return (
    <div
      className={
        "app " +
        ((compact ?? screen === "messages") ? "compact " : "") +
        (screen === "messages" && id ? "reading" : "")
      }
    >
      <nav>
        <a className="brand" href="#home" aria-label="Instagram Archive">
          <CameraIcon />
          <Wordmark />
        </a>
        {nav.map(([key, Icon]) => (
          <a
            key={key}
            href={"#" + key}
            title={label(key)}
            className={screen === key ? "active" : ""}
          >
            {key === "profile" ? (
              <Avatar size={26} id={data.prefs.photo || data.user?.photo} />
            ) : (
              <Icon size={26} strokeWidth={screen === key ? 2.6 : 1.85} />
            )}
            <span className="navtext">{label(key)}</span>
          </a>
        ))}
        <button
          type="button"
          className="expand"
          title="Toggle sidebar"
          onClick={() => collapse(!(compact ?? screen === "messages"))}
        >
          <Menu />
          <span className="navtext">More</span>
        </button>
      </nav>
      <div className="mobile">
        <a className="word" href="#home">
          <Wordmark />
        </a>
        <a href="#activity">
          <Heart />
        </a>
        <a href="#saved">
          <Bookmark />
        </a>
        <a href="#settings">
          <Settings />
        </a>
      </div>
      {screen === "messages" ? (
        <Inbox id={id} jump={jump} />
      ) : screen === "settings" ? (
        <Options />
      ) : screen === "home" ? (
        <Dashboard
          onSearch={(text) => {
            setTerm(text);
            location.hash = "search";
          }}
        />
      ) : (
        <Browse key={route} screen={screen} initial={id} term={term} />
      )}
    </div>
  );
}
function CameraIcon() {
  return <img src="/192.png" width="28" alt="Archive" />;
}
createRoot(document.getElementById("root") as HTMLElement).render(
  <Access>
    <AppView />
  </Access>,
);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");
