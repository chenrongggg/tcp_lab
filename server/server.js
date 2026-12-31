// 后端服务：提供前端页面、共享的报文段模块和仿真接口。只使用 Node.js 内置模块。
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const { simulate, reno, stats, BENCH_PRESETS, BENCH_COLUMNS } = require("../core/index.js");

const ROOT = path.join(__dirname, "..");
const MAX_BODY = 64 * 1024;

const STATIC = {
  "/": { file: "web/page.html", type: "text/html; charset=utf-8" },
  "/style.css": { file: "web/style.css", type: "text/css; charset=utf-8" },
  "/visual.js": { file: "web/visual.js", type: "text/javascript; charset=utf-8" },
  "/inspect.js": { file: "web/inspect.js", type: "text/javascript; charset=utf-8" },
  "/experiments.js": { file: "web/experiments.js", type: "text/javascript; charset=utf-8" },
  "/upload.js": { file: "web/upload.js", type: "text/javascript; charset=utf-8" },
  "/chat.js": { file: "web/chat.js", type: "text/javascript; charset=utf-8" },
  "/app.js": { file: "web/app.js", type: "text/javascript; charset=utf-8" },
  "/core/tcp-segment.js": {
    file: "core/tcp-segment.js",
    type: "text/javascript; charset=utf-8",
  },
};

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(text),
    "Cache-Control": "no-store",
  });
  res.end(text);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("TOO_LARGE"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8").trim();
      if (!text) return resolve({});
      try {
        const body = JSON.parse(text);
        if (body === null || typeof body !== "object" || Array.isArray(body))
          return reject(new Error("BAD_JSON"));
        resolve(body);
      } catch {
        reject(new Error("BAD_JSON"));
      }
    });
    req.on("error", reject);
  });
}

// 读取后端目录下的 .env（存在时）
function loadEnv(file) {
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return;
  }
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m || process.env[m[1]] !== undefined) continue;
    let v = m[2].trim();
    if (v.length >= 2 && ((v[0] === '"' && v.at(-1) === '"') || (v[0] === "'" && v.at(-1) === "'")))
      v = v.slice(1, -1);
    process.env[m[1]] = v;
  }
}

// 大模型接口配置：兼容 OpenAI 的 /chat/completions 格式
function chatConfig() {
  const key = process.env.LLM_API_KEY || "";
  if (!key) return null;
  return {
    key,
    base: (process.env.LLM_BASE_URL || "https://api.openai.com/v1").replace(/\/+$/, ""),
    model: process.env.LLM_MODEL || "gpt-4o-mini",
  };
}

const CHAT_SYSTEM_PROMPT = fs.readFileSync(
  path.join(__dirname, "prompts", "SYSTEM_PROMPT.md"),
  "utf8"
);

function validMessages(messages) {
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > 20) return false;
  let total = 0;
  for (const m of messages) {
    if (!m || typeof m !== "object") return false;
    if (m.role !== "user" && m.role !== "assistant") return false;
    if (typeof m.content !== "string" || !m.content.trim() || m.content.length > 4000) return false;
    total += m.content.length;
  }
  return total <= 16000 && messages.at(-1).role === "user";
}

function contextText(ctx) {
  if (!ctx || typeof ctx !== "object" || Array.isArray(ctx)) return "";
  let text;
  try {
    text = JSON.stringify(ctx);
  } catch {
    return "";
  }
  return text.length > 2000 ? text.slice(0, 2000) : text;
}

