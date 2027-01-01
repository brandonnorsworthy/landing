export interface ChangeGroup {
  /** "New", "Changed" or "Fixed". */
  title: string
  items: string[]
}

export interface Release {
  version: string
  date: string
  groups: ChangeGroup[]
}

/**
 * Reads CHANGELOG.md: `## X.Y.Z - YYYY-MM-DD`, then `**Group**` lines with `- ` bullets under them.
 * An indented line continues the bullet above. Anything else is ignored. Order is the file's.
 */
export function parseChangelog(text: string): Release[] {
  const releases: Release[] = []
  let release: Release | undefined
  let group: ChangeGroup | undefined

  for (const line of text.split(/\r?\n/)) {
    const heading = /^## (\d+\.\d+\.\d+) - (\d{4}-\d{2}-\d{2})\s*$/.exec(line)
    if (heading) {
      release = { version: heading[1] ?? '', date: heading[2] ?? '', groups: [] }
      group = undefined
      releases.push(release)
      continue
    }
    if (line.startsWith('## ')) {
      // A heading that isn't a release ends the one above, so its bullets don't leak into it.
      release = undefined
      group = undefined
      continue
    }

    const title = /^\*\*(.+)\*\*\s*$/.exec(line)?.[1]
    if (title !== undefined) {
      group = release ? { title, items: [] } : undefined
      if (group) release?.groups.push(group)
      continue
    }

    if (!group) continue
    if (line.startsWith('- ')) {
      group.items.push(line.slice(2).trim())
    } else if (/^\s+\S/.test(line) && group.items.length > 0) {
      group.items.push(`${group.items.pop() ?? ''} ${line.trim()}`)
    }
  }
  return releases
}
