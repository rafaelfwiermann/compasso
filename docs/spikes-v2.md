# Testes reais da arquitetura v2 (fatia F0): S1–S9

Task 007, 2026-12-21, Windows 11 Pro 26300, **Claude Code 2.1.354** (`claude --version`; todas as sessões de teste
nessa versão), Go 1.27.0, Node 22.23.2. Referência: `docs\arquitetura-v2.md`, seção 10.1.

## Resumo

| id | veredito | em 1 linha |
|---|---|---|
| S1 | **sim** | `Stop` + `asyncRewake` acorda sessão ociosa; o `timeout` do hook vale (padrão 600 s mata a espera sem acordar); os dois hooks em espera ficam vivos. |
| S2 | **sim** | Hooks do `--settings` somam com os do usuário, de plugin e do `settings.local.json`. |
| S3 | **parcial** | `http` + `allowedEnvVars` funciona, **menos no `SessionStart`** (não suportado). `SessionEnd` dispara ao fechar a janela do wt; não dispara no `taskkill /F`. |
| S4 | **sim** | `${COMPASSO_AGENTE:-}` expande no header; sem a variável chega vazio. Sem o `:-` chega o texto literal `${...}`. |
| S5 | **sim** | Reinício do servidor é transparente (reconecta e relê a lista, ferramenta nova incluída). Fora do ar por ~72 s: `failed`, pede `/mcp reconnect`. |
| S6 | **sim** | Electron e tudo abaixo herdam o job (lançado do Explorer e do WT); `KILL_ON_JOB_CLOSE` matou claude, ConPTY e netos. |
| S7 | **sim** (mantém o id) | `--resume` mantém o `session_id`; `--fork-session` e `/clear` geram outro. Pasta `<session_id>\`: mediana 54 KB, máx. 3,8 MB. |
| S8 | **não testado** | Só valia se a S1 falhasse. |
| S9 | **sim** | `modernc.org/sqlite`: +6 MB no exe, build incremental 1,1 → 1,3 s. |

## O que muda no desenho

1. **`timeout` do hook `Stop` (seção 5, `nucleo aguardar`).** O desenho diz "espera de no máximo 10 min e refaz". O
   padrão do hook é 600 s, e o hook morto por tempo **não acorda a sessão**: ninguém rearma e o orquestrador ocioso para de
   receber avisos. Declarar `"timeout"` grande no `settings.json` (604800 foi aceito) e refazer o pedido HTTP dentro do
   mesmo processo.
2. **`aguardar` órfão (S1).** Encerrar a sessão com `kill` do ConPTY não mata o hook: `bash` + `node` ficam vivos até o
   próprio fim. O servidor deve responder ao `aguardar` de agente `encerrado` com "sair 0".
3. **`SessionStart` não pode ser `http` (seções 4 e 5, passo 1b).** Usar hook `command` (`nucleo hook`), que recebe o
   mesmo JSON no stdin e o `CLAUDE_CODE_MESSAGING_SOCKET` no ambiente. No `SessionEnd` o socket já vem vazio.
4. **Seção 7: a saída (a) (hash da lista + `list_changed`) é desnecessária.** O Claude Code 2.1.354 usa o protocolo
   `2026-07-28`, mantém um `subscriptions/listen` aberto e, ao reconectar, reabre e chama `tools/list`. Sem `/mcp`.
   O risco que resta é o servidor ficar fora por mais que as tentativas do cliente (~31 s pela documentação).
5. **Shutdown na recarga (F9), dedução não medida:** o `listen` é um pedido HTTP sempre aberto por sessão, então o
   `Shutdown` com 2 s deve sempre estourar o prazo. Fechar (`Close`) depois dele.
6. **`.mcp.json`:** o `:-` é obrigatório.
7. Nada muda em S2, S6, S7, S9 e D6 (copiar a pasta `<session_id>\` acrescenta ~5% sobre os `.jsonl`).

## Como foi testado

Tudo em `...\scratchpad\spike\` (descartável, some com a limpeza do temporário):
- `proj\`: projeto temporário com `.mcp.json` (servidor `spike` em `http://127.0.0.1:7991/mcp`) e `.claude\settings.local.json`;
- `srv\main.go`: servidor de teste com o go-sdk v1.9.0 `Stateless: true` e uma rota `/hook`, registrando cada pedido
  (portas 7991, 7992 e 7995; a 7777 do stable não foi tocada);
