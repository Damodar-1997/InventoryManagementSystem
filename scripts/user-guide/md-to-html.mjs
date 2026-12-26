// Turns a user-guide Markdown file into a print-styled HTML page that Microsoft Word opens and saves as .docx and
// .pdf (see scripts/build-user-guide.ps1). It handles only the Markdown the guides use: headings, paragraphs, bullet
// and numbered lists (one level of nesting), tables, code blocks, quotes, rules, **bold**, `code` and links.
//
//   node scripts/user-guide/md-to-html.mjs <input.md> <output.html> <page-break-heading-level>

import { readFileSync, writeFileSync } from 'node:fs'

const [input, output, breakLevelArg = '2'] = process.argv.slice(2)
if (!input || !output) {
  console.error('Usage: node md-to-html.mjs <input.md> <output.html> [page-break-heading-level]')
  process.exit(1)
}
const breakLevel = Number(breakLevelArg)
const lines = readFileSync(input, 'utf8').replace(/\r\n/g, '\n').split('\n')

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Word bookmarks must start with a letter and hold only letters, digits and underscores (at most 40 characters).
const slug = (text) =>
  text
    .toLowerCase()
    .replace(/\*\*|`/g, '')
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .replace(/ /g, '-')
const bookmark = (githubSlug) => `s_${githubSlug.replace(/-/g, '_')}`.slice(0, 40)

function inline(text) {
  let html = escape(text)
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>')
  html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
  html = html.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, href) => {
    if (href.startsWith('#')) return `<a href="#${bookmark(href.slice(1))}">${label}</a>`
    // Links to the other guide become its name: the Word and PDF copies are shared as separate files.
    if (href.endsWith('.md') || href.includes('.md#')) return `<em>${label}</em>`
    return `<a href="${href}">${label}</a>`
  })
  return html
}

const out = []
const headingCount = {}
let i = 0
let paragraph = []

function flushParagraph() {
  if (paragraph.length) out.push(`<p>${inline(paragraph.join(' '))}</p>`)
  paragraph = []
}

const isTableRow = (line) => /^\s*\|.*\|\s*$/.test(line)
const listItem = (line) => /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(line)

while (i < lines.length) {
  const line = lines[i]

  if (!line.trim()) {
    flushParagraph()
    i++
    continue
  }

  if (line.startsWith('```')) {
    flushParagraph()
    const code = []
    i++
    while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++])
    i++
    out.push(`<pre>${escape(code.join('\n'))}</pre>`)
    continue
  }

  const heading = /^(#{1,4})\s+(.*)$/.exec(line)
  if (heading) {
    flushParagraph()
    const level = heading[1].length
    const text = heading[2].trim()
    headingCount[level] = (headingCount[level] ?? 0) + 1
    const breakBefore = level === breakLevel && headingCount[level] > 1
    out.push(`<h${level} id="${bookmark(slug(text))}"${breakBefore ? ' class="break"' : ''}><a name="${bookmark(slug(text))}"></a>${inline(text)}</h${level}>`)
    i++
    continue
  }

  if (/^---+\s*$/.test(line)) {
    flushParagraph()
    out.push('<hr>')
    i++
    continue
  }

  if (line.startsWith('>')) {
    flushParagraph()
    const quote = []
    while (i < lines.length && lines[i].startsWith('>')) quote.push(lines[i++].replace(/^>\s?/, ''))
    out.push(`<div class="note">${quote.map((q) => `<p>${inline(q)}</p>`).join('')}</div>`)
    continue
  }

  if (isTableRow(line)) {
    flushParagraph()
    const rows = []
    while (i < lines.length && isTableRow(lines[i])) rows.push(lines[i++])
    const cells = (row) => row.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim())
    const [head, , ...body] = rows
    out.push('<table><thead><tr>' + cells(head).map((c) => `<th><p class="cell">${inline(c)}</p></th>`).join('') + '</tr></thead><tbody>')
    for (const row of body) out.push('<tr>' + cells(row).map((c) => `<td><p class="cell">${inline(c)}</p></td>`).join('') + '</tr>')
    out.push('</tbody></table>')
    out.push('<p class="gap">&nbsp;</p>')
    continue
  }

  const item = listItem(line)
  if (item) {
    flushParagraph()
    // A list and its nested lists, until a blank line followed by something that is not a list item.
    const block = []
    while (i < lines.length) {
      if (listItem(lines[i])) block.push(lines[i++])
      else if (lines[i].trim() && /^\s{2,}\S/.test(lines[i]) && block.length) block[block.length - 1] += ' ' + lines[i++].trim()
      else if (!lines[i].trim() && i + 1 < lines.length && listItem(lines[i + 1]) && /^\s+/.test(lines[i + 1])) i++
      else break
    }
    const stack = []
    for (const entry of block) {
      const [, indent, marker, text] = listItem(entry)
      const depth = indent.length >= 2 ? 1 : 0
      const tag = /\d/.test(marker) ? 'ol' : 'ul'
      while (stack.length > depth + 1) out.push(`</li></${stack.pop()}>`)
      if (stack.length === depth) {
        const start = Number.parseInt(marker, 10)
        out.push(tag === 'ol' && start > 1 ? `<ol start="${start}">` : `<${tag}>`)
        stack.push(tag)
      } else {
        out.push('</li>')
      }
      out.push(`<li>${inline(text)}`)
    }
    while (stack.length) out.push(`</li></${stack.pop()}>`)
    continue
  }

  paragraph.push(line.trim())
  i++
}
flushParagraph()

const title = lines.find((l) => l.startsWith('# '))?.slice(2).trim() ?? 'Guide'
const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escape(title)}</title>
<style>
  @page { size: A4; margin: 2cm 1.8cm; }
  body { font-family: Calibri, 'Segoe UI', Arial, sans-serif; font-size: 12pt; line-height: 1.35; color: #1a1b23; }
  h1 { font-size: 24pt; color: #0037b0; margin: 0 0 8pt; }
  h2 { font-size: 17pt; color: #0037b0; margin: 18pt 0 6pt; border-bottom: 1.5pt solid #0037b0; padding-bottom: 2pt; }
  h3 { font-size: 13.5pt; color: #1a1b23; margin: 14pt 0 4pt; }
  h4 { font-size: 12pt; margin: 10pt 0 4pt; }
  .break { page-break-before: always; }
  p { margin: 0 0 6pt; }
  ul, ol { margin: 0 0 6pt; }
  li { margin: 0 0 3pt; }
  table { border-collapse: collapse; width: 100%; margin: 4pt 0 10pt; }
  th { background: #e8eaf6; text-align: left; }
  th, td { border: 0.75pt solid #9fa3b5; padding: 3pt 5pt; vertical-align: top; font-size: 11pt; }
  p.gap { margin: 0; font-size: 5pt; line-height: 1; }
  p.cell { margin: 0; line-height: 1.25; }
  .note { border-left: 3pt solid #b45309; background: #fff7ed; padding: 4pt 8pt; margin: 6pt 0 10pt; }
  .note p { margin: 0; }
  pre { font-family: Consolas, monospace; font-size: 10pt; background: #f4f5f9; padding: 6pt 8pt; margin: 4pt 0 10pt; }
  code { font-family: Consolas, monospace; font-size: 10.5pt; }
  hr { border: 0; border-top: 0.75pt solid #d5d7e2; margin: 10pt 0; }
  a { color: #0037b0; }
</style>
</head>
<body>
${out.join('\n')}
</body>
</html>
`
writeFileSync(output, html, 'utf8')
console.log(`Wrote ${output}`)
