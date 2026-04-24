import { Extension } from '@tiptap/core'
import { Plugin } from 'prosemirror-state'
import type { EditorView } from 'prosemirror-view'
import type { Node } from 'prosemirror-model'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function isListItem(node: Node) {
  return node.type.name === 'listItem' || node.type.name === 'taskItem'
}

function itemAt(doc: any, pos: number) {
  const node = doc.nodeAt(pos) as Node | null
  if (!node || !isListItem(node)) return null
  return { start: pos, end: pos + node.nodeSize, node }
}

function itemContaining(doc: any, pos: number) {
  const $p = doc.resolve(pos)
  for (let d = $p.depth; d > 0; d--) {
    const n = $p.node(d) as Node
    if (isListItem(n)) {
      const start = $p.before(d)
      return { start, end: start + n.nodeSize, node: n }
    }
  }
  return null
}

// ─── Main drag-handle setup ───────────────────────────────────────────────────

function setupHandle(view: EditorView): () => void {
  const wrap = view.dom.closest('#editor-wrap') as HTMLElement
  if (!wrap) return () => {}

  // ── Floating grip icon ────────────────────────────────────────────────────
  const handle = document.createElement('div')
  handle.className = 'drag-handle'
  handle.setAttribute('contenteditable', 'false')
  handle.textContent = '⠿'
  wrap.appendChild(handle)

  let activeLi: HTMLElement | null = null
  let activePmPos: number | null = null
  let hideTimer: ReturnType<typeof setTimeout> | null = null
  let dragging = false

  function placeHandle(li: HTMLElement) {
    const liR   = li.getBoundingClientRect()
    const wrapR = wrap.getBoundingClientRect()
    handle.style.top  = `${liR.top - wrapR.top + wrap.scrollTop + 2}px`
    handle.style.left = `${Math.max(2, liR.left - wrapR.left - 18)}px`
    handle.style.display = 'flex'
  }

  function scheduleHide() {
    if (hideTimer || dragging) return
    hideTimer = setTimeout(() => {
      handle.style.display = 'none'
      activeLi = null; activePmPos = null; hideTimer = null
    }, 80)
  }

  function cancelHide() {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null }
  }

  // Show handle whenever mouse is anywhere at the same y-level as a list item
  function onWrapMousemove(e: MouseEvent) {
    if (dragging) return
    if (e.target === handle || handle.contains(e.target as Node)) { cancelHide(); return }

    const editorR = view.dom.getBoundingClientRect()
    // Probe inside the content area at this y — works even when cursor is in the left margin
    const probeX = editorR.left + Math.min(80, editorR.width * 0.35)
    const hit    = view.posAtCoords({ left: probeX, top: e.clientY })
    if (!hit) { scheduleHide(); return }

    const item = itemContaining(view.state.doc, hit.pos) ?? itemAt(view.state.doc, hit.pos)
    if (!item) { scheduleHide(); return }

    const raw = view.nodeDOM(item.start)
    const li  = raw
      ? (((raw as Element).tagName ?? '').toLowerCase() === 'li'
          ? (raw as HTMLElement)
          : (raw as Element).closest?.('li') as HTMLElement | null)
      : null
    if (!li) { scheduleHide(); return }

    cancelHide()
    activeLi    = li
    activePmPos = item.start
    placeHandle(li)
  }

  handle.addEventListener('mouseenter', cancelHide)
  handle.addEventListener('mouseleave', () => { if (!dragging) scheduleHide() })
  wrap.addEventListener('mousemove',  onWrapMousemove)
  wrap.addEventListener('mouseleave', scheduleHide)
  wrap.addEventListener('scroll', () => { if (!dragging && activeLi) placeHandle(activeLi) })

  // ── Mouse-based drag (more reliable than HTML5 drag in WebView) ───────────
  let ghost: HTMLElement | null = null
  let dropLine: HTMLElement | null = null
  let dropPos: number | null = null
  let offsetX = 0
  let offsetY = 0

  function onDocMousemove(e: MouseEvent) {
    if (!dragging || !ghost) return

    // Move ghost with cursor, keeping offset from original grab point
    ghost.style.left = `${e.clientX - offsetX}px`
    ghost.style.top  = `${e.clientY - offsetY}px`

    // Hit-test through the ghost (briefly hide so elementFromPoint ignores it)
    ghost.style.visibility = 'hidden'
    const under = document.elementFromPoint(e.clientX, e.clientY) as Element | null
    const tliR  = under?.closest('li')?.getBoundingClientRect() ?? null
    const hit   = tliR
      ? view.posAtCoords({ left: tliR.left + tliR.width / 2, top: tliR.top + tliR.height / 2 })
      : null
    ghost.style.visibility = ''

    const targetLi = under?.closest('li') as HTMLElement | null

    if (!targetLi || !hit) {
      dropLine!.style.display = 'none'; dropPos = null; return
    }

    const tgt = itemContaining(view.state.doc, hit.pos)
    if (!tgt || tgt.start === activePmPos) {
      dropLine!.style.display = 'none'; dropPos = null; return
    }

    const r     = targetLi.getBoundingClientRect()
    const above = e.clientY < r.top + r.height / 2
    dropPos = above ? tgt.start : tgt.end

    dropLine!.style.display = 'block'
    dropLine!.style.left    = `${r.left}px`
    dropLine!.style.width   = `${r.width}px`
    dropLine!.style.top     = `${above ? r.top : r.bottom}px`
  }

  function onDocMouseup() {
    if (!dragging) return
    dragging = false
    document.removeEventListener('mousemove', onDocMousemove)
    document.removeEventListener('mouseup',   onDocMouseup)

    ghost?.remove();    ghost    = null
    dropLine?.remove(); dropLine = null

    if (activePmPos !== null && dropPos !== null) {
      const src = itemAt(view.state.doc, activePmPos)
      // Skip no-ops: inserting right after itself
      if (src && dropPos !== src.end && dropPos !== src.start) {
        const tr = view.state.tr
        if (src.start < dropPos) {
          tr.insert(dropPos, src.node)
          tr.delete(src.start, src.end)
        } else {
          tr.delete(src.start, src.end)
          tr.insert(dropPos, src.node)
        }
        view.dispatch(tr)
      }
    }
    dropPos = null
  }

  handle.addEventListener('mousedown', (e: MouseEvent) => {
    if (e.button !== 0 || !activeLi || activePmPos === null) return
    e.preventDefault()
    e.stopPropagation()

    dragging = true
    handle.style.display = 'none'

    // Ghost: positioned at the li's current location, follows cursor
    const liR = activeLi.getBoundingClientRect()
    offsetX = e.clientX - liR.left
    offsetY = e.clientY - liR.top

    ghost = document.createElement('div')
    ghost.className = 'drag-ghost'
    // Show the item's text (content div for task items, paragraph for bullets)
    const textEl = activeLi.querySelector('div > p, p') ?? activeLi
    ghost.textContent = textEl.textContent?.trim() ?? ''
    ghost.style.left  = `${liR.left}px`
    ghost.style.top   = `${liR.top}px`
    ghost.style.width = `${liR.width}px`
    document.body.appendChild(ghost)

    // Drop line indicator
    dropLine = document.createElement('div')
    dropLine.className = 'drag-drop-line'
    dropLine.style.display = 'none'
    document.body.appendChild(dropLine)

    document.addEventListener('mousemove', onDocMousemove)
    document.addEventListener('mouseup',   onDocMouseup)
  })

  return () => {
    handle.remove()
    ghost?.remove()
    dropLine?.remove()
    document.removeEventListener('mousemove', onDocMousemove)
    document.removeEventListener('mouseup',   onDocMouseup)
    wrap.removeEventListener('mousemove',  onWrapMousemove)
    wrap.removeEventListener('mouseleave', scheduleHide)
  }
}

// ─── Extension ────────────────────────────────────────────────────────────────

export const DragListItem = Extension.create({
  name: 'dragListItem',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        view(editorView) {
          const cleanup = setupHandle(editorView)
          return { destroy: cleanup }
        },
      }),
    ]
  },
})
