---
title: "Rootless Docker 的权限边界与排障顺序"
date: 2026-01-19T17:15:00+08:00
subtitle: "ROOTLESS IS A BOUNDARY"
summary: "Rootless 模式把守护进程和容器放到普通用户权限下，但网络、挂载与资源控制有各自前提。先确认 UID 映射和上下文，再讨论为什么某个容器行为不同。"
tags: ["Linux", "容器", "安全"]
categories: ["系统工程"]
clearance: "LEVEL 3"
toc: true
---

## 它改变了什么

Rootless 模式依赖用户命名空间，让容器里的 root 映射到宿主机普通用户及其从属 ID 范围。它降低了守护进程以宿主机 root 身份运行带来的风险，但不是完整的恶意代码沙箱。

### 先确认连的是哪个守护进程

```bash
docker context show
docker context ls
docker info --format '{{json .SecurityOptions}}'
id
cat /proc/self/uid_map
```

最后一条读取当前 shell 的映射，不等同于容器内的映射；需要时在容器里运行同样的读取命令。检查 `/etc/subuid`、`/etc/subgid` 中是否为当前用户分配了足够范围，以及系统是否允许无特权用户命名空间。

{{< notice type="warn" >}}
不要为了绕过挂载权限问题，直接把整个宿主目录改成所有人可写。先确认容器 UID、映射范围和目录用途，再决定使用专用卷、调整属主还是改为只读挂载。
{{< /notice >}}

## 常见差异来自不同机制

| 现象 | 首先检查 | 不应直接采取的动作 |
| --- | --- | --- |
| 低端口绑定失败 | 非特权端口起点与转发方案 | 给整个守护进程恢复 root |
| 卷内文件无法写入 | 容器 UID 与宿主映射 | 递归 `chmod 777` |
| 资源限制未生效 | cgroup v2 与用户会话委派 | 只修改 compose 的数字 |
| 容器网络性能变化 | 用户态网络后端与版本 | 认定应用发生性能回退 |

### 服务不应依赖一次登录

需要重启后持续运行的用户服务，应明确配置 systemd 用户服务及 linger 策略。具体命令随发行版与安装方式不同，不能把一台开发机的会话配置当成统一部署脚本。

## 将权限缩小到应用真正需要的范围

```yaml
services:
  docs:
    image: nginxinc/nginx-unprivileged:stable-alpine
    ports:
      - "8080:8080"
    read_only: true
    tmpfs:
      - /tmp
    volumes:
      - ./public:/usr/share/nginx/html:ro
    cap_drop:
      - ALL
    security_opt:
      - no-new-privileges:true
```

示例使用高端口与只读内容，生产部署还应固定镜像摘要，并验证目标镜像版本对只读根文件系统的支持。限制能力、最小挂载和镜像更新仍然重要；rootless 不是省略这些工作的理由。

网络定位可继续参考[Linux 收包路径]({{< ref "/posts/linux-packet-path" >}})。
