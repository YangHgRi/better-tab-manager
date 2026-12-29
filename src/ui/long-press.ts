/**
 * Long-press gesture for rows that live inside svelte-dnd-action zones.
 *
 * svelte-dnd-action listens for touchstart on each zone item and (unless delayed)
 * claims the gesture immediately, which makes ordinary swipes scroll poorly and
 * leaves no room for selecting on long press. Here the row stops that touchstart
 * until the finger has stayed within `JITTER_PX` for `LONG_PRESS_MS`. A cancelled
 * gesture is left to the browser so a swipe scrolls normally. Once the press is
 * long enough, `onLongPress` selects the row and a synthetic mousedown hands the
 * rest of the touch sequence to the library; the real touchmove/touchend events
 * then drive its normal pointer drag.
 */

export const LONG_PRESS_MS = 300
const JITTER_PX = 8
// Long enough for the browser's compatibility click after release.
const CLICK_GUARD_MS = 450

export interface LongPressDetail {
  x: number
  y: number
}

export interface LongPressOptions {
  /** The press became a long press: select the row / arm the drag here. */
  onLongPress: (detail: LongPressDetail) => void
  /** Re-checked on touchstart; returning true leaves the touch alone. */
  disabled?: () => boolean
}

const INTERACTIVE = 'button, input, textarea, select, a, label, [contenteditable="true"]'

// A single guard shared by all rows: after a long press, swallow the click
// svelte-dnd-action may synthesize on touchend and the browser's compatibility
// click. Any new touch starts a new gesture, so it ends the guard.
let clickGuardUntil = 0
let clickGuardOn = false
let clickGuardTimer: number | undefined

function endClickGuard() {
  if (clickGuardTimer !== undefined) {
    clearTimeout(clickGuardTimer)
    clickGuardTimer = undefined
  }
  if (!clickGuardOn) return
  clickGuardOn = false
  window.removeEventListener('click', swallowClick, true)
  window.removeEventListener('touchstart', onGuardedTouchStart, true)
}

function swallowClick(e: MouseEvent) {
  if (performance.now() >= clickGuardUntil) {
    endClickGuard()
    return
  }
  e.preventDefault()
  e.stopImmediatePropagation()
}

function onGuardedTouchStart() {
  endClickGuard()
}

function guardClicks() {
  clickGuardUntil = performance.now() + CLICK_GUARD_MS
  if (!clickGuardOn) {
    clickGuardOn = true
    window.addEventListener('click', swallowClick, true)
    window.addEventListener('touchstart', onGuardedTouchStart, true)
  }
  if (clickGuardTimer !== undefined) clearTimeout(clickGuardTimer)
  clickGuardTimer = window.setTimeout(endClickGuard, CLICK_GUARD_MS)
}

// Only one row gesture may be pending at a time.
let cancelActive: (() => void) | null = null

