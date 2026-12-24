import { readFile, readdir } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'

export const REPOSITORY_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')

export const REGISTRY_API_VERSION = 'mcptier/v1'
export const EPOCH_TIMESTAMP = '1970-01-01T00:00:00Z'
export const ENTRY_FIELDS = [
  'apiVersion', 'name', 'version', 'status', 'summary', 'repository',
  'manifestUrl', 'publishedAt', 'npmPackage', 'npmIntegrity', 'gitTag',
  'gitCommit', 'manifestSha256', 'install'
]
export const INDEX_ENTRY_FIELDS = ENTRY_FIELDS.filter(field => field !== 'apiVersion' && field !== 'install')
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/
const NAME_RE = /^[a-z0-9][a-z0-9-]*$/
const SHA_RE = /^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/

export const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
export const isValidSemver = value => typeof value === 'string' && SEMVER_RE.test(value)

export function isValidTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value)) return false
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) return false
  const date = new Date(parsed)
  const fraction = /\.(\d+)Z$/.exec(value)?.[1] ?? ''
  return date.getUTCFullYear() === Number(value.slice(0, 4)) &&
    date.getUTCMonth() + 1 === Number(value.slice(5, 7)) &&
    date.getUTCDate() === Number(value.slice(8, 10)) &&
    date.getUTCHours() === Number(value.slice(11, 13)) &&
    date.getUTCMinutes() === Number(value.slice(14, 16)) &&
    date.getUTCSeconds() === Number(value.slice(17, 19)) &&
    date.getUTCMilliseconds() === Number((fraction + '000').slice(0, 3))
}

function resolveRef(root, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) return undefined
  return ref.slice(2).split('/').reduce((node, part) => {
    if (!isObject(node)) return undefined
    return node[part.replaceAll('~1', '/').replaceAll('~0', '~')]
  }, root)
}

function matchesType(value, type) {
  if (type === 'null') return value === null
  if (type === 'array') return Array.isArray(value)
  if (type === 'object') return isObject(value)
  if (type === 'integer') return Number.isInteger(value)
  return typeof value === type
}

function schemaPath(path, key) {
  return path ? `${path}.${key}` : key
}

