# 项目指南（McpTier/mcptier-market）

本文件由本仓自由维护，不受 `McpTier/mcptier-gov` 自动覆盖。组织级治理基线与只读边界见
[AGENTS.md](AGENTS.md)；不得修改受管文件。

## 本仓职责

维护 McpTier 市场的唯一聚合索引与逐服务注册条目。服务实现、Manifest 发布、npm 发布和冒烟测试均在服务仓或发布门禁完成；本仓只记录已验证的扁平元数据，并提供离线结构校验与确定性索引生成。

## 命令

要求 Node.js 24，无第三方运行依赖，无需 `npm install`。

```sh
node scripts/validate-registry.mjs                  # 校验条目与现有索引
node scripts/validate-registry.mjs --check-index    # 要求索引存在且完全一致
node scripts/build-index.mjs                        # 确定性生成 registry/index.json
node --test test/*.test.mjs                         # 契约测试
```

## 目录职责

- `registry/<name>.json`：一个服务一条目，文件名必须等于 `name`。
- `registry/index.json`：脚本生成视图，按 `name` 升序，不含 `install`。
- `schema/`：`mcptier.json` 与注册表的 draft 2020-12 Schema。
- `scripts/registry-lib.mjs`：Schema 校验、语义绑定、规范化与索引构建。
- `test/`：正例、负例、排序、确定性与索引一致性测试。
- `staging/`：临时材料；除 `staging/README.md` 外不进入正式变更。

## 领域约定

- `apiVersion` 固定为 `mcptier/v1`；服务名使用小写 kebab-case。
- `repository` 固定为 `McpTier/<name>`，npm 包固定为 `@mcptier/<name>`。
- `gitTag` 固定为 `v<version>`；`gitCommit` 为 40 或 64 位完整提交 ID。
- `manifestUrl` 只能指向 `raw.githubusercontent.com` 上当前仓库的 `v<semver>` 或完整提交 SHA，且 ref 与对应元数据一致。
- `publishedAt` 使用有效 UTC ISO-8601；空索引的 `generatedAt` 为 `1970-01-01T00:00:00Z`。
- `npmIntegrity` 以 `sha512-` 开头，`manifestSha256` 为 64 位十六进制。
- `install` 必须精确为 `{command:"npx",args:["-y","@mcptier/<name>@<version>"]}`；索引条目不含该字段。

## 加严规则

- 禁止手工修改 `registry/index.json`；变更条目后必须运行生成脚本。
- 禁止新增未验证的 `published` 记录，禁止使用 `main` 等可变 ref。
- 同版本仅接受完整 payload 完全相同的幂等结果；发布门禁负责核验远端证据。
- 新增或修改 Schema、校验脚本时，必须同时补充测试；不得通过放宽校验掩盖失败。
- CI 不安装依赖，action 必须固定完整 SHA，权限仅 `contents:read`。
- 禁止外部自动审批、AI 自动署名及伪造测试、发布、审批或合并证据。
