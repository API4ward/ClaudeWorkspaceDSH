/** Workspace file operations stay inside the workspace, whatever path or link they are given. */
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listDirectory, pickWorkspace, readBytes, readTextFile, resolveInside, writeBytes, writeTextFile } from '../src/ops.ts'

const roots: string[] = []
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }) })

async function fixture(): Promise<{ root: string; workspace: string; outside: string }> {
  const root = await mkdtemp(join(tmpdir(), 'aio-ops-'))
  roots.push(root)
  const workspace = join(root, 'ws')
  const outside = join(root, 'outside')
  await mkdir(join(workspace, 'src'), { recursive: true })
  await mkdir(outside)
  await writeFile(join(workspace, 'src', 'a.txt'), 'hello world')
  await writeFile(join(outside, 'secret.txt'), 'secret')
  await symlink(outside, join(workspace, 'escape'))
  return { root, workspace, outside }
}

describe('resolveInside', () => {
  it('refuses `..`, absolute paths elsewhere, and links that point out', async () => {
    const { workspace, outside } = await fixture()
    await expect(resolveInside(workspace, '../outside/secret.txt')).rejects.toMatchObject({ code: 'outside-workspace' })
    await expect(resolveInside(workspace, join(outside, 'secret.txt'))).rejects.toMatchObject({ code: 'outside-workspace' })
    await expect(resolveInside(workspace, 'escape/secret.txt')).rejects.toMatchObject({ code: 'outside-workspace' })
    await expect(resolveInside(workspace, 'escape/new/file.txt')).rejects.toMatchObject({ code: 'outside-workspace' })
    await expect(resolveInside(workspace, 'src/new/deeper.txt')).resolves.toMatchObject({ relativePath: join('src', 'new', 'deeper.txt') })
    await expect(resolveInside(workspace, '')).resolves.toMatchObject({ relativePath: '.' })
  })
})

describe('file operations', () => {
  it('lists, reads in parts, writes, and moves bytes', async () => {
    const { workspace } = await fixture()
    const listing = await listDirectory(workspace, '.')
    expect(listing.entries.map(e => [e.name, e.kind])).toEqual([['src', 'directory'], ['escape', 'other']])
    expect(await readTextFile(workspace, 'src/a.txt', 6, 3)).toMatchObject({ content: 'wor', offset: 6, totalBytes: 11, truncated: true })
    expect(await writeTextFile(workspace, 'notes/n.md', '# hi')).toEqual({ path: join('notes', 'n.md'), bytes: 4, created: true })
    expect(await writeTextFile(workspace, 'notes/n.md', '# hi!')).toMatchObject({ created: false })
    expect(await readFile(join(workspace, 'notes', 'n.md'), 'utf8')).toBe('# hi!')
    const bytes = await readBytes(workspace, 'src/a.txt', 100)
    expect(Buffer.from(bytes.data, 'base64').toString()).toBe('hello world')
    await expect(readBytes(workspace, 'src/a.txt', 5)).rejects.toMatchObject({ code: 'too-large' })
    await writeBytes(workspace, 'bin/x', Buffer.from([0, 1, 2]))
    await expect(readTextFile(workspace, 'bin/x', 0, 10)).rejects.toMatchObject({ code: 'invalid-input' })
    await expect(readTextFile(workspace, 'missing.txt', 0, 10)).rejects.toMatchObject({ code: 'not-found' })
    await expect(listDirectory(workspace, 'missing')).rejects.toMatchObject({ code: 'not-found' })
    await expect(writeTextFile(workspace, '.', 'x')).rejects.toMatchObject({ code: 'invalid-input' })
    await expect(writeTextFile(workspace, 'src', 'x')).rejects.toMatchObject({ code: 'invalid-input' })
  })

  it('picks a workspace by id, path, or unique title', () => {
    const list = [
      { id: 'w1', title: 'App', path: '/a', sessionCount: 0 },
      { id: 'w2', title: 'Docs', path: '/b', sessionCount: 0 },
      { id: 'w3', title: 'docs', path: '/c', sessionCount: 0 },
    ]
    expect(pickWorkspace(list, 'w1').path).toBe('/a')
    expect(pickWorkspace(list, '/b').id).toBe('w2')
    expect(pickWorkspace(list, 'app').id).toBe('w1')
    expect(() => pickWorkspace(list, 'DOCS')).toThrow(/Several/)
    expect(() => pickWorkspace(list, 'nope')).toThrow(/App, Docs, docs/)
  })
})