- `drive.js`: abre o `claude.exe` interativo num ConPTY (o `node-pty` de `app\node_modules`), com as variáveis
  `CLAUDE*`/`COMPASSO*` herdadas removidas, e permite digitar e ler a tela;
- `p.ps1`: o mesmo para `claude -p`.

Abreviações nos comandos: `claude` = `claude.exe` com o ambiente limpo, em `proj\`; `ISOL` = `--setting-sources project,local`
(sem os hooks do usuário).

---

## S1. `Stop` com `asyncRewake` acorda sessão ociosa? — **sim**

Claude Code 2.1.354. Hook (arquivo passado em `--settings`):

```json
{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"node .../aguardar.js A 900","asyncRewake":true,"timeout":3600}]}]}}
```
`aguardar.js` espera um arquivo de liberação ou N segundos, escreve o aviso no stderr e sai com 2.

Comando (sessão interativa, com os hooks do usuário): `claude --model haiku --settings s1-A.json`, prompt
`responda apenas a palavra OK1`, depois 81 s parada.

Transcrição (ninguém digitou):
```
"content":"<task-notification>\n<summary>Stop hook feedback</summary>\n</task-notification>\n<system-reminder>\nStop hook blocking error from command \"Stop\": AVISO-S1-A-1 (esperou 81s): responda apenas RECEBIDO-1\n\n</system-reminder>"
"origin":{"kind":"task-notification","producer":"session-task"}
```
Tela: `● RECEBIDO-1`. O texto chega como "Stop hook blocking error": o aviso do compasso precisa se explicar sozinho.

**Dois `Stop` com o anterior esperando: os dois rodam** (o Claude Code não mata o antigo), e cada um acorda a sessão quando
sai. Pids 11128 (n=2) e 11676 (n=3) vivos ao mesmo tempo; liberados um a um, vieram `RECEBIDO-2` e `RECEBIDO-3`.

**`timeout`** (`--settings` + `ISOL`):

| `timeout` | script espera | resultado |
|---|---|---|
| 3600 | 900 s | acordou (`n=4 fim apos 900s`; `AVISO-S1-A-4 (esperou 900s)` na transcrição) |
| (sem) | 660 s | hook morto antes: log só com `n=1 inicio`, processo sumiu, **sessão não acordou** (padrão 600 s) |
| 20 | 60 s | idem: morto, sem acordar |
| 604800 | 45 s | aceito, acordou |
| 3000000 | 45 s | aceito, acordou |

A maior espera testada de fato foi 900 s. Não encontrei um teto para o valor de `timeout`.

**Órfão:** ao encerrar a sessão (`pty.kill`), os processos do hook continuaram vivos (`bash.exe` → `node aguardar.js`)
até o próprio prazo.

## S2. `--settings` soma com os hooks do usuário? — **sim**

2.1.354. Comando (sem `ISOL`, ou seja, com os hooks do usuário):
`claude -p "responda apenas ok" --model haiku --settings s3.json --strict-mcp-config --debug-file dbg2.txt`

Trecho do debug (mesma sessão):
```
Hooks: SessionStart:startup [node .../cmdhook.js local-SessionStart] finished with status 0      <- settings.local.json do projeto
Hooks: SessionStart:startup [node .../cmdhook.js settings-SessionStart] finished with status 0   <- --settings
Hooks: SessionStart:startup [...ai-memory.exe ... --event session-start ...]                     <- usuário
Hooks: SessionStart:startup [node ... hooks/ponytail-activate.js ...]                            <- plugin
Hooks: SessionStart:startup [node ".../graft-hooks.cjs" session-start] finished with status 0    <- usuário
```
O mesmo em `UserPromptSubmit` e `Stop`.

## S3. Hook `http` no Windows e `SessionEnd` — **parcial**

2.1.354. `s3.json`: em `SessionStart`, `SessionEnd`, `UserPromptSubmit` e `Stop`, um hook `http`
(`url` 127.0.0.1:7992, headers `X-Compasso-Agente: $COMPASSO_AGENTE` e `X-Compasso-Inbox: $CLAUDE_CODE_MESSAGING_SOCKET`,
`allowedEnvVars` com os dois) e um hook `command` de controle.

Comando: `claude -p "responda apenas ok" --model haiku ISOL --settings s3.json --strict-mcp-config`

- **`SessionStart` http não roda.** Debug:
  `Skipping HTTP hook http://127.0.0.1:7992/hook?...ev=SessionStart — HTTP hooks are not supported for SessionStart`.
  O `command` do mesmo evento rodou (`source=startup`).
