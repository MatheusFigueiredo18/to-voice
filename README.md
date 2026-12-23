# To Voice

Ditado por voz para qualquer app do Windows: segure o atalho, fale, solte, e o texto formatado aparece onde está o cursor.
Transcrição e formatação via **Groq**, usando a sua chave. Projeto independente, inspirado no Wispr Flow e sem ligação com ele.

## Baixar

**[Baixar o To Voice para Windows](https://github.com/MatheusFigueiredo18/to-voice/releases/latest/download/To-Voice-Setup.exe)** (sempre a última versão; as anteriores ficam em [Releases](https://github.com/MatheusFigueiredo18/to-voice/releases))

1. Abra o `To-Voice-Setup.exe`. O instalador não tem assinatura digital, então o Windows pode mostrar "O Windows protegeu o computador": clique em **Mais informações** e **Executar assim mesmo**.
2. Na primeira abertura, cole a sua chave da Groq, criada em [console.groq.com/keys](https://console.groq.com/keys).

Para atualizar, baixe e instale por cima: configurações, histórico e reuniões continuam no computador.

## Usar

| Gesto | Ação |
|---|---|
| Segurar **Ctrl + Win** | fala enquanto segura (push-to-talk) |
| Toque duplo, ou **Ctrl + Win + Espaço** | modo mãos livres; toque de novo para parar |
| Atalho próprio de mãos livres | um toque inicia, outro para; se for o mesmo de segurar, são dois toques |
| **Esc** | cancela o ditado |
| **Alt + Shift + Z** | cola a última transcrição |

O atalho pode ser trocado em Configurações. Com uma tecla comum no atalho (ex.: K ou F7), segurar por 250 ms fala e não digita, um toque curto digita a tecla, e mãos livres é só com atalho + Espaço; Ctrl, Alt, Shift, Win, Tab e CapsLock mantêm a função normal. Na primeira execução, o assistente pede a chave de API da Groq ([console.groq.com/keys](https://console.groq.com/keys)), que fica criptografada com DPAPI (`safeStorage`).

## Barra flutuante

A barra acompanha o mouse entre as telas. Parada, é só um traço; com o mouse em cima, mostra **Começar a ditar** e **Gravar reunião**; durante o ditado, fica mais comprida.

## Reuniões

Use o atalho de reunião ou o botão Gravar na página Notetaker. O To Voice grava o microfone e o som do computador separados, em qualquer app de chamada e sem bot na reunião. Depois de parar, a transcrição aparece fala por fala como **Você** e **Outros**, com um botão para copiar cada uma. Quando a transcrição termina, o To Voice usa o modelo de texto configurado na Groq para extrair tarefas e resumir o que foi discutido. A análise fica salva na reunião.

- O áudio fica em `%APPDATA%\To Voice\meetings`, até você apagar a reunião, mas é enviado à Groq para ser transcrito.
- Abra a reunião e use **Copiar relatório** ou **Exportar PDF** para levar as tarefas, o resumo e a transcrição completa. Em reuniões anteriores, use **Gerar tarefas e resumo**.
- Cada hora de reunião consome 2 horas de áudio da Groq. No plano gratuito, a transcrição segue devagar para reservar limite ao ditado: 1 hora de reunião leva cerca de 80 minutos. Os valores ficam em `src/main/quota.ts`.
- Durante a gravação dá para escrever em **Minhas anotações**; elas entram no relatório e nas respostas.
- As tarefas podem ser marcadas como feitas e as reuniões, organizadas em pastas.
- **Pergunte sobre suas reuniões** envia à Groq a pergunta e os trechos das reuniões que cabem no limite, só quando você pergunta.
- Uma gravação interrompida é recuperada ao abrir o app.
- Quando outro app de chamada usa o microfone, o To Voice pergunta se grava (ou grava sozinho, em Configurações, Notetaker).

## Vibe coding, conectores e MCP

- **Vibe coding**: com VS Code, Cursor, Windsurf ou Devin em foco, corrige a grafia de nomes que estão no arquivo aberto e transforma "index ponto ts" em `@index.ts`. Só os nomes parecidos com o que foi falado vão para a Groq, nunca o arquivo.
- **Conectores**: a agenda entra pelo endereço secreto iCal (Google ou Outlook), somente leitura e guardado com DPAPI. Avisa antes da reunião e usa o nome do evento como título.
- **MCP**: servidor local somente leitura (`list_meetings`, `get_meeting`, `search_meetings`) para Claude, Cursor, Claude Code e Codex. O trecho consultado vai para o provedor do app de IA usado.
- **Links**: `tovoice://ditar`, `tovoice://reuniao` e `tovoice://notas`, desligados por padrão.

## Insights

Sequência de dias, mapa de calor, palavras, velocidade, horas de Notetaker, reuniões por pasta e uso por tipo de app. Os números são contados por dia em `to-voice.json` e não somem ao apagar o histórico. O perfil de voz libera com 2.000 palavras e só envia ditados recentes à Groq quando você clica em **Descobrir**.

## Estilo e Transformações

- Um estilo para cada contexto (pessoal, trabalho, e-mail, outros), escolhido pelo app em foco. A limpeza automática tem quatro níveis.
- Transformações reescrevem o texto selecionado em qualquer app por atalho (vêm desligadas), ou todo ditado antes de colar.

## Notas

A página Bloco de notas guarda ideias rápidas, com busca, fixar e salvamento automático. O atalho **Abrir notas** mostra uma janela rápida com a nota mais recente. Com o cursor nela, o ditado funciona normalmente.

- Os botões de IA e o campo de instrução reescrevem a nota inteira pela Groq; **Desfazer** volta ao texto anterior.
- Ditado com a área de trabalho ou a barra de tarefas em foco vira uma nota, em vez de se perder.
- As notas ficam em `%APPDATA%\To Voice\to-voice.json`.

## Desenvolvimento

```bash
npm install
npm run dev        # Electron com hot reload
npm run typecheck
node --no-warnings scripts/check-hotkeys.mts
node --no-warnings scripts/check-meetings.mts
node --no-warnings scripts/check-notes.mts
node --no-warnings scripts/check-dictation.mts
node --no-warnings scripts/check-text.mts
node --no-warnings scripts/check-corrections.mts
node --no-warnings scripts/check-insights.mts
node --no-warnings scripts/check-extras.mts
npm run dist       # gera dist/To Voice Setup <versão>.exe
npm run release    # confere, gera o instalador e publica a versão do package.json no GitHub
```

## Arquitetura

- `src/main/hotkeys.ts`: hook de teclado global (`uiohook-napi`) com PTT, toque duplo, Esc e máscara do Menu Iniciar.
- `src/main/paste.ts`: salva o clipboard, cola com Ctrl+V sintético e restaura.
- `src/main/groq.ts`: Whisper (`whisper-large-v3-turbo`) e LLM de formatação (`openai/gpt-oss-20b`).
- `src/main/textProcessing.ts`: snippets, substituições do dicionário, prompt de vocabulário e filtro de alucinações.
- `src/main/store.ts`: configurações, histórico, dicionário e snippets em `%APPDATA%\To Voice\to-voice.json`.
- `src/renderer/bar`: barra flutuante (transparente, sempre no topo, clique atravessa), captura de microfone e onda.
- `src/renderer/hub`: janela principal (Início, Notetaker, Insights, Dicionário, Snippets, Estilo, Transformações, Bloco de notas, Configurações e boas-vindas). As cores e curvas ficam em `hub.css`.
- `src/shared/stats.ts`, `src/shared/migrate.ts`: contas dos Insights e migração das configurações antigas.
- `src/main/appContext.ts`: descobre o contexto pelo processo e título da janela.
- `src/main/meetingAsk.ts`: escolhe os trechos de reunião para responder perguntas.
- `src/renderer/bar/meetingRecorder.ts`: grava os dois canais em partes de 10 minutos.
- `src/main/meetings.ts`, `meetingQueue.ts`, `meetingText.ts`, `quota.ts`: reuniões em disco, fila de transcrição, montagem das falas e controle do limite.
- `src/main/audioHelper.ts`: silencia o som e vê quem usa o microfone (Core Audio, via PowerShell).
- `src/main/meetingDetector.ts`, `calendar.ts`, `ide.ts`, `transfer.ts`: chamadas, agenda, projeto aberto no editor, importar e exportar.
- `src/main/mcp.ts`, `mcpSetup.ts`: servidor MCP e registro nos apps de IA.
- `src/renderer/notice`: janelinha de aviso ao terminar uma gravação ou em caso de erro.

## Limitações conhecidas

- Apps rodando como administrador não aceitam o Ctrl+V sintético de um processo comum (UIPI).
- O estilo por app reconhece uma lista de apps e sites; os demais caem em Outros.
