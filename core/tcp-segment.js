// 报文段：字段、编码（含 12 字节 IPv4 伪首部前缀）与 16 位反码求和校验。
// Node 后端与浏览器前端共用这一份实现：Node 下通过 module.exports 导出，浏览器下为全局定义。
const TCP_HOSTS = [
  { ip: [192, 168, 1, 10], port: 49152 },
  { ip: [192, 168, 2, 20], port: 8080 },
];
const TCP_FLAGS = { FIN: 0x01, SYN: 0x02, ACK: 0x10 };

// 把字节序列按 16 位字做反码求和，返回每一步明细、回卷后的和与取反后的校验和。
function sum16(bytes) {
  let sum = 0;
  const steps = [];
  for (let i = 0; i < bytes.length; i += 2) {
    const word = bytes[i] * 256 + (bytes[i + 1] ?? 0),
      before = sum,
      raw = sum + word;
    sum = (raw & 65535) + (raw >>> 16);
    steps.push({ word, before, raw, sum });
  }
  return { steps, sum, check: 65535 - sum };
}

class TcpSegment {
  constructor({
    srcIp = [0, 0, 0, 0],
    dstIp = [0, 0, 0, 0],
    srcPort = 0,
    dstPort = 0,
    seq = 0,
    ack = null,
    flags = 0,
    window = 8192,
    payload = [],
  } = {}) {
    this.srcIp = srcIp;
    this.dstIp = dstIp;
    this.srcPort = srcPort;
    this.dstPort = dstPort;
    this.seq = seq;
    this.ack = ack;
    this.flags = flags;
    this.window = window;
    this.payload = payload;
    this.checksum = 0;
  }

  get headerLength() {
    return 20;
  }

  // 字节布局：伪首部 12 B + TCP 首部 20 B + 载荷；校验字段置零求和后填入。
  encode() {
    const bytes = new Uint8Array(32 + this.payload.length);
    const view = new DataView(bytes.buffer);
    bytes.set([...this.srcIp, ...this.dstIp, 0, 6]);
    view.setUint16(10, this.headerLength + this.payload.length);
    view.setUint16(12, this.srcPort);
    view.setUint16(14, this.dstPort);
    view.setUint32(16, this.seq);
    view.setUint32(20, this.ack ?? 0);
    bytes[24] = 0x50; // 数据偏移 5（高 4 位），保留位 0
    bytes[25] = this.flags;
    view.setUint16(26, this.window ?? 8192);
    bytes.set(this.payload, 32);
    const details = sum16(bytes);
    view.setUint16(28, details.check);
    this.checksum = details.check;
    return { bytes, details };
  }

  // 接收端复算：连同校验和字段一起求和，结果为 0xFFFF 表示通过。
  verify(bytes) {
    return sum16(bytes);
  }
}

// 由事件快照构造报文段并给出展示所需的数据（与前端 inspect.js 的接口保持一致）。
function segment(r, flip = false) {
  if (!r.dir) return null;
  const [src, dst] = r.dir === 1 ? TCP_HOSTS : [...TCP_HOSTS].reverse();
  const payload = r.payload != null
    ? Uint8Array.from(r.payload)
    : Uint8Array.from({ length: r.len }, (_, n) => 65 + ((r.seq - 101 + n) % 26));
  const seg = new TcpSegment({
    srcIp: src.ip,
    dstIp: dst.ip,
    srcPort: src.port,
    dstPort: dst.port,
    seq: r.seq,
    ack: r.ack ?? 0,
    flags: r.bits,
    window: r.win ?? 8192,
    payload,
  });
  const { bytes, details: send } = seg.encode();
  const wire = bytes.slice();
  if (flip) wire[r.len ? 32 : 27] ^= 1;
  return { src, dst, bytes, wire, send, receive: sum16(wire) };
}

if (typeof module !== "undefined") {
  module.exports = { TcpSegment, sum16, segment, TCP_HOSTS, TCP_FLAGS };
}
