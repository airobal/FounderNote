import type { JSONContent } from '@tiptap/core'

// ─── Export: Tiptap JSON → Markdown string ────────────────────────────────────

export function toMarkdown(doc: JSONContent): string {
  return serializeNodes(doc.content ?? [], 0).trimEnd() + '\n'
}

function serializeNodes(nodes: JSONContent[], depth: number): string {
  return nodes.map(n => serializeNode(n, depth)).join('')
}

function serializeNode(node: JSONContent, depth: number): string {
  const pad = '  '.repeat(depth)
  switch (node.type) {
    case 'paragraph': {
      const text = serializeInline(node.content ?? [])
      return text ? text + '\n\n' : '\n'
    }
    case 'bulletList':
      return serializeNodes(node.content ?? [], depth)
    case 'orderedList': {
      let counter = (node.attrs?.start ?? 1) as number
      return (node.content ?? []).map(item => {
        const [first, ...rest] = item.content ?? []
        const text = first?.type === 'paragraph' ? serializeInline(first.content ?? []) : ''
        const sub = rest.map(n => serializeNode(n, depth + 1)).join('')
        return `${'  '.repeat(depth)}${counter++}. ${text}\n${sub}`
      }).join('')
    }
    case 'listItem': {
      const [first, ...rest] = node.content ?? []
      const text = first?.type === 'paragraph' ? serializeInline(first.content ?? []) : ''
      const sub = rest.map(n => serializeNode(n, depth + 1)).join('')
      return `${pad}- ${text}\n${sub}`
    }
    case 'taskList':
      return serializeNodes(node.content ?? [], depth)
    case 'taskItem': {
      const checked = node.attrs?.checked ? 'x' : ' '
      const [first, ...rest] = node.content ?? []
      const text = first?.type === 'paragraph' ? serializeInline(first.content ?? []) : ''
      const sub = rest.map(n => serializeNode(n, depth + 1)).join('')
      return `${pad}- [${checked}] ${text}\n${sub}`
    }
    default:
      return ''
  }
}

function serializeInline(nodes: JSONContent[]): string {
  return nodes.map(n => {
    if (n.type !== 'text') return ''
    const text = n.text ?? ''
    const bold   = n.marks?.some(m => m.type === 'bold')
    const italic = n.marks?.some(m => m.type === 'italic')
    if (bold && italic) return `***${text}***`
    if (bold)   return `**${text}**`
    if (italic) return `*${text}*`
    return text
  }).join('')
}

// ─── Import: post-process marked HTML for Tiptap task lists ──────────────────
// marked outputs <li><input type="checkbox" disabled> item</li>
// Tiptap needs  <li data-type="taskItem" data-checked="false">item</li>
//               inside <ul data-type="taskList">

export function markdownHtmlPreprocess(html: string): string {
  const div = document.createElement('div')
  div.innerHTML = html

  div.querySelectorAll('ul').forEach(ul => {
    const items = Array.from(ul.querySelectorAll(':scope > li'))
    const hasCheckboxes = items.some(li => li.querySelector('input[type="checkbox"]'))
    if (!hasCheckboxes) return

    ul.setAttribute('data-type', 'taskList')
    items.forEach(li => {
      const cb = li.querySelector('input[type="checkbox"]') as HTMLInputElement | null
      if (!cb) return
      const checked = cb.checked
      cb.remove()
      li.setAttribute('data-type', 'taskItem')
      li.setAttribute('data-checked', String(checked))
    })
  })

  return div.innerHTML
}
