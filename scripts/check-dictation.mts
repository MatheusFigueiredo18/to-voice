// Autoteste do estado do ditado: node --no-warnings scripts/check-dictation.mts
import assert from 'node:assert/strict'
import { DictationState } from '../src/main/dictationState.ts'

const timer = setTimeout(() => {}, 0)
const session = (mode: 'ptt' | 'handsfree' = 'ptt') => ({ mode, startedAt: 0, maxTimer: timer })

const d = new DictationState()
assert.deepEqual(d.barState(), { kind: 'idle' })
assert.equal(d.busy, false)

assert.equal(d.begin(session()), true)
assert.equal(d.begin(session()), false, 'dois ditados ao mesmo tempo não')
assert.deepEqual(d.barState(), { kind: 'listening', mode: 'ptt' })

d.stop()
assert.deepEqual(d.barState(), { kind: 'processing' })
assert.equal(d.busy, true)

// falar de novo enquanto o anterior processa: é aqui que a barra não aparecia
assert.equal(d.begin(session('handsfree')), true, 'novo ditado não pode ser descartado')
assert.deepEqual(d.barState(), { kind: 'listening', mode: 'handsfree' }, 'a barra mostra a gravação nova')

const first = d.take()
assert.equal(first?.mode, 'ptt', 'áudios saem na ordem em que foram gravados')
d.finish()
assert.deepEqual(d.barState(), { kind: 'listening', mode: 'handsfree' }, 'terminar o anterior não apaga a barra')

d.stop()
assert.equal(d.take()?.mode, 'handsfree')
assert.deepEqual(d.barState(), { kind: 'processing' })
d.finish()
assert.deepEqual(d.barState(), { kind: 'idle' })
assert.equal(d.busy, false)
assert.equal(d.take(), null, 'áudio sem sessão é ignorado')

d.begin(session())
d.cancel()
assert.deepEqual(d.barState(), { kind: 'idle' }, 'cancelar não deixa processamento pendente')

console.log('dictation: ok')
process.exit(0)
