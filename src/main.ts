import { Editor, Extension } from '@tiptap/core'
import type { JSONContent } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import TaskList from '@tiptap/extension-task-list'
import TaskItem from '@tiptap/extension-task-item'
import Link from '@tiptap/extension-link'
import { DragListItem } from './draglist'
import { open, save } from '@tauri-apps/plugin-dialog'
import { invoke } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { toMarkdown, markdownHtmlPreprocess } from './markdown'
import { marked } from 'marked'

// ─── Types ────────────────────────────────────────────────────────────────────

interface Tab {
  id: string
  title: string
  filePath: string | null
  content: JSONContent
  dirty: boolean
}

// ─── State ────────────────────────────────────────────────────────────────────

let tabs: Tab[] = []
let activeTabId = ''
let saveTimer: ReturnType<typeof setTimeout> | null = null
let settingContent = false   // prevents setContent from triggering dirty

// ─── Shift+Enter: toggle bullet ↔ checkbox; Tab/Shift-Tab for task items ─────

const BulletToTask = Extension.create({
  name: 'bulletToTask',
  addKeyboardShortcuts() {
    return {
      'Shift-Enter': () => {
        const { $from } = this.editor.state.selection
        for (let d = $from.depth; d > 0; d--) {
          const name = $from.node(d).type.name
          if (name === 'listItem') return this.editor.commands.toggleList('taskList', 'taskItem')
          if (name === 'taskItem') return this.editor.commands.toggleList('bulletList', 'listItem')
        }
        return false
      },
      'Tab': () => {
        if (this.editor.isActive('taskList')) return this.editor.commands.sinkListItem('taskItem')
        return false
      },
      'Shift-Tab': () => {
        if (this.editor.isActive('taskList')) return this.editor.commands.liftListItem('taskItem')
        return false
      },
    }
  },
})

// ─── Editor ──────────────────────────────────────────────────────────────────

const editor = new Editor({
  element: document.querySelector('#editor')!,
  extensions: [
    StarterKit.configure({ heading: false }),
    TaskList,
    TaskItem.configure({ nested: true }),
    Link.configure({ openOnClick: false, autolink: true }),
    DragListItem,
    BulletToTask,
  ],
  content: '',
  onUpdate: () => {
    if (settingContent) return
    const tab = activeTab()
    if (!tab) return
    const wasDirty = tab.dirty
    tab.dirty = true
    if (!wasDirty) { updateTitle(); renderTabBar() }
    // Debounced persist
    if (saveTimer) clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      tab.content = editor.getJSON()
      persistTabs()
    }, 400)
  },
  onSelectionUpdate: updateToolbar,
  onTransaction: updateToolbar,
})

// ─── Tab helpers ──────────────────────────────────────────────────────────────

function activeTab(): Tab | undefined {
  return tabs.find(t => t.id === activeTabId)
}