/** Validate the JSON Schema 2020-12 keywords used by this repository's schemas. */
export function validateAgainstSchema(value, schema, root = schema, path = '') {
  const issues = []
  const fail = (at, message) => issues.push({ path: at || '$', message })
  if (schema === true) return issues
  if (schema === false) {
    fail(path, '该值不被 Schema 允许')
    return issues
  }
  if (!isObject(schema)) {
    fail(path, 'Schema 节点必须是对象或布尔值')
    return issues
  }
  if (schema.$ref !== undefined) {
    const target = resolveRef(root, schema.$ref)
    if (!target) fail(path, `无法解析 Schema 引用 ${schema.$ref}`)
    else issues.push(...validateAgainstSchema(value, target, root, path))
  }
  if (schema.type !== undefined) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type]
    if (!types.some(type => matchesType(value, type))) fail(path, `类型必须是 ${types.join(' | ')}`)
  }
  if (Object.hasOwn(schema, 'const') && !isDeepStrictEqual(value, schema.const)) fail(path, '必须等于指定常量')
  if (Array.isArray(schema.enum) && !schema.enum.some(item => isDeepStrictEqual(value, item))) {
    fail(path, `必须是 ${schema.enum.join(' | ')} 之一`)
  }
  if (Array.isArray(schema.allOf)) {
    for (const child of schema.allOf) issues.push(...validateAgainstSchema(value, child, root, path))
  }
  if (Array.isArray(schema.anyOf) && !schema.anyOf.some(child => validateAgainstSchema(value, child, root, path).length === 0)) {
    fail(path, '必须至少匹配一个允许的 Schema')
  }
  if (Array.isArray(schema.oneOf)) {
    const matches = schema.oneOf.filter(child => validateAgainstSchema(value, child, root, path).length === 0).length
    if (matches !== 1) fail(path, '必须且只能匹配一个允许的 Schema')
  }
  if (schema.not !== undefined && validateAgainstSchema(value, schema.not, root, path).length === 0) {
    fail(path, '不得匹配被排除的 Schema')
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && [...value].length < schema.minLength) fail(path, `长度不得小于 ${schema.minLength}`)
    if (schema.maxLength !== undefined && [...value].length > schema.maxLength) fail(path, `长度不得超过 ${schema.maxLength}`)
    if (schema.pattern !== undefined && !(new RegExp(schema.pattern, 'u')).test(value)) fail(path, `必须匹配 ${schema.pattern}`)
    if (schema.format === 'date-time' && !isValidTimestamp(value)) fail(path, '必须是有效的 UTC ISO-8601 时间')
    if (schema.format === 'uri') {
      try { new URL(value) } catch { fail(path, '必须是有效 URI') }
    }
  }
  if (Array.isArray(value)) {
    if (schema.minItems !== undefined && value.length < schema.minItems) fail(path, `至少需要 ${schema.minItems} 项`)
    if (schema.maxItems !== undefined && value.length > schema.maxItems) fail(path, `最多允许 ${schema.maxItems} 项`)
    if (schema.uniqueItems === true && new Set(value.map(item => JSON.stringify(item))).size !== value.length) fail(path, '数组项不得重复')
    const prefixLength = Array.isArray(schema.prefixItems) ? schema.prefixItems.length : 0
    if (schema.items === false && value.length > prefixLength) fail(path, '数组不得包含 prefixItems 之外的项')
    else if (isObject(schema.items) || schema.items === true) {
      value.forEach((item, index) => issues.push(...validateAgainstSchema(item, schema.items, root, `${path}[${index}]`)))
    }
    if (Array.isArray(schema.prefixItems)) {
      value.slice(0, schema.prefixItems.length).forEach((item, index) => {
        issues.push(...validateAgainstSchema(item, schema.prefixItems[index], root, `${path}[${index}]`))
      })
    }
  }
  if (isObject(value)) {
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(value, key)) fail(schemaPath(path, key), '缺少必填字段')
    }
    const properties = isObject(schema.properties) ? schema.properties : {}
    for (const [key, item] of Object.entries(value)) {
      if (Object.hasOwn(properties, key)) issues.push(...validateAgainstSchema(item, properties[key], root, schemaPath(path, key)))
      else if (schema.additionalProperties === false) fail(schemaPath(path, key), '不允许的额外字段')
      else if (isObject(schema.additionalProperties)) issues.push(...validateAgainstSchema(item, schema.additionalProperties, root, schemaPath(path, key)))
    }
  }
  return issues
}

export function getManifestRef(value, repository) {
  if (typeof value !== 'string' || typeof repository !== 'string') return undefined
  if (!/^https:\/\/raw\.githubusercontent\.com\/McpTier\/[a-z0-9][a-z0-9-]*\/[^/]+\/mcptier\.json$/.test(value)) return undefined
  let url
  try { url = new URL(value) } catch { return undefined }
  if (url.protocol !== 'https:' || url.hostname !== 'raw.githubusercontent.com' ||
      url.username || url.password || url.port || url.search || url.hash) return undefined
  const match = /^\/McpTier\/([a-z0-9][a-z0-9-]*)\/([^/]+)\/mcptier\.json$/.exec(url.pathname)
  if (!match || `McpTier/${match[1]}` !== repository) return undefined
  const ref = match[2]
  return /^[0-9a-fA-F]{40}$|^[0-9a-fA-F]{64}$/.test(ref) || (ref.startsWith('v') && isValidSemver(ref.slice(1)))
    ? ref
    : undefined
}

