// 协议核心统一导出
const { TcpSegment, sum16, segment, TCP_HOSTS, TCP_FLAGS } = require("./tcp-segment.js");
const { TcpEndpoint } = require("./tcp-endpoint.js");
const { TcpChannel } = require("./tcp-channel.js");
const { Simulation, simulate } = require("./simulation.js");
const { reno } = require("./reno.js");
const { stats, BENCH_PRESETS, BENCH_COLUMNS } = require("./benchmark.js");

module.exports = {
  TcpSegment,
  sum16,
  segment,
  TCP_HOSTS,
  TCP_FLAGS,
  TcpEndpoint,
  TcpChannel,
  Simulation,
  simulate,
  reno,
  stats,
  BENCH_PRESETS,
  BENCH_COLUMNS,
};
