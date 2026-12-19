import { readFile, writeFile } from 'node:fs/promises'

const author = 'dancorreia-swe'
const readme = new URL('../README.md', import.meta.url)
const start = '<!-- recent-prs:start -->'
const end = '<!-- recent-prs:end -->'

async function github(path) {
  const headers = { Accept: 'application/vnd.github+json' }
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`
  const response = await fetch('https://api.github.com/' + path, {
    headers, redirect: 'error', signal: AbortSignal.timeout(15000)
  })
  if (response.status === 404 && path.startsWith('repos/')) return null
  if (!response.ok) throw new Error(`GitHub API returned ${response.status}`)
  return response.json()
}

async function* candidates() {
  const query = new URLSearchParams({
    q: `is:pr is:public author:${author} -user:${author} draft:false`,
    sort: 'created', order: 'desc', per_page: 100
  })
  for (let page = 1; page <= 10; page++) {
    query.set('page', page)
    const results = await github('search/issues?' + query)
    if (results.incomplete_results) throw new Error('Incomplete GitHub search')
    yield* results.items
    if (page * 100 >= results.total_count) return
  }
  throw new Error('Reached GitHub’s search limit')
}

// Titles can contain Markdown, mentions and HTML. Render them as plain text.
function summary(title) {
  const text = title
    .replace(/[\p{Bidi_Control}\p{Cc}\p{Z}]+/gu, ' ')
    .trim()
    .replace(/^(?:feat|fix|docs|refactor|chore|test|perf|build|ci|style)(?:\([^)]*\))?!?:\s+/i, '')
  const chars = Array.from(text)
  const short = chars.length > 88 ? chars.slice(0, 87).join('').replace(/\s+\S{1,20}$/, '') + '…' : text
  return short.replace(/[&<>\\`*_{}[\]()~|@#]/g, c => `&#${c.codePointAt(0)};`)
}

async function recent() {
  const links = []
  const repos = new Map()
  for await (const pr of candidates()) {
    if (pr.user?.login !== author || pr.draft !== false || !pr.pull_request) continue
    if (pr.state !== 'open' && !pr.pull_request.merged_at) continue
    if (['OWNER', 'MEMBER'].includes(pr.author_association)) continue

    // Only link to canonical GitHub pull request URLs.
    const match = /^https:\/\/github\.com\/([\w-]+)\/([\w.-]+)\/pull\/(\d+)$/.exec(pr.html_url)
    if (!match || match[1].toLowerCase() === author) continue
    const [url, owner, name, number] = match
    const slug = `${owner}/${name}`
    if (!repos.has(slug)) repos.set(slug, await github('repos/' + slug))
    const repo = repos.get(slug)

    // Public repositories without an identifiable license may be company projects.
    if (repo?.visibility !== 'public' || repo.private !== false || repo.full_name !== slug) continue
    const license = repo.license?.spdx_id
    if (!license || license === 'NOASSERTION' || license === 'NONE') continue
    const status = pr.state === 'open' ? 'Open' : 'Merged'
    const icon = `<img src="./assets/${status.toLowerCase()}.svg" alt="${status}" title="${status}" width="16" height="16" align="absmiddle">`
    links.push(`${icon}&nbsp; **[${name}#${number}](${url})** · ${summary(pr.title)}`)
    if (links.length === 3) break
  }
  return links.join('\n\n')
}

const original = await readFile(readme, 'utf8')
const before = original.split(start)
const after = original.split(end)
if (before.length !== 2 || after.length !== 2 || !before[1].includes(end)) {
  throw new Error('Expected one pair of contribution markers')
}
const entries = await recent()
const updated = before[0] + start + '\n' + entries + '\n' + end + after[1]
if (updated !== original) await writeFile(readme, updated)
