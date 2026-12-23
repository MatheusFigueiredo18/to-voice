import type { Transform } from './types'

const WIN = 3675
const ALT = 56

export const DEFAULT_TRANSFORMS: Transform[] = [
  {
    id: 'polish',
    name: 'Polir',
    hotkey: [WIN, ALT, 2],
    prompt:
      'Reescreva o texto para ficar mais claro e direto, mantendo o tom e a voz de quem escreveu. Corte repetições, corrija erros e reorganize quando isso ajudar a leitura. Não acrescente informações.'
  },
  {
    id: 'prompt-engineer',
    name: 'Engenheiro de prompt',
    hotkey: [WIN, ALT, 3],
    prompt:
      'Transforme o texto em um prompt claro para uma IA: objetivo, contexto, requisitos e formato da resposta. Mantenha tudo o que foi pedido e não invente requisitos.'
  }
]