- Os outros três chegam, com `agente=[AG-P]` e `inbox=[\\.\pipe\LOCAL\cc-msg-eb6d…]` (vazio no `SessionEnd`). Variável
  fora de `allowedEnvVars` chega vazia.
- O corpo traz o que a seção 4 diz:
  `{"session_id":"581ff8ab-…","transcript_path":"C:\\Users\\RLZ\\.claude\\projects\\…\\581ff8ab-….jsonl","cwd":"…","hook_event_name":"SessionEnd","reason":"other"}`.
  O `model` apareceu no `Stop`; no `SessionEnd` não.

`SessionEnd` por forma de fechar:

| como | `SessionEnd` |
|---|---|
| `/clear` | sim, `reason=clear`, seguido de `SessionStart source=clear` com id novo |
| `/exit` | sim, `reason=prompt_input_exit` |
| fim do `claude -p` | sim, `reason=other` |
| **fechar a janela do wt** (`wt -w spike-s3-wt new-tab …` + `WM_CLOSE` na janela) | **sim**, `reason=other` |
| `taskkill /F /PID <claude>` | **não** |
| `kill()` do node-pty (mata os processos) | **não** |

A janela do wt tinha uma aba só: fechar a aba é o mesmo encerramento de console. Não fechei uma aba entre várias.
Plano B da 10.1: `SessionStart` vira `command` (`nucleo hook`); a cópia no fim do processo cobre o `taskkill`.

## S4. `${COMPASSO_AGENTE:-}` no header do `.mcp.json` — **sim**

2.1.354. `.mcp.json`:
```json
{"mcpServers":{"spike":{"type":"http","url":"http://127.0.0.1:7991/mcp",
  "headers":{"X-Compasso-Agente":"${COMPASSO_AGENTE:-}","X-Sem-Padrao":"${COMPASSO_SEMPADRAO}"}}}}
```
Comando, com `COMPASSO_AGENTE=AG-S4-42` e depois sem a variável:
`claude -p "Chame a ferramenta mcp__spike__ping e responda com o texto exato que ela devolver." --model haiku ISOL`

Resposta: `ping ok ver=v1 pid=4800 agente="AG-S4-42"` e `ping ok ver=v1 pid=4800 agente=""`.
Headers no servidor: `"X-Compasso-Agente":[""]`, `"X-Sem-Padrao":["${COMPASSO_SEMPADRAO}"]`.

## S5. Servidor stateless que reinicia — **sim**

2.1.354. Comando (interativo): `claude --model haiku ISOL --settings s5.json --mcp-config proj\.mcp.json --strict-mcp-config`;
o servidor foi morto e religado entre e durante as chamadas.

| situação | o que aconteceu |
|---|---|
| reinício entre duas chamadas (~1 s fora), servidor novo com ferramenta a mais | ~2 s depois de subir: `subscriptions/listen` + `tools/list` sozinhos; `ping` respondeu `ver=v2`; a ferramenta `nova` foi achada e chamada, sem `/mcp` |
| servidor morto **durante** a chamada | o modelo recebe `ECONNRESET: The socket connection was closed unexpectedly`; a sessão reconecta ~1,2 s depois de o servidor voltar |
| chamada com o servidor fora (poucos s) | `MCP server "spike" is not connected` (ainda "connecting"); **uma falha não marca `failed`** |
| ~72 s fora | `failed to connect with ECONNREFUSED`; servidor de volta não recebe mais nenhum pedido |
| depois disso, `/mcp reconnect spike` | `Reconnected to spike` |

Log do servidor no 1º caso:
```
17:07:02.233 MATOU
17:07:03.588 up v2
17:07:05.238 REQ POST /mcp subscriptions/listen
17:07:05.241 REQ POST /mcp tools/list
```
**`list_changed` dentro de uma resposta: atualiza.** O servidor escreveu
`data: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}` antes do resultado de `tools/call`, e o cliente chamou
`tools/list` em seguida. Já `req.Session.NotifyToolListChanged(ctx, nil)` do go-sdk v1.9.0 devolve `nil` e **não envia
nada** no modo stateless (só a linha injetada à mão apareceu na resposta).

