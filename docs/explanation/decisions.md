# 决策日志

> **状态**：现行
> **日期**：2026-11-01
> **读者**：要改设计、或想推翻某个既有做法的人
> **上游材料**：[SPEC.md](../../SPEC.md)、[roadmap.md](./roadmap.md)、[evidence/](../evidence/README.md)
> **口径**：每条只记录「决定了什么」，不记录过程；正文不可改，只能改状态字段

写新功能前先读这张表：这件事可能已经被决定过，也可能被否决过。

## 目录

- 1. 两轴状态
- 2. 决策表
- 3. 需要展开的几条

## 1. 两轴状态

「决定有效」和「已经落地」是两件事，所以状态分两轴：

| 轴 | 取值 |
| --- | --- |
| 决策状态 | `proposed` / `accepted` / `rejected` / `superseded` / `deprecated` |
| 实施状态 | 未开始 / 进行中 / 已实施 / 已验证 |

只有一轴时会出现「决定还写着旧做法，而代码已经改了」——读者无法判断哪个是真的。

## 2. 决策表

| # | 决定 | 决策状态 | 实施状态 | 依据 |
| --- | --- | --- | --- | --- |
| D1 | mesh 是工作区联邦，不是资源远程访问：只传消息，agent loop 永远在归属机 | accepted | 已实施 | SPEC §1、§8 |
| D2 | 跨机只允许 5 个数据面方法，白名单硬编码 | accepted | 未开始（无传输） | SPEC §6.2、[p1](../evidence/p1-transport.md) §2.3 |
| D3 | v1 用静态 `assignment.yml` 作归属来源，不做 hub 广播注册表 | accepted | 已实施 | 见 §3 D3 |
| D4 | 传输缺失是降级不是崩溃：插件照常加载，工具返回 `unavailable` | accepted | 已实施 | SPEC §9.4.2 |
| D5 | 跨机传输落点是 DSH 核心 Typert 面，不用回环 HTTP 代理 | accepted | 已实施 | [p1](../evidence/p1-transport.md) §5、[s0](../evidence/s0-typert-cross-machine.md) |
| D6 | 配置不同步，作为任务参数随任务传递 | accepted | 未开始 | SPEC §15.1 |
| D7 | 设置页配置走插件自己的 HTTP 路由 + `$DSH_HOME/mesh-config.json` | accepted | 已实施 | 见 §3 D7 |
| D8 | 「执行」不作为网格服务暴露（没有 T4） | accepted | 已实施（架构上不存在） | SPEC §16.6 |
| D9 | 工具前缀统一 `mesh_`，不用 `swarm_` | accepted | 已实施 | [tools.md](../reference/tools.md) §8 |
| D10 | `mesh_dispatch` 阻塞到最终回复；`taskId` + `mesh_task_wait` 的异步模型推迟 | accepted | 已实施 | 见 §3 D10 |
| D11 | 许可证 Apache-2.0 | accepted | 已实施 | 见 §3 D11 |
| D12 | 删除 `pairing` / `loopback` 适配器，跨机传输只做 Typert | accepted | 已实施 | 见 §3 D12 |
| D13 | 跨机调用复用对端的 owner 登录 token（`/connect` 换 cookie），不实现 mesh-peer 凭据 | accepted | 已实施 | 见 §3 D13 |
| D14 | 浏览器半区改为 esbuild 打包产物，拓扑画布用 `@xyflow/react`（构建期内联，不进 `dependencies`） | accepted | 已实施 | 见 §3 D14 |
| D15 | 远程工作区是远端快照的投影：不建本地目录、不写原生 registry 记录，行由浏览器从 `/api/mesh/state` 的 `peers[].workspaces` 派生 | accepted | 已实施 | 见 §3 D15；会话子行由 D19 取代 |
| D16 | 侧栏座位由质子适配包托管：本仓库只贡献区段不争座；布局经 `protonWorkspaceLayout` 申请，支持连续堆叠与默认分栏回退 | accepted | 已实施 | 见 §3 D16 |
| D17 | 机器名是行上的后缀与悬浮卡，不写进标题 | accepted | 已实施 | 见 §3 D17 |
| D18 | 对端管理（列目录 / 建目录 / 建 Workspace）走 `MeshTransport.control` + relay 三个 op，不进五方法数据面；加目录的对话框直接渲染官方 `DirectoryBrowser` | accepted | 已实施 | 见 §3 D18 |
| D19 | 远程会话子行投影对端 `sessionList` 摘要，点击在远程会话页打开（本机 `openSession` 不动） | accepted | 已实施 | 见 §3 D19；跨机会话视图见 D21 |
| D20 | hero 的 workspace picker 由质子接管座位、只换 kit：远程行并进官方菜单；选中记为派遣目标，不建本机会话 | superseded | 已回退 | 见 §3 D20；由 D24 取代，派遣面见 D21 |
| D21 | 目标存在时主区域变成对端会话页：座位由质子接管，消息与工具卡用官方装配、官方渲染；事件按需从对端拉取，没有生命周期，也没有回执条 | accepted | 已实施 | 见 §3 D21 |
| D22 | 一键配对名片：把本机地址与「这一对端专用」的密钥编码进 `#mesh-pair=`，导入热生效 | accepted | 已实施（导入需确认，见 D26） | 见 §3 D22；打开链接的导入收敛见 D26 |
| D23 | 汇点（hub）：一台公网机器做节点目录与中继兜底，从机只拿一张 join 链接；目录自动分发、NAT 后的从机经 hub 转发 | accepted | 已实施（直连优先；SSE 不走 hub） | 见 §3 D23 |
| D24 | 添加远程工作区只走侧栏区域：远程段自带标题与添加按钮，不再往 hero picker 里塞行 | accepted | 已实施 | 见 §3 D24 |
| D25 | 安装即挂载：条目由 bundle 层 insert，配置由覆盖文件或覆盖行提供 | accepted | 已实施 | 见 §3 D25 |
| D26 | 配对名片靠粘贴导入：链接 origin 是生成方，打开链接不会导入到打开者的机器 | accepted | 已实施 | 见 §3 D26 |

