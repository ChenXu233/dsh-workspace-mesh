# 参考：数字基线

> **状态**：现行
> **日期**：2026-11-01
> **读者**：需要在文档里引用规模数字的人
> **口径**：每条注明测量日期与范围；引用时从下表复制**口径名称**，不要自己重述

同一批数字在不同时间、不同范围测出来必然不同。所以数字只在这张表里出现一次，其他文档引用口径名称。

| 口径名称 | 值 | 范围 | 测量日期 | 复现 |
| --- | --- | --- | --- | --- |
| 用例数 | 218 | `packages/remote-mesh/lib-test/test/*.test.js` 全部用例 | 2026-12-22 | `pnpm --filter dsh-workspace-mesh test` |
| 测试文件数 | 22 | `packages/remote-mesh/test/*.ts` | 2026-12-22 | `ls packages/remote-mesh/test/*.ts` |
| host 半区 TS 行数 | 10520 | `packages/remote-mesh/src/**/*.ts`，含生成文件 `config-envelope.gen.ts` 与共用的 `src/graph/` | 2026-12-22 | `find src -name '*.ts' \\| xargs wc -l`（包目录下） |
| client bundle 行数 | 11818 | `packages/remote-mesh/client/client.js`（esbuild 构建产物，含内联的画布库与随附许可证） | 2026-12-22 | `wc -l < client/client.js`（包目录下） |

使用规则：

1. 文档里要写「测试多少条」时，写「用例数（见 baselines.md）」，不要抄数字。
2. 数字变了就更新这张表并改日期；不要在别处追加一行「现在是 84」。
3. 只收会被文档引用的数字。源码里能一眼看到的不进表。
