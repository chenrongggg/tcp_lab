const test = require("node:test"),
  assert = require("node:assert/strict"),
  { createServer } = require("../server/server.js"),
  { simulate, reno, stats, BENCH_COLUMNS } = require("../core/index.js");

let server, base;
test.before(async () => {
  server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = "http://127.0.0.1:" + server.address().port;
});
test.after(() => new Promise((resolve) => server.close(resolve)));

const post = (path, body) =>
  fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

test("静态资源：页面、样式、脚本与共享报文段模块", async () => {
  const page = await fetch(base + "/");
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /\/app\.js/);
  for (const p of [
    "/style.css",
    "/visual.js",
    "/inspect.js",
    "/experiments.js",
    "/app.js",
    "/core/tcp-segment.js",
  ]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
  }
  assert.equal((await fetch(base + "/nope")).status, 404);
  assert.equal((await fetch(base + "/../core/simulation.js")).status, 404);
});

test("POST /api/simulate 与核心结果一致", async () => {
  const body = { mode: "fast", drop: 2, mss: 128, w: 6, rtt: 40, rto: 240 };
  const res = await post("/api/simulate", body);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(data, simulate(body));
  assert.equal(data.events.at(-1).left, "CLOSED");
});

test("POST /api/simulate 非法参数与非法 JSON 返回 400", async () => {
  let res = await post("/api/simulate", { w: 0 });
  assert.equal(res.status, 400);
  assert.ok((await res.json()).error);
  res = await post("/api/simulate", "{bad json");
  assert.equal(res.status, 400);
  res = await post("/api/simulate", { rtt: 100, rto: 100 });
  assert.equal(res.status, 400);
});

test("POST /api/benchmark 预设与自定义组", async () => {
  const res = await post("/api/benchmark", {});
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.deepEqual(data.columns, BENCH_COLUMNS);
  assert.deepEqual(data.rows, stats());
  assert.equal(data.rows.length, 5);
  assert.equal(data.rows[0][7], "819.20");
  const custom = await post("/api/benchmark", { configs: [[0, 4, 20]] });
  assert.equal((await custom.json()).rows.length, 1);
  assert.equal((await post("/api/benchmark", { configs: [[200, 4, 20]] })).status, 400);
});

test("POST /api/reno", async () => {
  const res = await post("/api/reno", { actions: ["ok", "ok", "ok", "dup", "timeout"] });
  assert.equal(res.status, 200);
  assert.deepEqual(
    (await res.json()).map((x) => x.cwnd),
    reno(["ok", "ok", "ok", "dup", "timeout"]).map((x) => x.cwnd),
  );
  assert.equal((await post("/api/reno", { actions: ["bad"] })).status, 400);
});

test("应用实例：HTTP 请求头、中文作业与固定分段", async () => {
  assert.equal((await fetch(base + "/upload.js")).status, 200);
  const res = await post("/api/simulate", {example:"report", mode:"normal"});
  const {request, events} = await res.json();
  assert.match(request, /^POST \/assignment\/report.txt HTTP\/1.1/);
  assert.match(request, /计算机网络实验报告/);
  assert.equal(Buffer.from(events.find(e=>e.payload).payload).length, 128);
  assert.equal((await post("/api/simulate", {example:"report", mss:64})).status, 400);
});

test("POST /api/chat：参数校验与未配置提示", async () => {
  const saved = [process.env.LLM_API_KEY, process.env.LLM_BASE_URL, process.env.LLM_MODEL];
  delete process.env.LLM_API_KEY;
  try {
    let res = await post("/api/chat", { messages: [] });
    assert.equal(res.status, 400);
    res = await post("/api/chat", { messages: [{ role: "system", content: "x" }] });
    assert.equal(res.status, 400);
    res = await post("/api/chat", { messages: [{ role: "assistant", content: "x" }] });
    assert.equal(res.status, 400);
    res = await post("/api/chat", { messages: [{ role: "user", content: "什么是 TCP？" }] });
    assert.equal(res.status, 503);
    assert.match((await res.json()).error, /未配置|尚未配置/);
  } finally {
    [saved[0], saved[1], saved[2]].forEach((v, i) => {
      const k = ["LLM_API_KEY", "LLM_BASE_URL", "LLM_MODEL"][i];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });
  }
});

test("POST /api/chat：调用大模型并流式转发增量", async () => {
  const http = require("node:http");
  let seenBody = null,
    seenAuth = null;
  const mock = http.createServer((req, res) => {
    seenAuth = req.headers.authorization;
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      seenBody = JSON.parse(raw);
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      const send = (delta) =>
        res.write("data: " + JSON.stringify({ choices: [{ delta: { content: delta } }] }) + "\n\n");
      send("累计确认");
      send("是指……");
      res.write("data: [DONE]\n\n");
      res.end();
    });
  });
  await new Promise((r) => mock.listen(0, "127.0.0.1", r));
  const saved = [process.env.LLM_API_KEY, process.env.LLM_BASE_URL, process.env.LLM_MODEL];
  process.env.LLM_API_KEY = "test-key";
  process.env.LLM_BASE_URL = "http://127.0.0.1:" + mock.address().port + "/v1/";
  process.env.LLM_MODEL = "test-model";
  try {
    const res = await post("/api/chat", {
      messages: [{ role: "user", content: "累计确认是什么？" }],
      context: { 模块: "滑动窗口", 当前步骤: { 事件: "DATA" } },
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /text\/event-stream/);
    const text = await res.text();
    const deltas = text
      .split("\n")
      .filter((l) => l.startsWith("data: {"))
      .map((l) => JSON.parse(l.slice(6)).delta);
    assert.deepEqual(deltas, ["累计确认", "是指……"]);
    assert.match(text, /data: \[DONE\]/);
    // 请求上游的格式：模型名、密钥、system 提示词含上下文、消息角色
    assert.equal(seenAuth, "Bearer test-key");
    assert.equal(seenBody.model, "test-model");
    assert.equal(seenBody.stream, true);
    assert.equal(seenBody.messages[0].role, "system");
    assert.match(seenBody.messages[0].content, /滑动窗口/);
    assert.deepEqual(seenBody.messages[1], { role: "user", content: "累计确认是什么？" });
  } finally {
    [saved[0], saved[1], saved[2]].forEach((v, i) => {
      const k = ["LLM_API_KEY", "LLM_BASE_URL", "LLM_MODEL"][i];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    });
    await new Promise((r) => mock.close(r));
  }
});

test("POST /api/chat：上游返回错误时给出 502", async () => {
  const http = require("node:http");
  const mock = http.createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end('{"error":"invalid key"}');
    });
  });
  await new Promise((r) => mock.listen(0, "127.0.0.1", r));
  const saved = [process.env.LLM_API_KEY, process.env.LLM_BASE_URL];
  process.env.LLM_API_KEY = "bad";
  process.env.LLM_BASE_URL = "http://127.0.0.1:" + mock.address().port + "/v1";
  try {
    const res = await post("/api/chat", { messages: [{ role: "user", content: "你好" }] });
    assert.equal(res.status, 502);
    assert.match((await res.json()).error, /HTTP 401/);
  } finally {
    if (saved[0] === undefined) delete process.env.LLM_API_KEY;
    else process.env.LLM_API_KEY = saved[0];
    if (saved[1] === undefined) delete process.env.LLM_BASE_URL;
    else process.env.LLM_BASE_URL = saved[1];
    await new Promise((r) => mock.close(r));
  }
});