## 3. 需要展开的几条

### D3：为什么 v1 不建 hub 广播注册表

SPEC §5.4 描述的是「节点自报、hub 派生注册表」的形态。v1 没有 hub 进程，也没有任何跨机通道（传输还是桩），所以实现改为：roster = `assignment.yml` 声明 + 传输回执合并。

代价：归属必须手工维护，未分组工作区无人负责（SPEC §9.3 的调度子插件因此更没有意义）。

触发重建的条件：出现常驻 hub 进程，或需要自动发现节点时。在那之前不要往 roster 里加广播逻辑——没有传输的广播是空转。

### D7：为什么不走原生 settings 管道

原生 `settings.describe/mutate` 只投影 profile `include` 根下的条目；本插件由 profile patch `insert` 挂载，没有 namespace，管道改不到它。另一条路 `TypertRemoteService` 也不行：`link:` 安装的目录没有 `node_modules`，解析不到 `@deepseek-ai/dsh-typert-protocol`。

所以设置页自带读写面，落插件自己的覆盖文件。代价：多一个文件、多两条路由，且这两条路由必须和原生 `/api` 一样在 Connection fence 内鉴权。

### D10：为什么先做阻塞而不是异步

异步模型需要持久化任务板 + 后台事件收集器 + 断线重连去重（SPEC §7.2）。三样都没有时，`{ taskId }` 返回给模型等于「任务丢了」。阻塞版至少让调用方拿到确定结果或确定错误。

代价：`replyMode=stream` 目前只返回「已收到的一段文本 + `pending: true`」，任务不会自行推进。推翻它的条件是持久化任务板落地。

### D11：为什么是 Apache-2.0 而不是 copyleft

mesh 只有在多台 DSH 实例说同一种语言时才有用，采用率优先于代码归属。

- **企业能直接用**：Apache-2.0 在几乎所有公司白名单里，可以装进 profile 或烤进镜像而不触发许可证评审。copyleft 会在这一步被否掉，而典型部署是内部使用——内部使用本来就不触发 copyleft，等于白付代价。
- **专利是显式的**：§3 给出专利许可，并对发起专利诉讼者终止授权。MIT 只是隐含。
- **与生态一致**：dsh 与 cordis 都是 MIT，Apache-2.0 可以干净组合。
- **对管不住的事说实话**：没有哪个开源许可证能阻止「fork 了但不分发」。真正保护 mesh 的是 SPEC、包名和参考实现保持领先，不是许可证条款。

需要别的条款请开 issue。

### D13：为什么跨机调用先用 owner token，而不是 mesh-peer 凭据

0.2.1-rc.4 对外开放的入口只有 `GET /connect?token=…&interactions=none` → 签名 cookie，拿到的就是 owner 身份。没有设备凭据、没有长期 token、也没有「非 owner peer 自注册」的通道（SPEC §17 描述的凭据层在宿主里还不存在）。

所以 v1 直接用它：能立刻验证传输本身（事件流、turn 结束、错误映射），而凭据设计可以后置。

代价，三条都要记住：

- **token 每次重启轮换**，配置里的 `peers[].token` 必须人工同步，否则工具报 `denied`；
- **权限是 owner 全权**：对端不会按 SPEC §6.2 的白名单拦方法，白名单目前只是设计约束；
- 谁拿到这个 token 就等于拿到对端登录态。

