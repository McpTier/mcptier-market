#!/usr/bin/env node
import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  REPOSITORY_ROOT, buildRegistryIndex, loadSchemas, readRegistryEntries
} from './registry-lib.mjs'

export async function buildIndexFile(root = REPOSITORY_ROOT) {
  const { registrySchema } = await loadSchemas(root)
  const { entries, issues } = await readRegistryEntries(root, registrySchema)
  if (issues.length > 0) {
    throw new Error(issues.map(issue => `${issue.path}: ${issue.message}`).join('\n'))
  }
  const index = buildRegistryIndex(entries, registrySchema)
  const output = `${JSON.stringify(index, null, 2)}\n`
  await writeFile(resolve(root, 'registry/index.json'), output, 'utf8')
  return output
}

async function main() {
  try {
    await buildIndexFile(REPOSITORY_ROOT)
    console.log('索引生成完成')
  } catch (error) {
    console.error(`索引生成失败：${error instanceof Error ? error.message : '未知错误'}`)
    process.exitCode = 1
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main()
