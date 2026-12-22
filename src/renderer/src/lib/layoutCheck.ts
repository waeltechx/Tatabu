/**
 * Measures a finished page and keeps its text readable: no words over a picture, over other
 * words or past the edge of the design. The preview and the PDF run the same check in the same
 * engine, so what is fixed on screen is fixed in the file.
 */

export interface LayoutProblem {
  kind: 'picture' | 'text' | 'edge'
  /** The words that are in the way. */
  text: string
}

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}
interface Line extends Box {
  block: HTMLElement
  text: string
}

/** Space kept between text and a picture, in CSS pixels. */
const GAP = 10

const overlaps = (a: Box, b: Box, by: number): boolean =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > by && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > by

function textLines(root: HTMLElement): Line[] {
  const out: Line[] = []
  const blocks = new Map<Element, HTMLElement>()
  const blockOf = (el: HTMLElement): HTMLElement => {
    const known = blocks.get(el)
    if (known) return known
    let b = el
    while (b !== root && b.parentElement && getComputedStyle(b).display.startsWith('inline')) b = b.parentElement
    blocks.set(el, b)
    return b
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const range = document.createRange()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement
    if (!parent || !node.textContent?.trim()) continue
    range.selectNodeContents(node)
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue
      // The middle of the line: the box around letters is taller than the letters themselves.
      const cut = r.height / 4
      out.push({
        left: r.left,
        right: r.right,
        top: r.top + cut,
        bottom: r.bottom - cut,
        block: blockOf(parent),
        text: node.textContent.trim()
      })
    }
  }
  return out
}

/** Photos and logos. Tiny icons and pictures that fill the page behind the text don't count. */
function pictures(root: HTMLElement, scale: number): Box[] {
  const page = root.getBoundingClientRect()
  return [...root.querySelectorAll('img')]
    .map((img) => img.getBoundingClientRect())
    .filter((r) => Math.min(r.width, r.height) >= 28 * scale && r.width < page.width * 0.6)
}

function remember(el: HTMLElement): void {
  if (el.dataset.fit === undefined) el.dataset.fit = el.getAttribute('style') ?? ''
}

/** Moves text out of the way where it can, and returns what is still wrong. */
export function fitLayout(root: HTMLElement): LayoutProblem[] {
  // A second run (once the fonts are there) starts from the untouched page.
  root.querySelectorAll<HTMLElement>('[data-fit]').forEach((el) => {
    el.setAttribute('style', el.dataset.fit ?? '')
    delete el.dataset.fit
  })
  const scale = root.offsetWidth ? root.getBoundingClientRect().width / root.offsetWidth : 1
  if (!scale) return []
  const pics = pictures(root, scale)
  const sheet = root.querySelector('.tc')?.getBoundingClientRect()

  // Narrowing a line can push the next ones down, so look again after each round.
  for (let round = 0; round < 4 && pics.length; round++) {
    let moved = false
    const done = new Set<HTMLElement>()
    for (const line of textLines(root)) {
      const pic = pics.find((p) => overlaps(line, p, scale))
      if (!pic) continue
      const el = line.block.closest<HTMLElement>('.r') ?? line.block
      if (done.has(el) || el === root) continue
      done.add(el)
      const b = el.getBoundingClientRect()
      const rtl = getComputedStyle(el).direction === 'rtl'
      const picLater = pic.left + pic.right > b.left + b.right
      const free = (picLater ? pic.left - b.left : b.right - pic.right) / scale - GAP
      if (free < Math.max(80, (b.width / scale) * 0.3)) continue
      remember(el)
      if (picLater !== rtl) el.style.maxWidth = `${free}px`
      else el.style.paddingInlineStart = `${b.width / scale - free}px`
      moved = true
    }
    if (!moved) break
    // Pictures sit on a line of the design: they may have moved with it.
    pics.splice(0, pics.length, ...pictures(root, scale))
  }

  const find = (): LayoutProblem[] => {
    const lines = textLines(root)
    const found: LayoutProblem[] = []
    const add = (kind: LayoutProblem['kind'], line: Line): void => {
      if (!found.some((f) => f.text === line.text)) found.push({ kind, text: line.text })
    }
    lines.forEach((a, i) => {
      if (pics.some((p) => overlaps(a, p, scale))) add('picture', a)
      if (sheet && (a.left < sheet.left - 2 * scale || a.right > sheet.right + 2 * scale)) add('edge', a)
      for (let j = i + 1; j < lines.length; j++) {
        const b = lines[j]!
        if (a.block !== b.block && !a.block.contains(b.block) && !b.block.contains(a.block) && overlaps(a, b, 2 * scale)) add('text', b)
      }
    })
    return found
  }
  let problems = find()
  if (problems.some((p) => p.kind !== 'picture')) {
    // Text that may not wrap is the usual reason: let it.
    for (const { block } of textLines(root)) {
      if (getComputedStyle(block).whiteSpace !== 'nowrap') continue
      remember(block)
      block.style.whiteSpace = 'normal'
      block.style.overflowWrap = 'anywhere'
    }
    problems = find()
  }
  return problems
}
