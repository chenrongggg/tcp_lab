const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const {
  simulate,
  reno,
  segment,
  sum16,
  TcpSegment,
  TcpEndpoint,
  TcpChannel,
  TCP_FLAGS,
} = require("../core/index.js");
const { cases } = require("./cases.cjs");

// ---------- 标准轨迹回归：与行为基准逐字段一致 ----------
test("标准轨迹回归：176 组输入与行为基准完全一致", () => {
  const golden = JSON.parse(
    fs.readFileSync(path.join(__dirname, "golden.json"), "utf8"),
  );
  assert.equal(golden.length, cases().length);
  for (const g of golden)
    assert.equal(
      JSON.stringify(simulate(g.options)),
      JSON.stringify(g.result),
      JSON.stringify(g.options),
    );
});

// ---------- 确认方式（方案 B）：一批数据合并为一个累计确认，乱序段立即重复确认 ----------
test("累计确认：顺序数据每批一个 ACK，乱序段立即重复确认", () => {
  const n = simulate({ mode: "normal", w: 6, mss: 128 });
  const data = n.events.filter((e) => e.stage === 1 && e.flag === "DATA");
  const ack = n.events.filter(
    (e) => e.stage === 1 && e.flag === "ACK" && e.dir === -1,
  );
  assert.equal(data.length, 12);
  assert.equal(ack.length, 2); // 12 段分两批，每批只回一个累计确认
  assert.deepEqual(
    ack.map((e) => e.ack),
    [869, 1637],
  );

  const f = simulate({ mode: "fast", drop: 2, w: 6, mss: 128 });
  const dup = f.events.filter((e) => e.flag === "DUP ACK");
  assert.equal(f.fast, 1);
  assert.equal(dup.at(-1).dup, 4); // 乱序段立即确认，批次结束再补一个挂起的累计确认
  const i = f.events.findIndex((e) => e.flag === "快速重传");
  assert.equal(f.events[i].seq, 229);
  assert.equal(f.events[i + 1].flag, "ACK");
  assert.equal(f.events[i + 1].ack, 869); // 缺口补齐后一个 ACK 确认全部 6 段

  const t = simulate({ mode: "timeout", w: 6, mss: 128 });
  const tAck = t.events.filter(
    (e) => e.stage === 1 && e.dir === -1 && e.time === 100,
  );
  assert.equal(tAck.length, 1);
  assert.equal(tAck[0].ack, 741); // 前 5 段合并为一个确认，第 6 段等待超时重传
});

// ---------- 原 11 项测试迁移 ----------
for (const mode of ["normal", "syn", "fast", "timeout", "fin", "bench"])
  test("各场景收尾状态与约束：" + mode, () => {
    for (const w of [1, 4, 6, 8]) {
      const run = simulate({ mode, w, rate: 0.2, mss: 63 });
      const e = run.events;
      assert.equal(e.at(-1).left, "CLOSED");
      assert.equal(e.at(-1).right, "CLOSED");
      assert.equal(e.at(-1).base, 12);
      assert.equal(run.retries, e.filter((x) => x.lost && x.len).length);
      for (const x of e) {
        assert.ok(x.next - x.base <= w && x.base <= x.rcv);
        if (x.dir) {
          assert.equal(segment(x).receive.sum, 65535);
          assert.notEqual(segment(x, true).receive.sum, 65535);
        }
      }
    }
  });

test("缺口补齐后确认跳跃", () => {
  const f = simulate(),
    i = f.events.findIndex((x) => x.flag === "快速重传");
  assert.ok(i > 0);
  assert.equal(f.events[i].seq, 229);
  assert.equal(f.events[i + 1].ack, 869);
  assert.equal(simulate({ w: 4 }).fast, 0);
  assert.equal(simulate({ mode: "timeout" }).duration - f.duration, 200);
});

test("可复现与拥塞回退", () => {
  const opts = { mode: "bench", rate: 0.1, n: 100 };
  assert.deepEqual(simulate(opts), simulate(opts));
  assert.deepEqual(
    reno(["ok", "ok", "ok", "dup", "timeout"]).map((x) => x.cwnd),
    [1, 2, 4, 8, 7, 4, 1],
  );
});