推翻它的条件：SPEC §17 的凭据层落地，或 DSH 提供设备级长期凭据。在那之前，别把 mesh 暴露到不受信任的网络。

### D12：为什么删掉 pairing 与 loopback，而不是补实现

`pairing` 探测 `remoteWebUiPairing` 的 `listPeers` / `peers` / `listWorkspaces` 三个方法名，而该社区插件一个都没有——它只有 `isPairedDevice(request)` 这个鉴权谓词（[p1](../evidence/p1-transport.md) §2.2）。所以那个适配器不是「待实现」，是永远命中不了。

`loopback` 走社区的 `/pair-remote/*`，但只覆盖五能力中的两个，没有 prompt 与 follow；拿不到结构化事件流（[p1](../evidence/p1-transport.md) §3.2）。它满足不了 `MeshTransport` 接口，补实现也补不出来。

留着它们只有一个效果：让读者以为「装上某个插件就有传输了」，让配置里出现两个选了也没用的选项。所以删掉适配器、把 `transport` 收敛到 `auto`，真实传输只做 Typert。

代价：短期内没有任何跨机能力，`mesh_dispatch` 在真机上一律返回 `unavailable`。这是有意接受的——比返回一个假的成功好。

### D14：为什么浏览器半区要构建，且画布用 @xyflow/react

「拓扑」要能拖、能缩放、能按真实 roster 自动布局，手写 SVG 撑不住：拖拽、视口变换、命中测试、fitView 都是交互框架的活。

三条约束一起看：

- 宿主的客户端模块加载器只解析平台模块表（`react`、`react-dom`、`zod` 等），npm 包只能在**构建时**内联进 `client/client.js`；
- `test/tools.test.ts` 钉死 `package.json.dependencies === undefined`，所以画布库只能进 `devDependencies` 并被内联；
- 布局算法必须可测，所以它和「payload → 节点/边」的推导放在 `src/graph/`（零依赖纯函数，node:test 直接跑），浏览器与宿主共用同一份。

代价：

- `client/client.js` 从手写 992 行变成约 1 万行的构建产物（484 KB，其中绝大部分是画布库），改 UI 必须先 `node scripts/build-client.mjs`；
- 仓库第一次有前端构建依赖（esbuild + `@xyflow/react`），审计只放行 `dependencies` 为空，不再等于「零第三方代码」；
- 打包库必须随附其许可证声明（见根目录 `NOTICE`）。

推翻它的条件：平台模块表直接提供画布库，或交互需求回落到「静态图 + 表格」。

### D15：远程工作区是远端快照的投影，本机不落任何记录

三条决定：

- 远程工作区没有本地目录、也没有原生 registry 记录。显示的唯一来源是 `/api/mesh/state` 的 `peers[].workspaces`，浏览器把它投影成列表里的行。
- 行是派生的：分组键 `remote:<nodeId>:<workspaceId>`，路径取远端真实目录，`workspaceId` 为 `undefined`，所以本机 registry 动作（拖动排序、重命名、删除）在派生这一刻就挂不上去；新建会话走远程草稿页直达对端接口（见 D21）。
- 远端会话摘要随同一快照投影成会话子行（见 D19）。

理由：

- 工作区在本地的定义是真实目录：`create()` 走 `realpath` 与 `stat().isDirectory()`，`attachSession` 也要求 `SessionHeader.cwd` 真实存在，远端路径过不去。伪造一个本地空目录能让原生分组免费复用，代价是那条记录会出现在**普通工作区列表**里、文件树/终端/LSP 把空目录当项目根、锚点被删后记录变 `missing-dir`。这三个副作用都不是「远程工作区」该有的。
- 记录加不了字段：`WorkspaceRecord` 是 `z.object({ path, title, sessionIds, createdAt, updatedAt })`，zod 默认剥掉未声明键，`nodeId` 存不进去。

代价：

- 远程行挂不上本机 registry 动作；行上的 `+` 按钮打开该工作区的远端新会话草稿页，首发消息经 `/api/mesh/session/open` 与 `/session/prompt` 发到对端（见 D21）。
- 投影只在挂载、窗口重新获得焦点、页面重新可见时读 `/api/mesh/state`，30 秒内合并成一次，不按定时器轮询——这条路由会扇出到每个对端。非在线状态的机器仍显示机器分组行，地球图标变淡；机器行右侧文案区分离线（`offline`）、未知（`unknown`）与在线（`online`）。

添加远程工作区是另一条路：侧栏「远程工作区」根行与机器分组行的加号走同一个 `RemoteWorkspaceDialog`（经 `/api/mesh/remote` 的 `workspace-create` 登记），把那台机器上的目录登记成**它的** Workspace（见 D18）。本机仍然不落目录、不落记录。

推翻它的条件：DSH 的 Workspace 记录与官方会话宿主原生支持远端归属时，侧栏可退回本机 registry 投影。

