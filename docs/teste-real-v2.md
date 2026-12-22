# Teste real da v2 no canal dev

Task 018, 2026-12-21, 17:56–18:04. Windows 11 Pro 26300, Windows Terminal 1.25.3131, **Claude Code 2.1.354**, agentes em
**Haiku 5.5**. Porta 7778. Retrato: `go build -o <sp>\nucleo-dev.exe .` em `C:\compasso-dev\nucleo` às **17:56:18**
(árvore de trabalho sobre `7e62dab`, com mudanças não commitadas). Só relato: nenhum código foi alterado.

`<sp>` = `C:\Users\RLZ\AppData\Local\Temp\claude\s\354182745370\scratchpad`; projeto temporário = `<sp>\proj`.

## Resumo

| passo | o quê | veredito |
|---|---|---|
| 1 | `instalar` | **ok** |
| 2 | orquestrador no wt com `claude` real | **ok** |
| 3 | seletor de missão | **ok** |
| 4 | ajudante real, aviso, `c-result`, `c-close` | **ok** |
| 5 | morte sem entrega | **parcial**: árvore inteira morta funciona; morte só da âncora deixa o `claude` vivo |
| 6 | reinício do servidor | **ok** |
| 7 | fechar tudo | **ok**, depois de matar à mão 2 `sleep` órfãos (bug 1) |

## Bugs, por gravidade

### 1. Morreu só a âncora: o ajudante continua rodando, o compasso o dá por encerrado e nada mais o mata (alta)

`taskkill /F` no pid do registro (o `powershell` do `run.ps1`), sem `/T`:

- o registro vai para `encerrado`/`saiu`, a task para `sem_entrega`, o orquestrador é avisado e o evento diz
  `painel fechado, paineis:0`;
- mas o `claude.exe` e os outros 15 processos continuam vivos, com o painel **aberto na tela** e a ferramenta Bash rodando;
- `c-close 002` responde `A2 já estava encerrado (...)` e não mata nada; o `claude` seguiu vivo;
- o `c-deliver` do órfão é recusado (`A2 não é o ajudante vivo de uma task`): o trabalho dele se perde;
- o `paineis-M1.json` fica com `"raiz": null` e um painel na tela, então o próximo split é calculado sobre uma árvore
  errada (o efeito no layout não foi testado);
- os `sleep 600` abertos pelo Bash do A2 **e do A3** sobreviveram. O do A3 escapou até do `taskkill /T /F` na âncora
  (o Git Bash quebra a cadeia de pais). Ficaram vivos até eu matar pelo pid.

Causa provável: `nucleo\interno.go:286-288` (`fim` chama `p.soltar()`) e `interno.go:159-167` (`soltar` só **fecha** o
handle do job). O job do ajudante não tem `KILL_ON_JOB_CLOSE` (`jobAgente`, `interno.go:179`), então fechar não mata
ninguém, e depois disso o handle se perdeu. O `c-close` sai em `nucleo.go:619-620`. O painel some da árvore em
`painel.go:375`, que confia só no estado do registro.

Ideia de correção (não testada): em `fim`, com motivo `saiu`, terminar o job antes de soltar (não no `Parar`). Depois de
um reinício do servidor o job não existe mais, e esse caso continuaria aberto.

Fechar o painel de verdade (Ctrl+Shift+W) **não foi testado**. Fechar a **janela** do orquestrador matou a árvore toda
dele (passo 7).

Não achei outro bug.

## 1. `instalar` — ok

```
<sp>\nucleo-dev.exe instalar -projeto <sp>\proj -atalho ""
MCP compasso-dev registrado em <sp>\proj\.mcp.json
MCP compasso-dev aprovado em <sp>\proj\.claude\settings.local.json
perfil 'worker' já existe no Windows Terminal
```
- `.mcp.json`: servidor `compasso-dev`, `http://127.0.0.1:7778/mcp`, com os 3 headers
  (`X-Nucleo-Projeto` = o projeto, `X-Compasso-Agente: ${COMPASSO_AGENTE:-}`, `X-Compasso-WS: ${COMPASSO_WS:-}`).
