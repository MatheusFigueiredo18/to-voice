// Publica a versão do package.json no GitHub: confere, gera o instalador, envia o código e cria a release.
// Uso: suba a versão no package.json, faça o commit e rode `npm run release`.
import { exec, execFileSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const sh = promisify(exec)
const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim()
const stop = (msg) => {
  console.error(msg)
  process.exit(1)
}

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const tag = `v${version}`

if (run('git', 'branch', '--show-current') !== 'main') stop('Publique a partir da branch main.')
if (run('git', 'status', '--porcelain')) stop('Há alterações sem commit. Faça o commit antes de publicar.')
if (run('git', 'ls-remote', '--tags', 'origin', `refs/tags/${tag}`)) stop(`${tag} já foi publicada. Suba a versão no package.json.`)

const checks = readdirSync('scripts').filter((f) => /^check-.*\.mts$/.test(f))
console.log(`Conferindo tipos e ${checks.length} testes...`)
await Promise.all([sh('npm run typecheck'), ...checks.map((f) => sh(`node --no-warnings scripts/${f}`))]).catch((e) =>
  stop(`Falhou: ${e.cmd}\n${e.stdout}${e.stderr}`)
)

console.log('Gerando o instalador...')
await sh('npm run dist', { maxBuffer: 64 * 1024 * 1024 }).catch((e) => stop(`Falhou: ${e.cmd}\n${e.stdout}${e.stderr}`))

// nome fixo: o link releases/latest/download/To-Voice-Setup.exe aponta sempre para a última versão
const dir = mkdtempSync(join(tmpdir(), 'to-voice-'))
try {
  const setup = join(dir, 'To-Voice-Setup.exe')
  copyFileSync(`dist/To Voice Setup ${version}.exe`, setup)
  console.log('Enviando ao GitHub...')
  run('git', 'push', 'origin', 'main')
  console.log(run('gh', 'release', 'create', tag, setup, '--target', run('git', 'rev-parse', 'HEAD'), '--title', `To Voice ${version}`, '--generate-notes'))
} finally {
  rmSync(dir, { recursive: true, force: true })
}
