# 参考：配置

> **状态**：已实施
> **日期**：2026-11-01
> **读者**：改配置字段的人；排查「改了配置没生效」的人
> **上游材料**：[tools.md](./tools.md)、[http-api.md](./http-api.md)、[SPEC.md](../../SPEC.md) §5.4
> **口径**：依据 `src/config.ts`、`src/config/store.ts`、`src/api/config.ts`、`src/index.ts`

## 1. 配置来源与优先级

两层，后者覆盖前者，字段级合并：

```text
cordis 条目 config（bundle 层挂载时为空；部署者可用 profile patch 覆盖行给默认值）
  ↑ 覆盖
$DSH_HOME/mesh-config.json（设置页与配对/加入链接写入的补丁）
```

覆盖文件里的字段优先；没写的字段保留条目配置的值。

## 2. 字段

| 字段 | 类型 | 默认 | 生效时机 | 说明 |
| --- | --- | --- | --- | --- |
| `transport` | `auto` | `auto` | 重启 | 传输选择，见 §3；目前只有 `auto` |
| `peers` | 数组 `{ nodeId, baseUrl, token, secret?, via? }` | `[]` | 热生效（配对导入后立即重建） | 跨机传输的对端；空 = 不启用传输，见 §3。`token` 与 `secret` 至少给一个：`secret` 是这一对端专用的握手密钥，配对链接带的就是它。`via: 'hub'` 表示这台对端没有入站端口，经 `hub` 转发（此时 `baseUrl` 留空） |
| `meshSecret` | string | `''` | 重启（配对生成时立即生效） | 本机对外握手用的密钥；对端没写 `peers[].secret` 时作为兜底 |
| `publicUrl` | string | `''` | 立即 | 本机对外地址，配对链接用它；留空 = 依次用 `DSH_PUBLIC_URL`、当前页面地址、本机网卡 |
| `hub` | `{ url, nodeId?, adminSecret?, admins? }` | 无 | 热生效（采纳链接后立即加入） | 加入哪个汇点：`url` 是汇点地址，`nodeId` 是本机在目录里的名字（留空用主机名或 URL 主机）。`adminSecret` 只有汇点操作者持有：节点侧 `evict` 要用它，成员没有它。`admins` 是允许踢人的节点 id 白名单——这些节点的请求必须**用私钥签名**（见 http-api §15），光有共享密钥不算身份 |
| `assignmentFile` | string | `''` | 立即 | assignment.yml 路径，相对宿主进程 cwd；留空 = 不加载 |
| `leaseMs` | 整数（毫秒） | `900000` | 立即 | 任务租约时长；必须大于 `dispatchTimeoutMs` |
| `dispatchTimeoutMs` | 整数（毫秒） | `120000` | 立即 | `mesh_dispatch` 等待最终回复的上限，同时是 `maxDurationMs` 的上限 |
| `leaseOwner` | string | `mesh-lead` | 立即 | 任务板租约归属者标识；空字符串会让 dispatch 返回 `denied` |

「重启」= 下一次插件 `apply()`，因为传输对象在 apply 里构造。整数必须是非负整数，非法值在写入时被 400 拒绝。

## 3. 传输

配了 `peers` 就启用 **TypertTransport**（`kind: 'typert'`），走对端自己的 web API：

```text
GET  /connect?token=<对端 token>&interactions=none    → 302 + 签名 cookie
POST /api/<namespace>/<method>  {type:'client-request', rpcId, method, payload:{args}}
```

只用到一元方法：`session/list`、`session/create`、`session/prompt`、`session/page`。
`session/follow` 是 stream-carrier 方法（"must be opened through the stream carrier"），所以 `follow()` 用**轮询**实现：`session/list` 取游标、`session/page` 取事件，延迟等于 `pollMs`（默认 1000ms）。事件形状与真流一致，reply 聚合逻辑不变。

**对端 token 每次重启轮换**：`mesh-config.json` 里的 `token` 要跟着更新，失效时工具报 `denied` 并提示刷新。真正的凭据层在 SPEC §17，尚未实现。

**两种凭证模式**：

| 模式 | 触发 | 用什么认证 | 对端重启后 |
| --- | --- | --- | --- |
| token | 只配 `peers[].token` | 对端 web 登录 token（`/connect`） | token 轮换，必须人工更新 |
| relay | 同时配 `meshSecret` | HMAC 握手换短期 mesh token | **自动重新握手**，无需人工 |

relay 模式的握手（`POST /api/mesh/handshake`）与执行（`POST /api/mesh/relay`）**挂在 webServer 上，不在 Connection 的鉴权栅栏内**——调用方还没有 cookie，挂在栅栏内会先被 401 挡掉。这两条路由只认 mesh token，只服务 `list/create/prompt/page/workspaces` 五个操作。

