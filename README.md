# McpTier 市场索引

本仓是 McpTier MCP 服务市场的**唯一索引定位**。聚合索引固定为
[`registry/index.json`](registry/index.json)，由 `registry/*.json` 条目确定性生成，不手工编辑。
当前索引包含已发布的 `browser-mcp@0.1.4`；只有证据完整并通过校验的条目才能进入索引。

## 目录结构

```text
registry/            一服务一条目，以及生成的聚合 index.json
schema/              Manifest 与注册表 JSON Schema（draft 2020-12）
scripts/             无第三方依赖的校验和索引生成脚本
test/                node:test 契约与失败场景测试
staging/             默认忽略的临时材料
.github/workflows/    无需 npm install 的 CI 校验
PROJECT.md           本仓职责、命令、领域约定与加严规则
```

## 上架流程

1. **服务仓 manifest**：在服务仓提交根目录 `mcptier.json`，名称与仓库短名一致，版本为 semver。
2. **测试与冒烟**：服务仓测试通过，并真实启动服务完成 `initialize` 与 `tools/list` 握手。
3. **npm OIDC/provenance**：通过 OIDC 发布 `@mcptier/<name>@<version>`，保留来源证明并记录 npm integrity。
4. **索引 PR**：在本仓新增 `registry/<name>.json`，填写不可变 manifest URL、标签、完整提交 SHA、摘要与发布时间。
5. **脚本生成 index**：运行 `node scripts/build-index.mjs`，只提交脚本生成的 `registry/index.json`。
6. **所有者合并**：全部检查通过后，由仓库所有者审阅并合并；任何未验证记录不得标记为 `published`。

## 消费方式

消费者读取 `registry/index.json`，按 `name` 查找条目。索引不包含 `install`，安装命令由契约确定：

```sh
npx -y @mcptier/<name>@<version>
```

消费者可用 `manifestUrl` 获取不可变清单，并用 `manifestSha256` 校验原始字节；npm 包应使用
`npmPackage` 与 `npmIntegrity` 验证分发完整性。不要从 `main` 分支读取生产元数据。

## 版本与下架策略

- 每个服务在索引中只保留当前版本；新版本必须严格递增，并重新验证 manifest、npm 包与完整性元数据。
- 同版本仅在**完整 payload 完全相同**时幂等；任何字段变化都视为新发布证据，不能覆盖同版本记录。
- 已发布条目可通过 PR 将 `status` 改为 `deprecated`，保留元数据供存量消费者审计。
- 紧急下架先移除或弃用条目并生成索引，再在服务仓与 npm 侧处置；不得通过回退版本或改指向 `main` 隐藏问题。

## 信任边界

- 本仓校验结构、跨字段绑定和索引一致性，**不**代表远端 manifest 或 npm 制品一定存在。
- 发布门禁必须实际拉取不可变 manifest、核对 SHA-256，并验证 npm OIDC/provenance 与 integrity。
- CI 的 `contents:read` 与固定 SHA action 只保护校验执行环境；索引合并仍依赖所有者审阅。
- 安装与运行 MCP 服务会执行第三方代码。消费者应固定版本、核对来源和完整性，并遵循最小权限原则。
- 完整字段与不可变 URL 规则见 [`registry/README.md`](registry/README.md)。