### D16：侧栏座位由质子适配包托管，本仓库只贡献区段与布局申请

三条决定：

- `sidebar.workspaces` 由 `dsh-proton-adapter-dsh` 影子托管（outlet 的 priority 默认 -100，官方注册默认 0，低者占格）。官方 entry 仍在槽里，质子用 entry face 合成 kit 后渲染**官方原组件**；官方 bundle 不禁用、不替换。本仓库 `dsh-proton-workspace-remote-mesh` 只用 `protonWorkspace.addSection` 往 `workspace.list` 贡献「远程工作区」区段，**不调用 `proton.connect` 接管 `sidebar.workspaces`**——同一个 single 槽里两个同优先级 outlet 会注册冲突，两个互把对方当原 entry 包装时还会嵌套或触发席位 abdicate。
- 列表布局由适配器侧的 `protonWorkspaceLayout` 服务按申请栈仲裁：默认是 `'split'`（主栏官方列表 + 可拖拽下栏 contributions，比例持久化在 `dsh.proton.split.v1`）。`wrm` 用 `ctx.get('protonWorkspaceLayout')` 运行期探测到该服务后调用 `requestLayout('stacked')` 申请连续堆叠，并把返回的释放闭包挂进 `ctx.effect` 清理：卸载本区段包或撤销申请即回落 `'split'`。`'stacked'` 下适配器连接 outlet 时不传 `split`，质子走非分栏 `RegionHost`：官方列表与各 contribution 依次排在宿主侧栏自带的滚动视口（`data-sidebar-scrollport`）内，**共用一根滚动条，没有分隔条**。适配器未提供 `protonWorkspaceLayout`（例如尚未升级的旧版本）时跳过申请，区段自动落在默认分栏下栏并完整可用。
- `wrm` 导出的 `inject` 只声明官方服务 `['slots', 'locale', 'uiConversation']`；`proton`、`protonWorkspace`、`protonComposer` 在 `ctx.inject([...], cb)` 里可选接入：三个服务齐备时才挂区段、隐藏壳会话、`proton/connect` 远程页座位与 `proton/composer-submit` 拦截。不装质子或质子中途卸载时回调内注册的 effect 由 cordis 自动清理，侧栏与输入框回到官方行为。vendor 源码只服务远程段的行变体 `RemoteProjectRowItem`，官方段与官方 `ProjectRowItem` 不经过它。

理由：

- 一个单槽只能有一个稳定的座位主人。让适配包独占 `sidebar.workspaces`、所有插件统一走 `addSection`，就能兼容其他插件的区段贡献，也根除 `abdicated` 与互相嵌套。
- 连续堆叠放进宿主已有的 `data-sidebar-scrollport` 后，本机列表和远程树在用户的感知里是一棵列表：想看下面的远程机器直接往下滚，不必把鼠标移进底部小窗格再滚一次；释放申请即可恢复原分栏，不需要用户改 profile 配置。
- 质子可选接入让同一个插件包在没有质子的环境里也不会拖垮激活或拦截本机发送。

代价：

- 体验完整的连续堆叠依赖适配器提供 `protonWorkspaceLayout` 服务（该服务接口在适配包 `workspace-layout` 子路径导出纯类型契约）；旧适配器虽然功能可用，但仍是分栏下栏。
- 质子维护被影子官方 entry 的 kit（locale 绑定、store 实例、selector hook）；vendor 目录留着一份上游源码（pin 在 `dsh-v0.2.2-rc.3`），行补丁 `01` 只动 `Rows.tsx` / `tree.ts` / `Rows.module.css` 里的远程行变体，构建期打上、跑完还原；添加弹窗的上下文带由补丁 `02` 加到 `DirectoryBrowser`。

推翻它的条件：官方给侧栏开出正式的多区段 / 外部来源分组接口，届时 `addSection` 与布局申请可以整体退回官方插槽。

### D17：侧栏远程树按「远程工作区 → 机器 → 工作区 → 会话」四级组织