**失败退避**：同一个 peer 连续失败 2 次后进入冷却（`failureCooldownMs`，默认 60s），之后每失败一次冷却翻倍（60s → 120s → 240s …，上限 16 倍）。冷却期间不发任何请求。

这不是性能优化。等待回复期间 `follow()` 每秒查一次，没有退避时一个过期 token 会变成持续的 401 流——一次查询会打两次 `/connect`（401 后立即重试一次），每秒一轮就是每分钟 120 个 401；对端的入侵过滤（fail2ban 一类，规则通常是「10 分钟内 20 个 401」）会在十几秒内把本机 IP 封掉。退避后同样的场景降到每 10 分钟个位数。

**只读操作重放一次**：连接在请求还没答完时被关掉（`ECONNRESET`）或代理回 5xx，算「没有答案」而不是「对端拒绝」，只读操作（`list` / `page` / `workspaces`）重放一次；`create` / `prompt` 不重放——重复的 prompt 就是重复的一轮。

触发条件是真实的：对端跑 turn 时 `session/list` 要 5～6 秒；同一个请求走复用的 keep-alive 连接会在约 5.8 秒收到 `ECONNRESET`，每次新建连接（curl）则 6.1 秒正常返回。

**没有传输不是启动失败**（SPEC §9.4.2）：没配 `peers` 时插件照常加载，`mesh_status.transport.reason` 说明原因，`mesh_dispatch` 返回 `unavailable`，其余三个工具照常可用。

| kind | 何时 | 说明 |
| --- | --- | --- |
| `typert` | 配了 `peers` | 跨机真传输 |
| `mock` | 测试构造 | 运行期不会选中 |

对端装了 mesh 时发布原生工作区（`GET /api/mesh/workspaces`），投递时优先用那个原生 id，`cwd` 是对端未提供原生工作区清单时的回退。要让 assignment 别名在回退路径投递，每条路由要有 `cwd`：

```yaml
assignments:
  - { workspaceId: ws-blog, nodeId: tencent, cwd: /data/workspace }
```

**对端没装 mesh 或老版本缺路由时的回退**：纯 token 模式下 `GET /api/mesh/workspaces` 返回 404/405（或 HTTP 200 但不是工作区列表响应）按「能力不支持」处理——不计入 `failureCooldownMs` 失败退避，并缓存为不支持而不再反复探测。传输改用原生 `session/list` 判活：拿到回执才报 `online`，原生 `session/list` 也失败才报 `offline`。工作区列表按 assignment 路由展示并把同 `cwd` 的会话归入对应路由，其余目录显示为 `cwd:<路径>` 伪分组（`cwd:` 为无目录会话）。投递时 assignment 别名按它的 `cwd` 调 `session/create`，`cwd:` 伪分组按自身目录调 `session/create`（`nativeIds` 只保存对端真实原生 id）。assignment 别名没有 `cwd` 且不是 `cwd:` 伪分组时，跨机 dispatch 报 `invalid-target`。
relay 模式下对端 relay 白名单不支持 `workspaces` op 时也按同一回退走 `list` op；但握手与中继本身仍要求对端装有 mesh 插件并配置相同的 `meshSecret`。

## 4. 三个文件的归属

| 文件 | 谁写 | 作用 |
| --- | --- | --- |
| 仓库 `cordis.patch.yml` | 维护者 | bundle 层的 `insert`：`dsh plugin add` 后即挂载唯一的 `id: mesh` 条目，不带 config |
| profile patch（部署者机器） | 部署者 | 可选：用**覆盖行**（`- id: mesh` + `config`）给条目级默认值；再 `insert` 同 id 会挂两份 |
| `$DSH_HOME/mesh-config.json` | 设置页与配对/加入链接 | 浏览器可写的覆盖层 |

覆盖文件存在的原因只有一条：条目不在 profile `include` 根下（bundle 层 insert），原生 settings 文档不投影它，原生配置管道改不了它。完整理由见 [decisions.md](../explanation/decisions.md) D7。

## 5. 不变量

- `leaseMs > dispatchTimeoutMs`：否则 `mesh_dispatch` 返回 `denied`。慢投递会被自己的过期租约 fence 掉，所以这条不变量在运行时检查。
- `assignmentFile` 是配置，不是可选依赖：路径读不到或语法错时**加载期就抛错**（带文件与行号），不会静默降级。
- `leaseOwner` 不能为空。
- 凭据不进配置：`env` 类字段不允许出现密钥名（SPEC §8、§15.1）。

## 6. 加一个配置字段要改哪些地方

1. `scripts/gen-config-schema.mjs`（schema 单一来源）
2. `pnpm gen:schema` → 生成 `src/config-envelope.gen.ts`
3. `src/config.ts`（类型 + 校验 + 表单提示）
4. `src/config/store.ts`（白名单校验 / 落盘）
5. `src/api/config.ts`（热字段还是重启字段）
6. `client/client.js`（表单控件）
7. 本文 §2 与测试