- `settings.json` do WT: hash SHA-256 igual antes e depois (`F2E5D55D…`).
- `clis.json`: o `instalar` não grava (decisão da F8); o servidor criou `.compasso\dev\clis.json` no 1º uso:
  `claude --model {modelo} --effort {effort} --dangerously-skip-permissions -n worker-{id} {prompt}`.
- Antes de instalar, pus `{"model":"haiku"}` no `settings.local.json` do projeto temporário, porque o comando
  `orquestrador` não tem flag de modelo. O `instalar` preservou a chave.

## 2. Orquestrador — ok

```
<sp>\nucleo-dev.exe orquestrador -projeto <sp>\proj -missao Teste
servidor iniciado em segundo plano em 127.0.0.1:7778
orquestrador aberto: proj · M1 Teste · O1
```
- Janela `orq-proj-dev-M1-O1` no wt com `claude` real. Texto do painel (lido por UI Automation):
  `Haiku 5.5 · … ❯ Voce e o O1 da missao M1. Chame c-status… · Called compasso-dev · Estado da M1 (Teste): zero tasks.`
- Banco: `missao {num:1, nome:'Teste', estado:'ativa'}`; `agente {sessao_nome:'orq-proj-dev-M1-O1', estado:'vivo',
  pid:17308, vivo_em 17:57:30}`.
- SessionStart chegou: `sessao {session_id:'59c070d0-…', origem:'startup', modelo:'claude-haiku-5-5'}` e `inbox` gravado.
- Eventos: `17:57:29 abrindo` → `17:57:30 vivo` → `17:57:35 tool c-status ok`.
- Hook `Stop` armado: processo `nucleo-dev.exe aguardar …agente=1` vivo (via Git Bash).

## 3. Seletor de missão — ok

```
<sp>\nucleo-dev.exe orquestrador -projeto <sp>\proj
```
Janela WinForms `Missão` (436×339): lista `M1 · Teste` (marcada) e `Nova missão…`; botões `Cancelar` e `Abrir`.
`Cancelar` (acionado por UI Automation): `nenhuma missão escolhida: nada aberto`, saída 0, nenhum agente novo no banco.

Extra: `-missao M1` com o O1 vivo: `M1 já tem O1 vivo (orq-proj-dev-M1-O1): feche antes de abrir outro`, saída 1.
No duplo clique a M1 já vem marcada mesmo com orquestrador vivo, e o Enter cairia nesse erro.

## 4. Ajudante real — ok

MCP chamado por HTTP (`POST http://127.0.0.1:7778/mcp`, `tools/call`, headers `X-Nucleo-Projeto`,
`X-Compasso-Agente: 1`, `X-Compasso-WS`): `c-prepare-task` e `c-delegate(001, claude, haiku, low)`.

```
17:58:36.031 c-delegate ok (resposta em 29 ms: "A1 abrindo para 001-criar-hello-txt-projeto")
17:58:36.214 painel aberto, dir V          (split na janela da missão)
17:58:36.549 agente aj-proj-dev-M1-A1 vivo pid 13012
17:58:41.617 tool c-my-task
17:58:47.195 tool c-deliver done
17:58:49.969 tool c-result   (do próprio O1, acordado)
17:58:51.968 tool c-close    (do próprio O1)
17:58:52.015 encerrado, motivo c-close, pid 13012
17:58:52.718 painel fechado, paineis 0
```
- `hello.txt` criado com `oi`.
- `mensagem {tipo:'entrega', entregue_a:1, via:'rewake'}`; na janela do O1 apareceu `● Stop hook feedback`, e ele leu,
  fechou e resumiu sem ninguém digitar.
