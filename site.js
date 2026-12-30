import { line } from './marks.js'
import { systemOf } from './system.js'
const $ = (query, from = document) => from.querySelector(query), all = (query, from = document) => [...from.querySelectorAll(query)]
const still = matchMedia('(prefers-reduced-motion: reduce)').matches, root = document.documentElement
const wait = ms => new Promise(done => setTimeout(done, ms))
const win = $('.window'), has = name => win.classList.contains(name + '-on'), page = $('.page'), sheet = $('.sheet'), rest = $('.rest'), rail = $('.rail ul'), count = $('.count')

// The page to write on: lines of plain text, drawn again as they change. The text of the element is the Markdown, marks
// and all, so what is read from it is what was written.
const plain = text => text.replaceAll('\u00a0', ' ')
const lines = () => { const kids = [...sheet.childNodes]
  return kids.length && kids.every(n => n.nodeName === 'DIV') ? kids.map(n => plain(n.textContent)) : plain(sheet.innerText).replace(/\n$/, '').split('\n') }
function caret() { const s = getSelection(); if (!s.rangeCount || !sheet.contains(s.focusNode)) return null
  const row = [...sheet.children].findIndex(n => n.contains(s.focusNode)); if (row < 0) return null
  const r = document.createRange(); r.setStart(sheet.children[row], 0); r.setEnd(s.focusNode, s.focusOffset)
  return [row, r.toString().length] }
// The place of a character: a text node and an offset in it.
function spot(row, column) { const walk = document.createTreeWalker(sheet.children[row], NodeFilter.SHOW_TEXT); let node, left = column
  while (node = walk.nextNode()) { if (left <= node.length) return [node, left]; left -= node.length }
  return [sheet.children[row], 0] }
function put([row, column]) { getSelection().collapse(...spot(row, column)); const one = sheet.children[row], top = one.offsetTop - page.offsetTop
  if (has('roll')) roll()
  else if (top < page.scrollTop) page.scrollTop = top - 20
  else if (top + one.offsetHeight > page.scrollTop + page.clientHeight - 60) page.scrollTop = top + one.offsetHeight - page.clientHeight + 60 }
function draw(text, at) {
  while (sheet.childNodes.length > text.length || [...sheet.childNodes].some(n => n.nodeName !== 'DIV')) sheet.lastChild.remove()
  text.forEach((one, i) => { const { kind, html } = line(one, at?.[0] === i ? at[1] : -1)
    const row = sheet.children[i] ?? sheet.appendChild(document.createElement('div')); row.className = kind; row.innerHTML = html })
  light(at); measure(text); win.classList.toggle('dirty', !sheet.classList.contains('typing') && text.join('\n') !== say.join('\n')) }
// The caret moved and the text did not: marks open and close where they stand, including inline `# ` on headings.
function light(at) { [...sheet.children].forEach((row, i) => { if (at) row.classList.toggle('lit', at[0] === i)
  row.classList.toggle('open', writing && !has('read') && /^h[1-6]$/.test(row.classList[0] ?? '') && at?.[0] === i)
  for (const run of all('.run', row)) run.classList.toggle('open', at?.[0] === i && at[1] >= +run.dataset.at && at[1] <= +run.dataset.to) }) }