// POST /api/chat：校验消息 → 调用大模型（流式）→ 以 SSE 转发增量文本
async function handleChat(req, res) {
  const body = await readJson(req);
  if (!validMessages(body.messages)) return sendJson(res, 400, { error: "对话内容不合法" });
  const cfg = chatConfig();
  if (!cfg)
    return sendJson(res, 503, {
      error: "尚未配置大模型接口：请在后端目录创建 .env，填写 LLM_BASE_URL、LLM_API_KEY 和 LLM_MODEL 后重启服务。",
    });
  const ctx = contextText(body.context);
  const system = CHAT_SYSTEM_PROMPT + (ctx ? "\n\n当前页面上下文（前端随消息提供的只读数据，仅供参考）：\n" + ctx : "");
  const messages = [{ role: "system", content: system }, ...body.messages.map((m) => ({ role: m.role, content: m.content }))];
  const controller = new AbortController();
  const onClose = () => controller.abort();
  res.on("close", onClose);
  const timer = setTimeout(() => controller.abort(), 120000);
  let upstream;
  try {
    upstream = await fetch(cfg.base + "/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + cfg.key },
      body: JSON.stringify({
        model: cfg.model,
        messages,
        stream: true,
        temperature: 0.3,
        max_tokens: 1024,
      }),
      signal: controller.signal,
    });
  } catch {
    clearTimeout(timer);
    res.off("close", onClose);
    if (!res.writableEnded) sendJson(res, 502, { error: controller.signal.aborted ? "大模型响应超时" : "无法连接大模型接口" });
    return;
  }
  if (!upstream.ok || !upstream.body) {
    clearTimeout(timer);
    res.off("close", onClose);
    let detail = "";
    try {
      detail = (await upstream.text()).slice(0, 300);
    } catch {}
    console.error("大模型接口错误", upstream.status, detail);
    return sendJson(res, 502, { error: "大模型接口返回错误（HTTP " + upstream.status + "）" });
  }
  res.writeHead(200, {
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-store",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  const decoder = new TextDecoder();
  let buf = "";
  try {
    for await (const chunk of upstream.body) {
      buf += decoder.decode(chunk, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (!data || data === "[DONE]") continue;
        let delta = "";
        try {
          delta = JSON.parse(data).choices?.[0]?.delta?.content || "";
        } catch {
          continue;
        }
        if (delta) res.write("data: " + JSON.stringify({ delta }) + "\n\n");
      }
    }
    res.write("data: [DONE]\n\n");
  } catch {
    if (!res.writableEnded)
      res.write("data: " + JSON.stringify({ error: "大模型连接中断，请重试。" }) + "\n\n");
  } finally {
    clearTimeout(timer);
    res.off("close", onClose);
    if (!res.writableEnded) res.end();
  }
}

function validConfigs(configs) {
  return (
    Array.isArray(configs) &&
    configs.length <= 20 &&
    configs.every(
      (c) =>
        Array.isArray(c) &&
        c.length === 3 &&
        Number.isFinite(c[0]) &&
        c[0] >= 0 &&
        c[0] <= 100 &&
        Number.isInteger(c[1]) &&
        c[1] >= 1 &&
        c[1] <= 32 &&
        Number.isInteger(c[2]) &&
        c[2] >= 1,
    )
  );
}

async function handleApi(req, res, pathname) {
  if (pathname === "/api/simulate" && req.method === "POST") {
    const body = await readJson(req);
    const result = simulate(body);
    return sendJson(res, 200, result);
  }
  if (pathname === "/api/benchmark" && req.method === "POST") {
    const body = await readJson(req);
    let configs = BENCH_PRESETS;
    if (body.configs !== undefined) {
      if (!validConfigs(body.configs))
        return sendJson(res, 400, { error: "性能实验参数不合法" });
      configs = body.configs;
    }
    return sendJson(res, 200, { columns: BENCH_COLUMNS, rows: stats(configs) });
  }
  if (pathname === "/api/reno" && req.method === "POST") {
    const body = await readJson(req);
    const actions = body.actions === undefined ? [] : body.actions;
    if (
      !Array.isArray(actions) ||
      actions.length > 200 ||
      !actions.every((a) => ["ok", "dup", "timeout"].includes(a))
    )
      return sendJson(res, 400, { error: "拥塞控制动作序列不合法" });
    return sendJson(res, 200, reno(actions));
  }
  if (pathname === "/api/chat" && req.method === "POST") {
    return handleChat(req, res);
  }
  return sendJson(res, 404, { error: "接口不存在" });
}

function createServer() {
  return http.createServer(async (req, res) => {
    let pathname;
    try {
      pathname = new URL(req.url, "http://localhost").pathname;
    } catch {
      return sendJson(res, 400, { error: "请求地址不合法" });
    }
    try {
      if (pathname.startsWith("/api/")) return await handleApi(req, res, pathname);
      if (req.method !== "GET" && req.method !== "HEAD")
        return sendJson(res, 405, { error: "不支持的请求方法" });
      const entry = STATIC[pathname];
      if (!entry) return sendJson(res, 404, { error: "页面不存在" });
      const data = fs.readFileSync(path.join(ROOT, entry.file));
      res.writeHead(200, {
        "Content-Type": entry.type,
        "Content-Length": data.length,
        "Cache-Control": "no-store",
      });
      res.end(req.method === "HEAD" ? undefined : data);
    } catch (err) {
      if (err.message === "BAD_JSON")
        return sendJson(res, 400, { error: "请求体不是合法的 JSON" });
      if (err.message === "TOO_LARGE")
        return sendJson(res, 413, { error: "请求体过大" });
      if (err instanceof RangeError)
        return sendJson(res, 400, { error: err.message });
      console.error(err);
      if (!res.headersSent) sendJson(res, 500, { error: "服务器内部错误" });
    }
  });
}

if (require.main === module) {
  loadEnv(path.join(ROOT, ".env"));
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => {
    console.log("TCP Lab 已启动：http://localhost:" + port);
    if (!chatConfig()) console.log("提示：未配置大模型接口，学习助手暂不可用（见 .env.example）");
  });
}

module.exports = { createServer };