export function validateRegistryEntry(raw, entrySchema) {
  if (!isObject(raw)) return { ok: false, issues: [{ path: '$', message: '条目必须是 JSON 对象' }] }
  const issues = entrySchema ? validateAgainstSchema(raw, entrySchema) : []
  const fail = (path, message) => issues.push({ path, message })
  for (const field of ENTRY_FIELDS) {
    if (!Object.hasOwn(raw, field)) fail(field, '缺少必填字段')
  }
  for (const key of Object.keys(raw)) {
    if (!ENTRY_FIELDS.includes(key)) fail(key, '不允许的额外字段')
  }
  if (raw.apiVersion !== REGISTRY_API_VERSION) fail('apiVersion', `必须等于 ${REGISTRY_API_VERSION}`)
  if (typeof raw.name !== 'string' || !NAME_RE.test(raw.name)) fail('name', '必须是小写 kebab-case')
  if (!isValidSemver(raw.version)) fail('version', '必须是 semver')
  if (raw.status !== 'published' && raw.status !== 'deprecated') fail('status', '必须是 published 或 deprecated')
  if (typeof raw.summary !== 'string' || !raw.summary.trim()) fail('summary', '必须是非空字符串')
  if (typeof raw.repository !== 'string' || !/^McpTier\/[a-z0-9][a-z0-9-]*$/.test(raw.repository)) {
    fail('repository', '必须形如 McpTier/<name>')
  } else if (typeof raw.name === 'string' && raw.repository !== `McpTier/${raw.name}`) {
    fail('repository', '必须与条目 name 一致')
  }
  const ref = getManifestRef(raw.manifestUrl, raw.repository)
  if (!ref) fail('manifestUrl', '必须指向当前仓库 v<semver> 标签或完整提交 SHA 的不可变 raw Manifest URL')
  else if (ref.startsWith('v') && raw.gitTag !== ref) fail('manifestUrl', 'URL 标签必须与 gitTag 一致')
  else if (!ref.startsWith('v') && raw.gitCommit !== ref) fail('manifestUrl', 'URL 提交 SHA 必须与 gitCommit 一致')
  if (!isValidTimestamp(raw.publishedAt)) fail('publishedAt', '必须是有效的 UTC ISO-8601 时间')
  if (typeof raw.gitTag !== 'string' || !raw.gitTag.startsWith('v') || !isValidSemver(raw.gitTag.slice(1))) {
    fail('gitTag', '必须是 v<semver>')
  } else if (isValidSemver(raw.version) && raw.gitTag !== `v${raw.version}`) {
    fail('gitTag', '必须等于 v<version>')
  }
  if (typeof raw.gitCommit !== 'string' || !SHA_RE.test(raw.gitCommit)) fail('gitCommit', '必须是 40 或 64 位十六进制提交 ID')
  if (typeof raw.manifestSha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(raw.manifestSha256)) fail('manifestSha256', '必须是 64 位十六进制 SHA-256')
  if (typeof raw.npmPackage !== 'string' || raw.npmPackage !== `@mcptier/${raw.name}`) fail('npmPackage', `必须为 @mcptier/${raw.name}`)
  if (typeof raw.npmIntegrity !== 'string' || !raw.npmIntegrity.startsWith('sha512-')) fail('npmIntegrity', '必须以 sha512- 开头')
  const expectedArgs = isValidSemver(raw.version) && typeof raw.name === 'string' ? ['-y', `@mcptier/${raw.name}@${raw.version}`] : undefined
  if (!isObject(raw.install) || raw.install.command !== 'npx' || !Array.isArray(raw.install.args) ||
      Object.keys(raw.install).length !== 2 || !expectedArgs || !isDeepStrictEqual(raw.install.args, expectedArgs)) {
    fail('install', `必须精确为 {command:'npx',args:['-y','@mcptier/${raw.name}@${raw.version}']}`)
  }
  return { ok: issues.length === 0, issues, entry: issues.length === 0 ? raw : undefined }
}

export function normalizeRegistryEntry(raw, entrySchema) {
  const checked = validateRegistryEntry(raw, entrySchema)
  if (!checked.ok) return checked
  const entry = {}
  for (const field of ENTRY_FIELDS) entry[field] = field === 'install'
    ? { command: raw.install.command, args: [...raw.install.args] }
    : raw[field]
  return { ok: true, issues: [], entry }
}

export function isSameVersionIdempotent(current, next, entrySchema) {
  const left = normalizeRegistryEntry(current, entrySchema)
  const right = normalizeRegistryEntry(next, entrySchema)
  if (!left.ok || !right.ok) return { ok: false, idempotent: false, reason: '同版本比较要求两个条目均通过校验' }
  if (left.entry.name !== right.entry.name) return { ok: false, idempotent: false, reason: '条目 name 不一致' }
  if (left.entry.version !== right.entry.version) return { ok: true, idempotent: false, reason: '版本不同，不属于同版本幂等' }
  return { ok: true, idempotent: isDeepStrictEqual(left.entry, right.entry), reason: '同版本仅允许完整 payload 完全相同' }
}

export function generatedAtForEntries(entries) {
  if (entries.length === 0) return EPOCH_TIMESTAMP
  return entries.reduce((latest, entry) => {
    const delta = Date.parse(entry.publishedAt) - Date.parse(latest)
    return delta > 0 || (delta === 0 && entry.publishedAt > latest) ? entry.publishedAt : latest
  }, entries[0].publishedAt)
}

