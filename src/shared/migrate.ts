import { DEFAULT_SETTINGS, type Settings, type Style } from './types.ts'

/** Até a 0.3.8 havia um estilo só e um liga/desliga de formatação. */
export type StoredSettings = Partial<Settings> & { style?: Style; formattingEnabled?: boolean }

export function migrateSettings(stored: StoredSettings = {}): Settings {
  const { style, formattingEnabled, ...rest } = stored
  const settings: Settings = { ...DEFAULT_SETTINGS, ...rest }
  settings.styles = { ...DEFAULT_SETTINGS.styles, ...rest.styles }
  if (style && !rest.styles) settings.styles = { personal: style, work: style, email: style, other: style }
  if (formattingEnabled === false && !rest.cleanup) settings.cleanup = 'none'
  // padrão da v0.1.0 que a Groq não oferece mais (404)
  if (settings.formattingModel === 'llama-3.3-70b-versatile') settings.formattingModel = DEFAULT_SETTINGS.formattingModel
  return settings
}
