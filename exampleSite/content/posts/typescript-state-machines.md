---
title: "用 TypeScript 描述一次加载 / Modeling a load in TypeScript"
date: 2025-04-17T09:10:00+08:00
subtitle: "MAKE STATES EXPLICIT"
summary: "从等待、加载到成功或失败，把每个阶段需要的数据写进判别联合，再让编译器检查分支是否齐全。 / Use a discriminated union to describe each stage of a load and let the compiler check that every case is handled."
tags: ["TypeScript", "接口设计", "前端"]
categories: ["前端图形"]
clearance: "OPEN"
toc: true
---

## 把状态和数据放在一起 / Keep state and data together

一个检索页面通常会显示几种不同的内容：尚未检索时的提示、请求中的进度、成功后的结果，以及失败后的错误信息。编写界面时，可以先把这几种情况列出来，再决定每种情况需要保存什么。

A search page shows different content at each stage: a prompt before the first search, progress while a request is running, results on success, or an error message on failure. Listing these cases first helps establish what data each one needs.

如果分别用 `loading`、`failed` 和 `hasData` 记录状态，每次收到响应都要一起更新这些字段。例如，请求失败后，既要写入错误信息，也要清掉加载标记。字段一多，赋值时就容易漏掉其中一项。TypeScript 的判别联合可以把这些相互关联的字段合在一起：用 `kind` 标明当前阶段，并在同一分支中声明它需要的数据。

With separate `loading`, `failed`, and `hasData` flags, each response requires several fields to be updated together. A failed request, for example, needs to store the error and clear the loading flag. It is easy to miss an assignment as the number of fields grows. A TypeScript discriminated union groups related fields: `kind` identifies the current stage, and each branch declares the data that belongs to it.

```ts
type LoadState<T> =
  | { kind: "idle" }
  | { kind: "loading"; requestId: number }
  | { kind: "ready"; data: T }
  | { kind: "failed"; error: Error };
```

这里的 `T` 是结果的类型。加载完成时，赋给状态的是一个同时包含 `kind: "ready"` 和 `data` 的对象；加载失败时，则换成包含 `kind: "failed"` 和 `error` 的对象。每次赋值都描述一个完整的阶段，界面也就能据此决定显示什么。

Here, `T` is the type of the result. A successful load replaces the state with an object containing both `kind: "ready"` and `data`; a failure replaces it with `kind: "failed"` and `error`. Each assignment describes a complete stage, giving the view the information it needs to render it.

## 按当前阶段显示提示 / Render a message for each stage

读取状态时，先判断 `kind`。进入 `failed` 分支后，TypeScript 就知道 `error` 存在；进入 `loading` 分支后，则可以读取 `requestId`。下面的函数用这个办法生成界面提示。

Check `kind` before reading the state. Inside the `failed` branch, TypeScript knows that `error` is present; inside `loading`, it allows access to `requestId`. The following function uses this narrowing to produce a message for the view.

```ts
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

最后一行也参与类型检查。四种情况都处理过后，剩下的 `state` 类型就是 `never`。以后若增加 `cancelled` 状态，却忘记补上对应的 `case`，编译器会在 `assertNever(state)` 处报错，指出还有一种情况尚未处理。可以在 `tsconfig.json` 中启用 `strict`，并运行 `tsc --noEmit` 检查代码。

The final line also serves as a type check. Once all four cases have been handled, the remaining type of `state` is `never`. If a `cancelled` state is added later without a matching `case`, the compiler reports an error at `assertNever(state)`, exposing the missing branch. Enable `strict` in `tsconfig.json` and run `tsc --noEmit` to check the code.

```json
{
  "compilerOptions": {
    "strict": true
  }
}
```

## 连续检索时，保留最新结果 / Keep the latest search result

有了状态类型，还可以沿着检索过程继续考虑：用户修改关键词后再次检索，第二次请求先返回，第一次请求随后才完成。这时两次结果都符合 `ready` 的类型，但界面应该保留第二次的结果。

The search flow raises another question: what happens when a user changes the query and searches again, but the second request finishes before the first? Both responses fit the `ready` type, yet the view should keep the result of the second search.

可以给每次请求编号。发出新请求时保存新的编号，收到响应时将它与当前编号比较，只有相符的响应才更新状态；错误信息也按同样的规则处理。上面 `loading` 分支中的 `requestId` 就可以用来记录这个编号。页面离开时，让当前请求失效，并取消仍在执行的请求。这样，状态类型负责说明界面现在显示什么，请求编号负责判断这次响应是否还与当前检索有关。

Assign an ID to each request. Store the new ID when a request starts, then compare it with the current ID when a response arrives. Update the state only when they match, applying the same rule to errors. The `requestId` in the `loading` branch above can hold this ID. When leaving the page, invalidate the current request and cancel any outstanding work. The state type describes what the view displays; the request ID determines whether a response still belongs to the current search.
