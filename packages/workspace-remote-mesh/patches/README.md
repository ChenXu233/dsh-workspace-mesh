# patches

对 `../vendor/ui-workspace` 的改动，一个主题一个 `.patch`，用 `git diff` 生成（路径相对仓库根）。

改完 vendor 里的文件后：

```sh
git diff -- packages/workspace-remote-mesh/vendor > packages/workspace-remote-mesh/patches/<主题>.patch
git checkout -- packages/workspace-remote-mesh/vendor
node scripts/vendor-upstream.mjs --check
```

规则：**vendor 目录永远保持上游原样**。手工改 vendor 而不落补丁，下一次 re-vendor 会静默丢掉改动，所以脚本会把补丁当作唯一真相。

当前补丁：

- `01-remote-rows.patch` —— 在官方 `Rows.tsx` / `tree.ts` / `Rows.module.css` 里加只服务远程段的 `RemoteProjectRowItem` 变体：前置折叠三角与地球图标、可选 `@机器名` 后缀（`showMachineSuffix={false}` 时隐藏，供机器分组行下的三级工作区使用）、`indentPx` 行缩进、悬浮卡写机器与远端路径（`copyLabel` / `copiedLabel` 可传自定义复制文案，缺省回退 `hover.copied`）、`+` 新建远端会话按钮（`onCreateSession`），行支持 Tab 聚焦与 Enter/Space/方向键；`tree.ts` 的远程标记带 `status` 三态字段；样式规则限定在 `.remoteRow` / `.remoteSessionItem` 下，官方 `ProjectRowItem` 与官方段不经过它。
- `02-directory-browser-context.patch` —— 给 vendor 的 `DirectoryBrowser` 加可选上下文带（顶部目标机器栏、底部目标目录与名称摘要栏）、`confirmDisabled` 与 `onTargetPathChange` 回调，供远程添加弹窗使用；未传这些 props 时渲染与上游一致。