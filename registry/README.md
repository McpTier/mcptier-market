# 注册表条目规范

`registry/<name>.json` 是单服务的事实源；`registry/index.json` 是脚本生成的聚合视图。两者使用
`mcptier/v1`，条目采用扁平字段，不接受 `source`、`npm` 等旧嵌套结构或未知字段。

## 字段

| 字段 | 规范 |
| --- | --- |
| `apiVersion` | 固定 `mcptier/v1` |
| `name` | 小写 kebab-case，与文件名、仓库短名一致 |
| `version` | semver，新版本必须严格递增 |
| `status` | `published` 或 `deprecated` |
| `summary` | 非空服务摘要 |
| `repository` | 固定 `McpTier/<name>` |
| `manifestUrl` | 当前仓库不可变 raw Manifest URL |
| `publishedAt` | 有效 UTC ISO-8601 时间 |
| `npmPackage` | 固定 `@mcptier/<name>` |
| `npmIntegrity` | npm SRI，必须以 `sha512-` 开头 |
| `gitTag` | 固定 `v<version>` |
| `gitCommit` | 40 或 64 位十六进制完整提交 ID |
| `manifestSha256` | Manifest 原始字节的 64 位十六进制 SHA-256 |
| `install` | 精确为 `{"command":"npx","args":["-y","@mcptier/<name>@<version>"]}` |

聚合索引保留服务元数据，`apiVersion` 仅出现在索引顶层，条目内不含 `install`，并按 `name` 升序排列。

## 不可变 URL

`manifestUrl` 仅接受以下两种形式，且不得包含查询参数、片段、端口或用户信息：

```text
https://raw.githubusercontent.com/McpTier/<name>/v<semver>/mcptier.json
https://raw.githubusercontent.com/McpTier/<name>/<40-or-64-hex-commit>/mcptier.json
```

标签 URL 的 ref 必须等于 `gitTag`；提交 URL 的 ref 必须等于 `gitCommit`。`gitTag` 始终等于
`v<version>`。`main`、分支名、短 SHA 与可变地址均不合法。

## 完整性元数据

- `manifestSha256` 用于校验所拉取 Manifest 的原始字节，不是 JSON 重新序列化后的摘要。
- `npmIntegrity` 用于校验 npm 分发制品；发布门禁必须同时核对 OIDC/provenance。
- 结构校验不能证明远端资源存在。合并前必须由发布门禁实际获取并验证这些证据。

## 幂等与索引生成

同版本条目只有在完整 payload 完全相同时才可幂等保留；任何字段差异都必须拒绝或作为新版本重新发布。
运行 `node scripts/build-index.mjs` 生成索引。`generatedAt` 取条目最大 `publishedAt`，空仓固定为
`1970-01-01T00:00:00Z`，因此重复执行不会产生时间漂移或 diff。
