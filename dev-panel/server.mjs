import { spawn } from "node:child_process";
import { createReadStream, existsSync, readFile } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const panelDir = path.dirname(fileURLToPath(import.meta.url));
const repositoryRoot = path.resolve(panelDir, "..");
const publicDir = path.join(panelDir, "dist");
const composePath = process.env.DEV_COMPOSE_FILE
  ? path.resolve(process.env.DEV_COMPOSE_FILE)
  : path.join(repositoryRoot, "docker-compose.yml");
const port = Number.parseInt(process.env.DEV_PANEL_API_PORT ?? process.env.DEV_PANEL_PORT ?? "3001", 10);
const uatReportPath = process.env.UAT_REPORT_FILE
  ? path.resolve(process.env.UAT_REPORT_FILE)
  : path.join(repositoryRoot, "scripts", "uat", "reports", "latest.json");

function isLoopback(address = "") {
  return address === "127.0.0.1" || address === "::1" || address.startsWith("::ffff:127.");
}

function json(response, status, body) {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(body));
}

function compose(args, cwd = path.dirname(composePath)) {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", ["compose", "--profile", "*", "-f", composePath, ...args], {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timeout = setTimeout(() => child.kill("SIGTERM"), 10_000);
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.once("error", reject);
    child.once("close", (code) => {
      clearTimeout(timeout);
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

async function listServices(response) {
  try {
    const result = await compose(["config", "--services"]);
    if (result.code !== 0) {
      json(response, 503, { error: result.stderr.trim() || "Could not read Docker Compose services." });
      return;
    }
    const services = result.stdout.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
    json(response, 200, { services });
  } catch {
    json(response, 503, { error: "Docker Compose CLI is unavailable. Install Docker Desktop and try again." });
  }
}

async function latestUatReport(response) {
  if (!existsSync(uatReportPath)) {
    json(response, 200, { report: null });
    return;
  }
  try {
    const value = JSON.parse(await new Promise((resolve, reject) => readFile(uatReportPath, "utf8", (error, data) => error ? reject(error) : resolve(data))));
    if (!value || typeof value !== "object") throw new Error("Report was not an object");
    json(response, 200, { report: value });
  } catch {
    json(response, 503, { error: "Could not read the latest UAT report. Run the UAT again." });
  }
}

function writeEvent(response, event, data) {
  response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

async function streamLogs(request, response, selectedService) {
  let result;
  try {
    result = await compose(["config", "--services"]);
  } catch {
    json(response, 503, { error: "Docker Compose CLI is unavailable. Install Docker Desktop and try again." });
    return;
  }
  if (result.code !== 0) {
    json(response, 503, { error: result.stderr.trim() || "Could not read Docker Compose services." });
    return;
  }

  const services = result.stdout.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
  if (selectedService !== "all" && !services.includes(selectedService)) {
    json(response, 400, { error: "Unknown Compose service." });
    return;
  }

  const args = ["logs", "--follow", "--tail=300", "--timestamps", "--no-color"];
  if (selectedService !== "all") args.push(selectedService);
  const child = spawn("docker", ["compose", "--profile", "*", "-f", composePath, ...args], {
    cwd: path.dirname(composePath),
    stdio: ["ignore", "pipe", "pipe"],
  });

  response.writeHead(200, {
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "Content-Type": "text/event-stream; charset=utf-8",
    "X-Accel-Buffering": "no",
  });

  let closed = false;
  let sequence = 0;
  let stdoutBuffer = "";
  let stderrBuffer = "";
  const heartbeat = setInterval(() => {
    if (!closed) response.write(": keep-alive\n\n");
  }, 15_000);

  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    if (child.exitCode === null) child.kill("SIGTERM");
    if (!response.writableEnded) response.end();
  };

  const emitLog = (line, fromStderr = false) => {
    if (!line || closed) return;
    sequence += 1;
    const split = line.match(/^\s*(.*?)\s+\|\s?(.*)$/);
    const containerLabel = (split?.[1] ?? "docker").replace(/-\d+$/, "");
    const service = services.find((name) => containerLabel === name || containerLabel.endsWith(`-${name}`)) ?? containerLabel;
    const rawMessage = split?.[2] ?? line;
    const timestampMatch = rawMessage.match(/^(\d{4}-\d\d-\d\dT\S+)\s*(.*)$/);
    const message = timestampMatch?.[2] ?? rawMessage;
    const correlationMatch = message.match(/\b(?:correlation_id|correlationId|requestId)\s*[=:]\s*["']?([A-Za-z0-9._:-]{8,128})["']?/i)
      ?? message.match(/["']correlationId["']\s*:\s*["']([A-Za-z0-9._:-]{8,128})["']/);
    const match = message.match(/\b(error|fatal|critical|warn(?:ing)?|debug|info)\b/i);
    const level = fromStderr ? "error" : match?.[1].toLowerCase().startsWith("warn") ? "warning" : match?.[1].toLowerCase() ?? "info";
    writeEvent(response, "log", {
      id: `${Date.now()}-${sequence}`,
      timestamp: timestampMatch ? new Date(timestampMatch[1]).toISOString() : new Date().toISOString(),
      service,
      level,
      correlationId: correlationMatch?.[1] ?? null,
      message,
    });
  };

  const consume = (chunk, fromStderr = false) => {
    const buffer = fromStderr ? stderrBuffer : stdoutBuffer;
    const lines = `${buffer}${chunk}`.split(/\r?\n/);
    if (fromStderr) stderrBuffer = lines.pop() ?? "";
    else stdoutBuffer = lines.pop() ?? "";
    for (const line of lines) emitLog(line, fromStderr);
  };

  child.stdout.setEncoding("utf8").on("data", (chunk) => consume(chunk));
  child.stderr.setEncoding("utf8").on("data", (chunk) => consume(chunk, true));
  child.once("error", (error) => {
    writeEvent(response, "stream-error", { message: `Could not start Docker Compose: ${error.message}` });
    close();
  });
  child.once("close", (code) => {
    if (stdoutBuffer) emitLog(stdoutBuffer);
    if (stderrBuffer) emitLog(stderrBuffer, true);
    if (!closed) writeEvent(response, "status", { running: false, exitCode: code });
    close();
  });
  response.once("close", close);
  writeEvent(response, "status", { running: true, service: selectedService });
}

const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

const server = createServer(async (request, response) => {
  if (!isLoopback(request.socket.remoteAddress)) {
    json(response, 404, { error: "Not found." });
    return;
  }

  const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
  if (request.method === "GET" && url.pathname === "/api/services") {
    if (!existsSync(composePath)) {
      json(response, 503, { error: `Could not find Compose file: ${composePath}` });
      return;
    }
    await listServices(response);
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/uat/latest") {
    await latestUatReport(response);
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/logs") {
    if (!existsSync(composePath)) {
      json(response, 503, { error: `Could not find Compose file: ${composePath}` });
      return;
    }
    await streamLogs(request, response, url.searchParams.get("service") ?? "all");
    return;
  }

  const requestedPath = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = path.resolve(publicDir, `.${requestedPath}`);
  if (!filePath.startsWith(`${publicDir}${path.sep}`) || !existsSync(filePath)) {
    response.writeHead(404).end("Not found");
    return;
  }
  response.writeHead(200, { "Content-Type": contentTypes[path.extname(filePath)] ?? "application/octet-stream" });
  createReadStream(filePath).pipe(response);
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Forkling Dev Panel: http://127.0.0.1:${port}`);
  console.log(`Compose file: ${composePath}`);
});
