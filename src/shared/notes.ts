import type { Note } from './types'

const fold = (text: string): string =>
  text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

export function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.modifiedAt - a.modifiedAt)
}

export function filterNotes(notes: Note[], query: string): Note[] {
  const q = fold(query.trim())
  return q ? notes.filter((n) => fold(`${n.title}\n${n.content}`).includes(q)) : notes
}

export function noteLabel(note: Note): string {
  return note.title.trim() || note.content.split('\n').find((l) => l.trim())?.trim() || 'Nota sem título'
}