O limite exato entre "reconecta sozinho" e `failed` não foi medido (está entre 1 s e 72 s).

## S6. Job object — **sim**

2.1.354. `jobrun.exe` (Go, só `syscall`): `CreateJobObjectW`, `KILL_ON_JOB_CLOSE` sem breakaway, atribui a si mesmo e abre o
Electron 45 do `app\` com um `main.js` mínimo (janela oculta, `node-pty` com `claude.exe` e `cmd.exe`, um servidor filho
`detached`). Netos: `ping` pela ferramenta Bash em segundo plano, por `!ping`, por `start /b` e por `start` (console novo).

Comandos: `explorer.exe out-explorer2.cmd` e `wt -w spike-s6-wt new-tab cmd /c out-wt.cmd`.

```
jobrun pid=9864 ja estava em job antes=1 pai=460 cmd.exe
AssignProcessToJobObject(eu) ok=1
job: 24 processos; descendentes de jobrun: 23
descendentes FORA do job:
(taskkill /F só no jobrun)  vivos depois: 0 de 24
```
- Lançado do WT, saindo por `app.quit()`: todos os processos do job morreram. A varredura pai→filho também listou 22
  `chrome.exe` "fora do job": são o Chrome do dono, aberto às 08:14, com um pid de pai reaproveitado. Não foram tocados.
- O job aninha sobre o job em que o processo já estava (Explorer e WT: `ja estava em job antes=1`).
- **`AssignProcessToJobObject` aninhado (plano B):** num job vazio, um `claude.exe` já rodando entra
  (`Assign em job vazio ok=1`) e morre ao fechar o job. Já num segundo job **que tinha outros processos**, o `claude.exe`
  e os renderers do Electron deram `Access is denied`. Se o plano B for usado um dia, atribuir um job por agente.

## S7. `--session-id`, `--resume` e tamanho da pasta — **sim, mantém o id**

2.1.354. Comandos (`claude -p … --output-format json`, `ISOL`):
```
--session-id 25cd1bff-… -n spike-s7   -> session_id=25cd1bff-…
--resume 25cd1bff-…                   -> session_id=25cd1bff-…
--resume 25cd1bff-… --fork-session    -> session_id=5660db06-…
--session-id 25cd1bff-… (de novo)     -> Error: Session ID 25cd1bff-… is already in use.
```
Interativo, `--resume <id> -n spike-s7b`: hook `SessionStart source=resume sid=25cd1bff-…`.

Tamanho, medido nas 288 sessões desta máquina (`~\.claude\projects`):

| | `.jsonl` | pasta `<session_id>\` (61 sessões têm) |
|---|---|---|
| mediana | 1.077 KB | 54 KB |
| p90 | 2.542 KB | 555 KB |
| máximo | 10,1 MB | 3,8 MB |
| total | 379 MB | 17 MB |

## S8. Inbox da sessão — **não testado**

A S1 passou. Ficou só o registro de que `CLAUDE_CODE_MESSAGING_SOCKET` chega ao hook (named pipe `\\.\pipe\LOCAL\cc-msg-…`).

## S9. `modernc.org/sqlite` — **sim**

v1.64.0, em cópias no scratchpad (o `go.mod` do núcleo não foi tocado; ele já traz o sqlite, posto por outra fatia).
Comando: `go build -o x.exe .` (e `-ldflags "-s -w"`), 3 builds depois de mudar uma linha.

| | exe | com `-s -w` | build incremental | build a frio (`GOCACHE` vazio) |
|---|---|---|---|---|
| go-sdk sem sqlite | 12,8 MB | 8,8 MB | 1,1 s | 35 s |
| go-sdk com sqlite | 18,8 MB | 12,6 MB | 1,3 s | 110 s |
| cópia do núcleo atual (com sqlite) | 18,8 MB | 12,6 MB | 1,5 s | — |

Funciona: SQLite 3.54.1, `journal_mode=wal`, e o índice único parcial recusou o 2º orquestrador vivo
(`UNIQUE constraint failed: agente.missao (2067)`). Plano B (ncruces) não é preciso.

---

## Limpeza e efeitos colaterais

Foram registrados 101 pids (drivers, claude, hooks, servidores, jobrun/Electron e netos). **Nenhum processo de teste vivo**;
portas 7991–8005 sem ouvinte; 7777 (stable, pid 11344) intacta. Três números da lista aparecem ocupados por processos
novos, que não são do teste (pid reaproveitado): 10316 (`pwsh`, criado 17:25), 13428 (`msedgewebview2`), 24820
(`WmiPrvSE`). Dois hooks `aguardar` órfãos da S1 e o servidor da S3 foram mortos à mão.

```
1064 1200 1844 3024 3620 3760 4048 4388 4800 5128 5356 6016 6624 6760 7296 7320 8004 8416 8496 8544 8888 9048 9084 9604
9832 9864 9988 10316 10420 10436 11128 11676 11744 11940 11948 11984 11996 12268 12316 13044 13072 13092 13428 13448
14068 14164 15072 16252 16256 16304 16608 17788 18520 18560 18792 18920 19084 19176 19216 20468 20476 20912 21068 21224
21384 21448 21484 21540 22456 22672 22680 22800 22840 22944 23120 23148 23188 24144 24180 24608 24820 25016 25192 25312
25588 25592 25628 25708 25736 25744 25768 25848 26000 26244 26252 26304 26368 26412 26448 26480 26500
```

Ficou para trás: as transcrições das sessões de teste em `~\.claude\projects\C--Users-RLZ-AppData-Local-Temp-claude-s-454915662228-scratchpad-spike-proj\`
e, nas duas rodadas com os hooks do usuário (S1-A e S2), a captura do ai-memory. O `settings.json` global e os
`.mcp.json` reais não foram alterados. Janelas do wt e do Explorer abriram e fecharam durante a S3 e a S6.

---

# T0: reabrir sessões com o Claude real (task 027)

2026-12-22, Windows 11 Pro 26300, **Claude Code 2.1.355**, `--model haiku` (Haiku 5.5). Só o que a 016 não respondeu.

| item | resposta | evidência |
|---|---|---|
| 1. `/clear`: id muda? `source=clear`? o `asyncRewake` em espera sobrevive e acorda? | **sim** nas três | `SessionEnd reason=clear` (id `d8f9b2e9`), depois `SessionStart source=clear` (id `501c550b`); nenhum `Stop`. Os 2 processos em espera seguiam vivos; liberado o mais novo, a sessão nova respondeu `RECEBIDO-23900`. |
| 2. `/compact`: o mesmo | id **não** muda; `source=compact` **sim**; espera sobrevive e acorda **sim** | `PreCompact trigger=manual`, `SessionStart source=compact` com o mesmo id; sem `SessionEnd` nem `Stop`; `RECEBIDO-27020`. |
| 3. Texto do `SessionStart` chega ao modelo em `clear`, `compact`, `resume`? | **sim** nos três, por stdout e por `additionalContext` | Cada disparo emitiu um código aleatório; o modelo listou os dois códigos de cada `source`. Depois de `compact` e `resume` ele **também vê os códigos antigos**; depois de `clear`, só os novos. |
| 4. Matar no meio de uma resposta e `--resume`: a conversa volta? | **sim**, menos a resposta em curso | `taskkill /T /F` a 0,7 s, 8 s, 15 s e 30 s do envio. O `.jsonl` termina no pedido: **nenhum texto parcial**. Na tela voltam os turnos anteriores e o pedido, **sem marca de interrupção**. Parada 15 s, nada continua sozinho (sem linha nova, sem `Stop`). O modelo diz que não escreveu nada (em 3 dos 4 cita `No response requested.`). |
| 5. Matar com ferramenta rodando: o modelo sabe? | **sim** | `ping -n 3127` morto junto com a árvore. Tela: `Interrupted · What should Claude do instead?`. O modelo vê `[Tool call interrupted: the session ended before this call's result was recorded, so its outcome is unknown. Check whether it took effect before relying on it or running it again.]` |
| 6. Diálogo "Resume this conversation?" | **não reproduzi** | 11 casos, nenhum abriu: sessão comum; datas 3 dias atrás; 190 mil e 900 mil tokens no `usage`; as duas coisas; `..._RESUME_THRESHOLD_MINUTES=0` + `..._TOKEN_THRESHOLD=1`; limites altos; com pergunta inicial; modelo trocado; transcrição marcada como opus e como sonnet (cópias editadas das minhas sessões de teste). |
| 7. A pasta `<session_id>\` precisa voltar junto? | **sim** | Só com o `.jsonl` a sessão abre e conversa, mas a saída grande dá `File does not exist` (`tool-results\*.txt`) e o `SendMessage` ao subagente dá `No transcript found for agent ID`. Com a pasta, os dois funcionam. |

## Item 6: o que se sabe sem reproduzir

- Documentação (`sessions#the-resume-this-conversation-dialog`): planos Pro, Max e Ultra, conversa longa retomada depois de muito
  tempo ou em outro modelo. Há um diálogo mais antigo, com "Resume from summary"; "Don't ask again" nele desliga os dois
  (grava na configuração do usuário; não testei).
- Texto dentro do `claude.exe`: a estimativa usa um preço servido por modelo e plano, ausente sem assinatura, sem preço para o
  modelo ou com o cache de prompt desligado. Deduzo que o limite não se força só com a transcrição.
- Esta conta é Claude Max e não tem `resumeReturnDismissed`. Não achei flag para evitar.

## O que muda na T3 (servidor)

1. **Retomar depois de matar é seguro, mas nada continua sozinho.** Sem prompt não há turno nem `Stop` (confirma a 016). Se o
   agente morreu no meio de um turno e deve seguir, o prompt precisa dizer isso; o texto que estava sendo escrito se perdeu.
2. **Ferramenta interrompida dispensa aviso do compasso:** o Claude Code já diz ao modelo que o resultado é desconhecido.
3. **Restaurar a cópia = `.jsonl` + pasta.** `copiarTranscricao(copia, pastaOriginal)` (`nucleo\transcricao.go:18`) já copia os dois.
4. **Diálogo:** nada a construir. Se aparecer, fica no terminal para o dono responder (deduzo que sem `Stop` até lá).

## O que muda na T9 (situação atual depois de clear, compact e resume)

1. O desenho vale como está. Basta o `nucleo hook` escrever o texto no stdout; `additionalContext` não é necessário.
2. O texto deve dizer que **substitui as situações anteriores**: depois de `compact` e `resume` as antigas continuam visíveis.
3. `clear` troca o `session_id` (o `SessionStart` entrega o novo); `compact` e `resume` mantêm.
4. Não é preciso rearmar o `aguardar` depois de `clear` ou `compact`: o processo em espera continua valendo. Nenhum dos dois
   dispara `Stop`, então não contar com um novo ali. Quando ele acorda a sessão, o `UserPromptSubmit` também dispara.

## Como foi testado

Scripts em `C:\Users\RLZ\AppData\Local\Temp\claude\s\269464161452\scratchpad\t027\` (descartáveis), projeto `proj\`, `claude.exe`
sem variáveis `CLAUDE*`/`COMPASSO*`, no node-pty de `app\node_modules`:

```
claude.exe --setting-sources project,local --strict-mcp-config --model haiku --dangerously-skip-permissions
           --settings s-<caso>.json  [--session-id <id> | --resume <id>]
```

Hooks do `--settings`: `SessionStart` (dois `command`, um por stdout e um por JSON), `SessionEnd`, `PreCompact`,
`UserPromptSubmit` e `Stop` com `asyncRewake` (`espera.js`, no lugar do `nucleo aguardar`; o servidor real não foi usado).

| itens | comando |
|---|---|
| 1, 2, 3 | `node t123.js A` |
| 4, 5 | `node t45.js`, `node t4b.js`, `node t4c.js` |
| 6 | `node t6.js base,env0,velha,grande,velhagrande`, `node t6.js prompt,modelo,alto`, `node t6b.js` |
| 7 | `node t7.js` (este com `claude -p`, não interativo) |

Não testado: `/compact` automático; fechar a janela no meio de um turno (só `taskkill`); o diálogo de retomada.

**Limpeza:** nenhum processo de teste vivo (54 PIDs anotados; os 2 números ocupados no fim são reaproveitados por processos de
outra sessão). Ficaram 20 `.jsonl`, 2 pastas de sessão e `memory\` (vazia) em
`~\.claude\projects\C--Users-RLZ-AppData-Local-Temp-claude-s-269464161452-scratchpad-t027-proj\`, e os prompts de teste no
`~\.claude\history.jsonl`. Sessões da M1, app e porta 7778 não foram tocados.

---

# M1: a ligação da memória no Claude Code real (task 156)

2026-12-23, Windows 11 Pro 26300, **Claude Code 2.1.357**, ai-memory **3.8.0**, `nucleo.exe` deste branch, API de mentira no
lugar da Anthropic. Roteiros, saídas (`saidas\`) e a configuração gerada: `.compasso\dev\missoes\M1\prova-memoria\`.

| item | resposta | evidência |
|---|---|---|
| 1. Hooks da memória no `--settings`, somados aos do compasso; `Stop` e `UserPromptSubmit` com `async` | **sim** | No banco: `session-start`, `user-prompt` e `stop` de cada turno. No debug, os do compasso rodam junto e os `async` aparecem como `moved to the background`. |
| 2. MCP por `--mcp-config` junto do do compasso, sem aprovar o servidor | **sim**, com e sem bypass | Os dois `Successfully connected`; nenhuma tela de aprovação. **Sem bypass a chamada de ferramenta pede permissão**; com `permissions.allow` não pede. |
| 3. Dois `--plugin-dir` | **sim** | O modelo recebe `compasso-dev:planejar`, `memoria:ai-memory-retrieval` e `memoria:ai-memory-durable-pages`. |
| 4. `AI_MEMORY_HOME` nos hooks e na ponte; dois projetos abertos juntos | **sim** | Pastas de mesmo nome, `loja-a` e `loja-b`: cada uma só com os seus pedidos e páginas. Sem a variável, o pedido caiu no projeto `Aplicação da loja`. |
| 5. Consulta e escrita voltam; no ajudante a escrita é barrada | **sim** | Resultados das duas na transcrição. Com `permissions.deny`, a ferramenta sai da lista e a chamada dá `No such tool available`. |
| 6. Morto à força; o aviso de fim mandado depois cria a página | **sim**, com `AI_MEMORY_HOME` | `taskkill /T /F`: 0 páginas 8 s depois; `hook --event session-end` (70 a 120 ms) criou a página no projeto certo. Sem a variável e com `cwd` de outra pasta: código 0, **sem página** e um projeto a mais. |
| 7. Memória fora do ar | **sim, medido** | Abaixo. |

## Item 7 e tempos

| caso | até o 1º pedido (mediana) | por pedido | na tela do Claude |
|---|---|---|---|
| sem a ligação | 0,86 a 0,89 s | 39 a 40 ms | |
| com a memória | 0,98 a 1,27 s | 47 a 50 ms | nada |
| porta fechada ao abrir | 5,9 s | 56 ms | **nada** |
| aceita e não responde | 6,8 s | 47 ms | **nada** |
| cai no meio | | 37 a 39 ms | `Called ai-memory · 1 failed` se consultar (erro em 2,4 s) |

Duas rodadas de 7 pares para "sem" e "com"; 4 aberturas para porta fechada e 2 para travada. Sessão aberta com a memória fora fica
**sem as ferramentas** (`Connection failed`). Se ela cai no meio, a mesma sessão volta a consultar quando a memória volta, e
os pedidos do intervalo são gravados.

## Configuração que funcionou

`<exe>` = `ai-memory.exe`; `<dados>` = pasta da memória; `<url>` = `http://127.0.0.1:<porta>`.

Somado ao `--settings` do compasso, **só no orquestrador** (um grupo a mais em cada evento):

```json
{"SessionStart":     [{"hooks":[{"type":"command","command":"<exe>","timeout":10,"args":["--data-dir","<dados>","hook","--event","session-start","--agent","claude-code","--server-url","<url>"]}]}],
 "UserPromptSubmit": [{"hooks":[{"type":"command","command":"<exe>","timeout":10,"async":true,"args":["--data-dir","<dados>","hook","--event","user-prompt-submit","--agent","claude-code","--server-url","<url>"]}]}],
 "Stop":             [{"hooks":[{"type":"command","command":"<exe>","timeout":10,"async":true,"args":["--data-dir","<dados>","hook","--event","stop","--agent","claude-code","--server-url","<url>"]}]}]}
```

No mesmo arquivo: `"permissions":{"allow":[...]}` no orquestrador sem bypass (`mcp__ai-memory__memory_` + `query`,
`read_page`, `recent`, `write_page`, `patch_page`); `"deny"` no ajudante (`mcp__ai-memory__memory_` + `write_page`,
`patch_page`, `handoff_accept`, `feedback`, `message_pop`, `message_send`, `message_cancel`).

`--mcp-config` (orquestrador e ajudante):

```json
{"mcpServers":{"ai-memory":{"command":"<exe>","args":["--data-dir","<dados>","mcp-bridge","--no-session-id","--profile","core","--server-url","<url>"]}}}
```

- Ambiente do agente: `AI_MEMORY_HOME=<dados>\projetos\<slug>`.
- Argumentos: `--mcp-config <arq> --plugin-dir <plugin do compasso> --plugin-dir <plugin da memória>` (o `--mcp-config` aceita
  vários valores: não deixar o prompt logo depois dele).
- Plugin da memória: `.claude-plugin\plugin.json` = `{"name":"memoria"}` e, em `skills\`, as pastas `ai-memory-retrieval` e
  `ai-memory-durable-pages` geradas por `install-skills --target-dir` (ajudante: só a primeira).
- Fim do agente: `<exe> --data-dir <dados> hook --event session-end --agent claude-code --server-url <url>`, com
  `AI_MEMORY_HOME`, e no stdin `{"session_id":"<id atual>","cwd":"<projeto>","hook_event_name":"SessionEnd","reason":"other"}`.

## O que muda na task 5

1. **Dizer ao agente o nome do projeto.** As instruções do MCP e as duas skills mandam cliente sem sessão (o nosso, por
   causa do `--no-session-id`) passar `workspace` e `project`, deduzidos da pasta. Escrevendo assim, nasceu o projeto
   `aplicacao-da-loja`, sem erro. O texto do compasso precisa dizer: `workspace="default"`, `project="<slug>"` (testado: cai
   no lugar certo).
2. **`--server-url` nos hooks, na ponte e no aviso de fim** (`Ponte()` ainda não passa). Com `AI_MEMORY_SERVER_URL` herdada
   do computador, o hook mandou o pedido **e o token** para o outro endereço. Com a opção, nada saiu.
3. **`--profile core` na `Ponte()`**: 12 ferramentas.
4. **`permissions.allow`** sem bypass, senão cada consulta para na tela.
5. **O aviso de fim vale para todo fim**, não só `c-close`: sem hook `SessionEnd`, fechar normalmente também não cria página.
6. **A tela do compasso é o único aviso** de memória fora do ar.
7. **Senha na fila:** com a memória fora, o pedido fica em texto puro em `<dados>\hook-spool`, sem filtro. Sai filtrado e o
   arquivo some no primeiro `Stop` com ela de volta; se não voltar, fica. O `UserPromptSubmit` só enfileira.

## Como foi testado

`claude.exe` interativo num ConPTY, com `CLAUDE_CONFIG_DIR`, `USERPROFILE` e pasta da memória temporários, numa unidade
`subst` (para a subida de pastas não chegar ao perfil), `--model haiku`, portas sorteadas. Todo tráfego para fora passava
por um proxy que registra e barra. Em 98 sessões, nenhum pedido a `api.anthropic.com`; o `claude.exe` tentou
`downloads.claude.ai` e `github.com` (catálogo de plugins, por ser configuração nova). Nos logs, só o ai-memory 3.8.0 de
teste foi chamado; o da pessoa (3.1.1) foi de 897 para 901 sessões no período, com o trabalho normal rodando.

Não testado: modelo de verdade (se ele segue o texto e procura as ferramentas); o `aguardar` acordando a sessão com os
hooks novos (ele roda, mas não houve aviso a entregar); `/clear`, `/compact` e `--resume` com a memória (o `/clear` troca o
id: o aviso de fim tem de usar o atual); ajudante aberto pelo `c-delegate` (simulado: mesma configuração numa sessão de
orquestrador, sem hooks); app e Windows Terminal; mais de duas sessões juntas; outra versão do Claude Code.
