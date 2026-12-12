/**
 * Operations this machine runs in its own workspaces for a paired machine:
 * list a directory, read and write a file (text, or bytes for transfers). Every path is
 * resolved inside one registered workspace directory; a path that leaves it,
 * through `..` or a symbolic link, is refused.
 */
import { lstat, mkdir, open, readdir, realpath, stat, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { AioError } from './errors.ts'
import type { RemoteBytes, RemoteEntry, RemoteFile, RemoteListing, RemoteWrite, WorkspaceView } from './types.ts'

/** Entries returned for one directory listing. */
const MAX_ENTRIES = 1000

/**
 * Pick the workspace a caller names.
 * @param workspaces - this machine's workspaces.
 * @param name - workspace id, exact title (case-insensitive), or absolute path.
 * @returns the workspace.
 */
export function pickWorkspace(workspaces: readonly WorkspaceView[], name: string): WorkspaceView {
  const byId = workspaces.find(workspace => workspace.id === name || workspace.path === name)
  if (byId !== undefined) return byId
  const byTitle = workspaces.filter(workspace => workspace.title.toLowerCase() === name.toLowerCase())
  if (byTitle.length === 1 && byTitle[0] !== undefined) return byTitle[0]
  const known = workspaces.map(workspace => workspace.title).join(', ')
  if (byTitle.length > 1) throw new AioError('invalid-input', `Several workspaces are titled "${name}"; name one by its id.`)
  throw new AioError('not-found', `No workspace "${name}" on this machine. Workspaces: ${known === '' ? '(none)' : known}.`)
}

function inside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel) && rel.split(sep)[0] !== '..')
}

function outside(path: string): AioError {
  return new AioError('outside-workspace', `The path "${path}" leaves the workspace directory.`)
}

/**
 * Resolve a workspace-relative path, following symbolic links of the parts that exist.
 * @param root - canonical workspace directory.
 * @param path - workspace-relative path; absolute paths must already lie inside the workspace.
 * @returns the absolute target (its existing part canonical) and its workspace-relative spelling.
 */
export async function resolveInside(root: string, path: string): Promise<{ absolute: string; relativePath: string }> {
  const canonicalRoot = await realpath(root)
  const requested = resolve(canonicalRoot, path === '' ? '.' : path)
  if (!inside(canonicalRoot, requested)) throw outside(path)
  // Walk up to the deepest existing ancestor and canonicalise it, so a link inside the workspace cannot point out.
  let existing = requested
  const rest: string[] = []
  for (;;) {
    try {
      await lstat(existing)
      break
    } catch {
      const parent = dirname(existing)
      if (parent === existing) throw outside(path)
      rest.unshift(existing.slice(parent.length + (parent.endsWith(sep) ? 0 : 1)))
      existing = parent
    }
  }
  const canonical = join(await realpath(existing), ...rest)
  if (!inside(canonicalRoot, canonical)) throw outside(path)
  return { absolute: canonical, relativePath: relative(canonicalRoot, canonical) || '.' }
}

/**
 * List a directory.
 * @param root - workspace directory.
 * @param path - workspace-relative directory.
 * @returns its entries, directories first.
 */
export async function listDirectory(root: string, path: string): Promise<RemoteListing> {
  const { absolute, relativePath } = await resolveInside(root, path)
  let names: string[]
  try {
    names = await readdir(absolute)
  } catch (error) {
    throw new AioError('not-found', `"${relativePath}" is not a readable directory.`, { cause: error })
  }
  names.sort((a, b) => a.localeCompare(b))
  const entries: RemoteEntry[] = []
  for (const name of names.slice(0, MAX_ENTRIES)) {
    const info = await lstat(join(absolute, name)).catch(() => undefined)
    if (info === undefined) continue
    entries.push(info.isDirectory()
      ? { name, kind: 'directory' }
      : info.isFile() ? { name, kind: 'file', size: info.size } : { name, kind: 'other' })
  }
  entries.sort((a, b) => Number(b.kind === 'directory') - Number(a.kind === 'directory'))
  return { path: relativePath, entries, truncated: names.length > MAX_ENTRIES }
}

/**
 * Read part of a text file.
 * @param root - workspace directory.
 * @param path - workspace-relative file.
 * @param offset - first byte to read.
 * @param maxBytes - most bytes to return.
 * @returns the text and how much of the file it covers.
 */
export async function readTextFile(root: string, path: string, offset: number, maxBytes: number): Promise<RemoteFile> {
  const { absolute, relativePath } = await resolveInside(root, path)
  const info = await stat(absolute).catch((error: unknown) => {
    throw new AioError('not-found', `"${relativePath}" does not exist.`, { cause: error })
  })
  if (!info.isFile()) throw new AioError('invalid-input', `"${relativePath}" is not a file.`)
  const start = Math.min(Math.max(0, offset), info.size)
  const length = Math.min(maxBytes, info.size - start)
  const handle = await open(absolute, 'r')
  try {
    const buffer = Buffer.alloc(length)
    const { bytesRead } = await handle.read(buffer, 0, length, start)
    const bytes = buffer.subarray(0, bytesRead)
    if (bytes.includes(0)) throw new AioError('invalid-input', `"${relativePath}" is a binary file.`)
    return {
      path: relativePath,
      content: bytes.toString('utf8'),
      offset: start,
      totalBytes: info.size,
      truncated: start + bytesRead < info.size,
    }
  } finally {
    await handle.close()
  }
}

/**
 * Create or replace a text file, creating missing directories.
 * @param root - workspace directory.
 * @param path - workspace-relative file.
 * @param content - the whole new content.
 * @returns what was written.
 */
export async function writeTextFile(root: string, path: string, content: string): Promise<RemoteWrite> {
  return await writeBytes(root, path, Buffer.from(content, 'utf8'))
}

/**
 * Create or replace a file with bytes, creating missing directories.
 * @param root - workspace directory.
 * @param path - workspace-relative file.
 * @param bytes - the whole new content.
 * @returns what was written.
 */
export async function writeBytes(root: string, path: string, bytes: Buffer): Promise<RemoteWrite> {
  const { absolute, relativePath } = await resolveInside(root, path)
  if (relativePath === '.') throw new AioError('invalid-input', 'Name a file inside the workspace.')
  const existing = await stat(absolute).catch(() => undefined)
  if (existing !== undefined && !existing.isFile()) throw new AioError('invalid-input', `"${relativePath}" is not a file.`)
  await mkdir(dirname(absolute), { recursive: true })
  await writeFile(absolute, bytes)
  return { path: relativePath, bytes: bytes.length, created: existing === undefined }
}

/**
 * Read a whole file as bytes for a transfer.
 * @param root - workspace directory.
 * @param path - workspace-relative file.
 * @param maxBytes - largest file accepted.
 * @returns the bytes, base64-encoded.
 */
export async function readBytes(root: string, path: string, maxBytes: number): Promise<RemoteBytes> {
  const { absolute, relativePath } = await resolveInside(root, path)
  const info = await stat(absolute).catch((error: unknown) => {
    throw new AioError('not-found', `"${relativePath}" does not exist.`, { cause: error })
  })
  if (!info.isFile()) throw new AioError('invalid-input', `"${relativePath}" is not a file.`)
  if (info.size > maxBytes) throw new AioError('too-large', `"${relativePath}" has ${info.size} bytes; the transfer limit is ${maxBytes}.`)
  const handle = await open(absolute, 'r')
  try {
    const bytes = await handle.readFile()
    return { path: relativePath, data: bytes.toString('base64'), size: bytes.length }
  } finally {
    await handle.close()
  }
}