- 一级是「远程工作区」根行：点击行（或聚焦后按 Enter/Space）展开/收起整个远程树，行尾常驻筛选按钮与添加按钮（添加弹窗与机器行加号共用同一个 `DirectoryBrowser` 对话框），展开根行时根行下方可打开内嵌筛选框按机器名、工作区名或会话标题过滤，不改动官方 `WorkspaceBrowser` 的本地搜索框。
- 二级是机器分组行：按 `nodeId` 对 `peers[].workspaces` 分组，行名取 `nodeLabel`，右侧显示三态状态文字（`在线` / `未知` / `离线`），行尾 `+` 打开同一个添加对话框并预选该机器（`initialNodeId`）；点击行中部的空白与标题区域只切换展开状态。默认展开当前派遣目标所在机器（无目标时第一台有工作区的机器），其余机器由用户点击展开，多台可同时展开。
- 三级是该机器自动同步的工作区行：直接复用 vendor `RemoteProjectRowItem`，传 `showMachineSuffix={false}` 使标题只保留工作区名（机器名已在父级机器行上），传 `indentPx` 缩进，行尾 `+` 新建该工作区的远端会话草稿。
- 四级是工作区下的会话行：紧凑缩进，显示标题、运行点（busy）与相对时间，`role="treeitem"`、Tab 可达、Enter/Space 可打开，点击走 `openRemoteSession`，当前会话行标 `aria-current`。根行与机器、工作区、会话展开状态存 `localStorage`，搜索过滤只临时展开命中分支、不改写用户的展开偏好。
- 机器与工作区的归属不写入本机 registry，也不新增槽：来源仍是 `/api/mesh/state` 的 `nodeLabel` 与 `peers[].workspaces`。picker 菜单项没有机器分组行，菜单里继续保留 `<名字> @<节点>` 后缀（D20）。

理由：机器行已经承担「哪台机器」与「机器在线吗」两个信息，工作区标题再拼一遍 `@机器` 只是重复噪声，还压缩了窄侧栏里标题的可读宽度；四级层级让「哪台机器上有哪些工作区」和「工作区里有哪些会话」都有明确位置。

推翻它的条件：用户强烈偏好扁平列表时，在区段内提供分组开关；或官方 `WorkspaceBrowser` 原生支持外部来源分组。

### D18：对端管理不进五方法数据面

- 侧栏添加远程工作区需要三件工具面没有的能力：列对端目录、在对端建一个文件夹、在对端登记 Workspace。它们落在 `MeshTransport.control`（可缺省）与 relay 的 `browse` / `mkdir` / `workspace-create` 三个 op 上，用 `meshSecret` 换来的 mesh token 鉴权。
- 目录列表按官方对话框要的形状回答：`path`、`home`、`crumbs`（根到当前目录每一跳）、`entries`（只列目录，带 `hidden`）、`truncated`。少一个字段，对话框就会给出错误的路径栏或把隐藏目录当普通目录画出来。
- 对话框本身是 vendor `ui-directory-picker-browse` 的 `DirectoryBrowser`：Miller 双栏、面包屑、路径编辑、新建文件夹、隐藏文件开关都由它负责；补丁 `02` 提供顶部目标机器栏（可随时切换机器）、底部目标目录与显示名称输入栏及 `confirmDisabled` 门控，提交失败显示在同一对话框内。确认即建 Workspace 成功后直接打开新会话草稿页。
- 五方法数据面（`workspace/list`、`session/create`、`session/prompt`、`session/follow`、`session/read`）一字不改：那是任务怎么到对端的路，这两条是人在编辑工作区列表时的管理动作。
- 能力缺省时回答 503 并保留对端原文（例如旧对端的 `op must be one of …`），不伪造列表，也不降级成本地路径。

理由：把管理动作塞进数据面会让白名单失去意义（每个 UI 需求都要加一条）；而绕过传输直连 relay 又会让超时、冷却、重试分散在两处。

代价：传输多一个有名字的能力，mock 之外的适配器可以不做（可选方法）；对端版本领先/落后时表现为一条明确的拒绝，而不是一个安静的空列表。

推翻它的条件：DSH 官方把「在远端机器上建 Workspace」做成一条 Remote，届时这里退回纯透传。

### D19：远程会话行是只读投影，不伪装成本机会话

三条决定：

- 会话摘要来自对端快照：transport 用对端 registry 的 `sessionIds` 加 `session/list` 拼出 `{sessionId, title, updatedAt, busy}`，`wirePeer` 原样下发，浏览器的 `projectRemoteWorkspaces` 只做投影。这条路径不新增 relay op。
- 展开后每行画标题、运行点（busy）与相对时间，`role="treeitem"`、Tab 可达、Enter/Space 可打开；点击调 `openRemoteSession` 在远程会话页展示该对端会话，不调本机 `openSession`。当前页面对应的会话行标 `aria-current` 高亮；新会话草稿显示为「新会话」当前行。
- 行的文案读官方 `workspace` 命名空间：行组件是官方源码的 vendor 副本，字典也归官方；区段只拥有自己的文案（`workspaceRemote`）。

理由：

- 本机没有那份 log：`uiWorkspace.openSession(id)` 会拿一个本机不认识的 id 去 Host 取记录，拿到的是错误。把行做成「可点但不做事」比只读更差。
- 摘要本来就在传输层：为了画一行数字另开一条 relay op，会让同一份事实有两个来源。

代价：

- 跨机会话视图已落地（D21）：行点击进入对端既有会话并可继续发送消息。
- 摘要随 `/api/mesh/state` 的读取节奏刷新（挂载、聚焦、重新可见，30 秒内合并），不是实时。

