import test from 'node:test'
import assert from 'node:assert/strict'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import {
  ENTRY_FIELDS, EPOCH_TIMESTAMP, REPOSITORY_ROOT, buildRegistryIndex,
  isSameVersionIdempotent, loadSchemas, validateAgainstSchema,
  validateRegistryEntry, validateRegistryIndex
} from '../scripts/registry-lib.mjs'
import { buildIndexFile } from '../scripts/build-index.mjs'
import { validateRepository } from '../scripts/validate-registry.mjs'

const { manifestSchema, registrySchema } = await loadSchemas()

function makeEntry(overrides = {}) {
  return {
    apiVersion: 'mcptier/v1',
    name: 'alpha-mcp',
    version: '1.2.3',
    status: 'published',
    summary: 'Alpha MCP service',
    repository: 'McpTier/alpha-mcp',
    manifestUrl: 'https://raw.githubusercontent.com/McpTier/alpha-mcp/v1.2.3/mcptier.json',
    publishedAt: '2026-12-24T01:02:03Z',
    npmPackage: '@mcptier/alpha-mcp',
    npmIntegrity: 'sha512-YWxwaGE=',
    gitTag: 'v1.2.3',
    gitCommit: 'a'.repeat(40),
    manifestSha256: 'b'.repeat(64),
    install: { command: 'npx', args: ['-y', '@mcptier/alpha-mcp@1.2.3'] },
    ...overrides
  }
}

function assertValid(value, schema) {
  const checked = validateRegistryEntry(value, schema)
  assert.equal(checked.ok, true, checked.issues.map(issue => `${issue.path}: ${issue.message}`).join('\n'))
  return checked.entry
}

test('JSON Schema 使用 draft 2020-12 且顶层禁止额外字段', () => {
  for (const schema of [manifestSchema, registrySchema]) {
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema')
    assert.equal(schema.additionalProperties, false)
    assert.ok(Array.isArray(schema.required) && schema.required.length > 0)
  }
})

test('合法 Manifest 与注册条目通过 Schema 和语义校验', () => {
  const manifest = {
    apiVersion: 'mcptier/v1',
    kind: 'McpServer',
    metadata: { name: 'alpha-mcp', version: '1.2.3', description: 'Alpha service' },
    spec: { transport: 'stdio', runtime: 'node', command: 'node', args: ['index.js'], entry: 'index.js' }
  }
  assert.deepEqual(validateAgainstSchema(manifest, manifestSchema), [])
  assertValid(makeEntry(), registrySchema)
  assertValid(makeEntry({
    manifestUrl: `https://raw.githubusercontent.com/McpTier/alpha-mcp/${'c'.repeat(64)}/mcptier.json`,
    gitCommit: 'c'.repeat(64),
    status: 'deprecated'
  }), registrySchema)
})

test('每个 flat 字段都是必填项', () => {
  for (const field of ENTRY_FIELDS) {
    const value = makeEntry()
    delete value[field]
    const checked = validateRegistryEntry(value, registrySchema)
    assert.equal(checked.ok, false, `${field} 缺失时应失败`)
    assert.ok(checked.issues.some(issue => issue.path === field), `${field} 错误应指出字段路径`)
  }
})

test('错误 install、额外字段与无效日期被拒绝', () => {
  const variants = [
    makeEntry({ install: { command: 'npm', args: ['-y', '@mcptier/alpha-mcp@1.2.3'] } }),
    makeEntry({ install: { command: 'npx', args: ['-y', 'alpha-mcp'] } }),
    makeEntry({ install: { command: 'npx', args: ['-y', '@mcptier/alpha-mcp@1.2.3'], cwd: '.' } }),
    makeEntry({ source: { repository: 'McpTier/alpha-mcp' } }),
    makeEntry({ publishedAt: '2026-02-30T00:00:00Z' })
  ]
  for (const value of variants) assert.equal(validateRegistryEntry(value, registrySchema).ok, false)
})

test('main URL 与标签/提交 ref 不匹配被拒绝', () => {
  const cases = [
    makeEntry({ manifestUrl: 'https://raw.githubusercontent.com/McpTier/alpha-mcp/main/mcptier.json' }),
    makeEntry({ manifestUrl: 'https://raw.githubusercontent.com:443/McpTier/alpha-mcp/v1.2.3/mcptier.json' }),
    makeEntry({ manifestUrl: 'https://raw.githubusercontent.com/McpTier/alpha-mcp/v1.2.3/mcptier.json?ref=main' }),
    makeEntry({ gitTag: 'v1.2.4' }),
    makeEntry({
      manifestUrl: `https://raw.githubusercontent.com/McpTier/alpha-mcp/${'a'.repeat(40)}/mcptier.json`,
      gitCommit: 'd'.repeat(40)
    })
  ]
  for (const value of cases) {
    const checked = validateRegistryEntry(value, registrySchema)
    assert.equal(checked.ok, false)
    assert.ok(checked.issues.some(issue => issue.path === 'manifestUrl' || issue.path === 'gitTag'))
  }
})

