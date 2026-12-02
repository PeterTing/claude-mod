/**
 * What QA finding how to start the app may read: its own worktree as the
 * path resolves, never a file that holds secrets by convention. Pure, but for
 * the stat it is given.
 */

/** A file name that holds secrets by convention: QA reading the code is not let through to it. */
const SECRET_FILE = /(^|\/)(\.env(\.[^/]*)?|\.npmrc|\.netrc|id_[a-z0-9]+|[^/]*\.(pem|key|p12|pfx))$/i

/** A path with its . and .. steps taken. */
export function pathOf(at: string): string {
  const parts: string[] = []
  for (const seg of at.split('/')) {
    if (seg === '' || seg === '.') continue
    if (seg === '..') parts.pop()
    else parts.push(seg)
  }
  return `/${parts.join('/')}`
}

export const within = (p: string, dir: string): boolean => p === dir || p.startsWith(`${dir}/`)

/** What a directory search by QA reading the code leaves out: the files that hold secrets by convention. */
const NO_SECRETS = '!{.env,.env.*,.npmrc,.netrc,id_*,*.pem,*.key,*.p12,*.pfx}'

/**
 * Why QA reading the feature may not make this Read, Grep or Glob, or the
 * input it goes with: only inside its worktree as the path resolves (a link
 * leading out is no way out), never a file that holds secrets by convention,
 * and no pattern that reaches outside the folder it searches. A search of a
 * folder leaves the secret files out; one that names its own file pattern
 * there is refused, as the two cannot both be given.
 */
export async function readerCall(stat: (path: string) => Promise<{ kind?: string; realPath?: string }>, dir: string, tool: string, input: unknown): Promise<{ deny: string } | { input: Record<string, unknown> }> {
  const no = { deny: `QA 讀程式時只能讀 ${dir || 'crew 的工作目錄'} 裡的檔案，不能讀放機密的檔案（.env、金鑰這類），路徑和 pattern 也不能用 /、~ 或 .. 跳出去。` }
  if (dir === '' || typeof input !== 'object' || input === null) return no
  const i = input as Record<string, unknown>
  const raw = tool === 'Read' ? i.file_path : i.path
  if ((tool === 'Read' || raw !== undefined) && typeof raw !== 'string') return no
  // A path the tool reads from the home folder is no path in the worktree, whatever it is named there.
  if (typeof raw === 'string' && raw.startsWith('~')) return no
  const reaches = (v: unknown): boolean => v !== undefined && (typeof v !== 'string' || v.startsWith('/') || v.startsWith('~') || /(^|[\\/])\.\.([\\/]|$)/.test(v))
  if ((tool === 'Glob' && reaches(i.pattern)) || (tool === 'Grep' && reaches(i.glob))) return no
  let realDir: string
  let real: string | undefined
  let folder = false
  let full = dir
  const given = typeof raw === 'string' ? raw : ''
  try {
    realDir = (await stat(dir)).realPath ?? dir
    full = pathOf(given === '' ? dir : given.startsWith('/') ? given : `${dir}/${given}`)
    // A secret file is refused by its name too, whether it is there or not.
    if ((!within(full, dir) && !within(full, realDir)) || SECRET_FILE.test(full)) return no
    const found = await stat(full)
    real = found.realPath
    folder = found.kind === 'dir'
  } catch {
    return { deny: `找不到 ${given || dir}。` }
  }
  if (real === undefined || !within(real, realDir) || SECRET_FILE.test(real)) return no
  // The tool reads the path crew checked, not the one as written.
  const checked: Record<string, unknown> = raw === undefined ? i : tool === 'Read' ? { ...i, file_path: full } : { ...i, path: full }
  if (tool !== 'Grep' || !folder) return { input: checked }
  if (i.glob !== undefined) return { deny: `搜整個資料夾時不要填 glob：用 type（例如 ts、py）篩檔案，或把 path 指到要搜的檔案。` }
  return { input: { ...checked, glob: NO_SECRETS } }
}