推翻它的条件：DSH 允许对端会话直接注册成本机会话来源，行可改走宿主原生打开。

### D20：远程工作区进 hero picker，选中是派遣目标

- 座位与 kit：`conversation.hero.workspace` 由工作区域包接管（`alwaysShadow`，座位没有 contribution 也要占）。官方 picker 原样渲染，域包只把 `useWorkspaces` 的返回值并上一组远程行，并把 `onPick` 包一层。
- 远程行 id 带 `remote:` 前缀，`pick` 返回 true：不调座位 owner 的 `onPick`，因此不会在本机建 Session（本机没有那个目录，也没有那条记录）。
- 选中记的是**派遣目标**，不是“当前工作区”：hero 的文件夹芯片归会话壳所有，仍显示本机工作区；目标显示在 composer 工具行的芯片上，点一下清除。
- 菜单行没有第二格，机器名写进标题（`<名字> @<节点>`）——这是 D17 在 picker 里的例外。
- registry 快照不动：合并只发生在这一座位的 kit 里，侧栏与其他读 `useWorkspaces` 的地方看不到远程行。

代价：

- 菜单只决定“目标是谁”；目标怎么显示会话、怎么把字送到对端由 D21 负责，picker 本身不碰 composer。
- 远程行没有独立图标（官方菜单项统一文件夹图标），靠标题里的 `@机器` 区分来源。

推翻它的条件：官方给 picker 开出“额外分组”的正式机制，届时合并 kit 可以退回普通注册。

回退：远程段自己有了区域与添加按钮，hero picker 不再并入远程行（D24）。

### D21：对端会话页——座位由质子接管，消息走官方装配

**目标存在时**，主区域不是本机会话，而是对端那台机器的那个会话：

- 质子接管三个座位：`conversation.session.header`（换成「工作区标题、机器与远端路径、连接状态标签 + 返回本机会话」）、`conversation.session`（正文换成对端会话）、`main.conversation`（只把会话姿态从「空白首屏」改成「已开始」，让 composer 落到页面底部而不是首屏居中）。没有目标时三个座位都原样画回官方条目，本机页面一个像素都不变。
- 正文不是自己画的聊天气泡：用官方装配器（`ConversationNodeAssembler`）配**同一份**官方节点/视图定义，把对端的事件流装配成 Chat 快照，再交给官方 `conversation.chat.flow` 条目渲染。消息、推理、工具卡、用时、用量都来自官方渲染器，质子只负责把数据接上。
- 渲染发生在本机：页头常驻「本地渲染」标签与 tooltip 说明这一口径。`FlowSlot` 内嵌一层自己的 `MarkdownDelegateProvider`（不外泄本机 `getTriggerProps`，接管 `openFile` 与 `fileImages.resolve`），并用 `kitTap` 在本页子树内包装 `renderSlot` 接管 `conversation.chat.message.images`、`conversation.chat.user.images`、`tool.call.images` 三类图片槽位，不改全局槽位注册表。
- 自定义内容块与渲染错误就地说明：Chat 投影为 `kind: 'other'` 的远端内容块以原始 JSON 绘制，正文上方出现可关闭的说明条；正文装配与渲染整体包在错误边界里，出错时显示原因与「重试渲染」（切换会话或视图自动复位），不渲染空白页。
- 会话在对端：第一次发消息时调 `/api/mesh/session/open` 在对端工作区里开会话，之后 `/api/mesh/session/prompt` 发字，页面按 `/api/mesh/session/events` 拉事件（约 0.9s 一轮）。本机不建目录、不写日志、不持有运行时。
- 没有「派遣任务」这个概念了：页面就是一个会话，你发它回，不做任务板、不做回执条、不展示任务状态。任务板仍归模型工具 `mesh_dispatch` 使用。
- 写的过程也照官方走：对端把 agent 的过程帧（`agent/assistant-stream`）按会话滚动保留，页面用 `/api/mesh/session/live` 按 revision 取增量（busy 时约 150ms 一轮），折成 `assistant/live-chunk` 行塞进同一个装配器——于是「深度求索中」和逐字长出来的正文都是官方渲染，耐久消息落地后这些临时行被替换掉。
- 页面借本机一个**空白会话**当 composer 外壳（会话作用域、草稿机、图片规则都跟着它）。它不是本机的对话：只要页面在，它就从工作区列表里隐藏；页面显示的那个对端会话，作为「当前会话」显示在远程工作区那一组的第一个，侧栏因此不会再把这个对话挂到本机目录下。清掉目标，外壳会话回到本机列表。目标记录绑定的外壳会话 id：本机会话切换后远端座位与芯片失效并清除目标，提交仍属于绑定外壳会话才改道对端。
- composer 仍是官方那一个：适配器包住提交动词先 `ctx.bail`，仅在当前远端视图激活且提交归属绑定外壳会话时改道对端，否则原样走官方发送。草稿在拿到 `/api/mesh/session/prompt` 的 `ok: true` 回执后才清除（等待回执期间新输入的文字保留）；发送失败持久显示错误卡，支持重试、放回输入框与关闭，历史轮询只更新同步状态与事件。附件非空时拦截远端投递并给出文本投递说明。工具行的模型、权限、Plan 槽位在远端模式下渲染只读对端配置提示，回到本机会话恢复原条目。