test("穷举 4 档窗口 × 12 个缺口 × 5 档段长", () => {
  for (const w of [2, 4, 6, 8])
    for (let drop = 1; drop <= 12; drop++)
      for (const mss of [1, 64, 128, 512, 1460]) {
        const x = simulate({ w, drop, mss }),
          limit = Math.min(Math.ceil(drop / w) * w, 12);
        assert.equal(x.fast, Number(limit - drop >= 3));
        assert.equal(x.retries, 1);
        assert.equal(
          x.duration,
          Math.ceil(12 / w) * 40 + (x.fast ? 40 : 240),
        );
        const original = x.events.find((e) => e.lost),
          retry = x.events.find((e) => e.retry);
        assert.deepEqual(
          segment(original).bytes,
          segment(retry).bytes,
        );
        assert.equal(x.events.at(-6).ack, 101 + 12 * mss);
      }
});

test("丢失最后确认，重发 FIN 并等待 2 MSL", () => {
  const t = simulate({ mode: "fin" }).events;
  assert.equal(t.at(-4).lost, true);
  assert.equal(t.at(-3).flag, "FIN + ACK");
  assert.equal(t.at(-3).seq, t.at(-5).seq);
  assert.equal(t.at(-1).time - t.at(-2).time, 120000);
});

test("100 段基准组和极限丢包", () => {
  const good = simulate({ mode: "bench", n: 100, w: 4, mss: 512, rtt: 20 });
  assert.equal(good.duration, 500);
  assert.equal(good.goodput, 819.2);
  const bad = simulate({ mode: "bench", n: 100, rate: 1 });
  assert.equal(bad.retries, 100);
  assert.equal(bad.efficiency, 50);
});

// ---------- 单元测试：报文段 ----------
test("报文段编码：首部布局、控制位与伪首部长度", () => {
  const payload = Array.from({ length: 7 }, (_, i) => 65 + i);
  const seg = new TcpSegment({
    srcIp: [192, 168, 1, 10],
    dstIp: [192, 168, 2, 20],
    srcPort: 49152,
    dstPort: 8080,
    seq: 100,
    ack: 501,
    flags: TCP_FLAGS.SYN | TCP_FLAGS.ACK,
    window: 768,
    payload,
  });
  const { bytes, details } = seg.encode();
  const v = new DataView(bytes.buffer);
  assert.equal(bytes.length, 12 + 20 + 7);
  assert.equal(v.getUint16(10), 27); // TCP 长度含奇数载荷，不补零
  assert.deepEqual([...bytes.slice(0, 4)], [192, 168, 1, 10]);
  assert.equal(bytes[8], 0);
  assert.equal(bytes[9], 6);
  assert.equal(v.getUint16(12), 49152);
  assert.equal(v.getUint16(14), 8080);
  assert.equal(v.getUint32(16), 100);
  assert.equal(v.getUint32(20), 501);
  assert.equal(bytes[24], 0x50);
  assert.equal(bytes[25], 0x12);
  assert.equal(v.getUint16(26), 768);
  assert.equal(v.getUint16(28), details.check);
  assert.equal(seg.checksum, details.check);
  assert.equal(seg.verify(bytes).sum, 65535); // 接收端复算通过
  assert.equal(sum16(bytes).check, 0);
});

test("校验和：奇数长度补零、进位回卷与翻转一位", () => {
  const bytes = new Uint8Array([0xff, 0xff, 0x00, 0x01, 0x7f]); // 奇数长度
  const r = sum16(bytes);
  // FFFF + 0001 = 1 0000 → 回卷 0001；+ 7F00 = 7F01
  assert.equal(r.sum, 0x7f01);
  assert.equal(r.check, 0xffff - 0x7f01);
  assert.equal(r.steps.length, 3);
  const wrap = sum16(new Uint8Array([0xff, 0xff, 0x00, 0x02]));
  assert.equal(wrap.steps[1].raw, 0x10001); // FFFF + 0002 = 1 0001
  assert.equal(wrap.sum, 0x0002); // 进位加回低位
  assert.equal(wrap.check, 0xfffd);

  const ev = {
    dir: 1,
    seq: 101,
    ack: 501,
    bits: 0x10,
    win: 768,
    len: 4,
  };
  assert.equal(segment(ev).receive.sum, 65535);
  assert.notEqual(segment(ev, true).receive.sum, 65535);
});