export function buildRegistryIndex(rawEntries, entrySchema) {
  const entries = []
  const issues = []
  rawEntries.forEach((raw, index) => {
    const checked = normalizeRegistryEntry(raw, entrySchema)
    if (!checked.ok) issues.push(...checked.issues.map(issue => ({ path: `entries[${index}].${issue.path}`, message: issue.message })))
    else entries.push(checked.entry)
  })
  if (issues.length > 0) throw new Error(issues.map(issue => `${issue.path}: ${issue.message}`).join('\n'))
  entries.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0)
  return {
    apiVersion: REGISTRY_API_VERSION,
    generatedAt: generatedAtForEntries(entries),
    entries: entries.map(entry => Object.fromEntries(INDEX_ENTRY_FIELDS.map(field => [field, entry[field]])))
  }
}

export function validateRegistryIndex(raw, entries, registrySchema, entrySchema) {
  const indexSchema = registrySchema?.$defs?.index ?? registrySchema
  const issues = registrySchema ? validateAgainstSchema(raw, indexSchema, registrySchema) : []
  if (!isObject(raw)) return { ok: false, issues: [{ path: '$', message: '索引必须是 JSON 对象' }] }
  const fail = (path, message) => issues.push({ path, message })
  let expected
  try { expected = buildRegistryIndex(entries, entrySchema) } catch (error) {
    return { ok: false, issues: [...issues, { path: 'entries', message: error instanceof Error ? error.message : '条目无效' }] }
  }
  if (!isValidTimestamp(raw.generatedAt)) fail('generatedAt', '必须是有效的 UTC ISO-8601 时间')
  else if (raw.generatedAt !== expected.generatedAt) fail('generatedAt', `必须等于条目最大 publishedAt（${expected.generatedAt}）`)
  if (!Array.isArray(raw.entries)) fail('entries', '必须是数组')
  else {
    const names = raw.entries.map(entry => isObject(entry) ? entry.name : undefined)
    if (names.some((name, index) => index > 0 && name <= names[index - 1])) fail('entries', '必须按 name 严格升序且不得重复')
    if (!isDeepStrictEqual(raw.entries, expected.entries)) fail('entries', '必须与 registry/*.json 生成的聚合条目完全一致')
  }
  if (!isDeepStrictEqual(raw, expected)) fail('$', '索引必须与脚本确定性生成结果完全一致')
  return { ok: issues.length === 0, issues }
}

export async function loadSchemas(root = REPOSITORY_ROOT) {
  const [manifestSchema, registrySchema] = await Promise.all([
    readFile(resolve(root, 'schema/mcptier.schema.json'), 'utf8').then(JSON.parse),
    readFile(resolve(root, 'schema/registry.schema.json'), 'utf8').then(JSON.parse)
  ])
  for (const [name, schema] of [['mcptier', manifestSchema], ['registry', registrySchema]]) {
    if (schema.$schema !== 'https://json-schema.org/draft/2020-12/schema' || schema.additionalProperties !== false) {
      throw new Error(`schema/${name}.schema.json 必须使用 draft 2020-12 且顶层 additionalProperties:false`)
    }
  }
  return { manifestSchema, registrySchema }
}

export async function readRegistryEntries(root, entrySchema) {
  const registryDir = resolve(root, 'registry')
  const files = (await readdir(registryDir, { withFileTypes: true }))
    .filter(item => item.isFile() && item.name.endsWith('.json') && item.name !== 'index.json')
    .map(item => item.name)
    .sort()
  const entries = []
  const issues = []
  const names = new Map()
  for (const file of files) {
    const path = `registry/${file}`
    let raw
    try { raw = JSON.parse(await readFile(resolve(registryDir, file), 'utf8')) }
    catch (error) { issues.push({ path, message: `JSON 解析失败：${error instanceof Error ? error.message : '未知错误'}` }); continue }
    const checked = validateRegistryEntry(raw, entrySchema)
    if (!checked.ok) {
      issues.push(...checked.issues.map(issue => ({ path, message: `${issue.path}: ${issue.message}` })))
      continue
    }
    if (file !== `${checked.entry.name}.json`) issues.push({ path, message: `文件名必须为 ${checked.entry.name}.json` })
    if (names.has(checked.entry.name)) issues.push({ path, message: `name 与 ${names.get(checked.entry.name)} 重复` })
    else names.set(checked.entry.name, path)
    entries.push(checked.entry)
  }
  return { entries, issues }
}