理由：

- 官方渲染器只认「本机会话绑定」：它的事件窗口、注入面、图片缓存都按 sessionId 解析本机。要让对端的日志以官方样式出现，唯一不改宿主的办法是**自己装配、官方渲染**——装配器是公开类，节点定义与渲染器本来就在客户端注册表里。
- 一个页面只有一个 composer：目标存在时它把字送到对端，视觉上和本机会话完全一致。

代价：

- 两跳都是 HTTP 推流（浏览器 ↔ 本机、本机 ↔ 对端），中间任何一跳不支持常开响应就退回 150ms 轮询：表现是「一小段一小段」而不是逐字。
- 过程帧只保留最近 4000 条且不落盘：读者落后到被截断时从头重取当前这一段；对端进程重启则这一段回答本身就不存在了（耐久日志里有多少就是多少）。
- 对端图片原图不跨机加载字节（不做远程文件服务，SPEC §16.6），也不请求本机文件接口：助手图片块与工具图片画带来源机器与张数的占位条；factory 管线的用户图片附件与 Markdown 本地路径图片显示内联 SVG 占位（带附件名或路径，点击可看大图占位）。公网 HTTP(S) 图片由浏览器直接加载。
- 远程消息里的本地路径链接（工具卡与 Markdown 链接）指向对端路径：点击 `openFile` 在页面提示条显示来源机器与完整路径（含行号），不打开本机同名文件。对端专属的 Markdown 语法扩展若在本地 MarkdownText 管线中无定义，只显示原始文本或围栏代码。
- 折叠、Turn 过程折叠用的是「直接改 hidden」，没有官方的折叠动画；Turn 导航条与分组头不渲染（按扁平顺序画）。
- 只拉尾部一页（`maxMessages=200`）：更早的历史目前不往回翻。
- 远程会话行点开是对端的既有会话，**不新建**；点开后再发消息就落到那个会话里。

推翻它的条件：DSH 允许把外部事件源绑定成一个会话（或给装配器开正式的构造入口），那时质子不用自己装配，直接把对端当作一个会话来源即可。

。

### D22：一键配对链接

- 配对的全部门槛在配置面：要抄对端地址、要抄一个会轮换的登录 token、还要两边共享 `meshSecret`。把这三件事塞进一条 URL，剩下的就是「打开」。
- 链接是 `<本机地址>/#mesh-pair=<base64url JSON>`，负载 `{ v, nodeId, url, secret }`。放在片段里而不是查询串：Web UI 对 `/?token=` 会 302 到 `/`，查询串被丢弃，片段才会跟着到达页面；配对代码在页面里跑，读得到片段。
- 地址不能只看请求的 origin：端口转发或隧道下它就是 `127.0.0.1`，链接发出去等于没发。顺序是 `publicUrl` 配置 → `DSH_PUBLIC_URL` → 非回环的 origin → 本机网卡，面板把结果和候选摆出来让人改。
- 密钥改成**每对端一份**（`peers[].secret`，缺省回落到 `meshSecret`）：导入一张名片不该改掉本机与其他对端的密钥。登录 token 仍然保留——它在 cookie 模式里还有用，导入时若有旧值就留着。
- 导入即生效：写 `mesh-config.json` 后重建传输对象并原地替换 `runtime.transport`（路由和工具都读这个对象），不重启容器。
- 握手与中继路由改成**常挂**（空密钥时 503 并说明原因）：生成名片时可能临时才有第一个密钥，路由如果当时没挂，后面就再也接不上。

理由：手工编辑是跨机使用里唯一需要「懂内部结构」的一步；把它压成一个链接，配对就能像分享文件一样完成。

代价：链接本身就是凭据——拿到它的人可以往自己机器上加这台对端。它只能被**打开链接的那台机器**接受，攻击者拿到也只能连上这台机器，做不了别的（relay 只认 mesh token，与登录无关）。

推翻它的条件：DSH 官方给出远程访问的配对/授权机制时，这里退回纯 UI，把链接交给官方格式。
### D24：添加远程工作区只走侧栏区域