test('仓库与 npm 包必须绑定 name', () => {
  assert.equal(validateRegistryEntry(makeEntry({ repository: 'McpTier/other' }), registrySchema).ok, false)
  assert.equal(validateRegistryEntry(makeEntry({ npmPackage: '@mcptier/other' }), registrySchema).ok, false)
})

test('索引按 name 升序、取最大 publishedAt 且不含 install', () => {
  const alpha = makeEntry({ publishedAt: '2026-12-24T02:00:00Z' })
  const zeta = makeEntry({
    name: 'zeta-mcp', repository: 'McpTier/zeta-mcp', npmPackage: '@mcptier/zeta-mcp',
    manifestUrl: 'https://raw.githubusercontent.com/McpTier/zeta-mcp/v1.2.3/mcptier.json',
    publishedAt: '2026-12-23T02:00:00Z',
    install: { command: 'npx', args: ['-y', '@mcptier/zeta-mcp@1.2.3'] }
  })
  const index = buildRegistryIndex([zeta, alpha], registrySchema)
  assert.deepEqual(index.entries.map(entry => entry.name), ['alpha-mcp', 'zeta-mcp'])
  assert.equal(index.generatedAt, alpha.publishedAt)
  assert.equal(Object.hasOwn(index.entries[0], 'install'), false)
  assert.equal(Object.hasOwn(index.entries[0], 'apiVersion'), false)
})

test('空索引使用纪元时间且可通过校验', () => {
  const index = buildRegistryIndex([], registrySchema)
  assert.equal(index.generatedAt, EPOCH_TIMESTAMP)
  assert.deepEqual(index.entries, [])
  assert.equal(validateRegistryIndex(index, [], registrySchema, registrySchema).ok, true)
})

test('同版本仅完整 payload 相同才幂等', () => {
  const current = makeEntry()
  assert.equal(isSameVersionIdempotent(current, structuredClone(current), registrySchema).idempotent, true)
  assert.equal(isSameVersionIdempotent(current, makeEntry({ summary: 'Changed' }), registrySchema).idempotent, false)
  assert.equal(isSameVersionIdempotent(current, makeEntry({ version: '1.2.4' }), registrySchema).idempotent, false)
})

test('排序、generatedAt 与条目内容不一致都会使索引失败', () => {
  const alpha = makeEntry()
  const zeta = makeEntry({
    name: 'zeta-mcp', repository: 'McpTier/zeta-mcp', npmPackage: '@mcptier/zeta-mcp',
    manifestUrl: 'https://raw.githubusercontent.com/McpTier/zeta-mcp/v1.2.3/mcptier.json',
    install: { command: 'npx', args: ['-y', '@mcptier/zeta-mcp@1.2.3'] }
  })
  const entries = [alpha, zeta]
  const index = buildRegistryIndex(entries, registrySchema)
  const reversed = structuredClone(index)
  reversed.entries.reverse()
  assert.equal(validateRegistryIndex(reversed, entries, registrySchema, registrySchema).ok, false)
  assert.equal(validateRegistryIndex({ ...index, generatedAt: EPOCH_TIMESTAMP }, entries, registrySchema, registrySchema).ok, false)
  const stale = structuredClone(index)
  stale.entries[0].summary = 'Stale'
  assert.equal(validateRegistryIndex(stale, entries, registrySchema, registrySchema).ok, false)
})

test('临时正例可重复生成零 diff，破坏 install 后校验失败', async () => {
  const root = await mkdtemp(join(REPOSITORY_ROOT, 'staging', 'registry-test-'))
  try {
    await mkdir(resolve(root, 'schema'))
    await mkdir(resolve(root, 'registry'))
    await copyFile(resolve(REPOSITORY_ROOT, 'schema/mcptier.schema.json'), resolve(root, 'schema/mcptier.schema.json'))
    await copyFile(resolve(REPOSITORY_ROOT, 'schema/registry.schema.json'), resolve(root, 'schema/registry.schema.json'))
    await writeFile(resolve(root, 'registry/zeta-mcp.json'), JSON.stringify(makeEntry({
      name: 'zeta-mcp', repository: 'McpTier/zeta-mcp', npmPackage: '@mcptier/zeta-mcp',
      manifestUrl: 'https://raw.githubusercontent.com/McpTier/zeta-mcp/v1.2.3/mcptier.json',
      publishedAt: '2026-12-23T00:00:00Z',
      install: { command: 'npx', args: ['-y', '@mcptier/zeta-mcp@1.2.3'] }
    })))
    await writeFile(resolve(root, 'registry/alpha-mcp.json'), JSON.stringify(makeEntry()))
    const first = await buildIndexFile(root)
    const second = await buildIndexFile(root)
    assert.equal(second, first)
    assert.equal(await readFile(resolve(root, 'registry/index.json'), 'utf8'), first)
    const valid = await validateRepository(root, { checkIndex: true })
    assert.equal(valid.issues.length, 0)
    const broken = makeEntry({ install: { command: 'npx', args: ['-y', 'wrong'] } })
    await writeFile(resolve(root, 'registry/alpha-mcp.json'), JSON.stringify(broken))
    const invalid = await validateRepository(root, { checkIndex: true })
    assert.ok(invalid.issues.some(issue => issue.path === 'registry/alpha-mcp.json' && issue.message.includes('install')))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