function makeTab(): Tab {
  return {
    id: `tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: 'Untitled',
    filePath: null,
    content: { type: 'doc', content: [{ type: 'paragraph' }] },
    dirty: false,
  }
}

function flushActiveContent() {
  const tab = activeTab()
  if (tab) tab.content = editor.getJSON()
}

// ─── Tab management ───────────────────────────────────────────────────────────

function createTab() {
  flushActiveContent()
  const tab = makeTab()
  tabs.push(tab)
  activateTab(tab.id)
}

function switchTab(id: string) {
  if (id === activeTabId) return
  flushActiveContent()
  activateTab(id)
}

function activateTab(id: string) {
  activeTabId = id
  const tab = tabs.find(t => t.id === id)!
  settingContent = true
  editor.commands.setContent(tab.content)
  settingContent = false
  editor.commands.focus()
  renderTabBar()
  updateTitle()
}

async function closeTab(id: string) {
  const tab = tabs.find(t => t.id === id)
  if (!tab) return

  const idx = tabs.findIndex(t => t.id === id)
  tabs.splice(idx, 1)

  if (tabs.length === 0) {
    const fresh = makeTab()
    tabs.push(fresh)
    activateTab(fresh.id)
  } else if (activeTabId === id) {
    const next = tabs[Math.min(idx, tabs.length - 1)]
    activateTab(next.id)
  } else {
    renderTabBar()
  }

  persistTabs()
}

// ─── Persistence ──────────────────────────────────────────────────────────────

function persistTabs() {
  localStorage.setItem('notedown-state', JSON.stringify({ tabs, activeTabId }))
}

function loadPersistedTabs() {
  try {
    const raw = localStorage.getItem('notedown-state')
    if (raw) {
      const state = JSON.parse(raw) as { tabs: Tab[]; activeTabId: string }
      if (state.tabs?.length) {
        tabs = state.tabs
        activeTabId = state.activeTabId ?? tabs[0].id
        const tab = activeTab() ?? tabs[0]
        activeTabId = tab.id
        editor.commands.setContent(tab.content)
        renderTabBar()
        updateTitle()
        return
      }
    }
  } catch { /* ignore corrupt state */ }
  createTab()
}

// ─── Tab bar rendering ────────────────────────────────────────────────────────

const tabBar = document.getElementById('tab-bar')!

function renderTabBar() {
  tabBar.innerHTML = ''

  for (const tab of tabs) {
    const btn = document.createElement('button')
    btn.className = 'tab-btn' + (tab.id === activeTabId ? ' active' : '')
    btn.title = tab.filePath ?? tab.title

    const label = document.createElement('span')
    label.className = 'tab-label'
    label.textContent = (tab.dirty ? '• ' : '') + tab.title
    btn.appendChild(label)

    const x = document.createElement('button')
    x.className = 'tab-close'
    x.textContent = '×'
    x.title = 'Close tab'
    x.addEventListener('click', e => { e.stopPropagation(); closeTab(tab.id) })
    btn.appendChild(x)

    btn.addEventListener('click', () => switchTab(tab.id))
    tabBar.appendChild(btn)
  }

  const addBtn = document.createElement('button')
  addBtn.className = 'tab-add'
  addBtn.textContent = '+'
  addBtn.title = 'New tab (Ctrl+T)'
  addBtn.addEventListener('click', createTab)
  tabBar.appendChild(addBtn)
}

// ─── Title ────────────────────────────────────────────────────────────────────

function updateTitle() {
  const tab = activeTab()
  if (!tab) return
  const name = tab.filePath ? (tab.filePath.split(/[\\/]/).pop() ?? tab.title) : tab.title
  document.title = tab.dirty ? `*${name} — FounderNote` : `${name} — FounderNote`
}

// ─── Toolbar active state ─────────────────────────────────────────────────────

function updateToolbar() {
  const checks: Record<string, string> = {
    'btn-bold':    'bold',
    'btn-italic':  'italic',
    'btn-bullet':  'bulletList',
    'btn-ordered': 'orderedList',
    'btn-task':    'taskList',
    'btn-link':    'link',
  }
  for (const [id, mark] of Object.entries(checks)) {
    document.getElementById(id)?.classList.toggle('active', editor.isActive(mark))
  }
}

// ─── File operations ──────────────────────────────────────────────────────────

async function openFile() {
  const selected = await open({
    multiple: false,
    filters: [
      { name: 'Markdown & Text', extensions: ['md', 'txt'] },
      { name: 'All Files', extensions: ['*'] },
    ],
  }) as string | null
  if (!selected) return

  try {
    const raw = await invoke<string>('read_file', { path: selected })
    // Open in a new tab
    flushActiveContent()
    const tab = makeTab()
    tab.filePath = selected
    tab.title = selected.split(/[\\/]/).pop()?.replace(/\.(md|txt)$/i, '') ?? 'Untitled'
    tab.dirty = false

    let html: string
    if (selected.toLowerCase().endsWith('.md')) {
      html = markdownHtmlPreprocess(await marked.parse(raw))
    } else {
      html = raw.split('\n').map(l => `<p>${l || '<br>'}</p>`).join('')
    }

    // Convert HTML to Tiptap JSON by temporarily setting content
    editor.commands.setContent(html)
    tab.content = editor.getJSON()

    tabs.push(tab)
    activateTab(tab.id)
    persistTabs()
  } catch (err) {
    alert(`Failed to open: ${err}`)
  }
}

async function saveDoc() {
  const tab = activeTab()
  if (!tab) return
  if (!tab.filePath) return saveAs()
  await writeTo(tab.filePath)
}

async function saveAs() {
  const tab = activeTab()
  if (!tab) return

  const path = await save({
    defaultPath: tab.filePath ?? `${tab.title}.md`,
    filters: [
      { name: 'Markdown', extensions: ['md'] },
      { name: 'Text',     extensions: ['txt'] },
    ],
  }) as string | null
  if (!path) return

  tab.filePath = path
  tab.title = path.split(/[\\/]/).pop()?.replace(/\.(md|txt)$/i, '') ?? tab.title
  await writeTo(path)
}

async function writeTo(path: string) {
  const content = path.toLowerCase().endsWith('.txt')
    ? editor.getText()
    : toMarkdown(editor.getJSON())
  try {
    await invoke('write_file', { path, content })
    const tab = activeTab()
    if (tab) { tab.dirty = false; tab.content = editor.getJSON() }
    updateTitle()
    renderTabBar()
    persistTabs()
  } catch (err) {
    alert(`Failed to save: ${err}`)
  }
}

// ─── Link modal ───────────────────────────────────────────────────────────────

const linkModal = document.getElementById('link-modal')!
const linkInput = document.getElementById('link-url') as HTMLInputElement

function openLinkModal() {
  const current = editor.getAttributes('link').href ?? ''
  linkInput.value = current
  linkModal.hidden = false
  linkInput.focus()
  linkInput.select()
}

function closeLinkModal() {
  linkModal.hidden = true
  editor.commands.focus()
}

function applyLink() {
  const raw = linkInput.value.trim()
  closeLinkModal()
  if (!raw) { editor.chain().focus().unsetLink().run(); return }
  const href = /^https?:\/\//i.test(raw) || /^file:\/\//i.test(raw) || /^mailto:/i.test(raw)
    ? raw
    : raw.match(/^[a-zA-Z]:[\\\/]/) ? `file:///${raw.replace(/\\/g, '/')}` : raw
  editor.chain().focus().setLink({ href }).run()
}

linkInput.addEventListener('keydown', e => {
  if (e.key === 'Enter')  { e.preventDefault(); applyLink() }
  if (e.key === 'Escape') { e.preventDefault(); closeLinkModal() }
})

// Click outside modal to dismiss
document.addEventListener('click', e => {
  if (!linkModal.hidden && !linkModal.contains(e.target as Node)) {
    closeLinkModal()
  }
})

// Ctrl+Click a link in the editor to open it
document.getElementById('editor-wrap')!.addEventListener('click', e => {
  if (!e.ctrlKey) return
  const a = (e.target as HTMLElement).closest('a')
  if (!a) return
  e.preventDefault()
  const href = a.getAttribute('href')
  if (href) invoke('open_url', { url: href }).catch(console.error)
})

// ─── Toolbar wiring ───────────────────────────────────────────────────────────

function cmd(id: string, fn: () => void) {
  document.getElementById(id)!.addEventListener('click', fn)
}

cmd('btn-new',    createTab)
cmd('btn-open',   openFile)
cmd('btn-save',   saveDoc)
cmd('btn-bold',   () => editor.chain().focus().toggleBold().run())
cmd('btn-italic', () => editor.chain().focus().toggleItalic().run())
cmd('btn-link',   openLinkModal)
cmd('btn-bullet',   () => editor.chain().focus().toggleBulletList().run())
cmd('btn-ordered', () => editor.chain().focus().toggleOrderedList().run())
cmd('btn-task',    () => editor.chain().focus().toggleTaskList().run())
cmd('btn-indent', () => {
  if (editor.isActive('taskList')) editor.chain().focus().sinkListItem('taskItem').run()
  else editor.chain().focus().sinkListItem('listItem').run()
})
cmd('btn-dedent', () => {
  if (editor.isActive('taskList')) editor.chain().focus().liftListItem('taskItem').run()
  else editor.chain().focus().liftListItem('listItem').run()
})

// ─── Font size ────────────────────────────────────────────────────────────────

const fontSizeSelect = document.getElementById('font-size') as HTMLSelectElement
const savedSize = localStorage.getItem('fontSize') ?? '14'
fontSizeSelect.value = savedSize
document.documentElement.style.setProperty('--editor-font-size', `${savedSize}px`)

fontSizeSelect.addEventListener('change', () => {
  const size = fontSizeSelect.value
  document.documentElement.style.setProperty('--editor-font-size', `${size}px`)
  localStorage.setItem('fontSize', size)
})

// ─── Global keyboard shortcuts ────────────────────────────────────────────────

document.addEventListener('keydown', e => {
  if (!e.ctrlKey) return
  switch (e.key.toLowerCase()) {
    case 't': e.preventDefault(); createTab(); break
    case 'o': e.preventDefault(); openFile(); break
    case 's': e.preventDefault(); saveDoc(); break
    case 'k': e.preventDefault(); openLinkModal(); break
    case 'w': e.preventDefault(); closeTab(activeTabId); break
  }
})

// ─── Theme ────────────────────────────────────────────────────────────────────

const root = document.documentElement
const themeBtn = document.getElementById('btn-theme')!
let dark = localStorage.getItem('theme')
  ? localStorage.getItem('theme') === 'dark'
  : window.matchMedia('(prefers-color-scheme: dark)').matches

function applyTheme() {
  root.setAttribute('data-theme', dark ? 'dark' : 'light')
  themeBtn.innerHTML = dark ? '&#9728;' : '&#9790;'
  localStorage.setItem('theme', dark ? 'dark' : 'light')
}
applyTheme()
themeBtn.addEventListener('click', () => { dark = !dark; applyTheme() })

// ─── Close guard ─────────────────────────────────────────────────────────────

getCurrentWindow().onCloseRequested(async () => {
  flushActiveContent()
  persistTabs()
})

// ─── Init ─────────────────────────────────────────────────────────────────────

loadPersistedTabs()