- O foco continuou na janela em que o dono estava (conferido antes e depois do `c-delegate`).
- pid 13012 morto; transcrição copiada em `tasks\001-…\A1\sessoes\` (603 KB).

## 5. Morte sem entrega — parcial

Task 002: `sleep 600` na ferramenta Bash antes de entregar.

**5a. `taskkill /F /PID 24408` (só a âncora do A2) — falhou** (bug 1).
```
17:59:43.748 encerrado, motivo saiu, codigo 1, task 002      (A2)
17:59:44.452 painel fechado, paineis 0                        <- o painel continuou aberto
sobreviventes: 7884 claude.exe, 13684 claude.exe, cmd, node, ai-memory, compasso.exe, bash… (16 ao todo)
```
`mensagem {tipo:'sem_entrega', texto:'[orq:002] sem_entrega — A2 saiu (código 1) sem c-deliver', via:'rewake'}`: o aviso
em si chegou. Limpei com `taskkill /T /F /PID 7884`.

**5b. `taskkill /T /F /PID 21764` (árvore do A3, redelegado) — ok**, fora o `sleep` órfão do bug 1.
17 processos finalizados; `18:00:48 encerrado saiu` → `sem_entrega` → `via:'rewake'` → O1 respondeu na janela
(não redelegou) e chamou `c-close`. Painel saiu. `task-1.md` preservado ao redelegar.

## 6. Reinício do servidor — ok

A4 vivo no meio de um `sleep 40`; `Stop-Process` no servidor (pid 14208), sem chamar nenhuma `c-*`.
```
voltou=True pid=25500 em 5654 ms (ninguem chamou c-*)
servidor: {id:1, pid:14208, motivo_fim:'sumiu', fim_em 18:01:38}  {id:2, pid:25500, iniciado_em 18:01:38}
18:02:10 c-deliver (A4)  →  18:02:13 c-result e c-close (O1)  →  encerrado, painel fechado
```
- Quem subiu foi o `nucleo aguardar` do O1. O A4 foi readotado (seguiu `vivo`, sem `sumiu`).
- A4 e O1 usaram o MCP depois do reinício **sem `/mcp`**.
- Não testado: chamar `c-*` durante os ~6 s fora do ar; e servidor morto sem nenhum `aguardar` esperando (só o
  `aguardar` e o `run.ps1` sobem o servidor; uma chamada MCP sozinha não sobe).

## 7. Encerramento — ok

Fechei a janela de teste pelo botão fechar dela (`WindowPattern.Close`, 18:02:51).
- Árvore do O1 (18 pids, âncora 17308): nenhum vivo.
- SessionEnd chegou (`motivo_fim:'other'`); transcrição copiada em `M1\O1\sessoes\` (645 KB); agente `encerrado`/`saiu`
  (código 3221225786, console fechado).
- Servidor saiu sozinho ~34 s depois: `servidor {id:2, motivo_fim:'ocioso', fim_em 18:03:22}`.

**Pids de teste, todos mortos às 18:04:11** (porta 7778 livre):
servidores 14208 e 25500; O1 17308, 14228, 25444, 20556, 9676, 26544, 21336, 2292, 26360, 5372, 14396, 25824, 11364,
13884, 21516, 11980, 4728, 26044; A1 13012; A2 24408, 7884, 13684, 10756, 22588, 12696, 3020, 11940, 4900, 11592, 10400,
24176, 10316, 26136, 18816, 14244, 12084; A3 21764, 20508, 17776, 3712, 24916, 14440, 12728, 11760, 10644, 21808, 21644,
19424, 21448, 26168, 2884, 13436, 10880; A4 11792 (os filhos não foram listados; a busca por linha de comando e por
órfãos não achou nenhum); `sleep` órfãos 14472 e 24456 (mortos por mim).

O stable (7777, pid 11344) não foi tocado. Havia processos de teste de outra task vivos (`nucleo-t021.exe`, porta 17977);
não mexi.

## Não testado

- Fechar um painel de ajudante à mão (Ctrl+Shift+W) e o redimensionamento com 2+ ajudantes juntos.
- Diálogo de confiança de pasta nova: `C:\Users` já era confiável nesta máquina.
- Permissões do orquestrador: o `abrir.ps1` não passa flag de permissão; aqui ele abriu em `bypass permissions` por causa
  da configuração do usuário. Sem ela, o 1º `c-status` pode pedir aprovação.
- Duplo clique, `-retomar`, "Nova missão…".

## Sobras do teste (inofensivas)

- `<sp>\proj` e o workspace dele em `~\.compasso\dev\compasso.db`; `~\.compasso\dev\lancador.json` aponta para ele.
- Entradas do projeto temporário em `~\.claude.json` e `~\.claude\projects\`; os hooks do usuário (ai-memory) podem ter
  registrado as sessões de teste.
- `C:\compasso-dev\nucleo\Microsoft\Windows\PowerShell\ModuleAnalysisCache` (não rastreado, 17:59:23): provavelmente do
  `go test` de outra task, não confirmado; não apaguei.
