import { useCallback, useEffect, useMemo, useRef, useState } from "react";

const bottomThreshold = 32;

function formatTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
  }).format(date);
}

function logLevel(message, fallback) {
  return fallback || "info";
}

function isHealthCheck(entry) {
  return /\b(?:health(?:z)?|ready(?:z)?|live(?:z)?|ping)\b|\/(?:health|healthz|ready|readyz|live|livez|ping)(?:[/?\s]|$)/i.test(entry.message);
}

function isAtBottom(element) {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= bottomThreshold;
}

export function App() {
  const [services, setServices] = useState([]);
  const [service, setService] = useState("all");
  const [level, setLevel] = useState("all");
  const [query, setQuery] = useState("");
  const [hideHealthChecks, setHideHealthChecks] = useState(false);
  const [logs, setLogs] = useState([]);
  const [connection, setConnection] = useState("Connecting");
  const [autoFollow, setAutoFollow] = useState(true);
  const [atBottom, setAtBottom] = useState(true);
  const [error, setError] = useState("");
  const logView = useRef(null);
  const source = useRef(null);

  const scrollToBottom = useCallback((behavior = "auto") => {
    const view = logView.current;
    if (!view) return;
    view.scrollTo({ top: view.scrollHeight, behavior });
    setAtBottom(true);
  }, []);

  const filteredLogs = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return logs.filter((entry) => {
      if (service !== "all" && entry.service !== service) return false;
      if (level !== "all" && logLevel(entry.message, entry.level) !== level) return false;
      if (hideHealthChecks && isHealthCheck(entry)) return false;
      return !normalizedQuery || `${entry.service} ${entry.level} ${entry.message}`.toLocaleLowerCase().includes(normalizedQuery);
    });
  }, [hideHealthChecks, level, logs, query, service]);

  const loadServices = useCallback(async () => {
    try {
      const response = await fetch("/api/services", { cache: "no-store" });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not read Docker Compose services.");
      setServices(data.services);
      setError("");
    } catch (reason) {
      setConnection("Disconnected");
      setError(reason instanceof Error ? reason.message : "Could not connect to Docker Compose.");
    }
  }, []);

  const connect = useCallback(() => {
    source.current?.close();
    setConnection("Connecting");
    setError("");
    const nextSource = new EventSource(`/api/logs?service=all&at=${Date.now()}`);
    source.current = nextSource;
    nextSource.addEventListener("status", (event) => {
      const data = JSON.parse(event.data);
      setConnection(data.running ? "Live" : "Paused");
    });
    nextSource.addEventListener("log", (event) => {
      const entry = JSON.parse(event.data);
      setLogs((current) => [...current.slice(-1999), entry]);
    });
    nextSource.addEventListener("stream-error", (event) => {
      const data = JSON.parse(event.data);
      setConnection("Disconnected");
      setError(data.message || "Docker Compose could not start the log stream.");
      nextSource.close();
    });
    nextSource.onerror = () => {
      if (nextSource.readyState === EventSource.CLOSED) setConnection("Disconnected");
      else setConnection("Reconnecting");
    };
  }, []);

  useEffect(() => {
    loadServices();
    connect();
    return () => source.current?.close();
  }, [connect, loadServices]);

  useEffect(() => {
    if (autoFollow && atBottom) scrollToBottom();
  }, [autoFollow, atBottom, filteredLogs.length, scrollToBottom]);

  const selectService = (nextService) => {
    setService(nextService);
    requestAnimationFrame(() => scrollToBottom());
  };

  const onScroll = () => setAtBottom(isAtBottom(logView.current));

  const refresh = () => {
    setLogs([]);
    setAtBottom(true);
    loadServices();
    connect();
  };

  const download = () => {
    const contents = filteredLogs.map((entry) => `${entry.timestamp} ${entry.service} [${entry.level.toUpperCase()}] ${entry.message}`).join("\n");
    const url = URL.createObjectURL(new Blob([contents], { type: "text/plain;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `forkling-logs-${service}-${new Date().toISOString().replaceAll(":", "-")}.log`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return <main className="shell">
    <aside className="sidebar">
      <div className="workspace"><span className="workspace-avatar">f</span><span>Forkling Dev</span></div>
      <nav className="navigation" aria-label="Developer navigation">
        <a className="active" href="/">Logs</a>
      </nav>
      <div className="sidebar-divider" />
      <div className="service-heading">COMPOSE SERVICES <span>{services.length || "…"}</span></div>
      <div className="service-list">
        <button className={`service-button ${service === "all" ? "selected" : ""}`} onClick={() => selectService("all")}><i />All services</button>
        {services.map((name) => <button className={`service-button ${service === name ? "selected" : ""}`} key={name} onClick={() => selectService(name)}><i className="live" />{name}</button>)}
      </div>
      <div className="sidebar-bottom"><div className="local-badge"><i />Local development</div></div>
    </aside>

    <section className="main">
      <header className="topbar"><div className="project"><span className="project-mark">⌘</span><b>web-vibe-coding</b></div><div className="page-title">Logs</div><div className="environment"><i />Local</div></header>
      <div className="toolbar">
        <label className="select-control"><span>Service</span><select value={service} onChange={(event) => selectService(event.target.value)}><option value="all">All services</option>{services.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
        <label className="select-control"><span>Level</span><select value={level} onChange={(event) => setLevel(event.target.value)}><option value="all">All levels</option><option value="error">Errors</option><option value="warning">Warnings</option><option value="info">Info</option><option value="debug">Debug</option></select></label>
        <input className="search-control" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search logs…" type="search" />
        <button className={`filter-button ${hideHealthChecks ? "active" : ""}`} aria-pressed={hideHealthChecks} onClick={() => setHideHealthChecks((current) => !current)}>{hideHealthChecks ? "Health checks hidden" : "Hide health checks"}</button>
        <button className={`live-button ${autoFollow ? "active" : ""}`} onClick={() => setAutoFollow((current) => !current)}>{autoFollow ? "Pause auto-scroll" : "Resume auto-scroll"}</button>
        <button className="icon-button" onClick={refresh} aria-label="Refresh logs" title="Refresh logs">⟳</button>
        <button className="icon-button" onClick={download} aria-label="Download visible logs" title="Download visible logs">⇩</button>
      </div>
      <div className="table-header"><span>Time</span><span>Service</span><span>Level</span><span>Correlation ID</span><span>Message</span></div>
      <section className="log-view" ref={logView} onScroll={onScroll} aria-live="polite">
        {filteredLogs.length ? <div className="log-list">{filteredLogs.map((entry) => <article className="log-row" key={entry.id}><time dateTime={entry.timestamp}>{formatTime(entry.timestamp)}</time><span className="row-service"><i className="service-dot live" />{entry.service}</span><span className={`level-badge ${entry.level}`}>{entry.level}</span><code className="correlation-id" title={entry.correlationId || undefined}>{entry.correlationId || "—"}</code><pre>{entry.message || " "}</pre></article>)}</div> : <div className="empty-state"><div className="empty-icon">⌘</div><h1>{error ? "Couldn’t connect to Docker Compose" : connection === "Paused" ? "Log stream paused" : "Waiting for service logs"}</h1><p>{error || "Start the Compose stack and new log lines will appear here."}</p>{error && <button onClick={refresh}>Try again</button>}</div>}
      </section>
      <footer className="statusbar"><i className={connection === "Live" ? "live" : connection === "Disconnected" ? "error" : ""} /><span>{connection}</span><b /><span>{service === "all" ? "All services" : service}</span><span className="status-spacer" /><span>{filteredLogs.length.toLocaleString()} lines</span>{!atBottom && autoFollow && <button className="jump-button" onClick={() => scrollToBottom("smooth")}>Jump to newest</button>}</footer>
    </section>
  </main>;
}