// ---------- 单元测试：端点与信道 ----------
test("端点：乱序缓存、累计确认点与重复确认计数", () => {
  const ep = new TcpEndpoint({ role: "server", iss: 500, mss: 128, rto: 240, w: 6, n: 12 });
  assert.equal(ep.state, "LISTEN");
  assert.equal(ep.receiveData(0).disorder, false);
  assert.equal(ep.rcvNxt, 1);
  assert.equal(ep.receiveData(2).disorder, true); // 缺口 1
  assert.equal(ep.receiveData(3).disorder, true);
  assert.equal(ep.rcvNxt, 1);
  assert.equal(ep.receiveData(1).disorder, false); // 补齐后连续前移
  assert.equal(ep.rcvNxt, 4);
  assert.equal(ep.seqOf(4), 500 + 1 + 4 * 128);

  const cl = new TcpEndpoint({ role: "client", iss: 100, mss: 128, rto: 240, w: 4, n: 12 });
  cl.openBatch();
  assert.equal(cl.batchLimit, 4);
  cl.sndNxt = 4;
  assert.deepEqual(cl.receiveAck(1), { dup: false });
  assert.equal(cl.dupCount, 0);
  assert.equal(cl.receiveAck(1).dup, true);
  assert.equal(cl.dupCount, 1);
  assert.equal(cl.receiveAck(1).dup, true);
  assert.equal(cl.dupCount, 2);
  assert.equal(cl.receiveAck(4).dup, false);
  assert.equal(cl.dupCount, 0);
  assert.equal(cl.canOpenBatch(), true);
});

test("信道：六种场景的丢包规则与重传必达", () => {
  const metaData = (k, retry = false) => ({ kind: "data", k, retry, batchBase: 0, batchLimit: 6 });
  assert.equal(new TcpChannel({ mode: "normal" }).isLost({}, metaData(0)), false);
  const fast = new TcpChannel({ mode: "fast", drop: 2 });
  assert.equal(fast.isLost({}, metaData(1)), true);
  assert.equal(fast.isLost({}, metaData(0)), false);
  assert.equal(fast.isLost({}, metaData(1, true)), false); // 重传必达
  const timeout = new TcpChannel({ mode: "timeout" });
  assert.equal(timeout.isLost({}, metaData(5)), true);
  assert.equal(timeout.isLost({}, metaData(4)), false);
  assert.equal(timeout.isLost({}, metaData(5, true)), false);
  assert.equal(new TcpChannel({ mode: "syn" }).isLost({}, { kind: "syn" }), true);
  assert.equal(new TcpChannel({ mode: "fin" }).isLost({}, { kind: "final-ack" }), true);
  assert.equal(new TcpChannel({ mode: "fin" }).isLost({}, { kind: "data", k: 0 }), false);
  const a = new TcpChannel({ mode: "bench", rate: 0.3, seed: 42 });
  const b = new TcpChannel({ mode: "bench", rate: 0.3, seed: 42 });
  for (let k = 0; k < 20; k++)
    assert.equal(a.isLost({}, metaData(k)), b.isLost({}, metaData(k)));
  const always = new TcpChannel({ mode: "bench", rate: 1, seed: 42 });
  assert.equal(always.isLost({}, metaData(0)), true);
});

test("非法参数抛出 RangeError", () => {
  for (const bad of [{ w: 0 }, { mss: 0 }, { n: 0 }, { rtt: 0 }, { rto: 40, rtt: 40 }, { w: 33 }, { mss: 2000 }])
    assert.throws(() => simulate(bad), RangeError);
});

