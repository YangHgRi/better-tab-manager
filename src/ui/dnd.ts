import { alertToScreenReader, SOURCES, TRIGGERS, type DndEvent } from 'svelte-dnd-action'
import { t } from '../i18n/i18n.svelte'

/** Replace the library's English announcements without changing keyboard dragging. */
export const announceDrag = <T extends { id: string }>(event: DndEvent<T>, label: (item: T) => string, list: string) => {
  if (event.info.source !== SOURCES.KEYBOARD) return
  const trigger = event.info.trigger
  if (trigger !== TRIGGERS.DRAG_STARTED && trigger !== TRIGGERS.DRAG_STOPPED && trigger !== TRIGGERS.DROPPED_INTO_ZONE) return
  const index = event.items.findIndex(item => item.id === event.info.id)
  const title = label(event.items[index])
  const key = trigger === TRIGGERS.DRAG_STARTED ? 'dnd.started' : trigger === TRIGGERS.DRAG_STOPPED ? 'dnd.stopped' : 'dnd.moved'
  alertToScreenReader(t(key, { title, n: index + 1, list }))
}
