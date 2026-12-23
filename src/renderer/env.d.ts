/// <reference types="vite/client" />

import type { ToVoiceApi } from '../preload'

declare global {
  interface Window {
    toVoice: ToVoiceApi
  }
}

export {}