export function longPressDrag(node: HTMLElement, options: LongPressOptions) {
  let opts = options
  let phase: 'pending' | 'pressed' | null = null
  let timer: number | undefined
  let touchId = -1
  let startX = 0
  let startY = 0
  let lastX = 0
  let lastY = 0
  // Compatibility mouse events follow a touch tap; don't let them reach the
  // library's mousedown listener on the zone item after we handled the touch.
  let blockMouseUntil = 0

  const findTouch = (list: TouchList) => {
    for (let i = 0; i < list.length; i++) {
      if (list[i]!.identifier === touchId) return list[i]!
    }
    return null
  }

  const stopListeners = () => {
    window.removeEventListener('touchmove', onTouchMove, true)
    window.removeEventListener('touchend', onTouchEnd, true)
    window.removeEventListener('touchcancel', onTouchCancel, true)
    window.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('contextmenu', onContextMenu, true)
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
  }

  const reset = () => {
    stopListeners()
    phase = null
    touchId = -1
    if (cancelActive === reset) cancelActive = null
  }

  function onScroll() {
    if (phase === 'pending') reset()
  }

  function onContextMenu(e: Event) {
    // No browser long-press menu while a row gesture is being recognized.
    e.preventDefault()
  }

  const onTouchMove = (e: TouchEvent) => {
    if (phase === 'pressed') {
      // Keep the browser from scrolling while the library moves the dragged row.
      e.preventDefault()
      return
    }
    if (phase !== 'pending') return
    if (e.touches.length > 1) {
      reset()
      return
    }
    const t = findTouch(e.touches)
    if (!t) return
    lastX = t.clientX
    lastY = t.clientY
    if (Math.hypot(lastX - startX, lastY - startY) > JITTER_PX) {
      // Swipe: drop our listeners and let the browser scroll normally.
      reset()
    }
  }

  const onTouchEnd = (e: TouchEvent) => {
    if (!phase) return
    blockMouseUntil = performance.now() + CLICK_GUARD_MS
    if (phase === 'pressed') {
      // Stops the browser's compatibility click; the library may still dispatch
      // its own synthetic click if no drag started, so guard clicks too.
      e.preventDefault()
      guardClicks()
    }
    reset()
  }

  const onTouchCancel = () => {
    if (!phase) return
    blockMouseUntil = performance.now() + CLICK_GUARD_MS
    const wasPressed = phase === 'pressed'
    reset()
    if (wasPressed) {
      // The library listens for mouseup, not touchcancel; release the drag.
      window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: lastX, clientY: lastY }))
    }
  }

  const blockAfterTouchEnd = () => {
    blockMouseUntil = performance.now() + CLICK_GUARD_MS
    window.removeEventListener('touchend', blockAfterTouchEnd, true)
    window.removeEventListener('touchcancel', blockAfterTouchEnd, true)
  }

  const onTouchStart = (e: TouchEvent) => {
    endClickGuard()
    const target = e.target as Element | null
    const interactive = !!target?.closest(INTERACTIVE)
    // Always keep the library's own touchstart handling out of the way:
    // interactive controls shouldn't start a drag either (the library only
    // skips elements with .value, which SVG icons inside buttons don't have).
    e.stopPropagation()
    cancelActive?.()
    if (interactive) {
      // Their tap still produces compatibility mouse events; keep those away
      // from the library's mousedown listener on the zone item too.
      window.addEventListener('touchend', blockAfterTouchEnd, true)
      window.addEventListener('touchcancel', blockAfterTouchEnd, true)
      return
    }
    if (phase) reset()
    if (e.touches.length !== 1) return
    if (opts.disabled?.()) return

    const t = e.touches[0]!
    phase = 'pending'
    touchId = t.identifier
    startX = lastX = t.clientX
    startY = lastY = t.clientY
    cancelActive = reset
    window.addEventListener('touchmove', onTouchMove, { capture: true, passive: false })
    window.addEventListener('touchend', onTouchEnd, { capture: true, passive: false })
    window.addEventListener('touchcancel', onTouchCancel, { capture: true, passive: true })
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    window.addEventListener('contextmenu', onContextMenu, true)
    timer = window.setTimeout(() => {
      if (phase !== 'pending') return
      timer = undefined
      if (opts.disabled?.()) {
        reset()
        return
      }
      phase = 'pressed'
      cancelActive = null
      opts.onLongPress({ x: lastX, y: lastY })
      // Hand the still-down finger to svelte-dnd-action. Its mousedown path
      // attaches window listeners, and the real touchmove/touchend events that
      // follow drive the drag as usual.
      const dragItem = node.closest<HTMLElement>('.tab-wrap') ?? node
      blockMouseUntil = 0
      dragItem.dispatchEvent(
        new MouseEvent('mousedown', {
          bubbles: true,
          cancelable: true,
          button: 0,
          clientX: lastX,
          clientY: lastY,
        }),
      )
    }, LONG_PRESS_MS)
  }

  const onMouseDownCapture = (e: MouseEvent) => {
    if (performance.now() < blockMouseUntil) e.stopPropagation()
  }

  node.addEventListener('touchstart', onTouchStart, { passive: true })
  node.addEventListener('mousedown', onMouseDownCapture)

  return {
    update(next: LongPressOptions) {
      opts = next
    },
    destroy() {
      node.removeEventListener('touchstart', onTouchStart)
      node.removeEventListener('mousedown', onMouseDownCapture)
      window.removeEventListener('touchend', blockAfterTouchEnd, true)
      window.removeEventListener('touchcancel', blockAfterTouchEnd, true)
      reset()
    },
  }
}
