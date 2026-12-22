import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { cn } from '@/lib/cn'
import type { DocHtml } from '@shared/docs/common'
import { fitLayout, type LayoutProblem } from '@/lib/layoutCheck'

const MM = 96 / 25.4
const PAPER = { A4: { w: 210, h: 297 }, Letter: { w: 215.9, h: 279.4 } }

/** Reads the @page margin from the document CSS ("22mm 20mm 20mm 22mm"), so the preview matches the PDF. */
function pageMargin(css: string): string {
  const m = /@page\s*\{[^}]*margin:\s*([^;}]+)/.exec(css)
  return m?.[1]?.trim() ?? '20mm'
}

/**
 * A live, scaled page preview of a printable document. The document is rendered in a
 * shadow root so its CSS can't leak into the app (and the app's can't leak in);
 * the app's bundled fonts still apply.
 */
export function DocPreview({
  doc,
  paper = 'A4',
  className,
  highlight,
  onProblems
}: {
  doc: DocHtml
  paper?: 'A4' | 'Letter'
  className?: string
  /** Text to highlight and scroll to ("Show me"). */
  highlight?: string | null
  /** Told what still overlaps on the page after it was fitted; an empty list when all is well. */
  onProblems?: (problems: LayoutProblem[]) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0.5)
  // The document's real height, so a second page shows instead of being cut off.
  const [contentH, setContentH] = useState(0)
  const tell = useRef(onProblems)
  useEffect(() => {
    tell.current = onProblems
  })
  const size = PAPER[paper]

  useLayoutEffect(() => {
    const el = frame.current
    if (!el) return
    const update = (): void => setScale(el.clientWidth / (size.w * MM))
    const measure = (): void => setContentH(host.current?.offsetHeight ?? 0)
    update()
    measure()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    const content = new ResizeObserver(measure)
    if (host.current) content.observe(host.current)
    return () => {
      ro.disconnect()
      content.disconnect()
    }
  }, [size.w])

  useEffect(() => {
    const el = host.current
    if (!el) return
    const root = el.shadowRoot ?? el.attachShadow({ mode: 'open' })
    // @page rules don't apply on screen: turn them into page padding instead.
    const screenCss = doc.css.replace(/@page\s*\{[^}]*\}/g, '')
    root.innerHTML = `<style>
      :host { all: initial; display: block; }
      mark.tatabu-hl, .tatabu-hl { background: #ffe45b; color: inherit; outline: 2px solid #ffe45b; border-radius: 2px; }
      ${screenCss.replace(/\bhtml\s*,\s*body\b|(?<![.\w-])body\b/g, '.page')}
      /* After the document's own rules, which reset body padding. */
      .page { background: #fff; color: #1d2433; width: ${size.w}mm; min-height: ${size.h}mm; padding: ${pageMargin(doc.css)}; box-sizing: border-box; }
    </style><div class="page" dir="${doc.dir}" lang="${doc.lang}">${doc.body}</div>`
    const page = root.querySelector<HTMLElement>('.page')
    let alive = true
    const fit = (): void => {
      if (!alive || !page) return
      tell.current?.(fitLayout(page))
      setContentH(el.offsetHeight)
    }
    fit()
    // Letters change width when the document's fonts and photo arrive: measure once more then.
    const images = [...root.querySelectorAll('img')].map((img) => img.decode().catch(() => undefined))
    void Promise.all([document.fonts.ready, ...images]).then(fit)
    return () => {
      alive = false
    }
  }, [doc, size.w, size.h])

  // Marking is separate from drawing the page, so moving over a list of changes doesn't redraw it.
  useEffect(() => {
    const page = host.current?.shadowRoot?.querySelector('.page')
    if (!page) return
    clearMarks(page)
    if (!highlight?.trim()) return
    const mark = markText(page, highlight.trim())
    if (mark && frame.current) scrollInside(frame.current, mark)
  }, [doc, size.w, size.h, highlight])

  return (
    <div ref={frame} className={cn('relative w-full overflow-hidden', className)}>
      {/* Left-to-right box: the full-size page is scaled from its top-left corner, also in an Arabic UI. */}
      <div dir="ltr" style={{ height: `${Math.max(size.h * MM, contentH) * scale}px` }} className="min-h-full">
        <div
          ref={host}
          dir="ltr"
          style={{ display: 'block', transform: `scale(${scale})`, transformOrigin: 'top left', width: `${size.w}mm` }}
          className="shadow-[0_1px_0_rgba(0,0,0,0.05)]"
        />
      </div>
    </div>
  )
}

function clearMarks(root: Element): void {
  root.querySelectorAll('mark.tatabu-hl').forEach((m) => {
    const parent = m.parentNode
    m.replaceWith(...m.childNodes)
    parent?.normalize()
  })
  root.querySelectorAll('.tatabu-hl').forEach((el) => el.classList.remove('tatabu-hl'))
}

/** Brings the mark into view inside the preview's own scroller; the app's page stays where it is. */
function scrollInside(frame: Element, mark: Element): void {
  let box = frame.parentElement
  while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) box = box.parentElement
  if (!box || box === document.documentElement || box === document.body) return
  const b = box.getBoundingClientRect()
  const m = mark.getBoundingClientRect()
  if (m.top >= b.top + 8 && m.bottom <= b.bottom - 8) return
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  box.scrollTo({ top: box.scrollTop + m.top - b.top - (b.height - m.height) / 2, behavior: calm ? 'auto' : 'smooth' })
}

/**
 * Marks the first occurrence of `needle` (case-insensitive, whitespace-tolerant): the words
 * themselves, or the line that holds them when they run over several pieces of text.
 */
function markText(root: Element, needle: string): Element | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const target = needle.replace(/\s+/g, ' ').toLocaleLowerCase()
  const probe = target.slice(0, 60)
  let node: Node | null
  while ((node = walker.nextNode())) {
    const text = (node.textContent ?? '').replace(/\s+/g, ' ')
    const i = text.toLocaleLowerCase().indexOf(probe)
    if (i >= 0) {
      const range = document.createRange()
      range.setStart(node, Math.min(i, node.textContent!.length))
      range.setEnd(node, Math.min(i + target.length, node.textContent!.length))
      const mark = document.createElement('mark')
      mark.className = 'tatabu-hl'
      range.surroundContents(mark)
      return mark
    }
  }
  let line: Element | null = null
  for (const el of root.querySelectorAll('*')) {
    // Document order: the last match is the innermost element that holds the text.
    if ((el.textContent ?? '').replace(/\s+/g, ' ').toLocaleLowerCase().includes(probe)) line = el
    else if (line && !line.contains(el)) break
  }
  // Text spread over several lines has no one place to mark.
  if (!line || (line.textContent ?? '').length > target.length * 1.5 + 40) return null
  line.classList.add('tatabu-hl')
  return line
}