// The outline and the count follow what is written, as in the application.
const below = all('.h2', rest).map(h => h.textContent), under = $('.set', rest).textContent
function measure(text) { const heads = text.map(one => /^(#{1,6}) (.+)/.exec(one)).filter(Boolean).map(m => ['h' + m[1].length, m[2].replace(/\*\*|~~|==|[`*]/g, '')])
  rail.replaceChildren(...[...heads, ...below.map(h => ['h2', h])].map(([kind, name]) => { const li = document.createElement('li'); li.className = kind; li.textContent = name; return li }))
  const n = (text.join(' ') + ' ' + under).match(/[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]|[\p{L}\p{N}]+/gu)?.length ?? 0
  said = `${n.toLocaleString('en-US')} ${count.dataset.words.replace('{n}', Math.max(1, Math.round(n / 300)))}`; tell() }
// The count keeps to the margin beside the text, or to the foot of the outline: without the minutes where that is narrow,
// and away where even the number has no room.
let said = ''; const pen = document.createElement('canvas').getContext('2d')
function tell() { pen.font = getComputedStyle(count).font; const column = sheet.offsetWidth
  const room = (has('outline') && win.clientWidth > 720 ? 207 : (page.offsetWidth - column) / 2) - 28
  count.textContent = [said, said.split(' · ')[0]].find(text => pen.measureText(text).width <= room) ?? '' }
// The typewriter: the line that is written stays at the middle of the page, which gets the room for it at both ends.
function roll(smooth) { const from = getSelection(), at = writing && from.rangeCount && from.getRangeAt(0).getClientRects()[0]
  const box = at || ($('.here', sheet) ?? sheet.children[1] ?? sheet).getBoundingClientRect(), over = page.getBoundingClientRect()
  page.scrollBy({ top: (at ? (box.top + box.bottom) / 2 : box.bottom - 15) - (over.top + over.bottom) / 2, behavior: smooth && !still ? 'smooth' : 'instant' }) }

let writing = false, composing = false, done = [], undone = [], show = 0
const say = lines(), lead = one => /^(#{1,6} |> |- \[[ x]\] |[-*] )/.exec(one)?.[0].length ?? 0
// The caret stays at the end of the first paragraph until somebody takes it.
const here = row => { for (const one of sheet.children) one.classList.toggle('here', one === row) }
function finished() { draw(say); light([1, -1]); here(sheet.children[1]); sheet.classList.remove('typing'); sheet.classList.add('resting') }
// What the page writes by itself, once.
async function perform() { const turn = ++show, text = ['']
  sheet.classList.add('typing'); draw(text, [0, 0]); here(sheet.children[0]); sheet.classList.add('ready'); await wait(600)
  for (const [i, one] of say.entries()) { if (i) { text.push(''); await wait(i === 1 ? 380 : 130) }
    const quick = one.length > 90 ? 11 : 26
    for (const c of one) { if (turn !== show) return
      text[i] += c; draw(text, [i, text[i].length]); here(sheet.children[i]); await wait(i ? quick * (.6 + Math.random() * .8) : 95) } }
  await wait(350); if (turn === show) finished() }
function take() { if (writing || has('read')) return; writing = true; win.classList.add('writing'); stroll(false); here(null)
  // Whoever takes the page while it writes gets all of it, and the caret at its end.
  if (sheet.classList.contains('typing')) { show++; finished(); here(null); put([1, say[1].length]) }
  sheet.classList.remove('resting'); light(caret()) }
function leave() { writing = false; win.classList.remove('writing'); for (const el of all('.open', sheet)) el.classList.remove('open') }
const keep = () => { done.push([lines(), caret()]); if (done.length > 300) done.shift(); undone = [] }
function change(text, at) { draw(text, at); put(at) }
function back(from, to) { const last = from.pop(); if (!last) return; to.push([lines(), caret()]); draw(last[0], last[1]); if (last[1]) put(last[1]) }
sheet.contentEditable = 'true'; sheet.tabIndex = 0; sheet.addEventListener('focus', () => setTimeout(take)); sheet.addEventListener('blur', leave)
sheet.addEventListener('compositionstart', () => { keep(); composing = true })
sheet.addEventListener('compositionend', () => { composing = false; change(lines(), caret() ?? [0, 0]) })
sheet.addEventListener('beforeinput', e => { if (composing || e.isComposing) return
  if (e.inputType === 'historyUndo') { e.preventDefault(); return back(done, undone) }
  if (e.inputType === 'historyRedo') { e.preventDefault(); return back(undone, done) }
  if (e.inputType.startsWith('format')) return e.preventDefault()
  keep(); if (!getSelection().isCollapsed) return
  const text = lines(), [row, column] = caret() ?? [0, 0], one = text[row], hidden = has('source') || /^#{1,6} /.test(one) ? 0 : lead(one)
  // The mark of a heading or a list is folded away: Backspace at the first letter takes all of it.
  if (e.inputType === 'deleteContentBackward' && hidden && column <= hidden) { e.preventDefault(); text[row] = one.slice(hidden); return change(text, [row, 0]) }
  if (column < hidden) put([row, hidden])
  if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') { e.preventDefault()
    // A list and a quote go on in the next line, and an empty item ends them.
    const at = Math.max(column, hidden), m = /^(- \[)[ x](\] )|^([-*] |> )/.exec(one), mark = !m ? '' : m[1] ? '- [ ] ' : m[3]
    if (mark && one.length === m[0].length) { text[row] = ''; return change(text, [row, 0]) }
    text.splice(row, 1, one.slice(0, at), mark + one.slice(at)); change(text, [row + 1, mark.length]) } })
sheet.addEventListener('input', () => { if (!composing) change(lines(), caret() ?? [0, 0]) })
sheet.addEventListener('paste', e => { e.preventDefault(); keep(); if (!getSelection().isCollapsed) getSelection().deleteFromDocument()
  const text = lines(), [row, column] = caret() ?? [0, 0], more = e.clipboardData.getData('text/plain').replaceAll('\r', '').slice(0, 5000).split('\n')
  const tail = text[row].slice(column); more[0] = text[row].slice(0, column) + more[0]; const end = [row + more.length - 1, more.at(-1).length]
  more[more.length - 1] += tail; text.splice(row, 1, ...more); change(text, end) })
sheet.addEventListener('drop', e => e.preventDefault())
sheet.addEventListener('keydown', e => { if (e.key === 'Escape') return sheet.blur()
  const mode = { F7: 'read', F8: 'focus', F9: 'roll' }[e.key]; if (mode) { e.preventDefault(); return mode === 'roll' && (has('read') || has('source')) || set(mode, !has(mode)) }
  if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key)) { e.preventDefault(); e.shiftKey || /y/i.test(e.key) ? back(undone, done) : back(done, undone) } })
