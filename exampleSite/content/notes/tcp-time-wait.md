---
title: "看到 TIME_WAIT 之前，先问谁主动关闭连接"
date: 2025-06-05T19:35:00+08:00
subtitle: "CLOSING IS A PROTOCOL"
summary: "TIME_WAIT 通常属于主动关闭的一侧，数量多不自动等于泄漏。应结合连接创建速率、端口范围和目的地址观察。"
tags: ["Linux", "网络", "性能"]
categories: ["系统工程"]
clearance: "LEVEL 1"
toc: true
---

## 状态本身不是故障

典型四次挥手中，主动关闭的一端最终进入 TIME_WAIT，用于处理延迟报文与最后确认的重传。双方同时关闭等情况会让路径更复杂，因此不能仅凭客户端、服务端的角色猜测谁持有它。

```bash
ss -tan state time-wait
ss -s
cat /proc/sys/net/ipv4/ip_local_port_range
```

### 端口耗尽要看四元组

本地临时端口范围只是约束的一部分。连接由源地址、源端口、目的地址、目的端口标识；大量短连接访问同一个目的地址，与分散访问许多目标的情况并不等价。

## 更值得先做的事

1. 确认客户端是否正确复用连接池。
2. 确认响应体是否按客户端库要求读取并关闭。
3. 检查负载均衡器和服务端的 keep-alive 策略。
4. 最后才讨论内核参数，并记录版本与影响范围。

不要把缩短 `tcp_fin_timeout` 当作通用的 TIME_WAIT 修复：该参数主要涉及孤立 FIN_WAIT_2 套接字，不是一个通用 TIME_WAIT 时长开关。

配套排查路径见[沿着 Linux 收包路径定位延迟]({{< ref "/posts/linux-packet-path" >}})。