for (const example of ["report", "upload"]) {
  test(example + "：实际字节、丢失重发、校验和与重组", () => {
    for (let drop = 1; drop <= 12; drop++) {
      const { request, events } = simulate({ example, mode: "fast", drop });
      const source = Buffer.from(request);
      assert.equal(source.length, 1536);
      assert.equal(source.indexOf("\r\n\r\n"), 124);
      assert.match(request, /Content-Length: 1408\r\n/);
      const lost = events.find(e => e.lost);
      const retry = events.find(e => e.retry);
      assert.equal(lost.k, drop - 1);
      assert.deepEqual(segment(lost).bytes, segment(retry).bytes);
      const parts = [];
      for (const e of events) {
        const p = segment(e);
        if (!e.len) {
          if (p) assert.equal(p.bytes.length, 32);
          continue;
        }
        assert.equal(p.receive.sum, 65535);
        assert.notEqual(segment(e, true).receive.sum, 65535);
        const body = Buffer.from(p.bytes.slice(32));
        assert.deepEqual(body, source.subarray(e.seq - 101, e.seq - 101 + e.len));
        if (!e.lost) parts[e.k] = body;
      }
      assert.deepEqual(Buffer.concat(parts), source);
    }
  });
}

const controlLoss = [
  ["syn", 1, "SYN", "SYN-SENT", "LISTEN", "SYN"],
  ["synack", -1, "SYN + ACK", "SYN-SENT", "SYN-RECEIVED", "SYN"],
  ["handshake-ack", 1, "ACK", "ESTABLISHED", "SYN-RECEIVED", "SYN + ACK"],
  ["fin-client", 1, "FIN + ACK", "FIN-WAIT-1", "ESTABLISHED", "FIN + ACK"],
  ["fin-ack", -1, "ACK", "FIN-WAIT-1", "CLOSE-WAIT", null],
  ["fin-server", -1, "FIN + ACK", "FIN-WAIT-2", "LAST-ACK", "FIN + ACK"],
  ["fin", 1, "ACK", "TIME-WAIT", "LAST-ACK", "FIN + ACK"],
];
for (const [mode, dir, flag, left, right, firstRetry] of controlLoss) {
  test("单次控制报文丢失与恢复 " + mode, () => {
    for (const [rtt, rto] of [[40,240], [100,150], [99,100], [20,500]]) {
      const {events, retries, request} = simulate({mode, rtt, rto, example:"report"});
      const lost = events.filter(e => e.lost);
      assert.equal(lost.length, 1);
      const [e] = lost;
      // 极短 RTO 下，服务器可能在 ACK 抵达前就已经发出了 FIN。
      const sentFin = mode === "fin-ack" && rto - rtt < rtt / 2;
      assert.deepEqual([e.dir,e.flag,e.left,e.right,e.len], [dir,flag,left,sentFin ? "LAST-ACK" : right,0]);
      const after = events.slice(events.indexOf(e)+1);
      if (firstRetry) {
        const retry = after.find(x => x.retry);
        assert.equal(retry.flag, firstRetry);
        const original = events.find(x => x.dir === retry.dir && x.flag === retry.flag && !x.retry && x.stage === retry.stage);
        assert.deepEqual(segment(original).bytes, segment(retry).bytes);
        if (mode !== "fin") assert.equal(after[0].flag, "RTO");
      } else {
        assert.ok(!after.some(x => x.retry || x.flag === "RTO"));
        assert.equal(after[0].flag, "FIN + ACK");
        assert.equal(after[0].ack, e.ack);
        assert.equal(after[0].left, "TIME-WAIT");
      }
      if (mode === "handshake-ack" || mode === "synack") {
        assert.deepEqual(after.slice(0,4).map(x => x.flag), mode === "synack"
          ? ["RTO","SYN","SYN + ACK","ACK"] : ["RTO","SYN + ACK","ACK","DATA"]);
      }
      assert.equal(retries,0);
      const data = events.filter(x => x.len);
      assert.ok(data.every(x => x.left === "ESTABLISHED" && x.right === "ESTABLISHED"));
      assert.equal(Buffer.from(data.flatMap(x => x.payload)).toString(),request);
      assert.equal(events.at(-1).left,"CLOSED");
      assert.equal(events.at(-1).right,"CLOSED");
      assert.equal(events.at(-1).time - events.at(-2).time,120000);
    }
  });
}