// A press on the box of a task ticks it.
sheet.addEventListener('pointerdown', e => { const row = e.target.closest('.task'); if (!row || has('source') || has('read') || e.clientX - row.getBoundingClientRect().left > 20) return
  e.preventDefault(); if (sheet.classList.contains('typing')) return; const text = lines(), i = [...sheet.children].indexOf(row); keep()
  text[i] = text[i].replace(/^- \[([ x])\]/, (_, x) => x === 'x' ? '- [ ]' : '- [x]'); draw(text, writing ? caret() : null) })
document.addEventListener('selectionchange', () => { if (writing && !composing && document.activeElement === sheet) { light(caret()); if (has('roll')) roll() } })
if (still) { finished(); sheet.classList.add('ready') } else perform()

// The caret walks through the styled words by itself while the page is about them.
let walking = 0, step = 0
function stroll(on) { clearInterval(walking); walking = 0; sheet.classList.toggle('stroll', on); if (!on) { if (!writing) light([1, -1]); return }
  const go = () => { const runs = all('.run', sheet); runs.forEach((run, i) => run.classList.toggle('open', i === step % runs.length)); step++ }
  step = 0; here(null); go(); if (!still) walking = setInterval(go, 1500) }

// The scroll tells the window what to show. Its own buttons do the same, until the scroll moves on.
const stage = $('.stage'), hold = $('.hold'), says = all('.says div'), names = ['files', 'outline', 'source', 'focus', 'read', 'roll'], own = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
const views = [[], ['marks'], ['down'], ['source'], ['files', 'outline'], ['focus'], ['read'], ['dark'], ['kami']]
let at = 0, chosen = null, rolled = false
const wear = paper => { root.dataset.paper = paper; for (const one of all('.papers button')) one.setAttribute('aria-pressed', one.dataset.paper === paper)
  // A phone paints its own bars in the color of the page.
  const page = getComputedStyle(root).getPropertyValue('--page').trim(); for (const meta of all('meta[name=theme-color]')) meta.content = page }
