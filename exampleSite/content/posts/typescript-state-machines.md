---
title: "用 TypeScript 判别联合收紧异步状态"
date: 2025-04-17T09:10:00+08:00
subtitle: "MAKE STATES EXPLICIT"
summary: "用判别联合替代互相矛盾的布尔字段，并把错误和结果限定在真正存在的状态中。类型检查能约束表示，运行时输入仍然需要验证。"
tags: ["TypeScript", "接口设计", "前端"]
categories: ["前端图形"]
clearance: "OPEN"
toc: true
---

## 三个布尔值不是一个状态机

`loading`、`failed` 和 `hasData` 可以组成八种组合，但多数界面只需要四种状态。若把这些字段分开存储，就必须在每次更新中保持它们一致。判别联合把有效组合直接写入类型。

```ts
type LoadState<T> =
  | { kind: "idle" }
  | { kind: "loading"; requestId: number }
  | { kind: "ready"; data: T }
  | { kind: "failed"; error: Error };

function assertNever(value: never): never {
  throw new Error(`Unexpected state: ${JSON.stringify(value)}`);
}

function label<T>(state: LoadState<T>): string {
  switch (state.kind) {
    case "idle": return "等待检索";
    case "loading": return `请求 ${state.requestId} 处理中`;
    case "ready": return "已载入";
    case "failed": return state.error.message;
    default: return assertNever(state);
  }
}
```

### 穷尽检查需要编译器参与

新增状态时，`assertNever` 的参数会不再是 `never`，从而暴露没有更新的分支。建议启用 `strict`，避免把类型收紧建立在隐式 `any` 上。

```json
{
  "compilerOptions": {
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "exactOptionalPropertyTypes": true
  }
}
```

## 类型不解决请求竞态

即使状态类型正确，较早发出的请求仍可能晚于新请求返回。取消旧请求可以节省网络工作，但不应该是唯一的正确性保障：响应提交前还应比较请求代次，只允许当前代次更新界面。

1. 启动请求前增加单调递增的代次。
2. 捕获本次代次并执行异步操作。
3. 返回后先检查代次，再提交成功或错误状态。
4. 页面离开时取消请求，并使旧代次失效。

### 不要把断言当作解析器

`JSON.parse(text) as ArchiveIndex` 只是告诉编译器相信你，不会检查字段。对外部输入，先以 `unknown` 接收，在数据入口完成结构检查，再进入类型明确的业务层。

此处没有引入通用状态机框架。一个有限联合和几个明确的转换函数，已经足以描述[档案终端项目]({{< ref "/projects/archive-terminal" >}})里的加载流程。
