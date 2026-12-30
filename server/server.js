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
  const port = Number(process.env.PORT) || 3000;
  createServer().listen(port, () => {
    console.log("TCP Lab 已启动：http://localhost:" + port);
  });
}

module.exports = { createServer };