function set(name, on) { const was = has(name); win.classList.toggle(name + '-on', on); $(`[data-tool=${name}]`)?.setAttribute('aria-pressed', on)
  if (was === on) return
  // Reading Mode and Source Mode are mutually exclusive, and Typewriter Mode pauses in either, matching the desktop app.
  if (name === 'read' && on && has('source')) set('source', false)
  if (name === 'source' && on && has('read')) set('read', false)
  if (name === 'read' || name === 'source') {
    const paused = has('read') || has('source')
    if (paused && has('roll')) { rolled = true; set('roll', false) }
    $('[data-tool=roll]').disabled = paused
    if (name === 'read') { if (on && sheet.classList.contains('typing')) { show++; finished() }
      // Nothing is written on a page that is read: no caret, no marks, and the typewriter waits.
      if (on) { leave(); here(null) }
      sheet.contentEditable = !on; sheet.setAttribute('aria-readonly', on)
      if (!on) { here(sheet.children[1]); if (document.activeElement === sheet) take() } }
    if (!paused && rolled) { rolled = false; set('roll', true) }
  }
  // The room at the ends comes and goes with the page where it stands, and then it glides to the line.
  if (name === 'roll') { const old = parseFloat(getComputedStyle(page).paddingTop), top = page.scrollTop, half = Math.round(page.clientHeight / 2)
    page.style.padding = on ? `${half - 17}px 32px ${half}px` : ''; page.scrollTop = top + parseFloat(getComputedStyle(page).paddingTop) - old
    if (on) roll(true) }
  tell(); setTimeout(tell, 320) }
function scrolled() { const box = stage.getBoundingClientRect(), far = -box.top / (box.height - hold.offsetHeight)
  const next = far <= .015 || far >= 1.1 ? 0 : Math.min(views.length - 1, 1 + Math.floor(far * (views.length - 1)))
  if (next === at) return; at = next; const view = views[at]
  says.forEach((one, i) => one.classList.toggle('on', i === at - 1)); for (const name of names) set(name, view.includes(name))
  wear(view.find(name => name === 'dark' || name === 'kami') ?? chosen ?? own); $('.papers').hidden = true
  if (sheet.classList.contains('typing')) { show++; finished() }
  if (!writing) { stroll(view.includes('marks')); if (view.includes('focus') || !at) here(sheet.children[1]) }
  page.scrollTo({ top: view.includes('down') ? $('.h2', rest).offsetTop - page.offsetTop - 24 : 0, behavior: still ? 'instant' : 'smooth' }) }
addEventListener('scroll', scrolled, { passive: true }); addEventListener('resize', () => { scrolled(); tell() }); wear(own); scrolled()
for (const tool of all('[data-tool]')) { tool.addEventListener('pointerdown', e => e.preventDefault()); tool.addEventListener('click', () => { const name = tool.dataset.tool
  if (name !== 'paper') return set(name, !has(name))
  const card = $('.papers'); card.hidden = !card.hidden; tool.setAttribute('aria-expanded', !card.hidden) }) }
for (const one of all('.papers button')) one.addEventListener('click', () => { chosen = one.dataset.paper; wear(chosen) })

// The button gets the file for this computer. A phone, and what there is no build for, goes to the list.
const get = $('.hero .get'), list = get.textContent
function offer(system) { for (const one of all('.files a')) one.classList.toggle('mine', one.dataset.file === system)
  const file = system && $(`.files [data-file=${system}]`); get.href = file ? file.href : '#download'; get.textContent = file ? file.dataset.get : list
  $('.go').classList.toggle('one', !file) }
offer(systemOf(navigator.userAgent, navigator.maxTouchPoints))
navigator.userAgentData?.getHighEntropyValues?.(['architecture']).then(hints => offer(systemOf(navigator.userAgent, navigator.maxTouchPoints, hints)), () => {})

// Commands and config snippets are copied by their button, and left selected where the clipboard is closed.
for (const copy of all('.command button')) {
  const label = copy.title; let copied = 0
  copy.addEventListener('click', async () => { const code = copy.closest('.command').querySelector('code')
    try { await navigator.clipboard.writeText(code.textContent) } catch { return getSelection().selectAllChildren(code) }
    copy.classList.add('copied'); copy.title = copy.dataset.copied; copy.setAttribute('aria-label', copy.title); clearTimeout(copied)
    copied = setTimeout(() => { copy.classList.remove('copied'); copy.title = label; copy.setAttribute('aria-label', label) }, 1800) })
}
for (const link of all('.languages a')) link.addEventListener('click', () => {
  try { localStorage.setItem('language', link.pathname.replaceAll('/', '') || 'en') } catch { /* Not kept. */ } })
addEventListener('click', e => { const menu = $('.languages'); if (!menu.contains(e.target)) menu.open = false
  if (!e.target.closest('.papers, [data-tool=paper]')) { $('.papers').hidden = true; $('[data-tool=paper]').setAttribute('aria-expanded', false) } })