- 远程段是独立区域：自己的标题、自己的 `+` 按钮；添加动作就在这一处，不再出现在 hero picker。
- 理由：两个入口做同一件事，用户要先知道“在哪个窗口里能找到远程工作区”；
  区域本身就是它的家，hero picker 只负责本机工作区。
- 代价：hero picker 里不再能看到对端工作区；要派遣就先在侧栏选一行。
- 推翻它的条件：远程工作区变成“可注册的本地等价物”，picker 因而天然包含它们。

### D23：汇点（hub）——目录 + 中继兜底

- 单向配对链接只解决了「两个人之间怎么连」，解决不了三件事：节点怎么互相认识、NAT 后面的机器怎么被调用、新机器加入要抄几张名片。这三件事都需要一个所有机器都能拨到的汇点。
- 汇点做两件事，不做第三件：**目录**（谁在线、地址是什么）与**中继**（请求缓冲后由从机主动取走执行）。它不跑 agent、不存业务数据，也不碰对端的登录凭据。
- 加入只要一张链接 `#mesh-hub=<base64url {v, url, secret}>`：从机把 `hub.url` 与共享密钥写进配置，之后自动 join；汇点把新节点广播给已有节点，已有节点把地址写进 `peers[]`，双向就成立了。
- NAT 后的从机没有入站端口，走**出站长轮询**：它 `GET /api/mesh/hub/inbox` 取走发给自己的请求，在本地执行后 `POST /api/mesh/hub/result` 回填。汇点因此是「请求缓冲」而不是「流代理」。
- 代价说清：中继路径一次往返是「整包缓冲 + 一次轮询延迟」，SSE 这类流式接口走不了；直连仍然优先，只有 `via: hub` 的对端才经过汇点。
- **身份是密钥，不是声明**：共享密钥只表达成员资格；每台机器另有 Ed25519 密钥对，join 时注册公钥（首次即绑定），此后每个请求签名，汇点按绑定公钥验签——否则 token 里自填的 `nodeId` 只是「自称」，审计与管理员名单都会变成摆设。
- **成员 ≠ 管理员**：共享密钥每个成员都有，所以它不能同时是管理凭据；踢人需要汇点操作者独占的 `hub.adminSecret`，操作者自己的浏览器走 fence 内的管理路由（cookie 即凭据），两条路都留审计。
- **直连优先**：目录里的地址不是「要么直连要么中继」，而是「先试着直连，失败就退回队列」。探到直连失败的对端会被记住 60 秒，期间不再付探测成本；探测本身有 5 秒上限，不会把调用拖成长等待。
- 为什么不做真 P2P 打洞：那需要自己的隧道协议（Tailscale 用 WireGuard + DERP），在 HTTP 上没有可打的洞。汇点中继是同一目标的最低成本实现，直连命中时与今天无异。

推翻它的条件：节点数量大到单汇点扛不住（需要分片目录），或者 DSH 官方给出跨机发现机制。

### D25：安装即挂载，配置不进包

- 挂载靠 patch 的 `insert`：包在自己的 bundle 层带这一行，`dsh plugin add` 后重启即挂载，部署者不再需要手写 YAML 才能启用。
- 配置不烤进包：`peers` / `assignmentFile` / `meshSecret` / `hub` 是每台机器的事实，由设置页与配对/加入链接写进 `$DSH_HOME/mesh-config.json`；部署脚本要条目级默认值时写 profile patch 的**覆盖行**（`- id: mesh` + `config`），不写 `insert`——同 id 两行会挂两份。
- 代价：profile patch 里手写过 `- insert: - id: mesh` 的部署，升级后会出现同 id 两条 entry，必须先改成覆盖行或删掉。
- 推翻它的条件：DSH 给 bundle 一个「安装但不挂载」的开关，而部署面确实需要它。

### D26：配对名片靠粘贴导入

- 名片是 `<生成方地址>/#mesh-pair=<payload>`。链接的 origin 是生成方，打开它只会加载生成方的页面，导入也发生在生成方——那台机器给自己加一个对端，等于没配。跨机导入必须发生在收到名片的那台机器上，所以路径是**粘贴**：面板的导入框把整条链接（或 token）POST 给自己的 `/api/mesh/pair`。D22 说的「打开」，实际路径是这一条。
- 这不退回手改 JSON：一次粘贴，登录 token 与共享密钥都不用抄，写的是自己的覆盖文件，导入即生效。
- 页面里的 `#mesh-pair=` / `#mesh-hub=` 片段加载时进入根级确认弹窗并立即用 `history.replaceState` 清除片段，POST 只在用户点击确认后发出；若解析出的地址与当前页面同源（名片指向本机），弹窗提供「复制连接名片」按钮供发给另一台机器，禁止在本机自配对。
- 推翻它的条件：出现一个双方都能拨到的汇点，把名片换成一次性会话码，并且导入方能自己完成认领。
