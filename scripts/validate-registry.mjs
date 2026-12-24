#!/usr/bin/env node
import { access, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  REPOSITORY_ROOT, loadSchemas, readRegistryEntries, validateRegistryIndex
} from './registry-lib.mjs'

export async function validateRepository(root = REPOSITORY_ROOT, { checkIndex = false } = {}) {
  const issues = []
  let schemas
  try { schemas = await loadSchemas(root) }
  catch (error) { return { count: 0, issues: [{ path: 'schema', message: error instanceof Error ? error.message : 'Schema 加载失败' }] } }
  const loaded = await readRegistryEntries(root, schemas.registrySchema)
  issues.push(...loaded.issues)
  const indexPath = resolve(root, 'registry/index.json')
  let indexExists = true
  try { await access(indexPath) } catch { indexExists = false }
  if (!indexExists) {
    if (checkIndex || loaded.issues.length === 0) issues.push({ path: 'registry/index.json', message: '索引文件不存在' })
  } else if (loaded.issues.length === 0) {
    let rawIndex
    try { rawIndex = JSON.parse(await readFile(indexPath, 'utf8')) }
    catch (error) { issues.push({ path: 'registry/index.json', message: `JSON 解析失败：${error instanceof Error ? error.message : '未知错误'}` }) }
    if (rawIndex !== undefined) {
      const checked = validateRegistryIndex(rawIndex, loaded.entries, schemas.registrySchema, schemas.registrySchema)
      issues.push(...checked.issues.map(issue => ({ path: 'registry/index.json', message: `${issue.path}: ${issue.message}` })))
    }
  }
  return { count: loaded.entries.length, issues }
}

async function main() {
  const args = process.argv.slice(2)
  if (args.some(arg => arg !== '--check-index')) {
    console.error('用法：node scripts/validate-registry.mjs [--check-index]')
    process.exitCode = 1
    return
  }
  const result = await validateRepository(REPOSITORY_ROOT, { checkIndex: args.includes('--check-index') })
  if (result.issues.length > 0) {
    for (const issue of result.issues) console.error(`${issue.path}: ${issue.message}`)
    process.exitCode = 1
    return
  }
  console.log(`注册表校验通过(${result.count} 个条目)`)
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main().catch(error => {
    console.error(`注册表校验失败：${error instanceof Error ? error.message : '未知错误'}`)
    process.exitCode = 1
  })
}
