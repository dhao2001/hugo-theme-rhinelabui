---
title: "Rootless Docker：从 UID 映射排查权限问题"
date: 2026-01-19T17:15:00+08:00
subtitle: "ROOTLESS IS A BOUNDARY"
summary: "容器里的 root 如何映射到宿主机用户？从连接上下文、文件属主到 cgroup 和端口转发，逐步解释 rootless 模式下常见的运行差异。"
tags: ["Linux", "容器", "安全"]
categories: ["系统工程"]
clearance: "LEVEL 3"
toc: true
---

## 从容器里的 root 说起

容器里执行 `id`，可能显示 UID 为 0；同一个进程在宿主机上却属于普通用户。Rootless Docker 利用用户命名空间建立这样的映射，让 Docker 守护进程和容器都以宿主机的非 root 权限运行。容器里的 root 通常映射到启动守护进程的用户，其余 UID 则映射到分配给该用户的从属 ID 范围。

这也解释了迁移到 rootless 后常见的变化：原来可写的挂载目录变成了只读，低端口无法绑定，资源限制似乎没有生效。这些现象分别涉及文件属主、网络转发和 cgroup，排查时需要先确定自己连接的守护进程，再沿着具体机制检查。

## 确认上下文与 UID 映射

```bash
docker context show
docker context ls
docker info --format '{{json .SecurityOptions}}'
id
cat /proc/self/uid_map
```

前两条命令列出客户端当前选择的上下文与连接地址。第三条向实际连接的守护进程查询安全选项，rootless 守护进程应返回包含 `rootless` 的结果。如果上下文名称与查询结果对不上，还要检查 `DOCKER_HOST`、`DOCKER_CONTEXT` 和命令行连接参数；名称只是配置标签，服务端返回的信息才能说明正在使用哪种模式。

`id` 和 `/proc/self/uid_map` 描述的是运行命令的进程。直接在宿主机 shell 中读取，看到的是这个 shell 所在的用户命名空间；要观察容器的映射，需要在容器内读取同一个文件。映射表每行依次给出命名空间内的起始 UID、外部起始 UID 和连续映射的数量。

安装前还应检查 `/etc/subuid`、`/etc/subgid` 是否为当前用户分配了至少 65,536 个从属 ID，以及 `newuidmap`、`newgidmap` 是否可用。发行版对无特权用户命名空间的限制也会影响启动，可按 [Docker 的 rootless 安装说明](https://docs.docker.com/engine/security/rootless/)核对。

## 按机制处理差异

挂载目录的访问权限最终由映射后的宿主 UID、GID 决定。尤其当镜像切换到非零 UID 时，容器进程可能对应宿主机上的一个从属 UID，而不是登录用户。先查清这个映射，再为数据目录设置属主或使用专用卷，才能使权限调整与实际访问者一致。

| 现象 | 检查内容 | 处理方向 |
| --- | --- | --- |
| 低端口绑定失败 | 非特权端口起点、RootlessKit 转发配置 | 优先用高端口，由已有入口代理转发 |
| 挂载目录无法写入 | 容器 UID/GID、映射后的属主、目录权限 | 为应用分配专用目录或卷；静态内容只读挂载 |
| CPU、内存限制未生效 | cgroup v2、systemd、用户服务获得的控制器委派 | 核对运行环境与 `docker info`，再验证实际限制 |
| 网络吞吐或来源地址变化 | RootlessKit 网络与端口转发后端、版本 | 分别测量容器内部和发布端口的链路 |

把目录递归改成 `chmod 777` 会让其他用户也获得写入权限，同时掩盖原来的属主问题。目录用途和进程身份明确后，所需权限通常也就明确了。

### 让服务在注销后继续运行

通过 systemd 管理的 rootless Docker 使用用户服务。安装工具创建服务后，可以用 `systemctl --user status docker` 查看状态；开机启动还涉及用户管理器是否会在无人登录时运行。需要持续提供服务的账户，可由管理员配置 `loginctl enable-linger 用户名`，并确认 Docker 用户服务已经启用。这样服务的启动和停止由 systemd 管理，而不依赖某个终端会话。

## 用只读站点验证权限安排

下面的 Compose 配置发布一个静态站点：宿主机端口和容器端口都使用 `8080`，站点内容从 `./public` 只读挂载。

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

`nginx-unprivileged` 使用非特权端口，并将 PID 文件与临时文件放到 `/tmp`；因此只读根文件系统仍需配合可写的 `/tmp`。`public` 中的文件也要允许映射后的进程读取。`cap_drop` 去掉额外 capability，`no-new-privileges` 阻止进程通过后续执行程序获得新权限。

部署时将镜像固定到经过验证的摘要，再检查页面访问、容器日志和重启行为，可以把镜像更新与权限配置分开验证。若访问失败已经定位到网络链路，可继续沿[Linux 收包路径]({{< ref "/posts/linux-packet-path" >}})检查队列与连接状态。
