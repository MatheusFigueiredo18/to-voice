import type { Settings, Transform } from '../../shared/types'

export type HotkeyField = 'hotkey' | 'handsFreeHotkey' | 'meetingHotkey' | 'notesHotkey'
const FIELDS: HotkeyField[] = ['hotkey', 'handsFreeHotkey', 'meetingHotkey', 'notesHotkey']

/** Se a combinação já dispara outra ação. `field` é o atalho sendo trocado. */
export function hotkeyConflict(combo: number[], settings: Settings, transforms: Transform[], field?: HotkeyField): boolean {
  const key = (c: number[]): string => [...c].sort().join()
  // só mãos livres pode repetir o atalho de segurar: vira toque duplo
  const pair: HotkeyField[] = field === 'hotkey' || field === 'handsFreeHotkey' ? ['hotkey', 'handsFreeHotkey'] : field ? [field] : []
  const others = [...FIELDS.filter((f) => !pair.includes(f)).map((f) => settings[f]), ...transforms.map((t) => t.hotkey)]
  return others.some((c) => c.length > 0 && key(c) === key(combo))
}
