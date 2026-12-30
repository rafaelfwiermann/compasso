# Arquitetura v2 do compasso: registro, ciclo de vida, hot-reload

Desenho para o dono aprovar antes de qualquer código. Task 005, 2026-12-21. Base: raio-x da task 004
(`C:\compasso-dev\.compasso\tasks\004-varredura-analise-nucleo-compasso\analise.md`), o código atual de
`C:\compasso-dev\nucleo` e `C:\compasso-dev\app`, e a documentação do Claude Code (fontes na seção 11).
Onde está escrito **(a confirmar Sn)**, o ponto depende do teste real Sn da fatia F0.

---

## 1. Visão em 10 linhas

1. Um **banco SQLite por projeto** (`<projeto>\.compasso\compasso.db`) guarda missão → orquestrador → ajudante → task, mais sessões, entregas e mensagens. Um banco global (`~\.compasso\compasso.db`) guarda os workspaces e o histórico do servidor.
2. **Só o servidor escreve nos bancos.** O lançador, o app, os hooks e o `run.ps1` falam com ele por HTTP em 127.0.0.1.
3. Cada processo de agente nasce como linha `abrindo`. Quem abre o processo (o `run.ps1` no WT, o app no pty) manda um **"olá" com o PID**.
4. A partir do olá, o servidor **segura o handle do processo** e espera o fim do Windows. Não há laço de polling. O fim vira evento: registra a saída e, se o ajudante não entregou, a task vai para `sem_entrega` e o orquestrador é avisado.
5. O agente se identifica pelo **header `X-Compasso-Agente`**, que o `.mcp.json` tira de uma variável de ambiente. O orquestrador e o ajudante não precisam saber o próprio id nem passar `orquestrador=`.
6. Os **avisos ao orquestrador saem do servidor**: um hook `Stop` com `asyncRewake` fica em espera longa e acorda a sessão quando chega uma entrega ou uma morte. A resposta de toda ferramenta `c-*` também traz os avisos pendentes.
7. Os hooks `SessionStart`/`SessionEnd` (tipo `http`) mandam `session_id` e `transcript_path`. O servidor **copia a transcrição** para `.compasso` no fim da sessão, no fim do processo e a cada entrega.
8. O MCP é **stateless**: não há sessão MCP para perder. O dev recompila ao salvar, e o servidor velho sobe o novo e sai. O novo readota os processos pelo PID e pela hora de criação, e as sessões do Claude Code seguem.
9. Fase WT: o servidor vive enquanto houver agente vivo em qualquer projeto. Fase app: `nucleo app` cria um **job object com KILL_ON_JOB_CLOSE**, e o app, o servidor e todos os ptys morrem juntos. O registro é o mesmo nas duas fases: muda só quem abre o processo (`agente.terminal`).
10. Nenhum trabalho lento roda dentro de lock: o banco serializa transações de milissegundos, e abrir o wt, ajustar o layout, matar e copiar rodam em goroutines fora delas.

---

## 2. Esquema

### 2.1 Banco global: `~\.compasso\compasso.db` (dev: `~\.compasso\dev\compasso.db`)

```sql
PRAGMA user_version = 1;          -- versão do esquema: o servidor migra para frente e recusa banco mais novo

CREATE TABLE workspace (
  id         TEXT PRIMARY KEY,     -- uuid; o banco do projeto guarda o mesmo id (a pasta pode mudar de lugar)
  caminho    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  nome       TEXT NOT NULL,        -- legível e renomeável (padrão: nome da pasta)
  slug       TEXT NOT NULL UNIQUE, -- fixo: vai nos nomes de sessão e de janela do wt
  criado_em  TEXT NOT NULL,
  usado_em   TEXT NOT NULL         -- última abertura; a reconciliação ao subir olha os usados nos últimos 30 dias
);

CREATE TABLE servidor (            -- uma linha por processo "serve" (resolve P9: o início e o fim ficam num lugar só)
  id          INTEGER PRIMARY KEY,
  pid         INTEGER NOT NULL,
  inicio_proc INTEGER NOT NULL,    -- FILETIME de criação
  porta       INTEGER NOT NULL,
  exe         TEXT NOT NULL,
  versao      TEXT NOT NULL,       -- data do build + hash da lista de ferramentas
  modo        TEXT NOT NULL CHECK (modo IN ('wt','app')),
  iniciado_em TEXT NOT NULL,
  fim_em      TEXT,
  motivo_fim  TEXT CHECK (motivo_fim IN ('ocioso','app','recarga','erro','sumiu'))
);

CREATE TABLE config (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);  -- ex.: ultimo_workspace (hoje ~\.nucleo\config.json)
```

### 2.2 Banco do projeto: `<projeto>\.compasso\compasso.db` (dev: `<projeto>\.compasso\dev\compasso.db`)

Configuração ao abrir: `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=NORMAL`, uma conexão de
escrita (`SetMaxOpenConns(1)`). Leitores de fora (`nucleo status`, `nucleo log`) abrem com `mode=ro`.

```sql
PRAGMA user_version = 1;

CREATE TABLE projeto (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  workspace_id TEXT NOT NULL,      -- = workspace.id do banco global
  criado_em    TEXT NOT NULL
);

CREATE TABLE missao (
  id           INTEGER PRIMARY KEY,
  num          INTEGER NOT NULL UNIQUE,      -- M<num>: fixo, nome da pasta
  nome         TEXT NOT NULL,                -- renomeável
  objetivo     TEXT NOT NULL DEFAULT '',
  estado       TEXT NOT NULL DEFAULT 'ativa'
               CHECK (estado IN ('ativa','concluida','arquivada')),  -- 'ativa' ou 'arquivada'; 'concluida' não é usado
  criada_em    TEXT NOT NULL,
  concluida_em TEXT,                         -- sem uso: arquivar é o único passo
  arquivada_em TEXT                          -- quando foi arquivada; vazio se ativa
);

CREATE TABLE task (
  id            INTEGER PRIMARY KEY,
  num           INTEGER NOT NULL UNIQUE,     -- 005: único no workspace, não só na missão
  codigo        TEXT NOT NULL UNIQUE,        -- 005-desenhar-arquitetura-compasso: o id nas ferramentas e o nome da pasta
  missao_id     INTEGER NOT NULL REFERENCES missao(id),
  criada_por    INTEGER REFERENCES agente(id),  -- o orquestrador que preparou
  pedido        TEXT NOT NULL,
  estado        TEXT NOT NULL CHECK (estado IN ('preparada','delegada','done','blocked','failed','sem_entrega')),
  motivo        TEXT,                        -- em sem_entrega: "A3 saiu (código 1) sem c-deliver"
  criada_em     TEXT NOT NULL,
  atualizada_em TEXT NOT NULL
);

CREATE TABLE agente (                         -- orquestrador e ajudante numa tabela só: o mesmo ciclo de processo
  id           INTEGER PRIMARY KEY,
  missao_id    INTEGER NOT NULL REFERENCES missao(id),
  papel        TEXT NOT NULL CHECK (papel IN ('orquestrador','ajudante')),
  num          INTEGER NOT NULL,             -- O<num> / A<num>: sequência por missão e papel, fixa
  nome         TEXT NOT NULL DEFAULT '',     -- apelido opcional, renomeável
  pai_id       INTEGER REFERENCES agente(id),-- ajudante: o orquestrador que delegou
  task_id      INTEGER REFERENCES task(id),  -- ajudante: a task que ele roda (1 ajudante = 1 task)
  sessao_nome  TEXT NOT NULL UNIQUE,         -- o -n do claude, feito só de códigos: orq-compasso-dev-M1-O2
  terminal     TEXT NOT NULL CHECK (terminal IN ('wt','app')),
  cli          TEXT, modelo TEXT, effort TEXT,
  estado       TEXT NOT NULL CHECK (estado IN ('abrindo','vivo','encerrado','falhou')),
  pid          INTEGER,                      -- processo-âncora: o powershell do run.ps1 (wt) ou o claude.exe (app)
  inicio_proc  INTEGER,                      -- FILETIME de criação do processo-âncora
  codigo_saida INTEGER,
  motivo_fim   TEXT CHECK (motivo_fim IN ('c-close','saiu','app','sumiu','prazo','duplicado','importado')),
  fechar_em    TEXT,                         -- c-close pedido; o evento de fim completa
  inbox        TEXT,                         -- CLAUDE_CODE_MESSAGING_SOCKET da sessão (guardado; uso: S8)
  criado_em    TEXT NOT NULL,
  vivo_em      TEXT,
  fim_em       TEXT,
  UNIQUE (missao_id, papel, num),
  CHECK ((papel = 'ajudante') = (task_id IS NOT NULL))
);
-- decisão 1 do dono: 1 orquestrador por vez por missão; e nunca 2 ajudantes vivos na mesma task
CREATE UNIQUE INDEX um_orq_vivo ON agente(missao_id) WHERE papel = 'orquestrador' AND estado IN ('abrindo','vivo');
CREATE UNIQUE INDEX um_aj_vivo  ON agente(task_id)   WHERE estado IN ('abrindo','vivo');
CREATE INDEX agente_vivo ON agente(estado) WHERE estado IN ('abrindo','vivo');

CREATE TABLE sessao (                         -- cada sessão do Claude Code de um agente (/clear e resume abrem outra)
  id          INTEGER PRIMARY KEY,
  agente_id   INTEGER NOT NULL REFERENCES agente(id),
  session_id  TEXT NOT NULL,                 -- uuid do Claude Code (o 1º é escolhido por nós com --session-id)
  origem      TEXT NOT NULL CHECK (origem IN ('startup','resume','clear','compact','fork')),
  transcricao TEXT NOT NULL,                 -- transcript_path original (~\.claude\projects\<pasta>\<id>.jsonl)
  copia       TEXT,                          -- caminho relativo da cópia dentro de .compasso
  modelo      TEXT,
  aberta_em   TEXT NOT NULL,
  fechada_em  TEXT,
  motivo_fim  TEXT,                          -- reason do SessionEnd, ou 'processo saiu'
  copiada_em  TEXT,
  bytes       INTEGER,
  UNIQUE (agente_id, session_id)             -- um --resume pode pôr a mesma sessão em outro agente
);

CREATE TABLE entrega (                        -- cada c-deliver; nenhuma é sobrescrita (resolve P13)
  id          INTEGER PRIMARY KEY,
  task_id     INTEGER NOT NULL REFERENCES task(id),
  ajudante_id INTEGER NOT NULL REFERENCES agente(id),
  n           INTEGER NOT NULL,              -- arquivo entrega-<n>.md
  estado      TEXT NOT NULL CHECK (estado IN ('done','blocked','failed')),
  resumo      TEXT NOT NULL,
  em          TEXT NOT NULL,
  lida_em     TEXT,
  lida_por    INTEGER REFERENCES agente(id),
  UNIQUE (task_id, n)
);

CREATE TABLE mensagem (                       -- os avisos que o servidor manda; são só o empurrão (a verdade é o estado da task)
  id          INTEGER PRIMARY KEY,
  missao_id   INTEGER NOT NULL REFERENCES missao(id),
  de_id       INTEGER REFERENCES agente(id), -- NULL = o servidor
  para_id     INTEGER REFERENCES agente(id), -- NULL = o orquestrador da missão, seja quem for na hora
  tipo        TEXT NOT NULL CHECK (tipo IN ('entrega','sem_entrega','falhou_abrir','abriu_atrasado','texto')),
  task_id     INTEGER REFERENCES task(id),
  texto       TEXT NOT NULL,
  criada_em   TEXT NOT NULL,
  entregue_em TEXT,
  entregue_a  INTEGER REFERENCES agente(id),
  via         TEXT CHECK (via IN ('rewake','resposta','inbox','sendmessage'))
);
CREATE INDEX msg_pendente ON mensagem(missao_id) WHERE entregue_em IS NULL;
```

Esse é o `esquema.sql`, a versão 1. O banco de hoje está na versão 5; cada mudança é um arquivo novo, e o publicado não se edita:

| versão | arquivo | o que traz |
|---|---|---|
| 2 | `esquema-2.sql` | frentes, etapas, perguntas e a prova das entregas |
| 3 | `esquema-3.sql` | `agente.fila_em`: a hora em que o ajudante entrou na fila. **Na fila** = `estado = 'abrindo'` com `fila_em` preenchido |
| 4 | `esquema-4.sql` | `frente.ideia` e `frente.espera` (o que falta do dono): só o que o estado da frente não dá para calcular (5.7) |
| 5 | `esquema-5.sql` | `agente.pausado_em` e `agente.pausa_falha` (por que não voltou). **Pausado** = `estado = 'encerrado'` com `pausado_em` preenchido; de pé com ele preenchido = está voltando |

Antes de migrar, o servidor guarda `compasso-v<versão>-<data>-<pid>.db` ao lado do banco (ficam as 3 últimas). Um servidor
anterior recusa o banco migrado: para voltar a ele, é preciso voltar também essa cópia. O `atualizar.ps1 -Voltar` faz isso em
todos os projetos da lista, e acha a cópia pelo nome: o formato e a data não mudam de lugar nele.

**Nome legível.** É montado na hora, nunca guardado: `workspace.nome · M<num> missao.nome · O<num> · A<num>`, por
exemplo `compasso-dev · M1 Limpeza · O1 · A3`. Renomear muda só a coluna `nome`. `num`, `codigo`, `sessao_nome` e as
pastas usam só códigos fixos, e por isso nenhum vínculo quebra. O `sessao_nome` de cada agente é único na máquina
(leva o slug do workspace), e isso também resolve o P4.

### 2.3 Estados e transições

| entidade | de → para | quem dispara |
|---|---|---|
| missão | (nova) → `ativa` | lançador/app ao abrir um orquestrador com uma missão nova |
| missão | `ativa` ⇄ `arquivada` | só o dono, pelo app ou pela linha de comando. Arquivar é recusado com ajudante aberto, abrindo, pausado, na fila ou no limite, ou com o orquestrador ocupado; o parado é fechado antes. Nada é apagado, e arquivada não abre agente (o registro recusa). `concluida` não é usado |
| agente | (novo) → `abrindo` | `POST /api/orquestrador` (lançador/app; desde 2026-12-22, só se a missão não tem orquestrador) ou `c-delegate` |
| agente | `encerrado`/`falhou` → `abrindo` | **2026-12-22:** reabrir, na mesma linha (mesmo id, código e pasta). No registro já existe (`Reabrir`, `AbrirOrquestrador`); as rotas do servidor são **planejadas** |
| agente | (novo) → na fila | `c-delegate` com a fila ligada e sem espaço (5.1): a task já fica `delegada`, sem processo e sem prazo do olá. Entra só com o `task.md` gravado: se o servidor cair antes, o seguinte o trata como `abrindo` e o prazo do olá avisa |
| agente | na fila → `abrindo` | a conferência da fila achou espaço, ou o dono mandou abrir mesmo assim; `fila_em` some, `criado_em` vira a hora da abertura e o prazo do olá começa |
| agente | na fila → `falhou` | `c-close`, o dono tirou, o app fechou (`app`) ou o servidor subiu sem o orquestrador de pé (`sumiu`); a task vai para `sem_entrega`, com aviso |
| agente | `abrindo` → `vivo` | olá com o PID; o servidor abre o handle e confere a hora de criação |
| agente | `abrindo` → `falhou` | prazo de 60 s sem olá (`prazo`); wt ou pty que falhou ao iniciar; c-close antes do olá |
| agente | `vivo` ou `abrindo` → `abrindo` | caiu ao abrir (5c): o mesmo comando sai de novo, uma vez |
| agente | `vivo` → pausado | só o dono, com ele parado (`nucleo\pausar.go`, seção 5, "Pausar"). A task e a etapa ficam como estavam, sem aviso |
| agente | pausado → `abrindo` → `vivo` | o dono, o `c-continue` ou, no orquestrador, um aviso. `pausado_em` só some no `SessionStart`: o que falhar antes o devolve a pausado, com o motivo |
| agente | pausado → `encerrado` | `c-close`, o dono ou o arquivar (só o orquestrador), sem abrir; a task `delegada` vai para `sem_entrega`, com o aviso de sempre |
| agente | `falhou` → `vivo` | olá atrasado, se a task não tem outro ajudante vivo (gera mensagem `abriu_atrasado`) |
| agente | `falhou` → `encerrado` | olá atrasado com outro ajudante vivo na task, ou com c-close já pedido: o servidor mata na hora (`duplicado`) |
| agente | `vivo` → `encerrado` | handle sinalizado (`c-close` se havia `fechar_em`, senão `saiu`); `POST /interno/encerrar` do app (`app`); a reconciliação não achou o processo (`sumiu`) |
| task | (nova) → `preparada` | `c-prepare-task` |
| task | `preparada`/`done`/`blocked`/`failed`/`sem_entrega` → `delegada` | `c-delegate` (re-delegar = ajudante novo) |
| task | `delegada` → `done`/`blocked`/`failed` | `c-deliver` do ajudante vivo dela |
| task | `done`/`blocked`/`failed` → idem | 2ª entrega do mesmo ajudante ainda vivo (vira `entrega` n+1, a anterior fica) |
| task | `delegada` → `sem_entrega` | o ajudante dela foi para `encerrado`/`falhou` sem nenhuma entrega |
| sessão | (nova) → aberta → fechada | hook SessionStart; hook SessionEnd ou fim do processo |
| mensagem | pendente → entregue | `aguardar` (rewake), resposta de uma `c-*` do orquestrador, ou inbox (S8) |

### 2.4 Linhas de exemplo

```
workspace  9f1c…  C:\compasso-dev  nome=compasso-dev  slug=compasso-dev
missao     id=1 num=1 nome="Limpeza do núcleo" estado=ativa
agente     id=1 M1 orquestrador num=1 sessao_nome=orq-compasso-dev-M1-O1 terminal=wt estado=encerrado pid=14052 motivo_fim=saiu
agente     id=2 M1 orquestrador num=2 sessao_nome=orq-compasso-dev-M1-O2 terminal=wt estado=vivo     pid=9120
task       id=5 num=5 codigo=005-desenhar-arquitetura-compasso-registro missao=1 criada_por=1 estado=delegada
agente     id=3 M1 ajudante num=3 pai=1 task=5 sessao_nome=aj-compasso-dev-M1-A3 cli=claude modelo=opus effort=high estado=vivo pid=6112
sessao     agente=3 session_id=1ad5c915-… origem=startup transcricao=C:\Users\RLZ\.claude\projects\C--compasso-dev\1ad5c915-….jsonl
           copia=missoes\M1\tasks\005-desenhar-arquitetura-compasso-registro\A3\sessoes\1ad5c915-….jsonl
entrega    task=5 ajudante=3 n=1 estado=done resumo="…" lida_em=NULL
mensagem   missao=1 de=3 para=NULL tipo=entrega task=5 texto="[orq:005] done — …" entregue_em=NULL
```
O O1 delegou o A3 e fechou. A entrega do A3 fica pendente para o O2, que é o orquestrador vivo da M1: ele a recebe no
próximo `aguardar` ou na próxima `c-*`. Nome legível: `compasso-dev · M1 Limpeza do núcleo · O1 · A3`.
**2026-12-22:** o exemplo é do desenho de 21/12. Agora cada missão tem um orquestrador só, que é reaberto; o O1 antigo da M1 fica como histórico.

---

## 3. Pastas

### 3.1 Projeto: `<projeto>\.compasso\` (substitui `.nucleo\`)

```
<projeto>\.compasso\
  .gitignore                 "*" (já existe: nada daqui vai para o git)
  compasso.db, -wal, -shm    registro do projeto (seção 2.2)
  eventos-2026-12.jsonl      todo evento do projeto, um arquivo por mês, nunca apagado (substitui log.jsonl)
  clis.json                  moldes de CLI (vem de .nucleo\clis.json)
  wt\paineis-M1.json         só na fase WT: árvore de painéis da janela da missão; só o arrumador dela escreve
  missoes\
    M1\
      missao.md              gerado do banco a cada mudança: frentes, decisões, avulsas; só o que está abaixo da marca do fim é mantido
      time.json              o time aberto na missão (5.9); o anterior vira time-<n>.json
      frentes\F3.md          texto do plano da frente (c-plan); a versão anterior vira F3-<n>.md
      O1\
        prompt.md            prompt de sistema anexado (orquestrador.md + briefing da missão), como foi entregue
        abrir.ps1            o que rodou no wt (no app: comando.json)
        settings.json        hooks deste agente (passado com --settings)
        sessoes\
          <session_id>.jsonl cópia da transcrição
          <session_id>\      cópia de subagents\ e tool-results\ da sessão
      O2\ …
      tasks\
        005-desenhar-arquitetura-compasso-registro\
          task.md            a task como foi delegada (a re-delegação guarda a anterior como task-<n>.md)
          entrega-1.md       cada c-deliver (resumo, prova e detalhes); nenhuma é sobrescrita
          A3\
            run.ps1          comando do ajudante (wt) ou comando.json (app)
            settings.json    hooks
            acesso.json      o resumo da chave deste agente (6.1); a chave não fica em disco
            escolha.json     linha da tabela, skills, MCPs pedidos, pasta, quem escolheu, o motivo da troca e por que abriu ali (`abriu`, 5.1.2); só se houve algum deles (6.2). Num time (5.9), sempre, com `time` e `membro`
            compasso-mcp.json  a entrada do MCP do compasso, só no ajudante que abre fora da pasta do projeto (6.3)
            sessoes\<session_id>.jsonl, <session_id>\
          A5\ …              re-delegação da mesma task
  dev\                       mesma árvore, do canal dev (seção 7)
```

As conversas, as mensagens e os contextos de cada agente (decisão 4) ficam assim:
- **conversa:** `sessoes\` do agente (cópia), com o caminho original na tabela `sessao`;
- **contexto entregue:** `prompt.md` / `task.md` e o comando (`abrir.ps1`/`run.ps1`/`comando.json`);
- **mensagens trocadas pelo compasso:** tabela `mensagem`;
- **mensagens entre sessões (SendMessage):** dentro das transcrições copiadas;
- **tudo que aconteceu, em ordem:** `eventos-AAAA-MM.jsonl`.

Os arquivos do harness antigo que já estão em `C:\compasso-dev\.compasso\` não têm nome em comum com os de cima:
`config.json`, `projeto.json`, `caixa.jsonl`, `contexto\`, `sessoes-orq\`, `tasks\`, `decisor-log.jsonl` e `varredura.json`. Por
isso a v2 aninha as tasks em `missoes\M<n>\tasks\` e não usa o `tasks\` da raiz. A migração os leva para o legado (decisão D5). O
`workflows\` fica: a v2 o usa para os do projeto (5.6).

### 3.2 Usuário: `C:\Users\RLZ\.compasso\` (só acréscimos; nada é apagado)

```
~\.compasso\
  compasso.db               novo: workspace, servidor, config (seção 2.1)
  eventos-2026-12.jsonl     novo: início, fim e recarga do servidor, reconciliação (resolve P9)
  serve.log                 novo lugar do stdout do serve (hoje ~\.nucleo\serve.log)
  servidor-<porta>.chave    a chave do servidor (6.3); só o usuário do Windows abre, e muda a cada partida
  decisor-<serviço>.chave   a chave do serviço do decisor (6.2.1), cifrada pelo Windows (DPAPI); idem
  voz-groq.chave            a chave do Groq, da voz (6.2.2); cifrada como a do decisor
  times\                    os times prontos (5.9), com propostas\ e historico\
  vivos\                    o último limite que cada Claude aberto mandou (5.2.2); sai depois de uma semana parado
  nucleo\nucleo.exe         stable (já existe; continua aqui)
  dev\                      novo: compasso.db, eventos e serve.log do canal dev
  — restos do harness antigo, intocados: orquestra\ (orq.ps1), bin\compasso.exe, compasso\, config\, skills\,
    instalar.ps1, CLAUDE.global.md, INSTALAR.md, README.md, .env*, .git\
```
O que muda fora de `~\.compasso\`:
- `~\.nucleo\config.json` passa para `config.ultimo_workspace`.
- `~\.nucleo\` (com o lixo `~\.nucleo\.nucleo\` do P9) deixa de ser usado. Quem apaga é o dono, depois.
- `~\.claude\skills\triagem\SKILL.md`, que versões antigas gravavam, é apagado pelo stable se ninguém o mudou.
- `~\.claude\skills\orquestrador-nucleo\SKILL.md` depende da decisão D2.

---

## 4. Formatos (com motivo)

| o quê | formato | proposta ao dono | motivo |
|---|---|---|---|
| registro (missão, agente, task, sessão, entrega, mensagem) | **SQLite** com `modernc.org/sqlite` (sem cgo) | confirmada | Os vínculos são relacionais. Os índices únicos parciais garantem as regras do dono (1 orquestrador vivo por missão, 1 ajudante vivo por task) no próprio banco, sem lock no Go. A transação troca o `gravarJSON` com tmp+rename (P15) e a leitura que engolia JSON corrompido (P14). O WAL deixa a CLI e o app lerem enquanto o servidor escreve. Custo: o exe cresce alguns MB e o 1º build é lento (medir em S9). |
| eventos (ferramenta chamada, processo aberto/fechado, servidor, layout) | **JSONL** append-only, um arquivo por mês | confirmada | Volume alto, só escrita, dá para ler com grep e sobrevive a mudança de esquema. O mês no nome dispensa a rotação de 5 MiB de hoje e nada se perde. |
| mensagens | **tabela `mensagem`**, não JSONL | **corrigida** | O aviso tem estado: pendente → entregue a quem e por qual via. As consultas são "pendentes da missão M1" e "o que o O2 ainda não viu". Num JSONL isso exigiria um ponteiro guardado à parte. O volume é pequeno (dezenas por missão). O registro em ordem continua nos eventos. |
| conversas | **cópia byte a byte** do JSONL de transcrição do Claude Code **e da pasta `<session_id>\`** (subagents, tool-results), com o caminho original em `sessao.transcricao` | confirmada, com acréscimo | O Claude Code apaga as transcrições depois de `cleanupPeriodDays` (30 dias por padrão), e o formato é interno e "pode quebrar em qualquer versão". Por isso a cópia é byte a byte, sem interpretar; o conteúdo quem lê é `conversa.go` (a conversa na tela), `conferir.go`, `parado.go` e `limite.go`. Cópias: (1) ao receber o SessionEnd; (2) no fim do processo, porque o kill pode não disparar o SessionEnd (S3); (3) a cada `c-deliver`, como foto; (4) na reconciliação ao subir, para sessão sem `copiada_em`. Cada cópia sobrescreve a anterior: o arquivo só cresce. Copia em goroutine, fora de transação. |
| task, entrega, prompt, objetivo da missão | **MD** | confirmada | Texto que o modelo e o dono leem. |
| comando do agente, hooks, moldes | `.ps1` / `.json` | igual a hoje | `run.ps1` no WT; `settings.json` por agente, para o `--settings`; `clis.json`. |

**Como obter `session_id` e `transcript_path`:**
- O 1º `session_id` é **escolhido pelo servidor** e passado com `claude --session-id <uuid>`. Assim a linha `sessao` já sai certa no olá, antes de qualquer hook.
- O `settings.json` de cada agente leva um hook para `SessionStart` (`nucleo hook`, tipo `command`) e um para `SessionEnd` (`type: "http"`), com a URL `http://127.0.0.1:<porta>/interno/sessao?ws=<uuid>&agente=<id>`. O Claude Code manda no corpo o JSON do hook: `session_id`, `transcript_path`, `cwd`, `hook_event_name`, `source` (startup, resume, clear, compact, fork) ou `reason` (clear, resume, logout, prompt_input_exit, other) e `model`.
- Um header `X-Compasso-Inbox: $CLAUDE_CODE_MESSAGING_SOCKET` (com `allowedEnvVars`) guarda o socket de mensagens da sessão em `agente.inbox`, para a S8.
- O `/clear` gera um SessionEnd com `reason=clear` e depois um SessionStart com `source=clear` e id novo. Por isso o agente tem N sessões.
- O SessionEnd tem orçamento de 1,5 s: o servidor responde na hora e copia depois.
- **SessionStart que se perdeu** (uma tentativa, de 5 s): os outros hooks também trazem `session_id` e `transcript_path`, e o primeiro que chegar com uma sessão que o registro não conhece, ou só conhece da abertura, faz o papel dele (`sessaoPerdida`, em `nucleo\sessao.go`). Não vale para hook de subagente, de outra abertura ou de sessão já fechada, e o caminho que o registro já tem fica.
- **Cópia mais velha que o fim** da sessão (a da entrega, com o servidor caído antes de copiar o fim) é refeita ao subir.
- **Pasta do projeto que mudou de lugar** (visto na 2.1.358): o `--resume <id>` procura a conversa na pasta do Claude Code para o lugar de agora e, se não há, nas dos outros projetos; achada, ele segue gravando no mesmo arquivo. Só que o `transcript_path` do SessionStart é o que seria no lugar novo. Por isso, numa sessão que o registro já conhece, fica o caminho do registro enquanto o arquivo existir. A cópia do compasso só volta quando não sobrou arquivo nenhum: posta no lugar novo, seria ela, mais velha, a retomada. Com o mesmo id em duas pastas (o que versões anteriores deixaram), o `--resume` vai com o caminho do arquivo: pelo id, o Claude Code abriria a outra versão ou não acharia nenhuma.

---

## 5. Ciclo de vida

Os processos e as conexões:
- **Servidor** (`nucleo serve`): único por canal e por máquina.
- **Abridor**: no WT, o adaptador de wt do servidor; no app, o próprio app, avisado por SSE em `/api/eventos`.
- **Processo-âncora** de cada agente: o powershell do `run.ps1` no wt; o `claude.exe` no pty do app.
- **`nucleo aguardar`**: hooks `Stop` e `StopFailure` do orquestrador e do ajudante (5.3), com `asyncRewake: true`. O do erro é
  o que mantém acordável quem um aviso acordou e cujo turno falhou. Faz uma espera longa em
  `/interno/aguardar`, em que o servidor segura o pedido até ter um aviso, por no máximo 10 min, e refaz. Com aviso:
  escreve o texto no stderr e sai com código 2, o que acorda a sessão. Conexão recusada: roda `nucleo subir` e refaz.
  Resposta de erro (o banco preso, o disco cheio): repete até 15 vezes, em uns 2 min, e sai; o fim do turno seguinte abre outro.
  O servidor guarda um aguardar por agente: o novo substitui o velho, que sai com 0. Cada um ocupa de 11 a 29 MB de RAM (47 MB
  reservados).
- Os hooks de comando vão como `command` (o `nucleo.exe`) + `args`: o Claude Code chama o exe sem shell, com ou sem
  Git Bash (exige a 2.1.139). O mesmo `--settings` leva `enabledMcpjsonServers`, para não perguntar pelo servidor do
  compasso quando a aprovação do `settings.local.json` não vale.
- O ambiente de cada agente leva `CLAUDE_CODE_DISABLE_ALTERNATE_SCREEN=1` (Claude Code 2.1.132 ou mais novo): em tela
  cheia o terminal fica sem histórico, e é nela que um usuário novo cai. Vence o `tui` e o `CLAUDE_CODE_NO_FLICKER` da
  pessoa; `"tui": "default"` no `--settings` perderia para o segundo (medido na 2.1.357). Dentro da sessão, o
  `/tui fullscreen` recusa trocar. Terminal avulso segue o que a pessoa escolheu.
  https://code.claude.com/docs/en/fullscreen e https://code.claude.com/docs/en/env-vars

| passo | quem dispara | quem grava o quê | quem avisa quem |
|---|---|---|---|
| **1. Abrir orquestrador** (WT) | `nucleo orquestrador -missao M1\|"nome novo"` (dois cliques: seletor de missão; D8) | O lançador roda `subir` e chama `POST /api/orquestrador`. O servidor, numa transação: upsert do workspace no global; missão (cria se for nome novo); **2026-12-22 (planejado):** reabre o orquestrador da missão ou, se não há, cria o O1 (`AbrirOrquestrador`), em `abrindo`; o índice `um_orq_vivo` recusa um 2º vivo; `session_id` novo só na 1ª abertura ou com `do_zero`. Fora da transação: `prompt.md` (orquestrador.md + briefing: tasks e estados, entregas não lidas, conversas anteriores com o caminho das transcrições), `settings.json`, `abrir.ps1` e o evento. | O lançador abre `wt -w compasso-<slug>-M1 new-tab … abrir.ps1`. O `abrir.ps1` põe `COMPASSO_URL/WS/AGENTE` no ambiente, manda o **olá** {pid=$PID} e roda `claude --session-id …` (na retomada, `--resume <id>`) `-n orq-…-M1-O2 --append-system-prompt-file prompt.md --settings settings.json`. |
| 1a. olá | `abrir.ps1` / `run.ps1` / app | Fora da transação: `OpenProcess(SYNCHRONIZE\|QUERY_LIMITED\|TERMINATE)` e a hora de criação. Na transação: `abrindo`/`falhou` → `vivo`, pid, inicio_proc. Depois: goroutine `WaitForSingleObject(handle)` e evento. | O arrumador da janela põe a folha e ajusta o layout (só WT). |
| 1b. sessão | hook http SessionStart | linha `sessao` (ou atualiza a pré-criada); `agente.inbox` | — |
| **2. Delegar ajudante** | `c-delegate(id, task, cli, modelo, effort)` do O2 | Na transação: task da missão do chamador; limite de 8 ajudantes `abrindo`/`vivo` no workspace; agente `A<n>` `abrindo` (o índice `um_aj_vivo` recusa o 2º); task `delegada`. Fora: `task.md` (o anterior vira `task-<n>.md`), `A<n>\run.ps1`, `settings.json`, evento. Arma o prazo de 60 s (um `time.AfterFunc`, não um laço). | A ferramenta **devolve na hora** "A3 abrindo para 005". O pedido de abertura vai ao abridor: no WT, a goroutine do arrumador roda `wt split-pane` e o `devolverQuandoTomar`; no app, um evento SSE `abrir`. O ajudante manda o olá (1a) e o hook de sessão (1b). |
| **3. Entregar** | `c-deliver(estado, resumo, detalhes)` do A3 | Na transação, só aceita se o A3 está `vivo` e é o ajudante vivo da task (P13): `entrega` n, task.estado e `mensagem` tipo `entrega` para o orquestrador da missão. Fora: `entrega-<n>.md`, foto da transcrição e evento. | O servidor acorda o `aguardar` do orquestrador vivo da missão, que sai com 2 e acorda a sessão com "[orq:005] done — resumo… Chame c-result(005)". Sem orquestrador vivo, a mensagem espera o próximo. O ajudante recebe "Entregue. O orquestrador é avisado pelo compasso." (com fallback de SendMessage se S1 falhar: D1). |
| 3a. ler | `c-result(id)` | `entrega.lida_em/lida_por` desta e das anteriores; mensagens da task até ela marcadas entregues (o aviso de uma mais nova fica) | — |
| **4. Fechar** | `c-close(id)` | Na transação: `fechar_em`. Fora: encerra o job do agente (abaixo) e, por garantia, a árvore dele pelo pid do pai, conferindo a hora de criação (o PID não é reaproveitado enquanto o servidor segura o handle). Devolve na hora "fechando A3". Ajudante ainda `abrindo`: vai para `falhou`, e um olá atrasado é morto. | O evento de fim (5) completa: `encerrado`, motivo `c-close`, layout. |
| **5. Fim do processo** (normal ou inesperado) | handle sinalizado | `GetExitCodeProcess` e fecha o handle. Na transação: agente `encerrado` (motivo `c-close` ou `saiu`), código e fim_em, sessões abertas fechadas com "processo saiu". Ajudante cuja task está `delegada` a ele sem entrega: task `sem_entrega` com motivo e `mensagem` tipo `sem_entrega`. Fora: cópia das transcrições e evento. | Acorda o `aguardar` do orquestrador ("[orq:005] sem_entrega — A3 saiu (código 1) sem c-deliver"); o arrumador tira a folha e ajusta; a conta de vivos do servidor desce. **Orquestrador que morre**: a missão continua, os ajudantes continuam, e os avisos esperam o próximo orquestrador. |
| 5d. o banco recusou o fim | escrita que falhou | Tenta de novo em 10 s, 1 min e 5 min, com uma linha no log por falha. Depois disso o agente segue `vivo` no registro, o `c-status` e o `c-continue` dizem que o processo acabou, e o `c-close` ou o servidor ao subir grava o fim. | — |
| 5a. não abriu | prazo de 60 s sem olá | agente `falhou` (`prazo`), task `sem_entrega`, mensagem `falhou_abrir` | o orquestrador é acordado |
| 5e. pedido de abrir sem comando (`eventos.go`, só no app) | o servidor não consegue ler o agente ou o `comando.json` ao mandar o evento `abrir` | Não manda o evento e grava o erro no log. O agente vai na hora para `falhou` (`nao_abriu`), com o motivo escrito na task `sem_entrega` e na mensagem, sem esperar os 60 s. Se nem o projeto se deixa ler, fica o prazo de 5a. | o orquestrador é acordado |
| 5c. caiu ao abrir (`de_novo.go`, só no app) | saiu com erro em menos de 15 s, sem nenhum hook nem ferramenta, sem `fechar_em` e sem o dono ter digitado | Volta a `abrindo`, com a sessão e a task como estão e sem aviso (evento `caiu_ao_abrir`, com o código). 15 s depois, o `comando.json` sai de novo (`abrindo_de_novo`), com uma chave nova: a da primeira vez já não vale: é o tempo de o Claude Code acabar de trocar os arquivos dele. Se o programa sumiu do lugar, ou se no lugar dele está o texto que o npm põe durante a troca, o app espera até 30 s por ele, também na primeira vez. Fechado na espera, nada abre. Só a segunda queda é o passo 5. | — |
| 5b. servidor morreu | — | (nada: os processos seguem no WT) | O próximo `aguardar` ou `run.ps1` que achar a porta fechada roda `nucleo subir`. O servidor novo **reconcilia** (6). |
| **6. Reconciliação** ao subir (resolve P10) | início do `serve` | Projeto repetido na lista, por dois caminhos da mesma pasta, vira um (`juntarRepetidos`). Para cada workspace usado nos últimos 30 dias (o de pasta fora do ar não segura os outros: o servidor a procura a cada 30 s e o reconcilia quando ela volta), cada agente `abrindo`/`vivo`: `OpenProcess(pid)` e compara `inicio_proc`. Igual: adota (handle e espera de novo). Diferente ou morto: `encerrado`/`sumiu`, com o passo 5 para a task. O adotado com `fechar_em` é morto: o servidor caiu no meio do `c-close`. Ajudante parado: 5.3. Copia as sessões sem cópia. | avisos como no passo 5 |
| **7. Fechar o app** | `close` da janela e `before-quit` do Electron | Com terminal aberto, o app pergunta antes (`app\src\main\saida.ts`). Confirmado: `POST /interno/encerrar`: todos os agentes `terminal=app` vão para `encerrado`/`app`, tasks `delegada` para `sem_entrega` (motivo "app fechado"), transcrições copiadas. Depois o app mata os ptys e sai. O `nucleo app` vê o Electron sair, fecha o job e o **KILL_ON_JOB_CLOSE** mata o servidor e o que sobrou. App que quebra: o job mata tudo do mesmo jeito, e a reconciliação seguinte marca `sumiu`. | — |
| **8. Reabrir** (**2026-12-22**, planejado) | `nucleo app`, dois cliques ou clique na lateral | As missões estão `ativa`. O app volta só o orquestrador da última usada (`ultimaUsada`, em `nucleo\orquestrador.go`); o das outras, no clique na missão. Orquestrador: `POST /api/orquestrador` reabre o mesmo agente com `--resume` (padrão), todas as opções de novo e `--system-prompt-snapshot off`, para o briefing novo valer; `do_zero` (`-do-zero`) abre sessão nova no mesmo agente. Ajudante: `POST /api/ajudante/reabrir {ws, agente}` retoma a sessão com o mesmo modelo e effort e o bloqueio de commit/push; recusa = 409. Exceção: o O1 antigo da M1 é histórico e não reabre. | O comando segue pelo evento `abrir`, com `missao`. |

**Antes (21/12/2026), substituído em 2026-12-22:** abrir criava um agente `O<n>` novo a cada vez (`session_id` novo). No passo 8, "Abrir a M1 cria o `O<n+1>` com o briefing (passo 1), e ele recebe na hora as mensagens pendentes. Com `-retomar` (D3), o comando leva `--resume <última sessão do orquestrador anterior>`."

**Vida do servidor** (decisão 7, resolve o P3):
- **Fase WT:** o servidor guarda em memória a conta dos agentes `abrindo`/`vivo` de **todos** os workspaces, orquestradores e ajudantes, mais a conexão SSE do app se houver. Quando a conta zera, arma um timer de 30 s; se ela volta a subir, desarma. O timer chegou ao fim: `Shutdown` e `servidor.motivo_fim=ocioso`.
- **Fase app:** a regra de cima continua, e por cima vem o job. `nucleo app` roda `CreateJobObject`, liga `JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE`, põe a si mesmo no job e abre o Electron, que herda o job. O Electron abre o servidor e os ptys, que também herdam. O `nucleo app` espera o handle do Electron e sai junto com ele; o último handle do job fecha e o Windows mata o resto.
- Sem `CREATE_BREAKAWAY_FROM_JOB` no modo app. O `subir` do WT continua com ele.

**O job de cada agente** (`nucleo\agente_job.go`): no olá, a âncora do orquestrador ou do ajudante entra num job só dela, e tudo o que o agente abrir nasce dentro.
- Fechar, recomeçar, a âncora que morre e o app que fecha encerram o job: acabam também os comandos em segundo plano e o neto cujo pai já saiu.
- O job **não** tem `BREAKAWAY_OK`: com ele, o Git Bash tira do job todo comando que roda (issue #136).
- O nome do job vem do pid e da hora de criação da âncora, que estão no registro, e a âncora guarda um handle dele. Por isso o servidor que reinicia acha o mesmo job, e o que cai não leva ninguém. Com `KILL_ON_JOB_CLOSE`, a âncora que morre sem servidor leva o que era dela.
- O `nucleo subir` chamado de dentro de um agente abre o servidor como filho de quem abriu a âncora (o app ou o Windows Terminal): ele nasce fora do job e fica de pé.
- Navegador: se já estava aberto, só ganha uma aba e não é do agente. Se foi um comando do agente que o abriu, acaba com ele.
- Limites: não entra no job o que o agente pede a outro programa para abrir (serviço, tarefa agendada, WSL, contêiner). Agente aberto por uma versão anterior entra no job quando o servidor novo o readota, mas o que ele já tinha deixado rodando fica fora.

**Pausar um agente** (`nucleo\pausar.go` e `nucleo\despausar.go`): encerra o processo e tudo o que está no job dele, para devolver a memória, e o traz de volta com `--resume`. Só a pedido do dono, e só o Claude aberto num terminal do app. Na tela: `app\src\main\pausa.ts` e `app\src\renderer\pausa.ts`.
- **O que impede**, na ordem: já pausado, na fila, abrindo ou voltando, fechado, fora do app, outra IA; pergunta ou permissão na tela; trabalhando (conta também o aviso ou o `c-continue` que acabou de sair e ainda não virou turno); o servidor ainda conferindo os diálogos; parado pelo limite da conta; mensagem agendada; comando ou subagente em segundo plano; texto não enviado, que só o app conhece. Sem um `Stop` nesta abertura para dizer o que roda no fundo, vale a conversa. Na dúvida, não pausa.
- **Sem fresta:** a conversa é copiada e a cópia, conferida (`prepararPausa`). Depois, numa transação do registro, confere-se que o arquivo não mudou e, com a trava por onde passam os hooks e os avisos, que nada impede; na mesma trava o job é encerrado (`concluirPausa`). O turno que chegou antes impede; o aviso que chega depois fica pendente.
- **Pausado** não é de pé: não conta para a fila, para a vida do servidor nem para fechar o projeto; não vira `sumiu`, queda nem "parou sem entregar"; a chave dele não vale mais. Sobrevive ao servidor e ao app.
- **Volta:** mesmo agente, pasta, modelo, esforço, sessão e origem da sessão; MCPs, skills e permissão saem da configuração de agora, como no recomeçar; chave nova. Pelo dono ele volta calado; se era ajudante parado devendo a entrega, vale de novo a tolerância do aviso de parado, sem repetir o que já saiu. Pelo `c-continue` ele volta mandado seguir, e o recado chega no `c-my-task`.
- **Orquestrador:** qualquer aviso pendente (entrega, falha, ajudante parado, resposta ou pergunta vencida) o traz de volta, e quem o entrega é o `aguardar` do `SessionStart`. Uma tentativa por aviso. Com `orquestrador_pausado_volta` desligada, o aviso espera, e a árvore diz quantos são (`pausado.avisos`) para o sino contar; religada, ele volta na hora. O app abrindo por conta própria não o tira da pausa (`automatico`). Sem app conectado, ou com o app fechando, espera o próximo app. O prazo das perguntas corre com ele pausado.
- **Memória:** a parte física só do agente e do que ele abriu (`memoriaDoAgente`), lida pelos pids do job numa consulta só ao Windows, quando a tela pede.

**Onde a skill `planejar` entra** (substituiu a `triagem`; decisão 9):
- O `orquestrador.md` decide pela entrada. A triagem é o primeiro passo de todo pedido: conferir no código, ver se já existe ou já foi decidido, dar destino e, em projeto no GitHub, achar ou abrir a issue antes de delegar. O já atendido ou fora do escopo não vira task; o pequeno e claro, ou de partes independentes, é delegado direto, sem plano; o grande, com partes em aberto ou com tasks que dependem entre si, passa pela skill antes de `c-prepare-task`.
- No fluxo: pedido → `planejar` (entender, perguntar numa lista, etapas, `c-plan`) → tabela das tasks ao dono → `c-prepare-task` × N → `c-delegate` × N na mesma rodada → avisos → `c-result` → `c-step` → `c-close`.
- O exe embute o `SKILL.md` e, a cada abertura do orquestrador, grava o plugin em `~\.compasso\[dev\]plugin` e o passa por `--plugin-dir`: a skill existe só naquela sessão (`<servidor MCP>:planejar`) e nada é instalado em `~\.claude`.

### 5.1 Fila de ajudantes (`nucleo\fila.go` e `nucleo\fila_ajudantes.go`)

Com `fila_ligada` nas Configurações (o padrão é ligada; quem gravou uma escolha fica com ela), o ajudante que não cabe no
computador espera e abre sozinho. Desligada, o computador não segura ninguém; o limite do Claude (5.1.1) ainda segura. A fila é uma só para todas as missões e projetos do servidor.

- **Regra** (`fila.go`, funções puras): abre se sobrar o mínimo de memória (`fila_memoria_pct`, % do total; padrão 10, de 5
  a 50) depois de reservar 0,8 GB para ele e para cada agente aberto há menos de 3 min, e se a média de 1 min do processador,
  com 15 pontos por recente, couber no limite (`fila_processador_pct`; padrão 60, de 50 a 100; 100 não olha). Com
  nenhum ajudante trabalhando, o primeiro abre mesmo apertado; por isso a fila não trava sozinha. Trabalhando é o ajudante
  aberto, com a task por entregar, sem aviso de parado e sem pergunta aberta. Medição que falha (ou sem o total de memória):
  abre.
- **Conferência** (`fila_ajudantes.go`): a cada 5 s, depois da leitura da medida, e sempre que alguém mexe na fila. Delegar
  é entrar no fim dela e conferir na hora: com espaço, a resposta do `c-delegate` é a mesma de sempre. Só é pulado quem
  abre no app com o app desconectado, com o Claude com ele desligado no compasso ou no teto
  (5.1.1), ou com o Codex sem lugar para a task (5.1.2).
- **Nunca esperam:** o orquestrador, o reabrir pelo dono, o terminal avulso e o "Abrir mesmo assim".
- **Travas:** `travaFila` cobre decidir e gravar, e vem antes de `e.transicao` e `n.trava`. Montar o comando e abrir o
  terminal ficam fora dela. Um `c-close` no instante da abertura ou tira da fila, ou fecha quem já abriu.
- **Quem espera não conta como vivo**, e o servidor que está saindo não tira ninguém da fila: quem abre é o próximo.
- **Ao subir**, depois de readotar os vivos: com o orquestrador da missão de pé, a fila continua do banco; sem ele, quem
  esperava sai com aviso.
- **Demora:** passado `fila_aviso_s`, um aviso ao orquestrador, uma vez por ajudante. A mensagem sai em nome dele
  (`de_id`); já ter uma é já ter avisado, até depois de o servidor reiniciar.
- **Log:** evento `fila` (`entrou`, `abriu`, `demorou`, `saiu`) com memória livre, processador, recentes, trabalhando, motivo e
  segundos de espera. É com ele que se ajustam os números da regra.

#### 5.1.1 Claude no teto (`nucleo\fila_teto.go`, `fila_teto_ligar.go` e `tabela_teto.go`)

Com as 5 horas do Claude em `uso_teto_5h_pct` ou mais, na última leitura (com o número vivo), o ajudante novo em Claude:

| Situação | O que acontece |
|---|---|
| `fila_limite_5h` ligada (de fábrica) | espera, motivo `limite`, com a hora da volta |
| marcado, com `ajudante_codex` e `ajudante_codex_no_teto` ligadas, e o Codex pode e a task cabe nele (5.1.2) | abre no Codex |
| marcado, e o Codex não pode ou a task não cabe | espera (ou, com `fila_limite_5h` desligada, abre no Claude) |
| leitura velha, com erro, desligada, ou passou a hora da volta | abre |

Com a semana em `uso_teto_semana_pct` ou mais e folga nas 5 horas, e só com a troca ligada: o marcado vai para o Codex se couber, e
os outros abrem no Claude, porque a volta pode levar dias. Com as duas no teto, vale a tabela acima.

- **A marca** (`no_teto: {modelo, effort}`) é da linha ou, para quem vai sem linha, do padrão; a linha sem marca não herda a do padrão. Vai
  para o `escolha.json` na delegação. Não vale para o que veio do dono, do passo do workflow ou da troca do orquestrador, nem com skill
  ou MCP. Fica em `quem-faz-teto.json`, por id de linha: o compasso anterior, ao salvar o `quem-faz.json`, apaga o campo que não conhece.
- **O ajudante só vira Codex ao sair da fila** (`AbrirDaFilaCom`): enquanto espera, nada precisa ser desfeito se algo mudar.
- **Servidor reiniciado:** a última leitura no teto fica em `teto-claude.json` e vale até a primeira leitura nova, pelo prazo de sempre.
- **O sino** é o aviso do teto que já havia, um por janela; muda só o que ele diz do ajudante novo.

#### 5.1.2 No Codex, só a task que cabe (`nucleo\fila_cabe.go`, só funções puras, e `fila_teto_ligar.go`)

Todo ajudante que vai abrir no Codex (a linha é dele, a marca do teto ou o membro de um time) passa pela fila, mesmo com a do
computador desligada, e só abre se:

- 5 horas: `usado + prometido + gasto <= codex_teto_5h_pct`; semana: `usado + 0,16 * (prometido + gasto) <= codex_teto_semana_pct`.
  Limite de outra duração segura só no teto dele. Janela cuja hora da volta passou conta como zero.
- `gasto` sai do esforço, em pontos das 5 horas: `minimal` e `low` 5, `medium` 15, `high` 25, os outros 45. São medidas dos ajudantes da M1.
- `prometido` é a soma do gasto dos ajudantes abertos no Codex com a task por entregar, menos o que as 5 horas subiram desde que o mais
  antigo deles abriu. O "usado ao abrir" fica em memória: o servidor reiniciado conta o gasto inteiro e desconta dali em diante.
- Quem abre já pesa na conta do seguinte, na mesma conferência. Quem não cabe é pulado: uma task mais leve pode passar à frente.

`codex_so_se_couber` desligada: só os tetos seguram. `uso_ligado` desligado: nenhum limite segura. "Abrir agora" não faz a conta.

- **A pergunta ao Codex** (pode abrir? quanto usou?) é a da abertura (5.8), fora da `travaFila`. A resposta vale 1 min para abrir e 5
  enquanto ele não pode ou a task não cabe: cada uma abre o programa dele. A conta é refeita a cada conferência, com o número vivo por
  cima do da resposta. Com o computador apertado, não se pergunta. Ligar e desligar o Codex vale na hora.
- **Motivos da fila:** `limite_codex` (não cabe; `volta` é a do limite que segura, a última se são dois) e `codex` (desligado, sem login,
  com crédito pago ou sem resposta). `porque` traz a frase inteira, também no motivo `limite`.
- **O recibo:** ao sair da fila, por que ele abriu ali vai para `abriu` no `escolha.json` e aparece em "Escolha", no Mapa. No log, o
  evento `fila` ganha `gasto`, `prometido` e `codex_5h`.

### 5.2 Limite de uso da conta (`nucleo\limite.go`)

Quem espera o limite voltar e continua é o próprio Claude Code. O compasso liga a espera, reconhece a parada e barra quem já
acabou; o texto pela metade do dono fica onde está. Quem o Claude Code não espera é acordado pelo compasso (5.2.1). Medido no
Claude Code 2.1.357. O ajudante em Codex usa as mesmas situações e os mesmos avisos; como se sabe que ele parou está em 5.8.

- **Ligar:** o `settings.json` de cada agente, nos dois papéis, leva `autoContinueAtUsageLimit` com o valor de
  `limite_continuar` (Configurações; o padrão é ligado). Vence a configuração da pessoa, que não é tocada, e vale desde a
  abertura do agente. Terminal avulso segue a da pessoa. Faltando mais de 24 horas, o Claude Code não espera.
- **Reconhecer a parada:** o `StopFailure` com `rate_limit`, ou o `Stop` com a nota `usageLimitNote: "wrap_up"` na
  conversa sem uma `"release"` depois (o Claude Code manda encerrar o turno, e ele acaba sem erro). A hora da volta é o
  `quotaLimits.resetsAt` do erro; a nota não a traz. São campos sem documentação: formato que não se entende dá o aviso comum
  de parado.
- **A situação** de cada orquestrador e ajudante aparece no campo opcional `limite` do agente na árvore:
  `{situacao, volta?, sozinho}`. `sozinho` = continua sem ninguém fazer nada, pelo Claude Code ou pelo compasso. O campo some quando ele volta a trabalhar,
  entrega ou encerra; a cada mudança sai o evento `limite`. O `c-status` diz o mesmo.

  | `situacao` | como se sabe |
  |---|---|
  | `esperando` | a parada acima. O Claude Code não o espera com a opção desligada ou se faltavam mais de 24 horas quando parou, a não ser que o dono tenha escolhido esperar no menu do limite (a conversa diz) |
  | `falta-enter` | `Notification` `quota_auto_resume_stale`: o computador dormiu e o limite voltou nesse tempo |
  | `parou` | `quota_auto_resume_disabled`, ou "Automatic continue stopped" na conversa: o Claude Code desistiu. Os dois chegam antes do erro de limite daquela volta |
  | `cancelada` | "Automatic continue cancelled" na conversa. O Esc do dono não dá hook. Se ele escrever ainda no limite, continua cancelada: o Claude Code não volta a esperar |

- **A conversa é relida** 5 s depois de cada `Stop` e, enquanto ele estiver parado pelo limite, a cada 5 s. O servidor que sobe
  refaz a situação pelo `limite.json` (5.2.1) e por ela. O Enter que falta não fica escrito lá: com a hora da volta vencida há mais de 30 min e a espera
  ainda de pé, o servidor que sobe conclui que é ele.
- **Aviso ao orquestrador:** o de parado (2 min) diz que foi o limite e se o ajudante continua sozinho ou espera um `c-continue` (5.3).
  Se ele ia continuar sozinho e não vai mais, sai outro, com o motivo e o que fazer. O servidor que sobe
  não repete o que já saiu (5.3). O da volta está em 5.2.1.
- **Orquestrador no limite:** o `aguardar` dele deixa o aviso pendente enquanto o Claude Code for continuar sozinho, a hora da
  volta não chegar ou ainda não tiver sido lida na conversa (10 s), e olha de novo a cada 5 s. Acordá-lo antes só gastaria
  um pedido recusado. Os demais erros não seguram: cada aviso novo o acorda uma vez. O aviso de um turno que falhou fica na
  conversa do Claude Code, e vai no pedido seguinte: não é mandado de novo.
- **A volta** chega como `Notification` `quota_auto_resume_fired` e `UserPromptSubmit` com um texto fixo do Claude Code. Não conta como fala do dono. Se a task já não
  espera a entrega daquele ajudante e ele não foi reaberto, a resposta é `{"decision":"block"}`: nenhum pedido vai à API.

#### 5.2.1 A volta do limite (`nucleo\limite_volta.go`)

O Claude Code continua sozinho quem ele ficou esperando. O compasso cuida dos outros: a semana (faltavam mais de 24 horas),
quem ele desistiu de esperar, quem perdeu a hora com o computador dormindo e todos os do Codex, que nunca volta sozinho.

- **Guardado:** `limite.json`, na pasta do compasso no projeto, tem quem está parado, a hora da volta e se já entrou no aviso.
  Não é o arquivo de cada agente porque a janela fechada também conta. A marca da abertura (`ab`) invalida a parada de quem foi reaberto.
- **Voltou** é o que uma leitura do uso prova: feita depois da parada e da hora da volta, com as 5 horas e a semana da conta
  abaixo de 100%, e a janela do modelo dele também. Sem a hora (a nota não a traz), a janela de 5 horas tem de ter começado
  depois da parada. Janela cheia corrige a hora de quem está parado: é assim que "volta às 23h30" vira a hora da semana. Leitura
  desligada, velha, com erro ou sem uma das duas janelas não prova nada. O teto do dono não entra na conta.
- **Cada um pela leitura da IA dele:** a do Codex não prova nada para o Claude, nem o contrário. No Codex basta uma das duas janelas,
  porque há plano com uma só, e quem para no limite faz o compasso ler o uso na hora.
- **A rodada** começa depois de cada fila de leituras com a do Claude ou a do Codex e faz uma coisa a cada 30 s, refazendo a conta do zero: primeiro os avisos aos
  orquestradores, depois os ajudantes, na ordem em que pararam, pelo `acordar` do `c-continue` (5.3). Se alguém parou depois da
  leitura, ela já não vale, e a fila daquela IA para até a próxima. Se o orquestrador também parou, os ajudantes dele esperam até 3 min que ele comece.
- **Uma vez por volta:** o ajudante sai do arquivo quando volta a trabalhar; o que entrou no aviso não entra em outro. Se não deu
  para acordá-lo, o orquestrador é avisado e não se tenta de novo.
- **O aviso** é um só por missão e tira da fila os avisos de parada que o orquestrador ainda não leu. Com o orquestrador parado e sem
  poder continuar (espera cancelada pelo dono, opção desligada), ele fica para quando o dono voltar a falar com ele.
- **Não são acordados:** quem entregou, foi reaberto, trabalha, tem pergunta aberta, teve a espera cancelada, abriu com
  `limite_continuar` desligado (ou ele está desligado agora; no Codex só conta o de agora). A janela fechada só entra no aviso.
- **O menu do limite:** quando não vai esperar, o Claude Code abre um menu, uma vez por janela, e nenhum hook, opção ou recado na fila
  o evita. Ele segura o recado. Passados 5 s do recado sem o agente começar, o evento `fechar_menu` pede ao app um Esc naquele
  terminal: fecha o menu sem escolher opção. É a única tecla que o servidor pede. Não vai para quem o Claude Code vai
  continuar (cancelaria a espera) nem com pergunta aberta. No Windows Terminal não há quem o mande: o orquestrador pede ao dono.
- **App fechado:** a leitura só roda com ele aberto. Os agentes no Windows Terminal seguem vivos: os que o Claude Code espera
  continuam; os outros são acordados na primeira leitura depois que o app abrir.

#### 5.2.2 O número vivo do Claude (`nucleo\linha.go` e `nucleo\limites_vivos.go`)

- **De onde vem:** o Claude Code entrega `rate_limits` (5 horas e semana) ao comando da linha de status, uns instantes depois de
  cada resposta. O `--settings` da sessão põe ali `nucleo linha <url>`, que manda só esses números. Conferido na 2.1.357.
- **A linha da pessoa:** o Claude Code soma os `statusLine` campo a campo, então só o `command` é trocado; `padding`,
  `refreshInterval` e o resto seguem os dela. O `nucleo linha` acha o comando que valeria (local, projeto, pessoa) a cada
  chamada e o roda no mesmo Git Bash, com a mesma entrada, saída e código. A gerenciada vence o `--settings`: aí não há número vivo.
- **Sem Git Bash** o Claude Code abriria um PowerShell a cada resposta: a linha não é posta.
- **Projeto liberado** (`arquivo_manda`, 6.3): também não é posta, porque quem dá os números é o endereço do projeto. Vale a linha da
  pessoa, direto pelo Claude Code.
- **Leve:** cada Claude guarda o último número mandado em `vivos\`, na pasta do usuário; igual, não há pedido. O envio corre junto
  com a linha da pessoa. Quem tem uma espera uns 60 ms a mais por ela (um programa e um bash), e até outros 50 com o servidor
  travado. Falhou: o número vai de novo na próxima vez.
- **O que vale:** na mesma janela, só número maior; janela mais nova vence, mais velha é ignorada. Assim uma sessão parada não
  traz de volta o número antigo. Quem baixa um número é a leitura completa, que tira os vivos que chegaram antes dela.
- **A leitura completa** (`limites.go`) segue como reserva. Com número vivo chegando ela espera até 15 min, menos com alguma
  janela cheia ou acordando quem parou: a volta do limite (5.2.1) só aceita a leitura completa como prova.
- **De quem é:** a rota e a chave dizem quem mandou, e o número é da conta dele. Hoje há uma conta só (`vivosHTTP`).

#### 5.2.3 O número vivo do Codex (`nucleo\limites_codex_vivos.go` e `nucleo\vigiar_pasta.go`)

- **De onde vem:** o Codex grava `rate_limits` no arquivo da conversa (`CODEX_HOME\sessions\AAAA\MM\DD\rollout-*.jsonl`) junto com cada
  resposta. É formato interno dele, conferido no 0.180.0: o que não se entende é ignorado, com uma linha no log, e vale a leitura
  completa. As regras do que vale são as do Claude (5.2.2).
- **A conversa fica lá:** do arquivo só saem os números. São lidos no máximo 256 KB do fim, só o que cresceu, e nenhum texto vai
  para log, erro ou banco.
- **De quem é o arquivo:** o app manda os pids dos Codex que abriu, ao abrir cada um e quando o servidor volta. O Codex fica com o
  arquivo aberto até sair, e o Windows diz que processos o têm: só se lê o que está com um desses pids. Vale com dois na mesma
  pasta, `/new`, `/resume` e na virada do dia. O de fora do compasso não é lido, nem o de projeto liberado (`arquivo_manda`).
- **Número de antes:** numa conversa retomada, a linha gravada antes de aquele Codex abrir não conta.
- **Como se sabe que mudou:** o Windows avisa o que mudou na pasta, e uma vez por segundo se confere o tamanho dos que já
  apareceram. Saber quem tem o arquivo aberto custa uns 40 ms de processador: só se pergunta quando ele cresce, e uma vez por Codex. O
  aviso sozinho não basta: num arquivo que segue aberto ele só vem se quem escreve força o disco, ou se alguém, como o antivírus,
  o abre. Olhar a pasta inteira de tempos em tempos sairia caro com muitas conversas guardadas.
- **Parado:** sem Codex aberto, ou com `uso_ligado` desligado, não há vigia. Quem avisa que o último saiu é o próprio Windows.

### 5.3 Mandar um ajudante continuar (`nucleo\continuar.go`)

`c-continue` acorda um ajudante parado sem escrever no terminal, onde um menu aberto perderia o texto e o Enter escolheria uma
opção. Medido no Claude Code 2.1.357.

- **Caminho:** o `aguardar` que o hook de fim de turno deixou esperando leva o texto, sai com 2 e o Claude Code acorda a sessão.
  O texto diz que é do orquestrador. Chega como `<task-notification>`: não conta como fala do dono, e o texto pela metade fica
  na caixa.
- **O recado** fica em memória, na abertura do ajudante, e não na tabela `mensagem`: não há o que sobrar para outra abertura,
  outro ajudante ou outro servidor. A ferramenta só responde quando um hook mostra que ele voltou a trabalhar, ou em 15 s, e
  diz o que houve. O que ninguém levou até lá é descartado.
- **Uma vez só:** com um pedido ainda não atendido, o segundo é recusado.
- **Recusa**, com o motivo e o que fazer: na fila, abrindo, fechado, reaberto, sem sessão do Claude Code ou já entregou;
  pergunta, plano ou permissão aberta; trabalhando, ele ou um subagente dele; conversando com o dono ou interrompido por ele
  com Esc; esperando o limite que volta sozinho, ou que ainda não voltou; aberto sem o hook, por versão anterior.
- **O limite vence a conversa:** se a última parada foi o limite, ele é acordado mesmo que o dono tenha falado com ele antes.
- **Menu do limite aberto** (a espera desligada e o erro de limite): nenhum hook o mostra. O recado fica na fila do Claude Code
  e chega quando o menu fecha: no app, com o Esc de 5.2.1; no Windows Terminal, a ferramenta diz para pedir ao dono.
- **Servidor reiniciado:** o `aguardar` se liga de novo sozinho. Enquanto a `trava` é `incerto` (6.4), o pedido é recusado por
  uns segundos. O Esc e a conversa do dono são achados na transcrição.
- **Parado quando o servidor reiniciou:** em dia com a conversa, o servidor novo rearma o prazo do aviso de quem acabou o turno
  (`recuperarParada`, em `nucleo\parado.go`). Não avisa quem conversa com o dono, tem comando ou subagente em segundo plano (a
  conversa diz quais e quais acabaram) ou já entregou. O aviso que já saiu está na tabela `mensagem`: não se repete, e o
  `c-status` volta a dizer "parado sem entregar".
- **Avisos:** é a única ferramenta do orquestrador que não os leva no fim da resposta. Ela espera até 15 s, e o dono pode
  cancelá-la sem o servidor saber: iriam para uma resposta que ninguém lê.
- A URL do `aguardar` leva a marca da abertura (`ab`): o processo que sobrou de outra recebe 410 e sai.
- **No Codex** as recusas são as mesmas e o recado vai pela fila dele (5.8).

---

### 5.4 Memória entre conversas (`nucleo\memoria.go`, `nucleo\memoria_ligar.go` e `nucleo\memoria_dono.go`)

O servidor abre um ai-memory só do compasso (`memoria\ai-memory.exe`, ao lado do `nucleo.exe`), com os dados em
`~\.compasso\memoria` (dev: `~\.compasso\dev\memoria`), e o liga nos agentes que abre. Provado no Claude Code 2.1.357 com o
ai-memory 3.8.0; a configuração está em `docs\spikes-v2.md`, seção M1.

- **Programa e porta:** o instalador leva o `ai-memory.exe` com a `vcruntime140.dll` da Microsoft ao lado (`docs\instalador.md`).
  A porta preferida é a do servidor mais 2 (stable 7779, dev 7780); ocupada, ele escolhe outra.
- **Modo**, por projeto: `nossa`; `do_dono` (a pessoa já usa o ai-memory, e o compasso não acrescenta nada); `desligada`
  (`memoria_ligada`, nas Configurações; o padrão é ligada); `parada`, com o motivo. `do_dono` vale mesmo com a opção desligada.
- **Ligar um agente** é somar ao comando já pronto, e só no modo `nossa`. Nos outros ele sai igual, sem uma letra a mais.

  | | orquestrador | ajudante |
  |---|---|---|
  | na frente dos argumentos | `--mcp-config <pasta do agente>\memoria-mcp.json --plugin-dir <dados>\plugins\<versão>\<papel>` | o mesmo |
  | ambiente | `AI_MEMORY_HOME=<dados>\projetos\<slug>` e `AI_MEMORY_LINEAGE=M<n>` | só o primeiro |
  | hooks no `settings.json` | os do instalador do programa, menos os de ferramenta e o `SessionEnd`: `SessionStart` e `UserPromptSubmit`; com `async`, `PreCompact`, `Stop`, `StopFailure`, `Interrupt`, `SubagentStart` e `SubagentStop` | nenhum |
  | ferramentas | todas, menos `memory_install_self_routing` | as 12 do perfil `core`, com as que gravam ou gastam negadas |
  | skills | todas, menos `ai-memory-routing-install` | consulta |

- **Fora de propósito:** a `install_self_routing` e a skill dela, que escrevem no `CLAUDE.md` do projeto e no `~\.claude`; o modelo da
  busca por sentido (87 MB baixados na primeira abertura); e a importação de conversas antigas (`backfill_on_start`).
- **Nada do que as ferramentas mostram é guardado.** Além dos hooks de ferramenta, dois caminhos levavam isso para lá: o aviso de
  tarefa em segundo plano, que chega como pedido e traz a resposta do subagente (sai no `extra_patterns`); e a importação da
  transcrição, que um `.ai-memory.toml` do projeto pode pedir (`[workstream] attach_direct_launches`) e que o programa não faz
  quando há `AI_MEMORY_LINEAGE`. Ao trocar a versão do programa, prove de novo os dois (`atualizar-memoria.mjs`, `docs\instalador.md`).
- **Recado entre conversas (handoff):** quem o aceita o gasta. O automático e a retomada só vão para a mesma linhagem, que é a missão. O escrito
  com `memory_handoff_begin` ignora a linhagem e vale para o projeto inteiro; por isso a abertura só avisa que há um
  (`claim_on_session_start = false`), sem o texto, e o `orquestrador.md` diz quando aceitar. O ajudante não tem como aceitá-lo.

- **Prazo:** a abertura espera a memória por até 8 s (`EsperaMemoria`), o que só acontece enquanto ela ainda abre. Vencido, ou
  em qualquer erro, o agente abre sem ela e o log leva `agente_sem_memoria`. Medido: aberta, soma uns 0,1 s no servidor e 0,1 s
  no Claude; a primeira abertura de todas levou de 1,8 a 4 s; travada, 1 s; caída, nada.
- **O nome do projeto é dito ao agente** (no `prompt.md` e no `c-my-task`): a ferramenta manda deduzi-lo pela pasta, e com outro
  nome nasce um projeto paralelo, sem erro. A skill `planejar` não cita a memória: é um arquivo só para todos os projetos.
- **Fim da conversa:** sem o aviso `session-end`, ela não vira página. Quem o manda é o servidor, no fim do processo do
  orquestrador (`fim`, em `agente.go`) e no hook `SessionEnd`, que cobre o `/clear`. Repetido, não muda nada. Sai em segundo
  plano; só ao fechar o app espera, até 2 s, junto com a cópia das transcrições.
- **Vida:** abre com o servidor, para o projeto mais recente, ou com o primeiro agente. A recarga a solta e o servidor novo a
  readota; no fim de verdade, ou ao desligar nas Configurações, é fechada. A que sobrou de um servidor que caiu é readotada.
- **Limite:** o agente aberto antes de desligar, ou de ela cair, continua com os hooks. O pedido digitado fica em texto puro em
  `<dados>\hook-spool` até ela voltar, e o `/clear` demora uns 4 s. Fechar e reabrir o agente resolve.

**Cópia, restaurar e apagar** (`nucleo\memoria_dados.go`). Ao lado da pasta dos dados, `<dados>`:

- **Cópia:** `<dados>-copias\<data>-<hora>-v<versão>.tar.gz`, com uma foto do banco e as páginas, no formato do `restore` do
  programa. Uma por dia de uso, em segundo plano, quando a memória abre ou um agente abre com ela; e uma antes de outra versão
  do programa abrir o banco. Ficam as 7 últimas. A falha vai para o log e para o campo `aviso`, que aparece na
  página Memória das Configurações, e nada para.
- **O histórico Git das páginas não entra na cópia:** pela metade, impede a memória de abrir. O programa cria outro sozinho.
- **Restaurar e apagar não mexem na pasta em uso:** montam `<dados>-nova`, abrem o programa nela para provar que funciona,
  gravam a decisão em `<dados>-troca.json` e trocam as pastas por renomeação. Derrubado antes da decisão, nada mudou; depois
  dela, a próxima abertura do compasso termina, mesmo com a memória desligada. Restaurar guarda antes uma cópia da de agora;
  se o banco dela não se lê mais, guarda os arquivos como estão em `<dados>-copias\estragada-<data>-<hora>`, fora da lista e do
  limite de 7.
- **Apagar um projeto** leva para a pasta nova só o que está numa lista (acesso, banco, páginas, marcas e fila de espera dos
  outros projetos), esquece as preferências que o programa aprendeu nele, roda o `purge-project` e regrava o banco. O `purge-project --compact` sozinho não basta:
  medido na 3.8.0, o texto continua no histórico Git e, em banco maior, no fim do próprio `memory.sqlite`.
- **As cópias saem inteiras** ao apagar um projeto ou tudo, porque guardam o mesmo texto; os outros projetos ganham uma cópia
  nova em seguida. O que um programa aberto não deixar apagar aparece em `pendente` e sai na próxima abertura.
- **Agente aberto com a memória ligada:** as três recusam (409) e dizem quais fechar. Agente que abre durante a troca abre sem ela.
- **Não alcança:** as conversas do próprio Claude (`~\.claude\projects`), os arquivos das missões e a recuperação de disco.

### 5.5 Pergunta com prazo (`nucleo\pergunta.go`)

O `c-ask` grava a pergunta e volta na hora. A cada leitura da medida (5 s), o servidor confere as abertas que podem vencer.

- **O prazo é o `vence_em`.** Vazio numa pergunta que pode vencer = o tempo não corre; a conferência seguinte em que ele puder
  correr grava agora + prazo. Por isso toda interrupção recomeça a contagem, sem guardar quanto faltava.
- **Não corre:** opção desligada, orquestrador fora de `vivo` ou parado pelo limite, e o turno em que ele responde ao dono (só
  para as perguntas de antes dessa fala). **Recomeça:** servidor que subiu, opção ou tempo mudado, mais de 1 min entre duas
  conferências (o computador dormiu ou acertaram o relógio), fala do dono e `POST /api/orquestrador/escrevendo`.
- **Escrevendo:** o app chama a rota a cada 3 s enquanto há texto na caixa da conversa ou no terminal do orquestrador
  (`app\src\main\escrevendo.ts`). Sem a rota (servidor de antes do prazo), ele não insiste e não mostra a opção.
- **Na árvore** vão as abertas e as decididas pelo prazo, com `so_dono`, a `resposta` que valeu e `nao_vista`.
- **Fala do dono** é o `UserPromptSubmit` do orquestrador que não é aviso, `<task-notification>` nem a pergunta inicial. A hora
  fica em `dono_falou_em`; na decidida pelo prazo, é o que diz que ele já a viu.
- **Venceu:** a resposta (`por = prazo`) e a mensagem ao orquestrador entram na mesma transação, e ele acorda pelo `aguardar`.
- **Nunca vence:** `so_dono`, sem recomendada ou segurada. O servidor marca `so_dono` quando o texto, uma opção ou a recomendada
  tem palavra dos assuntos proibidos (`assuntosDoDono`). É uma rede para o óbvio, que erra para o lado de esperar.
- **Resposta depois do prazo:** vira `por = dono` e o `vence_em` fica: na respondida pelo dono, é a marca de que o prazo tinha
  decidido antes. O aviso que o orquestrador ainda não leu é descartado, e a resposta do `c-ask` diz o que ajustar.

### 5.6 Workflows (`nucleo\workflow*.go`)

Um workflow é a receita de um trabalho que se repete: perguntas, passos, o que prova cada um e onde parar para o ok do dono.
O orquestrador usa (`c-workflow`, `c-plan`), e o dono vê, cria, edita, manda usar e aprova na tela (`app\README.md`).

```yaml
formato: 2                     # o 1 é do motor antigo, e é recusado com essa explicação
nome: Publicar o relatório     # até 60 letras; maiúscula, acento e pontuação não diferenciam
entrega: O relatório no ar.    # até 300
perguntas:                     # opcional, até 5
  - pergunta: Qual mês entra?
    padrao: O último fechado.  # opcional: vale se o dono não responder
passos:                        # de 1 a 12
  - nome: Somar as vendas      # até 80, sem repetir
    area: analise              # analise, banco, codigo, tela, conferencia ou registro
    quem: ajudante             # opcional: ajudante (padrão) ou orquestrador; conferencia é sempre ajudante
    modelo: sonnet             # opcional, só de ajudante; vazio = o orquestrador escolhe
    effort: medium             # opcional, só de ajudante
    skills: [planejar]         # opcional, até 10; a que não existe na máquina vira aviso
    faz: Somar o mês.          # opcional, até 1500, o único que pode ter várias linhas
    entrega: O total.          # opcional, até 300
    pronto:                    # obrigatório; cada item se confere ("funcionar bem" é recusado)
      - o total bate com a planilha
    pausa: Posso publicar?     # opcional: a pergunta que o dono lê; precisa ter ?
  - nome: Fazer o gráfico
    area: tela
    junto: false               # true = ao mesmo tempo que o passo anterior; não vale depois de uma pausa
    para_cada: cada mês        # opcional, só de ajudante: um por item
    pronto: [o gráfico abre]
```

- **Erro que ensina:** cada problema (`Problema`) diz linha, pergunta ou passo, campo, o que está errado e um exemplo do certo;
  campo desconhecido sugere o parecido; arquivo do motor antigo é dito como tal. Aviso (nenhuma pausa, passo de banco ou
  registro sem pausa nele nem antes, skill que falta, pergunta que fala em senha) não impede de gravar.
- **Três origens:** os que vêm no `nucleo.exe` (`nucleo\workflows\`, só o "Teste rápido", que ninguém muda), os do dono
  (`~\.compasso\workflows\`, no dev `~\.compasso\dev\workflows\`) e os do projeto (idem, dentro dele). Criar com um nome
  que já existe é recusado. Repetido por arquivo colado na pasta, vale o do projeto, depois o do dono, depois o do
  compasso, e a lista avisa; um estragado continua valendo pelo nome e mostra os erros.
- **Gravar:** o texto vai como veio (comentários e ordem ficam), inteiro num temporário e depois renomeado. A versão é o
  hash do texto: mudou desde a leitura, recusa. A anterior vai para `historico\<nome>\`, as 20 últimas; apagar também
  guarda cópia, e dela se volta. O que só existe no histórico é a lista dos apagados.
- **Formulário** (`nucleo\workflow_campos.go`): a tela manda os campos, e o servidor escreve o YAML, lê de volta e só grava se
  der os mesmos campos. O erro vai com o passo e o campo, sem o exemplo em YAML. Os comentários se perdem, e por isso a lista
  diz quem os tem (`comentarios`). Trocar o nome grava o novo e só depois leva o antigo para o histórico dele.
- **Proposta:** o texto de um agente fica em `propostas\<nome>.yaml` e não entra na lista dos que valem. Outra de mesmo
  nome substitui, e a pergunta da anterior é retirada: o ok vale para o texto que o dono leu.
- **Arquivo do projeto é entrada de fora:** até 64 KB e 50 por pasta; sem âncora nem repetição de YAML; arquivo ou pasta
  que seja link ou junção não é lido nem gravado. Usar um deles não pede ok: quem
  o pede é o dono, e as pausas são as do texto. Para o agente, ele é texto de fora: `c-workflow`, `c-plan` e o `task.md` dizem
  que veio com a pasta do projeto, e as listas que o agente recebe sem pedir não levam a frase de `entrega` dele.

**Usar** (`nucleo\workflow_usar.go`). `c-plan(workflow, respostas)` cria uma frente (`frente.workflow`), e cada passo vira uma
etapa com a cópia dele em `etapa.passo`, junto com o grupo dos que andam juntos, as respostas e o que o dono recebe no fim. Não
há motor: quem delega é o orquestrador. Falta resposta sem padrão, recusa e diz quais. O servidor garante três coisas:
- **Ordem:** `c-delegate` e `c-step` recusam a etapa com uma anterior aberta ou com pausa sem o sim. Os `junto` não esperam um
  ao outro. Vale também para a etapa que o `c-plan` incluir no meio.
- **Pausa:** é uma pergunta de tipo `pausa`, aberta na mesma transação em que o passo é dado como feito **ou cancelado**, e só
  depois dos que andam junto com ele. Nunca vence. Fecha pelo app (`POST /api/pergunta/ok`) ou pelo `c-ask` com `ok`, que é
  recusado enquanto `dono_falou_em` está vazio, ou seja, se o dono não escreveu na conversa depois de ela abrir (o que conta
  como fala está em 5.5). O não reabre a etapa com o que ele disse; ao fechar de novo, abre outra pausa. Reabrir a etapa
  retira a que esperava. O `c-plan` não tira passo com pausa pendente nem muda a ordem dos passos. Uma versão antiga não conhece
  a pausa e pode deixar a etapa fechada sem o sim nem pergunta aberta: ao abrir o projeto, o servidor pergunta de novo
  (`ReabrirPausas`).
- **Prova:** passo de ajudante só fecha com task, todas entregues `done`, e nota; passo do orquestrador, com nota; cancelado,
  com o motivo. Prova que falhou não barra, mas a resposta a repete.

O fim do `task.md` leva o passo como está no workflow (`faz`, `entrega`, `pronto`, skills), as respostas, o motivo da etapa
reaberta e o caminho das entregas anteriores. Modelo, esforço e skills do passo valem mais que a linha da tabela e que o
pedido; sem eles, tudo segue como sem workflow.

**Limites:** o servidor sabe que o dono escreveu, não o que ele quis dizer. As travas da pausa e da proposta são contra engano, e não
contra um agente de má-fé, que roda com o usuário do dono (6.1). Task delegada sem etapa foge da ordem; com pausa
aberta, a resposta lembra dela. O passo do orquestrador não tem como ser barrado antes, só na hora de fechar.

### 5.7 Estado da frente (`nucleo\frente_estado.go`)

O estado mora na frente e é calculado. Vale o primeiro caso:

| estado | quando |
|---|---|
| adiado | `frente.parada`, com etapa por fazer ou algo do dono pendente |
| esperando você | algo do dono pendente, mesmo com tudo feito: `frente.espera` com texto, ou pergunta aberta numa etapa da frente (a pausa de workflow é uma) |
| concluído | há etapas, nenhuma aberta |
| andamento | alguma etapa feita, ou com task que já saiu de `preparada` |
| pensado | `frente.ideia` |
| decidido | o resto |

- `c-plan`: `ideia` marca ou desmarca; `espera` grava o texto (até 300 letras), vazio limpa e ausente não mexe. A frente pode nascer só com o nome.
- A lista por estado sai no `c-status` e no prompt do orquestrador, na ordem esperando você, andamento, decidido, pensado, adiado; das concluídas, só o número.
- **Quando chega ao orquestrador:** na conversa nova e na reaberta, no `prompt.md`. O `/compact` (automático ou não) e o `/clear` mantêm o prompt da abertura, então a resposta do `SessionStart` leva a lista de agora. O `/resume` digitado dentro do Claude Code não leva: fica a do prompt.
- Na árvore da tela, cada frente leva `estado` e, se há, `espera`: o anotado ou, sem ele, "responder P3: …" com a primeira pergunta aberta numa etapa dela. O servidor antigo não manda nenhum dos dois, e a aba Missão fica como era.
- O `missao.md` separa em andamento, paradas e concluídas pelo mesmo estado; o `c-step` só diz "frente concluída" quando ele é concluído.

### 5.8 Ajudante em Codex (`nucleo\ajudante_codex.go`, `hook_codex.go`, `turno_codex.go` e `fila_codex.go`)

Configuração `ajudante_codex`, de fábrica desligada. A CLI `codex` existe mesmo sem estar no `clis.json`; o molde só diz modelo, esforço e
pergunta inicial, e o resto o servidor põe na frente, por `-c`. Nada é gravado no `~\.codex`. Conferido no Codex 0.180.0.

- **Pode abrir?** Uma conversa só com o `codex app-server` (uns 350 ms, sem gastar mensagem): `account/read` (login do ChatGPT),
  `account/rateLimits/read` (sem créditos pagos; se não diz, também recusa), `model/list` (o modelo existe, não quer troca e tem o esforço) e
  `hooks/list`. Pergunta que a versão não conhece é recusa. Roda no `c-delegate`, antes de criar o ajudante, e de novo na abertura, porque
  entre as duas pode haver a fila; ali a recusa vai no aviso de quem não abriu. Também recusam: opção ou Codex desligado, terminal `wt`
  e projeto em `arquivo_manda`.
- **Hooks:** vão por `-c hooks.<Evento>`, e o Codex pula calado o hook em que a pessoa não confiou. A confiança (`-c hooks.state`) leva a chave e o
  resumo que o `hooks/list` deu, só dos nossos. O comando é PowerShell, igual para todos os ajudantes: `& '<exe>' hook-codex`. Quem é
  o agente e a marca da abertura vão no ambiente (`COMPASSO_HOOK`), e é do `comando.json` que o servidor que sobe tira a marca.
- **Guarda do git:** o `hook-codex` nega ali mesmo, no `PreToolUse`, `git commit`, `git push` e a pergunta à pessoa: vale com o servidor fora. Sai
  sempre com código 0, porque com erro o Codex ignora a resposta e roda o comando. O texto do `apply_patch` não é comando e passa.
- **Prova da guarda:** antes de cada ferramenta o hook manda `CodexPreToolUse` ao servidor, sem o comando. O `c-my-task` só entrega a task se
  esse sinal já chegou nesta abertura; como o hook roda antes do próprio `c-my-task`, faltar quer dizer que ele não roda. Aí o ajudante
  é mandado parar e o orquestrador é avisado, uma vez.
- **Pergunta na abertura:** com um hook sem confiança, a tela do Codex abre "Hooks need review" e espera; em repositório novo, pergunta se confia na
  pasta. A confiança na pasta vai por `-c projects`, só na sessão. Contra as perguntas que não se conhecem: se nenhum hook chega em 2 min
  depois do olá, o orquestrador é avisado (`vigiarInicio`).
- **Parou no limite ou em erro** (`nucleo\turno_codex.go`): o Codex não dispara hook. Enquanto um turno corre, a cada 5 s se lê o que cresceu
  no arquivo da conversa, e o fim que nenhum hook contou vira o sinal que o Claude Code mandaria (`StopFailure`; `Stop` ou `Interrupt`, 10 s
  depois). Daí em diante é tudo o do Claude: 5.2, 5.3 e o aviso de parado. Do arquivo só saem o que houve e a hora, nunca um texto.

  | no arquivo (`event_msg`) | vira |
  |---|---|
  | `task_started` | trabalhando |
  | `task_complete` com `error.codex_error_info` = `usage_limit_exceeded` | limite; a volta é a da janela a 100% no `token_count` logo antes, ou a da leitura do uso |
  | outro `codex_error_info` conhecido (`errosCodex`) | o erro de mesmo nome do Claude |
  | erro ou interrupção que não se conhece | "parou, e não sei por quê", com o nome no log |
  | nenhum começo ou fim deste turno | uma linha no log; com o arquivo parado há 10 min, "parou, e não sei por quê" |

  O servidor que sobe lê o mesmo arquivo: quem parou antes, e ainda não tinha aviso, é avisado.
- **Acordar** (`nucleo\fila_codex.go`): `c-continue` e a volta do limite põem o recado na fila que o Codex tem por conversa. É a do `codex queue`,
  mas pelo app-server (`thread/queue/*`, que pede `experimentalApi`), porque só ele tira. Medido no 0.180.0:

  | o terminal está | o recado |
  |---|---|
  | parado, também depois de limite ou erro, com texto pela metade ou o `/model` aberto | começa em 2 a 9 s, e o texto pela metade fica |
  | no meio de um turno | espera, e vira o turno seguinte |
  | interrompido por um Esc | espera até a pessoa escrever de novo |
  | na conversa nova de um `/new` | acorda a conversa antiga, no mesmo programa, sem aparecer na tela |
  | fechado | fica em disco, e roda sozinho no próximo `codex resume` |

  Por isso o que não começou em 35 s é tirado, e o id fica em `fila-codex.json`, na pasta do compasso no projeto, até isso: o servidor que sobe tira
  o que o anterior deixou. Antes de pôr, na mesma conversa, confere a conta como na abertura (login do ChatGPT, sem crédito pago) e se há espaço. O
  recado chega como mensagem; pelo começo dele (`recadoDoCompasso`) e pelo `client_id` na conversa, não conta como fala do dono.
- **Ainda não faz:** reabrir e recomeçar recusam; sem memória do compasso nem aba Conversa. As skills e os `mcps` do `c-delegate` são do Claude e não vão. A
  trava de `app\node_modules` e `app\dist` do repositório do compasso também não vale nele.
- **Versão nova do Codex:** `$env:COMPASSO_CODEX_REAL='1'; go test -count=1 -v -run TestAjudanteNoCodexReal .` roda o ciclo no Codex instalado, contra
  uma OpenAI de mentira.

### 5.9 Time pronto (`nucleo\times*.go`)

Um time é quem trabalha junto num pedido; a ordem de um trabalho é o workflow (5.6). Não passa pela tabela nem pelo decisor: quem
escolheu a IA de cada membro foi o dono. Os arquivos: `times.go` (formato e regras, sem disco), `times_pasta.go`, `times_abrir.go`,
`times_comecar.go` (a missão que começa com um), `times_ferramenta.go` (`c-team`) e `times_http.go` (as rotas da tela).

```json
{"formato": 1, "nome": "Criar um site", "serve": "Um site pequeno.", "projeto": "",
 "orquestrador": {"modelo": "opus", "effort": "high"},
 "membros": [
  {"nome": "Textos", "faz": "Escrever os textos.", "cli": "claude", "modelo": "sonnet", "effort": "high",
   "depois": false, "muda": ["site\\textos"], "skills": [], "agente": "", "mcps": []}]}
```

- **Regras:** de 2 a 6 membros, pelo menos um que entra já (`depois: false`); `nome` até 60 letras, o do membro até 40, sem repetir
  (acento, maiúscula e pontuação não contam); `faz` até 600, numa linha; `cli` é `claude` ou `codex`; `modelo` e `effort` obrigatórios;
  `skills`, `agente` e `mcps` só no Claude. `muda` são até 10 caminhos dentro do projeto,
  sem curinga; vazio, só lê. Dois que entram já não podem ter o mesmo lugar, nem um dentro do do outro. É instrução, não trava. O campo
  vazio pode faltar no arquivo.
- **Agente do Claude** (`nucleo\agentes_claude.go`): o membro abre com `--agent <name>`, também ao retomar; o nome vem do
  `escolha.json`. Medido na 2.1.358 (`agentes_claude_real_test.go`, para rodar ao atualizar o Claude Code): o `--agent` troca as
  instruções da sessão pelas do arquivo; `tools` e `disallowedTools` valem (`mcp__*` em `tools` não vale); `--model` e `--effort`
  vencem os do arquivo; `permissionMode` não muda o bypass, e a trava de `git commit` e `push` segue; `hooks` somam aos do compasso;
  `mcpServers` abrem junto e **tomam o lugar** de um de mesmo nome; `skills` do arquivo não são carregadas; `initialPrompt` entra
  antes do pedido e outra vez ao retomar. Agente de plugin ignora `hooks`, `mcpServers` e `permissionMode`. Retomar com o arquivo
  apagado não dá erro: a conversa volta com todas as ferramentas. Por isso `conferirAgente` roda em cada abertura: acha o arquivo na
  precedência do Claude (projeto, pessoa, pastas acima até a raiz do git; o de plugin, pela lista de Skills e MCPs), recusa o
  desligado, o que traz MCP com o nome do compasso e o que não deixa usar o MCP do compasso **e o `ToolSearch`** (sem ele, o
  primeiro pedido ao modelo sai antes de o MCP conectar), além de `Skill` e dos MCPs do membro. Quem espera na fila e deixou de
  passar não abre, e o aviso diz o motivo.
- **Disco:** `~\.compasso\times\<nome>.json` (dev: `~\.compasso\dev\times\`), até 50. Nunca no projeto: um repositório baixado traria
  um time que abre programas com permissão total. `projeto` diz se ele aparece em todos ou só em um. Versão, histórico de 20 e
  gravação são como nos workflows. O arquivo colado com nome diferente do time, ou estragado, aparece com o motivo e não vale.
- **Proposta:** `c-team(propor)` guarda em `propostas\` e abre uma pergunta de tipo `workflow` com alvo
  `time|<nome>|<versão>|<versão atual>|<quem>`, sem migração. Na árvore ela sai com o tipo `time`; o app que não o conhece deixa a
  resposta para a conversa. O ok entra pelo mesmo `decidir` dos workflows.
- **Na tela** (Configurações, Times): o dono grava pelo editor, sem proposta, e apaga com uma cópia no histórico, que o
  Desfazer traz de volta. A recusa diz o membro e o campo. A categoria só aparece se o servidor tem `GET /api/times`.
- **Guardar como time** (`GET /api/times/de-missao`, `times_de_missao.go`): só lê. Entra quem tem a task `done`; a mesma task, ou
  o mesmo nome com o mesmo Objetivo, conta uma vez; passando de 6, ficam os das últimas entregas. O membro do `time.json` vem como
  está lá, e os outros, do `task.md` e do `escolha.json`; IA, modelo e esforço são os do agente. O que a gravação recusaria vai
  como aviso no campo. O item do "⋯" aparece com `guardavel`, da árvore.
- **Gasto para abrir:** 33 mil tokens por membro em Claude que entra já; 63 mil com o ajudante enxuto desligado
  (`tokensAbertura`, em `times_http.go`). O do Codex não foi medido.
- **Abrir** (`c-team(time, pedido, sem?)`), na missão de quem chama: confere tudo (CLI ligada, skills, MCPs, o Codex) para todos,
  inclusive quem entra depois; um erro, e nada nasce. Grava `time.json` na pasta da missão, com o pedido e, conforme nascem, a task de
  cada membro. Cria e delega na ordem do time; daí em diante, um que falha não derruba os outros. Editar ou apagar o time não mexe
  nesse arquivo. Com alguém do time por entregar, abrir outra vez é recusado: é o que impede o pedido repetido de abrir em dobro.
- **Chamar** (`c-team(chamar, recado?)`): quem entra depois, quem não abriu (na mesma task) ou, com recado, quem já entregou e vai
  refazer. Recusado se ele está de pé, ou se outro ainda trabalha num lugar em que ele mexe. A task leva o caminho das entregas que há.
- **A escolha pronta:** `abrirEscolhido` (`nucleo\delegar.go`) é o que `c-delegate` e o time dividem: CLI, Codex, fila, pasta, avisos e
  abertura. O time não passa marca do teto, então o membro em Claude espera a volta do limite (5.1.1) e nunca troca de IA; o em Codex só abre se couber (5.1.2).
- **Ver o time** (`times_tela.go`): a árvore manda, na missão, `time: {nome, membros, erro}`; cada membro com `cli` (claude ou codex),
  modelo, esforço, `depois`, o `agente` que está com a parte dele, `abrindo`, `chamar` (o dono pode agora) e `falha` (o motivo da
  última tentativa, guardado em `time.json`, em `falhas`). Cada agente traz `cli` e, se é de um time, `membro`. Todos opcionais:
  sem eles, a tela fica como antes. O botão do dono (`POST /api/time/chamar`) passa por `chamarDoTime`, o mesmo do `c-team`, sob a
  mesma trava, e o orquestrador recebe o aviso "dono-chamou" para não repetir a chamada.
- **O orquestrador** lê o time da missão nas instruções e no `c-team()`, e o `c-status` lembra de quem falta chamar. O modelo e o
  esforço dele no time valem na missão que começa por um time.
- **Começar com um time** (`time` no `POST /api/orquestrador`): a tela manda a chave, a versão que leu e o que mudou só desta vez (quem
  vem, IA, modelo, esforço, já ou depois, e o orquestrador). `conferirComeco` confere tudo **antes** de criar a missão; recusado, nada
  nasce, e `membro` diz de quem é. O time que mudou ou foi apagado desde a leitura é recusado (409). Depois de nascer, os membros abrem
  antes de o orquestrador receber as instruções, que já dizem com quem está cada parte; um que não abre não derruba os outros.
  - **O mesmo pedido duas vezes:** com `time`, nome de missão que já existe é recusado (409), sob a mesma trava que cria.
  - **O primeiro pedido** é o `pedirTime`; na conversa, "Abri o time X para este pedido". Com `pedir_situacao` desligado, o time abre, o
    orquestrador fica calado e a entrega o acorda.
  - **Versões diferentes:** a tela só oferece se o `GET /api/times` trouxe `comeca` (servidor) e o lado principal o repassou. Um antigo de
    qualquer lado fica sem "Quem faz".
  - **App morto no instante de abrir:** o servidor dá os que não falaram por `falhou` no prazo de sempre; reaberta, a missão pede a
    situação, e as instruções dizem quem falta chamar.

## 6. Ferramentas `c-*` e identidade

### 6.1 Como cada agente sabe quem é e a que missão pertence
- O `.mcp.json` do projeto passa a ser `{"type":"http","url":"http://127.0.0.1:7777/mcp","headers":{"X-Nucleo-Projeto":"<proj>","X-Compasso-Agente":"${COMPASSO_AGENTE:-}","X-Compasso-WS":"${COMPASSO_WS:-}","X-Compasso-Chave":"${COMPASSO_CHAVE:-}"}}`. O Claude Code expande `${VAR:-padrão}` em `url` e `headers` (S4 confere no Windows).
- Quem abre o agente põe `COMPASSO_AGENTE=<id>` (e `COMPASSO_URL`, `COMPASSO_WS`) no ambiente: o `run.ps1`/`abrir.ps1` ou o app. O `envLimpo` do app tira `COMPASSO*` herdado e põe de volta só o do agente.
- O handler lê `req.Extra.Header`, que o go-sdk v1.9.0 entrega em `shared.go:729-731`. Com isso sabe o agente, a missão e o papel. O modelo não passa id nenhum.
- O texto também diz: o `prompt.md` e o `promptWorker` trazem "Você é O2 · M1 Limpeza · compasso-dev", e toda resposta de `c-status`/`c-my-task` começa com esse cabeçalho.
- Os três primeiros headers dizem quem é, e não são segredo. A prova é a **chave do agente** (`nucleo\chave.go`): 32 bytes sorteados a cada abertura, que valem só para aquele agente e aquele projeto e acabam quando ele encerra. O servidor guarda só o resumo (SHA-256): em memória e no `acesso.json` da pasta do agente, com a marca da abertura, para reconhecê-lo depois de reiniciar.
- **Por onde a chave chega ao processo:** no app, junto do comando, na resposta do `POST /api/orquestrador` ou no evento `abrir`, e daí para o ambiente (`COMPASSO_CHAVE`); o `comando.json` não a tem. No Windows Terminal, o `run.ps1` e o `abrir.ps1` ficam em disco, então ela vem na resposta do olá, que eles mandam com a chave do servidor. No `.mcp.json` e no `settings.json` só vai o nome da variável.
- **Sem a chave certa** (o `claude` aberto à mão no projeto, números copiados, agente encerrado, outro projeto): o `/mcp` liga sem erro, porque um 401 faria o Claude Code pedir login a cada abertura. A lista vem sem ferramenta nenhuma, e qualquer chamada responde "Estas ferramentas são só dos agentes que este compasso abriu." É a mesma frase das instruções do MCP, e não manda fazer nada: quem a lê pode ser o agente de outro canal do compasso, que funciona.
- **Agente aberto por uma versão sem chave** ("antigo"), vivo quando o servidor novo sobe: os hooks do `settings.json` dele não mandam a chave. Segue sem ela até encerrar, só para o registro dele. Quem foi aberto com chave nunca vira antigo: se o `acesso.json` ou o `settings.json` dele sumir ou for trocado, ninguém passa por ele, e o log diz para recomeçar a sessão.
- **Olá repetido no terminal:** cada tentativa do script vai numerada (`vez`). Só recebe chave a que não ficou para trás, para a resposta atrasada de uma tentativa que o script já largou não trocar a que ele tem.
- **`.mcp.json` só leitura** (lock do SVN): o compasso não tira o atributo; recusa dizendo o arquivo e o que fazer. Já certo, não é regravado.
- **O que isto não segura:** má-fé de quem já roda aqui, agente ou programa. Um programa com o mesmo usuário do Windows pode ler o arquivo da chave do servidor ou a memória de outro processo, e os comandos que o agente roda veem o ambiente dele.
- Um só `mcp.Server` em modo **stateless** (`StreamableHTTPOptions{Stateless: true}`, `streamable.go:148-163`). Sai o `servidores` por projeto e o `n.mu` que o protegia.

### 6.2 Ferramentas

| ferramenta | quem | entrada | saída | grava |
|---|---|---|---|---|
| `c-status` | orquestrador e ajudante | `todas?: bool` (todas as missões), `concluidas?: bool`, `frente?` (F3: só ela, inteira) | cabeçalho; frentes por estado (5.7) e tasks da missão (estado, ajudante, cli/modelo/effort, aberto há quanto, sessão ou "sem sessão há 2 min"); entregas não lidas; quem está na fila, com a medida e quem fechar; avisos pendentes | marca os avisos como entregues (`via=resposta`) |
| `c-prepare-task` | orquestrador | `pedido` | `id` (005-slug), modelo da task, CLIs, uma linha sobre a fila (ligada ou não) e, com linhas na tabela "Quem faz cada tarefa", o título, o que é e o que não é de cada uma; havendo MCP que o ajudante só leva se pedido, uma linha com os nomes; com o decisor (6.2.1), no lugar delas, o aviso de que é ele quem escolhe | task `preparada` na missão do chamador |
| `c-delegate` | orquestrador | `id, task`, `linha?` ou `cli, modelo, effort` (**sai** `orquestrador`), `skills?`, `mcps?` (nomes dos MCPs que ele precisa além dos que todo ajudante leva; desconhecido é recusado com a lista; 6.3), `porque?` (obrigatório para trocar o que a linha usa), `pasta?` (caminho completo de onde ele abre: cópia de trabalho do mesmo repositório ou pasta dentro do projeto; vazio, a do projeto), `etapa?` (F3.2; vazio mantém a que a task tem; etapa fechada é recusada) | "A3 abrindo para 005 (opus/high). O aviso chega sozinho." Sem espaço (5.1): "A3 na fila para 005 (…), 2º de 2: <medida e limites>. Ele abre sozinho…"; repetido, é recusado com o lugar na fila. Na linha seguinte, o recibo: linha, skills, troca com o motivo e avisos; sem tabela nem skills, nada | passo 2; `A<n>\escolha.json` e o evento `escolha` |
| `c-my-task` | ajudante | `id?` (opcional; se vier, tem de bater com o header) | cabeçalho + protocolo (com as skills a carregar, do `escolha.json`, e os MCPs que ficaram de fora, do `settings.json`) + task.md; na volta de uma pausa, também o recado do `c-continue` | — |
| `c-workflow` | orquestrador e ajudante | nada, `nome` ou `texto` (o YAML inteiro) | a lista; o texto e de onde ele veio; ou os erros, ou "Guardado como proposta, P12" com o que mostrar ao dono. A do ajudante avisa o orquestrador (5.6) | `propostas\<nome>.yaml`, `pergunta` |
| `c-team` | orquestrador | nada; `time`; `time, pedido, sem?`; `chamar, recado?`; ou `propor` (o time inteiro; `{}` devolve o formato) | os times que valem aqui e a situação do time da missão; um time inteiro; quem abriu, quem está na fila e por quê, quem falta chamar; ou "Guardado como proposta, P12" (5.9) | `times\propostas\<nome>.json`, `pergunta`; `time.json`, e o mesmo que `c-prepare-task` e `c-delegate` |
| `c-plan` | orquestrador | `frente?` (vazio cria), `nome?, plano?, etapas?: [{nome, pronto?}], parada?, ideia?, espera?` (5.7); ou `workflow, respostas?` (5.6) | a frente como ficou; com workflow, também cada passo e o que já pode andar | `frente`, `etapa`, `frentes\F3.md` |
| `c-ask` | orquestrador | `perguntas?: [{pergunta, opcoes?, recomendada?, so_dono?, etapa?}]`, `respostas?: [{codigo, resposta ou segurar}]`; em pausa e workflow, `{codigo, ok, resposta?}` (5.6) | uma linha por resposta, com o que ajustar se a decisão mudou, e uma por pergunta: "P7: vence em 30 min, às 15h04." ou por que não vence (5.5) | `pergunta` |
| `c-step` | orquestrador | `etapa, estado` (feita, cancelada ou aberta), `nota?`; feita com task sem entrega ou prova que falhou pede `nota`; passo de workflow tem regras próprias (5.6) | a etapa e quantas da frente estão feitas; num workflow, a pausa que abriu ou o que já pode andar | `etapa.estado`, `nota` |
| `c-deliver` | ajudante | `estado, resumo, detalhes?, id?`; `arquivos?, provas?: [{rodou, resultado, passou}], nao_conferi?`: done com arquivos e sem prova é recusado uma vez por ajudante, depois passa com ressalva | "Entregue (done). O orquestrador é avisado pelo compasso." | passo 3; a prova em `entrega.prova` |
| `c-result` | orquestrador | `id, n?` (padrão: a última) | entrega-n.md | passo 3a |
| `c-continue` | orquestrador | `id` (005 ou A3), `recado?` (até 2000 letras) | "A3 voltou a trabalhar na task 005-slug…", ou por que não. O pausado é aberto de novo, e a resposta não espera por ele: se não voltar, chega um aviso | nada (5.3); no pausado, o recado em `mensagem` |
| `c-close` | orquestrador | `id` | "fechando A3"; na fila, "A3 saiu da fila; não chegou a abrir" | passo 4 |
| `c-rename` (nova) | orquestrador | `alvo` (M1, O2, A3 ou 005), `nome` | nome legível novo | coluna `nome` |

- Toda resposta de ferramenta do orquestrador, menos a do `c-continue` (5.3), termina com os avisos pendentes ("⚠ 005 sem_entrega: A3 saiu sem c-deliver").
- Nenhuma ferramenta espera processo, layout ou sleep: todas respondem em milissegundos, menos o `c-continue`, que espera até 15 s pelo ajudante acordar. É bem abaixo do limite de 60 s por pedido HTTP do Claude Code (`MCP_TIMEOUT`).
- O protocolo do ajudante perde o passo do SendMessage, se a S1 confirmar (D1). Também perde o "não mexa em .nucleo\", que vira "não mexa em .compasso\".

#### 6.2.1 O decisor

Com `decisor_ligado`, a chave de um serviço e linhas na tabela, quem escolhe a linha é um modelo de decisão, e não o orquestrador (`nucleo\decisor.go`; a ordem está em `quemFaz`, `nucleo\escolha.go`). Sem um dos três, tudo segue como na tabela acima.

- **Ordem:** o que o dono pediu, o passo do workflow, a linha do decisor, o padrão. Se os dois primeiros já dizem modelo e effort, ou o dono disse a linha, ninguém é perguntado.
- **O dono pediu:** o orquestrador manda o que ele pediu e, em `dono`, a frase dele. O servidor a procura nas mensagens que o dono escreveu ao orquestrador nesta missão; se não acha, recusa. Texto colado não conta, e só vale o que a frase cita pelo nome (o título da linha, a família do modelo, o effort também em português); o resto fica de fora, com aviso. Nome com negação antes, na mesma frase da mensagem, não conta, mesmo que o `dono` seja um recorte sem ela; `baixo`, `médio`, `alto` e `máximo` só valem com `esforço` ou `effort` por perto; uma palavra só vale quando é a mensagem inteira. Com o decisor desligado, `dono` é ignorado, com aviso. Sem `dono`, `linha`, `cli`, `modelo` e `effort` são ignorados, com aviso no recibo.
- **Pergunta:** uma escolha entre as linhas e, junto, "alguma linha serve?". Vale com 70% nas duas. O trecho, a trava de dado pessoal, o que se esconde depois de "senha" e a tirada dos caminhos estão em `nucleo\decisor_trecho.go`; a tabela passa pelo mesmo tratamento, e a linha respondida volta a ser a da tabela.
- **Tentativas:** até 3, de 3 s cada, sem trava presa; com chave nos dois serviços, uma em cada, começando pelo `decisor_servico`. O que daria no mesmo não se repete no mesmo serviço (chave recusada, dúvida, pedido recusado) e conta pelas que faltavam. Trecho com dado pessoal conta pelas três. A configuração e as chaves são relidas antes de cada uma: desligado ou sem chave, para. O motivo da falha é sempre frase do compasso, sem texto do Go nem do serviço, e cada pedido fecha a conexão, para o Go não escrever no log o que o serviço mandar a mais.
- **Falhou:** o `c-delegate` não abre ninguém, guarda o motivo em `tasks\<código>\decisor.json` e devolve as linhas. Com esse arquivo, a `linha` do orquestrador vale para a task, sem nova pergunta; com `dono`, o pedido do dono fica por cima dela.
- **Registro:** `A<n>\escolha.json` traz `decisor: {linha, certeza, segunda, certeza_segunda, servico, tentativas: [{servico, falha?, ms}], motivo?}` e `dono`, e o log, os eventos `escolha` e `decisor` (este, na falha). O texto enviado não fica em nenhum.
- **Textos:** a descrição do `c-delegate` muda no pedido seguinte do Claude Code, e o prompt do orquestrador, na próxima abertura; até lá, vale o que o `c-prepare-task` diz.

#### 6.2.2 A voz

O app grava, o servidor transcreve (`nucleo\voz.go`): o Whisper do Groq escolhido em `voz_modelo` (`whisper-large-v3` de fábrica, ou `whisper-large-v3-turbo`), em português, com o `voz_vocabulario` como prompt. Só com `voz_servico` groq alguém é chamado.

- **Áudio e texto:** só na memória. Teto de 2 MB e de 5 minutos (a duração é a que o app diz). O texto volta sem caractere de controle nem quebra de linha, e sem os trechos que o Whisper marca como silêncio.
- **Falha:** um `caso` por tipo, com o que dizer em `motivo`; prazo de 30 s e nenhuma repetição sozinha. O log leva o `caso` e o código, nunca a chave, o áudio, o texto ou a resposta do Groq.
- **Chave:** `nucleo\chave_servico.go`, a mesma do decisor.
- **`voz_servico` claude:** nada passa pelo servidor. O `--settings` de cada Claude aberto leva `voice: {enabled, mode: "hold", autoSubmit: false}` e o idioma (`nucleo\ia_claude.go`). É sempre segurar, porque no modo de tocar o Claude Code envia o pedido sozinho; a tecla é a dele, porque só se muda no `keybindings.json`.

### 6.3 API interna (127.0.0.1; recusa pedido com `Origin` e `Host` diferente de 127.0.0.1:<porta>)

Todo pedido traz uma chave no `X-Compasso-Chave`. O dono de cada rota está em `donoDaRota` (`nucleo\chave.go`), e o servidor não
sobe com rota fora dela. Chave que não é a do dono: 401.

- **app:** a chave do servidor, para o app e a linha de comando. Fica em `~\.compasso\[dev\]servidor-<porta>.chave`, que só o usuário do Windows abre, e é trocada a cada partida. O `serve` a grava antes de ouvir a porta, e não a troca se já há quem a ouça (uma trava em `servidor-<porta>.chave.trava` vale de uma coisa à outra). Quem chama a lê a cada pedido e, no 401, lê de novo e repete uma vez: o servidor pode reiniciar entre a leitura e o pedido.
- **agente:** a chave do agente que está na URL, e só sobre ele mesmo.

São do **agente** `POST /interno/sessao`, `POST /interno/espera` e `GET /interno/aguardar`. Todas as outras de `/api/` e `/interno/` são do **app**.

| rota | quem chama | o quê |
|---|---|---|
| `POST /mcp` | Claude Code, com a chave do agente | MCP stateless |
| `POST /api/orquestrador` | lançador, app | cria ou escolhe a missão e o agente `O<n>`; devolve `{agente, sessao_nome, comando{exe,args,env,cwd}}`. Com `automatico` (o app abrindo por conta própria) e o orquestrador pausado ou voltando: `{ws, missao, pausado: true}`, e nada é aberto. Com `time: {chave, versao, orquestrador, membros}`, a missão nova começa com ele (5.9); a recusa traz `membro` |
| `POST /api/orquestrador/escrevendo` | app (ainda não chama) | `{ws, agente}`: o dono está digitando para o orquestrador, e a contagem das perguntas da missão recomeça (5.5). Para mandar a cada poucos segundos enquanto há texto por enviar. 409 se o agente é ajudante |
| `POST /api/time/chamar` | app | `{ws, missao, membro}`: o dono chama um membro do time (5.9). Vale como o `c-team(chamar)`, em nome do orquestrador da missão, que é avisado. 409 com a frase do que fazer; quem tenta e não abre fica na árvore com a `falha` |
| `GET /api/arvore?ws=` | app, `nucleo status` | workspace → missões → agentes → tasks, em JSON. Cada agente diz se tem diálogo aberto e se dá para escrever no terminal dele (6.4). Quem está na fila tem `estado: "abrindo"` e o campo opcional `fila: {posicao, motivo, desde, demorou, volta?, porque?}`; motivo é `memoria`, `processador`, `medindo`, `app`, `desligado` (o dono desligou o Claude no compasso), `limite` (o Claude no teto, 5.1.1), `limite_codex` ou `codex` (5.1.2); `volta` é quando o limite volta, se se sabe. Quem parou pelo limite de uso tem o campo opcional `limite` (5.2) |
| `GET /api/projetos` | app | `{itens: [{ws, nome, caminho, usado_em, existe, motivo?, aberto, contas, erro?}]}`, o usado por último primeiro (`nucleo\projetos.go`). Só lê: não abre, não migra e não renova o uso. `motivo` (`sumiu`, `sem_acesso`, `fora_do_ar`) vem com `existe: false`; cada pasta tem 1 s para responder, todas ao mesmo tempo. `contas` é `{vivos, trabalham, parados, precisam}`, ou `null` se não se sabe, e `erro` diz por quê. O projeto que este servidor não carregou (`aberto: false`) é lido no banco dele, só para leitura; formato antigo dá `null` |
| `GET /api/projeto?caminho=` | app | `{caminho, nome, ws, era?, existe, motivo?, recusa?, instalado, grava}`: o que abrir a pasta faria, sem gravar. `ws` vazio = não está na lista; por atalho de pasta ou pela rede, `caminho` volta como está na lista (`daPasta`, que também vale para a pasta do `/api/orquestrador`, da árvore e do MCP); `era` é a pasta antiga do projeto que mudou para esta; `grava` é `[{arquivo, como}]`, e `como` é `cria`, `acrescenta` ou `move`; `recusa` é a frase para o dono |
| `POST /api/projeto/abrir` | app | `{ws}` ou `{caminho, gravar}` → `{ws, nome, caminho, missao, retomar}`: registra a pasta e renova o uso, e não abre agente. Pasta nova sem `gravar: true`: 409, e nada é gravado. `missao` é a mais recente (vazia = nenhuma ativa); `retomar`, se o app deve retomar o orquestrador dela (`projeto_retomar`) |
| `POST /api/projeto/procurar` | app | `{ws, caminho}` → `{ws, nome, caminho}`: a pasta mudou de lugar. Quem diz que é a certa é o id no banco dela; de outro projeto, sem histórico ou cópia: 409 |
| `POST /api/projeto/fechar` | app | `{ws}` → `{encerrados}`: encerra os agentes do app só desse projeto e volta com as conversas copiadas. Sem ninguém de pé, abrindo nem na fila, o projeto sai da memória e o banco fica solto (`nucleo\soltar.go`), para a pasta poder mudar de lugar; com alguém, isso é feito quando o último acabar. O que só foi consultado sai do mesmo jeito. Enquanto um pedido que pode abrir agente está em curso, ele não sai. Sem `ws`: 400, nunca "todos" |
| `POST /api/projeto/esquecer` | app | `{ws}`: tira da lista e solta o banco; nada é apagado, e abrir de novo traz o histórico. O nome curto, que é também o da memória, continua dele (`nome_curto:` na `config`): outra pasta com o mesmo nome ganha um número. Se a versão anterior já o deu a outro, quem ganha o número é ele, ao voltar. 409 com agente aberto |
| `POST /api/ajudante/reabrir` | app | `{ws, agente}`: retoma a conversa do ajudante encerrado. A árvore diz por que cada um acabou no campo `motivo` (`app` e `sumiu`: fechou sem querer) |
| `POST /api/ajudante/abrir-agora` | app | `{ws, agente}`: abre já quem está na fila, fora da ordem e sem medir. 409 se ele não está na fila ou se o app, onde ele abriria, não está conectado. Tirar da fila é o `POST /api/ajudante/fechar` |
| `GET /api/eventos` | app (SSE, conexão longa) | pedidos `abrir` de agentes com `terminal=app` e as mudanças de estado para a tela. `na_fila`: mudou a posição, o motivo ou a demora de quem espera, ou ele saiu para abrir. `limite`: mudou a parada pelo limite de uso (5.2). `pergunta`: pergunta nova, respondida, vencida ou com outro prazo (5.5). `config`: o `config.json` ficou com erro, com outro ou sem nenhum (6.3). `fechar_menu`: mandar um Esc ao terminal daquele agente (5.2.1) |
| `GET /api/conversa?ws=&agente=` | app | a conversa do agente em itens, lida da transcrição (`nucleo\conversa.go`). Sem posição, os últimos; `&depois=<posição>` espera até 25 s por novidade; `&antes=<posição>` traz os antigos. A posição é a que veio na resposta, e a tela não a interpreta; a de sessão de outro agente é recusada (400). Saída de ferramenta nunca sai |
| `GET /api/conversa/texto?ws=&agente=` | app | a conversa inteira em texto, para copiar (`nucleo\conversa_texto.go`); `&ferramentas=1` leva o que cada ferramenta recebeu e mostrou; `&sessao=<id>` no lugar do agente é a de um Claude avulso do projeto |
| `POST /api/agente/recomecar` | app | `{ws, agente}`: fecha o processo e retoma a mesma conversa (`nucleo\recomecar.go`). O ajudante vai de `vivo` a `abrindo` sem passar por `encerrado`: segue dono da task, sem aviso, e o comando novo vem no evento `abrir`. O orquestrador fica `encerrado`, e o app o abre pelo `POST /api/orquestrador`. Sem conversa para retomar, 409 e nada é fechado |
| `GET /api/agente/pausar?ws=&agente=` | app | `{agente, pode, codigo?, motivo?, memoria, processos}`: se dá para pausar, por que não, e quanto ele usa agora, em bytes. Não sabe do texto não enviado |
| `POST /api/agente/pausar` | app | `{ws, agente, texto}`; `texto` diz se há algo escrito e não enviado no terminal, e só `nao` pausa. Responde `{agente, estado: "encerrado", memoria}`, com o que ele usava. 409: impedido, e nada foi fechado |
| `POST /api/agente/continuar` | app | `{ws, agente}`: traz de volta o pausado; o comando vem no evento `abrir`, também o do orquestrador. Pedido de novo enquanto ele volta, responde 200 e não abre outro. O `POST /api/ajudante/reabrir` e o `POST /api/orquestrador` sem `automatico` fazem o mesmo com um pausado |
| `GET /api/memoria?ws=` | app | `{modo, motivo, pasta}` da memória (5.4), e `aviso` se a última cópia de segurança falhou. Sem `ws`, só o que vale para todos os projetos. `pasta` é a dos dados, vazia em `do_dono`. Enquanto ela abre, o modo é `parada` e o motivo diz que está abrindo |
| `GET /api/memoria/dados` | app | `{modo, motivo, projetos, tamanho, copias, aviso, pendente}`. `projetos` (`{nome, pasta, paginas, atividade}`) é `null` se a memória não está funcionando; `copias` (`{nome, quando, versao, tamanho}`) vem da mais nova para a mais velha. Em `do_dono`, tudo vazio |
| `POST /api/memoria/copiar`, `restaurar`, `apagar` | app | corpo `{}`, `{copia, confirma}` e `{projeto, confirma}` ou `{tudo: true, confirma: "apagar tudo"}`; `confirma` repete o nome. Respondem como o `GET` acima, já com o resultado. 409: `do_dono`, agente aberto com a memória ou memória ocupada; 400: o resto |
| `POST /api/memoria/tentar?ws=` | app | abre de novo a que parou, ou troca a que não responde, espera até 8 s e responde como o `GET`. Funcionando, `do_dono` ou `desligada`: não faz nada |
| `GET /api/cobranca?projeto=` | app | os arquivos de configuração que fariam uma IA cobrar por uso ou falar com outro endereço (`nucleo\cobranca_arquivo.go`): `{achados: [{ia, de, arquivo, campo, tipo, vale?}], nao_lidos: [{ia, de, arquivo, motivo}]}`. `ia` é `claude`, `codex` ou `antigravity`; `de` é `pessoa`, `projeto` ou `computador`; `tipo` é `chave`, `endereco`, `comando` ou `certificado` (este só do projeto); `vale` marca o que o compasso não consegue desfazer; nenhum valor sai. `projeto` é o caminho completo da pasta; sem ele, só o que não é de projeto. Só lê: não registra o projeto, não roda o `apiKeyHelper` e não muda a abertura de ninguém |
| `GET /api/extras?ws=&atualizar=` | app | a lista "Skills e MCPs" do Claude (`nucleo\extras.go`): `{itens, erros?, lido_em}`. Cada item: `{tipo, nome, origem, ligado, plugin?, descricao?, preso?, erro?, tokens?, fora_do_ajudante?, desligado_no_claude?, todo_ajudante?, todo_ajudante_preso?}`. `erros` vai por parte (`skills`, `plugins`, `mcps`), e as outras vêm. Sem `ws`, só o que é da pessoa. Guardada por 1 min; `atualizar=1` lê de novo. Leva de 0,5 a 20 s |
| `POST /api/extras` | app | `{ws?, tipo, nome}` e `ligado` ou, num MCP, `todo_ajudante`; responde como o `GET`. 409: a chave está presa, com o motivo; 400: não está na lista. Grava `claude_extras` no `config.json`, que o `POST /api/config` recusa |
| `GET /api/tabela?ws=` | app | a tabela "Quem faz cada tarefa" do dono (`nucleo\tabela.go`, `nucleo\tabela_http.go`): `{versao, padrao, linhas, avisos, historico, erro?}`. `avisos` vai por id de linha (`""` é o padrão) e diz o que está quebrado e o que vale no lugar; `historico` diz se há cópia para desfazer; `erro`, que o arquivo está estragado e vale a vazia. `no_teto`, numa linha ou no padrão, é a marca do teto (5.1.1). `ws`, opcional nas três que conferem, soma as CLIs e as skills do projeto |
| `GET /api/mensagens` | app | `{itens, max_texto}`: o que o compasso escreve sozinho às IAs, montado das funções e constantes que ele usa (`nucleo\mensagens_lista.go`), com as partes que mudam marcadas; `campo` diz qual ajuste do `config.json` guarda o texto do dono |
| `POST /api/tabela?ws=` | app | `{versao, padrao, linhas}`, com a `versao` lida; responde como o `GET`. 400: "linha 2 (Título): campo: motivo", e nada é gravado; 409: mudou desde a leitura, releia; 500: o disco |
| `GET /api/tabela/historico` | app | `[{id, quando, versao, linhas}]`, da mais nova à mais velha, até 20 |
| `POST /api/tabela/desfazer?ws=` | app | `{versao, id}`: volta à cópia do histórico, e a atual vai para ele; responde e recusa como o `POST /api/tabela` |
| `GET /api/decisor` | app | `{servicos: [{id, nome, tem_chave, erro?}]}` (`nucleo\decisor_chave.go`). `erro`: há chave gravada, e ela não abre. A chave nunca volta |
| `POST /api/decisor/chave`, `POST /api/decisor/chave/apagar` | app | `{servico, chave}` e `{servico}`; respondem como o `GET`. 400: serviço que não existe ou texto que não parece chave |
| `POST /api/decisor/chave/testar` | app | `{servico}` → `{ok, motivo?}`: pergunta ao serviço se a chave gravada vale, sem mandar texto de task; leva até 3 s; funciona com o decisor desligado |
| `GET /api/voz` | app | `{tem_chave, erro?}` (`nucleo\voz.go`). `erro`: há chave gravada, e ela não abre. A chave nunca volta |
| `POST /api/voz/chave`, `POST /api/voz/chave/apagar` | app | `{chave}` e sem corpo; respondem como o `GET`. 400: texto que não parece chave |
| `POST /api/voz/chave/testar` | app | sem corpo → `{ok, motivo?}`: pergunta ao Groq se a chave vale, sem áudio. Só com `voz_servico` groq |
| `POST /api/voz/transcrever` | app | `{audio, ms, vocabulario?}`, o áudio em webm/opus e base64 → sempre 200: `{texto}`, ou `{caso, motivo, espera_s?}`. Leva até 30 s; fechar o pedido cancela |
| `GET /api/workflows?ws=` | app | `{itens, apagados, editor, erro?}` (`nucleo\workflow_http.go`): do projeto, do dono e do compasso, com `{nome, origem, arquivo?, versao, texto, workflow, problemas: {erros, avisos}, encoberto?, comentarios?}`. `apagados`: até 20 `{nome, origem, id, quando}`, os que só estão no histórico. `editor` é sempre `true`: por ele a tela sabe que pode gravar pelos campos. `encoberto` é a origem que vale no lugar; `novo`, do projeto e ainda sem o ok do dono neste computador; `erro`, pasta que não se leu. Sem `ws`, só os do dono e os do compasso |
| `GET /api/workflows/um?ws=&nome=&origem=` | app | um item como os de cima; sem `origem`, o que vale |
| `POST /api/workflows?ws=` | app | `{origem: "dono" ou "projeto", nome?, versao, texto ou workflow}`; `workflow` são os campos, como em `itens`; `versao` é a lida, vazia ao criar; `nome` é o lido, e se o novo é outro o workflow troca de nome. Responde o item. 400: `{erro, problemas: [{linha?, pergunta?, passo?, campo?, texto}]}`; 409: mudou desde a leitura; 500: o disco |
| `POST /api/workflows/apagar?ws=` | app | `{origem, nome, versao}`; vai para o histórico |
| `GET /api/workflows/historico?ws=&origem=&nome=` | app | `[{id, quando, texto}]`, da mais nova à mais velha, até 20 |
| `POST /api/workflows/desfazer?ws=` | app | `{origem, nome, versao, id}`; `versao` vazia se ele foi apagado |
| `GET /api/workflows/propostas?ws=` | app | `{itens, erro?}`: o item, mais `versao_atual` (a do que ela muda; vazia = é novo) e `missao`, `pergunta` e `quem` (O1, A3), se nasceu neste projeto |
| `POST /api/workflows/proposta?ws=` | app | `{origem, nome, versao, versao_atual, ok, resposta?}`: aprova ou recusa a que o dono leu e responde a pergunta dela. 409: já decidida, trocada, ou o workflow mudou depois |
| `POST /api/pergunta/ok` | app | `{ws, missao: "M1", codigo: "P7", ok, resposta?}`: o sim ou o não da pausa e da proposta; acorda o orquestrador. 409: não espera mais resposta. Na árvore, essas perguntas têm `tipo` (`pausa`, `workflow` ou `time`, as duas propostas) |
| `GET /api/times?ws=` | app | `{itens, propostas, exemplo, projeto?, tokens_abertura, skills, mcps, desligadas, comeca, espera?, erro?}` (`nucleo\times_http.go`): todos os times do dono, de qualquer projeto, como `{chave, versao, time, erro?, aqui}` (`aqui`: aparece no projeto do `ws`); a proposta traz também `versao_atual`, `missao`, `pergunta` e `quem`. `skills` e `mcps` são o que o editor oferece; `desligadas`, por que a IA não abre membro. Sem `ws`, sem o que é do projeto |
| `POST /api/times?ws=` | app | `{chave, versao, time}`; `chave` e `versao` são as lidas, vazias ao criar; nome novo troca o arquivo. Responde `{gravado}`, a chave. 400: `{erro, campo, membro}` (`membro` 0: do time); 409: mudou desde a leitura |
| `POST /api/times/apagar`, `.../desfazer` | app | `{chave, versao}`; apagar guarda no histórico, e desfazer traz a cópia daquela versão |
| `POST /api/times/proposta?ws=` | app | `{chave, versao, versao_atual, ok, resposta?}`: como a dos workflows |
| `POST /api/renomear` | app, CLI | o mesmo do `c-rename` |
| `POST /api/missao/arquivar` | app, CLI | `{ws, missao: "M2" ou o nome, arquivar: true ou false}` → `{missao, estado}`; recusa com 409 e a frase do porquê. Publica o evento `missao`. A árvore continua trazendo todas as missões, e a arquivada tem `estado: "arquivada"` e o campo opcional `arquivada_em` |
| `POST /api/ia/claude/abrir` | app | `{projeto, modelo, effort, do_menu}`: como abrir um Claude avulso, com as escolhas do dono (`nucleo\ia_claude.go`). Responde `{modelo, effort, permissao, arquivo_manda, settings}`; `permissao` é o valor do `--permission-mode` e `settings`, o que somar ao `--settings`, com a `statusLine` dos limites se há Git Bash. 409: o Claude está desligado |
| `POST /api/ia/claude/modelos` | app | só o que muda na lista: `{ordem?, padrao?, modelo?, effort?, fora?}` (`nucleo\ia_modelos.go`). Responde `{modelos, novos, conferida, aviso?}`. 400: `{erro, campo}` |
| `POST /api/ia/claude/modelos/atualizar` | app | `{}`: pergunta ao Claude Code e põe no fim os modelos novos; `conferida` diz se a Anthropic respondeu. Leva de 1 a 45 s; 409: já há uma leitura andando |
| `POST /api/ia/claude/modelos/adicionar` | app | `{id}`: confere o ID com um pedido mínimo e o põe na lista |
| `POST /api/ia/codex/abrir`, `POST /api/ia/antigravity/abrir` | app | o corpo do Claude (`nucleo\ia.go`). Responde `{modelo, effort, args, padrao_mudou?, nao_guardei?, aviso?}`: `args` são os argumentos prontos, e o app só junta `--no-daemon` ou `--no-server`; `aviso`, uma escolha que não deu para aplicar. 400: `{erro, campo}`, também para esforço que o modelo não tem; 409: a IA está desligada, ou o arquivo manda o Codex entrar com chave |
| `POST /api/ia/codex/modelos`, `.../modelos/atualizar`, e as do Antigravity | app | as mesmas do Claude; não há `adicionar` |
| `POST /api/ia/codex/abertos` | app | `{projeto, pids}`: os Codex avulsos abertos, de que se lê o número vivo (5.2.3). Pode repetir; quem saiu o servidor percebe sozinho. 204 |
| `GET /api/ia/codex/plano` | app | `{plano}`: do `account/read` do `codex app-server`, sem o e-mail; `""` = não se sabe. Precisa de internet |
| `POST /interno/ola` | run.ps1, abrir.ps1, app | `{ws, agente, pid}`; de agente do Windows Terminal, a resposta traz a chave dele (6.1) |
| `POST /interno/caiu` | app | `{ws, agente, pid, codigo, digitou}`: o processo saiu com erro logo ao abrir. Devolve `{de_novo}`; `true` = o servidor manda abrir de novo |
| `POST /interno/sessao?ws=&agente=` | `nucleo hook` (SessionStart) e hook http (SessionEnd); `nucleo hook-codex` | SessionStart/SessionEnd. Responde 204; ao `compact` e ao `clear` do orquestrador, 200 com a lista das frentes, que o `nucleo hook` escreve no stdout (5.7) |
| `POST /interno/espera?ws=&agente=&ab=` | hook http; `nucleo hook-codex` | os hooks de diálogo e de turno (6.4); `ab` é a marca da abertura, e hook de outra é ignorado. Responde 204, menos ao barrar a volta do limite (5.2) e ao recusar a permissão de um ajudante (6.4) |
| `GET /interno/aguardar?ws=&agente=&ab=` | `nucleo aguardar` | espera longa (≤ 10 min) por aviso ou, no ajudante, pelo `c-continue` (5.3) |
| `POST /interno/uso?ws=&agente=&ab=` | `nucleo linha` do agente | os limites da linha de status (5.2.2): `{five_hour?, seven_day?}`, cada um com `used_percentage` e `resets_at`. 204; 400 se não der para entender |
| `POST /api/uso/vivo` | `nucleo linha` do Claude avulso, com a chave do servidor | o mesmo. O app recebe o comando pronto na `statusLine` do `settings` de `POST /api/ia/claude/abrir` |
| `POST /interno/encerrar` | app ao fechar | passo 7; encerra os de todos os projetos e ignora o corpo. Um projeto só é o `POST /api/projeto/fechar` |
| `POST /interno/recarregar` | `dev.ps1` (só canal dev) | seção 7 |

O comando de cada agente é montado num lugar só, `comando{exe,args,env,cwd}`. O adaptador WT o escreve como
`run.ps1`; o app o recebe pelo SSE e abre o pty com ele. O `comBloqueio` (`--disallowedTools`) entra aqui. O
`settings.json` do orquestrador leva `disableWorkflows` e `permissions.deny: ["Agent"]`: ele delega só pelo `c-delegate`, onde o
dono vê. O do ajudante leva só `disableWorkflows`, e ele pode abrir subagente (conferido no Claude Code 2.1.357). De
passagem, conserta o P16 (caminho entre aspas).

**Ajudante fora da pasta do projeto** (`nucleo\pasta_ajudante.go`): a `pasta` do `c-delegate` fica no `escolha.json`, gravado antes da fila, e
toda abertura a lê de novo (fila, queda ao abrir, recomeçar, reabrir). Sumida ou ilegível, ele não abre: na do projeto, faria nela o que
era para a cópia. Só o `cwd` muda; o que é do projeto (header do MCP, memória, `arquivo_manda`, prints, registro) segue sendo o do
projeto. Como o Claude Code lê o `.mcp.json` da pasta em que abre, e na cópia ele falta ou é outro, a entrada do compasso vai num
`--mcp-config`. Conferido no Claude Code 2.1.358: ele vence o `.mcp.json` da cópia, expande as variáveis e soma com o da memória; a cópia de
trabalho de um projeto já aceito não pergunta se confia na pasta, dentro ou fora dele; o `settings.local.json` do projeto não vale nela.

**MCPs do ajudante** (`nucleo\mcps.go`, configuração `ajudante_mcps_enxutos`, de fábrica ligada): a cada abertura, o compasso acha só
pelos arquivos os MCPs que o Claude abriria na pasta (`.mcp.json` do repositório e das pastas acima; `.claude.json`, os da pessoa e os
dela só neste projeto; plugins instalados e os sincronizados do claude.ai) e põe em `deniedMcpServers`, no `settings.json` do
ajudante, os que não são o compasso, a memória, os do repositório nem os pedidos (`mcps`, guardados no `escolha.json`). O negado nem
nasce; o de plugin se nega como `plugin:PLUGIN:SERVIDOR`, e as skills dele ficam. Não se usa `allowedMcpServers` (recusa nome de
plugin e para o ajudante num aviso) nem `--strict-mcp-config` (obrigaria a copiar a definição dos que ficam, que pode ter senha). Só
nomes e origem saem da leitura. Arquivo ilegível: nada é negado, e o log diz qual. Conferido no Claude Code 2.1.358
(`mcps_real_test.go`).

**Skills, agents, plugins e MCPs do Claude** (`nucleo\extras*.go`, configuração `claude_extras`, por `""` (todos os projetos) ou pela pasta do
projeto, com `"tipo:nome"`). **Listar:** só quando a rota é pedida. Skills e agents saem de um `claude -p` em stream-json
(`initialize` e `get_context_usage`, o mesmo canal dos modelos) com `--strict-mcp-config` e `disableAllHooks`: nenhuma mensagem, MCP ou
hook; os tamanhos pedem `count_tokens` à Anthropic e têm prazo de 10 s. Plugins: `claude plugin list --json`, sem ler o `mcpServers`
dele, que tem comando e ambiente. MCPs: os arquivos (`mcps.go`). Com o `.claude.json` estragado o Claude não é aberto, porque ele
gravaria uma cópia na pasta da pessoa. Mensagem de programa passa pelo filtro de segredo. **Aplicar:** no `settings.json` de cada
sessão, somando ao que já vai lá: `skillOverrides`, `permissions.deny` de `Agent(nome)`, `enabledPlugins` e `deniedMcpServers`.
Skill de plugin só sai com o plugin (`skillOverrides` não a alcança). Conferido no Claude Code 2.1.358 (`extras_real_test.go`).

**Trava do app** (issue #173): só quando a pasta do app em uso (`dirApp`) fica dentro do projeto, ou seja, no repositório do compasso. Todo
ajudante dele leva `CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR=1` (o `cd` não passa ao comando seguinte, no Bash e no PowerShell) e
`permissions.deny` de `Edit` em `app\node_modules` e `app\dist`, que barra também `rm` e `Remove-Item`. Não pega `npm --prefix <app>`, `cd <app> && npm ci`
numa linha só, apagar a pasta `app` inteira nem, no PowerShell, `Set-Location <app>; Remove-Item dist`. É proteção contra engano.

**O que o compasso escreve sozinho** (`nucleo\mensagens.go` e `mensagens_lista.go`): mensagem nova entra na lista, e
`TestEnvioNovoEntraNaLista` falha quando aparece um envio que ela não conhece (texto posto na resposta de uma ferramenta ele não vê).
O texto do dono (`texto_*`, até 2.000 letras) só é somado na hora de entregar, no fim e sob um título que diz que é dele; no
`c-my-task`, antes da task. Não vai para o banco, e sem ele a saída é a de sempre; o resumo da conversa o tira.

**Abrir sem pedir a situação** (`pedir_situacao` desligado): o orquestrador abre sem primeiro pedido, e quem arma a espera dos
avisos é o hook `SessionStart` (`comando.go`). Conferido no Claude Code 2.1.358 (`pedir_situacao_real_test.go`). Sem nenhuma
fala, o Claude Code não grava a conversa: o arquivo `sem-fala`, na pasta do orquestrador, guarda a sessão, para a reabertura
começar outra em vez de dizer que a conversa sumiu.

**O `config.json` com erro** (`nucleo\config.go`): ilegível, vale inteira a última configuração lida sem erro; com um campo errado, só
ele vale o da última. Ela fica em memória: sem nenhuma desde que o servidor subiu, `bypass_orquestrador`, `limite_continuar`
e `pergunta_prazo_ligado` ficam desligados, a permissão das três IAs em `perguntar`, nenhum projeto liberado, e o resto no padrão. O
`GET /api/config` traz `estragado`, com o arquivo e o motivo; a cada mudança dele sai o evento `config`, o app lê de novo e a
página à vista põe um aviso no sino. Gravar pela tela com o arquivo ilegível copia-o antes para `config.json.estragado-<data>` e
escreve o que estava valendo; sem conseguir a cópia, não grava.

**As escolhas do dono para o Claude** (`claude_*` e `ias_ordem` no `config.json`, `nucleo\ia_claude.go`): saída detalhada, idioma,
compactação e assinatura dos commits vão no mesmo `settings.json` dos dois papéis e no `--settings` do avulso, porque um segundo
`--settings` apagaria o primeiro. No padrão não vai chave nenhuma, e vale o que está no Claude da pessoa. A permissão
(`claude_permissao`) é só do avulso; sem escolha, sai do `bypass_orquestrador`, e a primeira mudança dele grava a do avulso como
estava. Com `claude_ligado` falso, são recusados o orquestrador, o `c-delegate`, o reabrir, o recomeçar (antes de fechar) e o
avulso.

**A lista de modelos** (`claude_modelos`): só muda pelas rotas dela, que recebem a mudança e não a lista. Para atualizar,
`nucleo\ia_claude_ler.go` abre `claude -p` em stream-json e manda o pedido `initialize`, que não gasta mensagem. Conferido na 2.1.357:
a cada abertura o Claude busca os modelos extras em `/api/claude_cli/bootstrap` e os guarda no `.claude.json`, mas a primeira resposta traz os
da vez anterior. Por isso o servidor espera a linha `[Bootstrap]` do `--debug-file` (um temporário, apagado em seguida) e
repete o pedido. Nada disso é documentado: sem a linha, a lista vale com `conferida: false`. Os apelidos (`opus`, `sonnet`) apontam
para a versão que o programa instalado conhece, e só mudam ao atualizar o Claude Code.

**O Codex e o Antigravity** (`codex_*` e `antigravity_*`, `nucleo\ia_codex.go` e `nucleo\ia_antigravity.go`): o avulso; o ajudante em
Codex está em 5.8. O que é comum às três está em `nucleo\ia.go` e `nucleo\ia_modelos.go`. No padrão só vai, no Codex, `service_tier="default"`: sem
ele, a tela do Codex manda os pedidos no modo rápido (`priority`), que gasta mais. No Codex cada escolha é um `-c`, e cada um
soma um aviso no rodapé dele; no Antigravity elas vão num `--settings` só, e uma chave que ele não conhece impede de abrir. Conferido
no Codex 0.180.0 e no agy 1.6.3, com servidores de mentira:
- **Idioma do Codex:** `developer_instructions` toma o lugar da instrução da pessoa. O servidor lê a dela com `config/read` e manda as duas
  juntas; sem conseguir ler, abre sem o idioma e avisa.
- **Esforço:** o que o modelo não tem é recusado aqui, porque o Codex o rebaixa calado e o agy não abre.
- **Modelos:** `model/list` do `codex app-server` e `agy models`, sem mensagem. Sem internet, o Codex responde com a lista que vem nele: quem diz
  se ela veio da OpenAI é a hora do `models_cache.json`. O modelo com substituto entra já fora do menu, porque abre com uma pergunta.
- **Assinatura:** `model_provider`, `openai_base_url` e `chatgpt_base_url` da pessoa são desfeitos com `-c`, e `modelProvider` do agy, com `""`; só
  quando estão no arquivo, ou quando ele não deu para ler. `forced_login_method` **nunca** é mandado: apaga o login de quem entrou com
  chave. Se está no arquivo com `api`, abrir apagaria o login do ChatGPT, então o servidor recusa.
- **Conta do agy:** mora no cofre do Windows, e trocar a pasta do usuário não o isola. Teste com o programa de verdade precisa barrar a internet.

**O teto de cada IA:** `uso_teto_*` são os do Claude e não mudaram de nome, para a versão anterior continuar certa. `codex_teto_*` e
`antigravity_teto_*`, sem escolha, seguem os dele, que já foram os das três; a primeira mudança no do Claude grava neles o que valia
(`herdados`, em `nucleo\config.go`, a mesma regra do `claude_permissao`). Cada item de `ias` em `GET /api/uso` traz `teto5h` e `tetoSemana`.

**Só a assinatura:** o `settings.json` dos dois papéis leva também o `soAssinatura` de `nucleo\cobranca.go`, que desliga a chave,
o endereço, o provedor e o comando de acesso vindos dos arquivos da pessoa e do projeto, em toda abertura (nova, reaberta,
recomeçada, da fila, no app e no Windows Terminal). O Claude avulso recebe o mesmo texto (`SO_ASSINATURA`, em
`app\src\main\avulsos.ts`), e a leitura de limites também, sempre. Os dois lados somam os certificados da pessoa: `NODE_EXTRA_CA_CERTS` e
`NODE_TLS_REJECT_UNAUTHORIZED` vão com o valor do `settings.json` dela, senão o do Windows, senão vazio, lido a cada abertura; assim
o certificado da empresa continua valendo e o do projeto não. A política instalada pela empresa vence o `--settings`.
`arquivo_manda`, no `config.json` do dono, tira isso de um projeto: `{"arquivo_manda": {"<caminho completo>": true}}` no
`POST /api/config` muda só os projetos enviados, e o `GET` devolve os ligados, com o caminho em minúsculas (sem nenhum, o campo
não vem). A chave é a pasta, não o id do projeto, porque o id mora dentro dele. O `c-delegate` diz, numa linha, em que arquivo do
projeto algo foi ignorado. Conferido no Claude Code 2.1.357: `/clear`, conversa retomada, subagente e arquivo mudado com a
sessão aberta continuam na assinatura. Os processos que o agente abre herdam essas variáveis vazias, e `ANTHROPIC_PROFILE` com um
nome que não existe. O `CLAUDE_CODE_OAUTH_TOKEN` não está entre elas: é a assinatura da própria pessoa, e o Claude não o aceita do
`settings.json` nem do `settings.local.json` do projeto (conferido na mesma versão, com `-p` e no terminal).

**Na tela:** o app lê o `GET /api/cobranca` ao abrir o projeto, a cada terminal novo e ao abrir as Configurações
(`app\src\main\cobranca.ts`). O que já foi avisado fica no `localStorage`, por projeto: só nomes de arquivo e de campo
(`app\src\renderer\avisos-cobranca.ts`). Arquivo ilegível não conta como limpo. O projeto liberado que passa a mandar outra coisa
avisa de novo. A rota de liberar é só do app (6.1): a chave de um agente é recusada.

### 6.4 Diálogos abertos (`nucleo\espera.go`, `nucleo\conferir.go` e `nucleo\guardados.go`)

O servidor guarda **todos** os diálogos abertos de cada agente (pergunta, plano, permissão), cada um com quem o abriu: o
principal ou um subagente. Um sinal só fecha o que ele prova que fechou. Medido no Claude Code 2.1.356:

| sinal | abre | fecha |
|---|---|---|
| `PreToolUse` (só pergunta e plano) | o diálogo, com o id da ferramenta | — |
| `PermissionRequest` | o diálogo, e a vez dele: o terminal mostra um por vez, nesta ordem. Não traz o id | — |
| `Elicitation` / `ElicitationResult` | o de um servidor MCP | o mais antigo desses, de quem mandou |
| `PostToolUse`, `PostToolUseFailure` | — | só o da ferramenta que acabou (pelo id, ou por quem, ferramenta e entrada iguais) |
| `PostToolBatch` | — | os de quem mandou. É o único sinal da recusa com texto |
| `Interrupt` (Esc, ou "não" sem texto), `StopFailure` | — | os do principal; o de um subagente continua na tela |
| `Stop` | — | os do principal, e os de subagente fora do `background_tasks` |
| `SubagentStop` | — | os daquele subagente |
| `UserPromptSubmit` | — | nada: chega quando a mensagem **entra na fila**. Só o `<task-notification>` fecha os do subagente que ele diz que acabou (o morto pelo dono não dá `SubagentStop`) |
| `SessionStart`, `SessionEnd` | — | os do principal |
| transcrição: `call-started` | — | a permissão aprovada, antes de o comando acabar (nenhum hook avisa). Não existe para ferramenta que só lê nem para subagente: aí a faixa fica até ela acabar |
| transcrição: resultado da ferramenta | — | o daquela ferramenta; com o lote inteiro respondido, todos os de quem pediu |

**Permissão de ajudante** (`nucleo\permissao.go`): com `ajudante_permissao` em `recusar`, o `PermissionRequest` de Bash ou
PowerShell de um ajudante é respondido com a recusa e não abre diálogo aqui. A quarta do mesmo turno segue a tabela.

A transcrição só é olhada, a cada 1 s, enquanto há diálogo aberto ou logo depois de o servidor subir.

**Servidor reiniciado:** os diálogos que os hooks contaram ficam em `dialogos.json`, na pasta do agente, com a marca da
abertura; sem nenhum aberto, o arquivo não existe. O servidor novo começa por eles, então "precisa de você" não some, e a
transcrição fecha os que foram respondidos enquanto ele esteve fora. Só o que **abriu** com ele fora depende da transcrição
sozinha: a permissão fica `incerto`.

Na árvore, `esperando`, `pergunta` e `esperando_desde` são do diálogo que está na tela. O campo opcional `trava` diz por que
**não escrever** no terminal mesmo sem pergunta; ausente, e com `esperando` falso, pode:

| `trava` | aparece | some |
|---|---|---|
| `abrindo` | nenhum hook desta abertura chegou. Com aviso de confiança, de bypass ou de MCP novo na tela, o Claude Code não manda nenhum | no `SessionStart`, ou em qualquer outro hook desta abertura |
| `incerto` | o servidor subiu com o agente já vivo | 5 s depois, em dia com a transcrição. Se ela mostra uma ferramenta pedida, sem resultado e sem `call-started` (rodando ou esperando permissão, não há como distinguir), quando essa ferramenta acabar ou o turno terminar. Pergunta e plano não ficam incertos: viram `esperando` |

`incerto` também fica enquanto a transcrição não puder ser lida (vai uma linha para o log) e para agente de outra CLI, que
não tem hooks.

`parado_desde`, também opcional, só vem no orquestrador vivo e sem turno em curso: é o que a tela mostra como "parado".

**A caixa do terminal** (`app\src\main\rascunho.ts`): o servidor não vê o que o dono digita lá, e o app calcula se pode ter
sobrado texto ou menu aberto. Na dúvida, a conversa recusa. Medido no Claude Code 2.1.357:

- **Aviso de abertura** (pasta, bypass, MCP): a seta e o Enter que o respondem não contam. Só vale com o aviso visto na saída
  do terminal e a trava em `abrindo`, e um Enter por aviso: o que se tecla logo depois já cai na caixa, até 0,3 s antes do
  `SessionStart`.
- **Menus** (`/permissions`, `/resume`, `/mcp`, `/model`, `/status`, `/help`): um Esc fecha, a transcrição registra, e a caixa
  solta. No `/config` o primeiro Esc só sai da lista; até o segundo ele continua aberto, e a recusa está certa.

---

### 6.5 O navegador do dono (`app\src\main\navegador*.ts`)

Só o app: o servidor guarda as duas opções (`navegador_ligado` e `navegador_abas`) e não sabe das páginas. Uma
`WebContentsView` por aba, filha da janela e por cima da página do projeto, sem preload, com sandbox, no perfil
`persist:nav-<id do projeto>`. A tela não desenha em cima dela: diz o retângulo (`navegador`, pedido `lugar`) ou nenhum,
quando algo do compasso está na frente. Os bloqueios são do perfil (`onBeforeRequest`): as portas do compasso (7777 a 7780,
a do app e duas acima dela) em qualquer endereço, e site de fora contra este computador e a rede interna, pelo
`initiatorOrigin` e pela resolução do nome.

### 6.6 O navegador dos agentes (`nucleo\navegador.go`, `app\src\main\navegador-pedidos.ts` e `navegador-agente*.ts`)

Cinco ferramentas (`c-browser-open`, `read`, `act`, `shot`, `close`), para orquestrador e ajudante do Claude Code aberto no app. A
página mora no app; o servidor sabe quem chama e faz a ponte.

1. O app abre um `/api/eventos` por projeto e diz qual: `?navegador=<ws>` (vazio na Home). É assim que o servidor sabe, sem esperar,
   se o app está fechado, se é de uma versão antiga (sem o parâmetro) ou se o projeto não está aberto nele. Dois apps no mesmo
   projeto: atende o mais antigo.
2. O pedido vai só a essa ligação: `{"tipo":"navegador","ws":…,"agente":9,"pedido":{"n":7,"acao":"agir","codigo":"A4","missao":3,"args":{…}}}`. As
   ações são `abrir`, `ler`, `agir`, `foto`, `fechar` e `cancelar` (o `n` já mandado).
3. A resposta volta por `POST /api/navegador/resposta`, com a chave do app: `{"n":7,"texto":…,"pagina":…,"imagem":…,"erro":…}`, até 8 MB. `texto`
   e `erro` são palavras do compasso; tudo o que veio da página vai em `pagina`, que o servidor entrega entre marcas sorteadas,
   dizendo que são dados. Número que ninguém espera mais: 409.
4. Prazo de 30 s no servidor e de 27 s no app, que assim conta até onde foi. Também acabam a espera: o Esc do dono
   (`notifications/cancelled`, ou a conexão que cai no protocolo novo), o agente que acaba e o app que sai.

A aba pode ter mais de uma página (popup de login): vale a que está à frente, e o passo `voltar` a fecha.

Nenhuma ferramenta diz de que aba fala, nem roda JavaScript do agente. Não há porta de depuração: o app usa o `debugger` do Electron só
naquela página. O limite honesto é o da D7: um agente em bypass tem terminal, e o que se controla aqui evita engano, não ataque.

**O dono assume uma aba** ("Assumir" no painel): é só no app. O pedido em andamento e os seguintes daquele agente voltam em `erro`,
dizendo para esperar, até "Devolver"; o servidor só repassa o texto.

**Desligado** (`navegador_agentes` ou `navegador_ligado`), as ferramentas saem da lista de quem abrir, a linha sai das instruções e do protocolo,
e quem já as tinha recebe a recusa. O mesmo para agente no Windows Terminal ou em Codex.

**Aonde o agente vai:** `navegador_sites` (`todos`, `lista` ou `nenhum`), `navegador_sites_lista` (nomes já em minúsculas e `xn--`) e
`navegador_rede`. O servidor guarda e valida; quem aplica é o app, em `recusaDe` (`navegador-sites.ts`), a cada página e quadro, e quando
a configuração muda. Sem os campos (servidor antigo) ou com `estragado`, só este computador. São três perguntas em lugares separados:

| Pergunta | Onde | Depende da escolha? |
|---|---|---|
| este endereço está liberado? | `recusaDe`, por página e quadro | sim |
| um site de fora está chamando aqui dentro? | `chamaParaDentro` (`navegador-regras.ts`), por pedido, com o redirecionamento anterior | nunca |
| o IP desta conexão é de dentro? | `navegador-guarda.ts`, na hora de ligar | nunca |

**O login pelo cofre** é o passo `cofre` do `c-browser-act`: `{"faz":"cofre","ref":"e12","texto":"<credencial>","campo":"senha"}`, com
`usuario`, `senha` ou `codigo`; e o modo `cofre` do `c-browser-read` diz quais servem à página. O servidor só valida e repassa o nome: o
valor sai do cofre no app e vai direto ao campo. É um passo próprio, e não um jeito do `digitar`, para o app de uma versão anterior
recusá-lo em vez de digitar vazio. A regra está em `cofre-uso.ts`, e a digitação em `navegador-login.ts`:

- O endereço que vale é o do **documento em que o campo está** (o quadro também), lido dentro dele: `self.origin` igual ao de `location`. Quadro
  isolado ou escrito na própria página não serve. O certificado não pede outra conferência: o cofre só aceita `https`, ou `http` neste
  computador, e página de fora com certificado inválido não abre.
- Conferir e escrever é uma chamada só ao documento, sem espera no meio. Se ele trocou, a chamada falha, e nada saiu.
- Sem o ok do dono, o agente recebe a recusa na hora e tenta depois; ninguém o acorda com a resposta.
- O limite é o de sempre (D7): programa que tente de propósito, no mesmo usuário do Windows, abre o cofre; e o site em que a senha entra
  pode fazer com ela o que quiser, inclusive mostrá-la de um jeito que o compasso não reconheça.

## 7. Hot-reload do dev e stable × dev

**Separação** (decisão 8):

| | stable | dev |
|---|---|---|
| exe | `~\.compasso\nucleo\nucleo.exe` | `C:\compasso-dev\nucleo\bin\nucleo.exe` |
| canal | `-ldflags "-X main.canal=stable"` (só o script de instalação do stable passa) | padrão do `go build` |
| porta | 7777 | 7778 |
| nome no `.mcp.json` | `compasso` | `compasso-dev` (as ferramentas viram `mcp__compasso-dev__c-*`; o prompt usa `{{MCP}}`) |
| dados | `<proj>\.compasso\`, `~\.compasso\` | `<proj>\.compasso\dev\`, `~\.compasso\dev\` |
| mexe em `~\.claude\skills\…` | só apaga a `triagem` antiga | **nunca** (resolve P8: um `go build` à mão não sabe ser stable) |

**Arquivos em uso** (`nucleo\segurar.go`, issue #173): no código-fonte, o `nucleo app` abre o `nucleo.exe`, a memória, o
`app\dist` e as bibliotecas que o app lê (`electron`, `node-pty`, `node-pty-nativo` e `@xterm`) deixando os outros só lerem,
antes de abrir a janela, 16 por vez. Apagar, renomear ou regravar falha; os handles não são herdados, e o Windows os fecha
quando o `nucleo app` sai. `package.json` e `recursos` são do git e ficam soltos, para um `git pull` não parar no meio. O que
não der para segurar vai para o log, e o app abre. `nucleo app -recarga` não segura nada: é o modo da recarga abaixo e da tela.

**Recarga ao salvar** (`C:\compasso-dev\nucleo\dev.ps1`, novo, sem dependência; com o app aberto, pede `-recarga`):
1. Um `FileSystemWatcher` em `nucleo\*.go`, `*.md` e `*.sql` dispara por evento e junta as mudanças de 300 ms.
2. Roda `go vet ./... ; go build -o bin\nucleo.novo.exe`. Se der erro, mostra e não troca nada.
3. Renomeia o exe em uso para `bin\nucleo.velho-<ts>.exe` e o `nucleo.novo.exe` para `bin\nucleo.exe`. No Windows dá para renomear um exe em execução; o servidor seguinte apaga os `velho-*`.
4. `POST http://127.0.0.1:7778/interno/recarregar`. Se ninguém escuta, sobe o servidor.
5. O servidor velho abre `bin\nucleo.exe serve -substituir <pid velho>` **como filho**, que herda o job no modo app. Depois roda `Shutdown` com 2 s para os pedidos em andamento, solta a porta e sai (`motivo_fim=recarga`).
6. O novo tenta escutar a porta de novo por no máximo 2 s, em passos de 50 ms. É uma espera curta e com limite pela porta, não um vigia de estado. Depois **reconcilia** (passo 6 do ciclo): readota cada agente vivo pelo PID e pela hora de criação. Estimativa de tempo fora: menos de 1 s (medir em S5/S9).

**O que fica de pé:**
- Não há estado em memória que importe: o banco, os arquivos e os handles readotados bastam.
- O MCP stateless não tem `Mcp-Session-Id`, então a recarga não invalida sessão nenhuma.
- Os `aguardar` e os `run.ps1` cujo pedido cai repetem sozinhos.
- O que vale ao vivo: mudança no **corpo** das ferramentas e na API interna.
- O que pede atualizar a lista: ferramenta nova, ou entrada/descrição mudada. Duas saídas:
  - (a) o servidor novo compara o hash da lista de ferramentas com o do velho, que vem na tabela `servidor`. Se mudou, manda `notifications/tools/list_changed` dentro da resposta das próximas chamadas. O go-sdk só entrega notificação no modo stateless "no contexto de um pedido" (`streamable.go:152-155`) **(a confirmar S5)**;
  - (b) o garantido: `/mcp` → compasso-dev → Reconnect.

**O que o cliente MCP do Claude Code aguenta** (documentação, seção 11):
- Servidor remoto que cai no meio da sessão: o Claude Code tenta reconectar **até 5 vezes**, com espera exponencial a partir de **1 s**, dobrando (1, 2, 4, 8 e 16 s: cerca de 31 s no total). A recarga de menos de 1 s cabe na 1ª tentativa.
- Falha na 1ª conexão (5xx, recusada, timeout): **3 tentativas** e depois o servidor fica `failed`.
- Numa sessão interativa, `list_changed` faz o Claude Code buscar a lista de novo sem reconectar.
- `/mcp` reconecta à mão um servidor `failed`; `/mcp reconnect all` reconecta todos (v2.1.284+).
- `MCP_TIMEOUT`: 30 s para subir e 60 s por pedido HTTP.
- A documentação não diz como um 404 com `Mcp-Session-Id` velho é tratado. Não importa aqui, porque o servidor stateless não usa sessão.
- **A confirmar (S5):** o que o Claude Code conta como "queda" num servidor HTTP stateless. A chamada que cai junto com a recarga deve voltar como erro para o modelo, que tenta de novo.

---

## 8. Migração e o que sai do código

### 8.1 `<projeto>\.nucleo\` para a v2
Roda na 1ª abertura do workspace pela v2, ou com `nucleo migrar -projeto <pasta>`. Pode rodar de novo sem estrago: não
faz nada se o banco já tem a marca `importado`. **Recusa** se algum `pid` de `.nucleo\tasks\*\pid` ou o
`janela-wt.pid` está vivo ("feche os workers do núcleo antigo antes").

| hoje | vira |
|---|---|
| (nada) | missão `M1` "Antes das missões" e orquestrador `O1` `encerrado`/`importado`, sem sessão |
| `.nucleo\tasks\<id>\status.json` | linha `task` com `codigo=<id>` e `num` do prefixo. Estado: `preparada`, `done`, `blocked` e `failed` iguais; `aberta` vira `sem_entrega` se não há `result.md`, senão o estado do result; `fila` e `cancelada` (da 003) viram `preparada` |
| `task.md` | `missoes\M1\tasks\<id>\task.md` |
| `result.md`, `result-<ts>.md` | `entrega-<n>.md` em ordem de data, com as linhas `entrega` (ajudante `A<n>` `encerrado`/`importado`; o modelo vem do status) |
| `run.ps1` | `missoes\M1\tasks\<id>\A<n>\run.ps1` |
| `pid`, `orquestrador.pid`, `janela-wt.pid`, `paineis.json`, `orquestrador.ps1`, `orquestrador.md` | nada: são refeitos |
| `log.jsonl`, `log.1.jsonl` | `eventos-legado.jsonl` (igual, só concatenado) |
| `clis.json` | `.compasso\clis.json` |
| a pasta `.nucleo\` inteira | **movida** para `.compasso\legado\nucleo\` depois de importar; nada é apagado |

Notas:
- Em `C:\compasso-dev`, `.nucleo\clis.json`, `orquestrador.md` e `orquestrador.ps1` estão no git. O `git rm --cached` e o commit ficam com o dono.
- O `.mcp.json` e o `.claude\settings.local.json` são regravados pelo `instalar`: entra o header `X-Compasso-Agente` e fica o `X-Nucleo-Projeto`.
- `<projeto>\.compasso\tasks\` (harness antigo) **não é importado**: o formato é outro (`decisao.json`, `sinais.json`, `tentativas.jsonl`). Fica onde está (D5).

### 8.2 O que sai do código atual

| sai | onde | por quê |
|---|---|---|
| `vigiar` (polling de 2 s / 200 ms) | painel.go:257-322 | Vira o evento de fim + o arrumador por janela, alimentado pelos eventos de olá e fim. Vão junto P10, P11 e P12. |
| `vigiarOrquestradores`, `arqsOrq`, `visto` | vida.go:9-60 | Vira a conta de agentes vivos com timer (seção 5). |
| `pidVivo`, `lerPID`, `esperarPID` | painel.go:394-410, 444-452 | Vira o handle segurado e o olá. O `inicioProc` (vida.go:63) vai para `processo.go` e é usado na reconciliação. |
| `Status`, `status.json`, `lerStatus`, `gravarStatus`, `novoID` por ReadDir | nucleo.go:38-122, 160-170 | Vai para o banco. O `gravarJSON` fica só para `.mcp.json`, `settings` e `clis.json`. |
| `n.mu`, `servidores`, `vigias`, `pendente` global | nucleo.go:66-68, painel.go | Vai para o MCP stateless, as transações curtas e o arrumador como dono único do layout de cada janela. |
| `janela-wt.pid`, `orquestrador.pid` | abrir.go:150-168 | O orquestrador é uma linha `agente` com handle. |
| `paineis.json` em `.nucleo\` | painel.go:325-338 | Fica só como estado do adaptador WT em `.compasso\wt\paineis-M<n>.json`, podado por evento e não por `pidVivo`. Sai de vez quando o WT sair. |
| migração `nucleo`→`compasso` e atalhos antigos | abrir.go:277-304, main.go:151, abrir.go:246 | Já cumpriram o papel (raio-x §4). |
| `fila()`, `abrir()` de fila, estados `fila`/`cancelada` | nucleo.go:287-369 | Já estão saindo pela task 006. |
| pergunta do `orquestrador=` e o SendMessage do protocolo | nucleo.go:220, 197-206 | Vai para a identidade por header e os avisos do servidor (D1). |

Fica:
- `slug`, `molde`, `comBloqueio` (com o P16 corrigido) e `instalar` (sem abortar por causa do WT: P7);
- todo o layout do WT (`escolher`, `argsWT`, `medir`, `ajustarWT`, `devolverQuandoTomar`) como adaptador, chamado só pelo arrumador;
- `gravarLog`, com o caminho por mês e o `muLog` em volta de uma única Write.

---

## 9. Como o desenho resolve P1, P2, P3, P5 e P6

| # | problema | como fica resolvido |
|---|---|---|
| **P1** | `c-close` pode matar processo alheio (PID reaproveitado) | O servidor segura o handle do processo desde o olá, depois de conferir a hora de criação. Enquanto o handle está aberto, o Windows não reaproveita o PID, então o `TerminateProcess`/`taskkill /T /PID` do `c-close` sempre acerta. Depois do fim, o agente fica `encerrado` e o `c-close` não mata nada. Na reconciliação, PID com outra `inicio_proc` é outro processo e não é adotado. |
| **P2** | worker morto sem entrega deixa o orquestrador esperando | O fim do processo é um evento (`WaitForSingleObject` no handle). Se a task ainda está `delegada` a esse ajudante, sem entrega, ela vai para `sem_entrega` e uma `mensagem` vai para o orquestrador da missão. Ele acorda pelo `aguardar` com `asyncRewake`, ou vê o aviso na próxima `c-*`. Abertura que nunca chega vira `falhou` pelo prazo de 60 s, com aviso. |
| **P3** | o serve desliga com workers trabalhando, e o projeto A derruba o B | O servidor conta todos os agentes `abrindo`/`vivo` (orquestradores e ajudantes) de todos os workspaces, mais a conexão do app, e só sai 30 s depois de a conta zerar. Fechar o orquestrador não derruba ninguém. No modo app, quem decide é o job: o servidor vive enquanto o app vive. |
| **P5** | `n.mu` único preso em trabalho lento | O `n.mu` sai. O estado fica no SQLite, em transações de milissegundos sem nenhuma chamada externa dentro. Abrir o wt, `devolverQuandoTomar`, medir, ajustar, matar e copiar transcrição rodam fora, em goroutines. Cada janela do WT tem um arrumador que é o único dono do seu `paineis-M<n>.json`, e por isso não precisa de lock. `c-delegate` e `c-close` devolvem na hora. |
| **P6** | timeout do `esperarPID` deixa worker órfão | Não existe mais espera de PID. O agente nasce `abrindo`, e o olá chega quando chegar. Olá atrasado é adotado; se a task já tem outro ajudante vivo, ou se houve `c-close`, o servidor o mata na hora. O prazo só marca `falhou` e avisa. Todo processo que chega a dar olá fica com handle, conta no limite de 8 e pode ser fechado. |

Vêm de brinde:
- P4: nomes de sessão únicos, feitos de códigos, e avisos sem endereçar por nome.
- P8: o canal dev não grava nada global.
- P9: os eventos do servidor vão para o global.
- P10: a reconciliação ao subir.
- P13: entregas numeradas, só de ajudante vivo.
- P14 e P15: o banco.
- P20: o limite vem do servidor.

---

## 10. Riscos e o que fica em aberto

### 10.1 Testes reais da fatia F0 (cada um vira sim/não com evidência em `docs\spikes-v2.md`)

| id | o que confirmar | se falhar |
|---|---|---|
| S1 | Um hook `Stop` com `asyncRewake: true` e espera longa acorda uma sessão **ociosa** no Windows e mostra o stderr? Qual o maior `timeout` aceito (a documentação diz que vale o `timeout` do hook; o padrão de command é 600 s)? Um `Stop` novo enquanto o anterior espera: os dois rodam? | Os avisos de entrega voltam a ser o SendMessage do ajudante ao `sessao_nome` do orquestrador **atual**, que o `c-deliver` informa. O aviso de morte fica só na resposta da próxima `c-*` e na S8. |
| S2 | Os hooks de `claude --settings <arquivo>` **somam** com os hooks do usuário (graft, ai-memory)? A documentação garante a soma só entre usuário, projeto e local. | Os hooks vão para `<proj>\.claude\settings.local.json`, com URL e headers por variável de ambiente (`$COMPASSO_AGENTE`, `allowedEnvVars`), e não fazem nada sem a variável. |
| S3 | O hook `http` com `allowedEnvVars` funciona no Windows? O corpo traz o que a seção 4 diz? O **SessionEnd** dispara ao fechar a aba do wt e no `taskkill`? | Se não dispara (o esperado), a cópia no fim do processo já cobre. Se o hook http falhar, ele vira `command` com `nucleo hook`. |
| S4 | `${COMPASSO_AGENTE:-}` no header do `.mcp.json` do projeto é expandido, e vazio quando falta? | `--mcp-config` por agente com o header escrito por extenso (conferir qual vence quando o nome coincide). |
| S5 | Servidor stateless que reinicia entre duas chamadas: a chamada seguinte funciona? Uma única falha marca o servidor como `failed`? Um `list_changed` mandado dentro de uma resposta atualiza a lista? | O hot-reload continua, mas pede `/mcp` Reconnect depois de cada recarga. |
| S6 | O job: o Electron aberto pelo `nucleo app` (a partir do Explorer e do WT) herda o job? `KILL_ON_JOB_CLOSE` mata ConPTY, claude.exe e os netos dele? E o `AssignProcessToJobObject` aninhado? | `nucleo app` abre o servidor e faz `AssignProcessToJobObject` em cada pid que o app informar no olá. |
| S7 | `--session-id` com `-n`: o `--resume <id>` mantém o mesmo `session_id` ou gera outro? Qual o tamanho típico da pasta `<session_id>\`? | Só muda o que a linha `sessao` guarda (o esquema já aceita N sessões). |
| S8 | O inbox da sessão (`CLAUDE_CODE_MESSAGING_SOCKET` + `CLAUDE_CODE_MESSAGING_TOKEN`, named pipe no Windows): o formato da mensagem depois do `auth` não está na documentação. Só fazer se S1 falhar. | Fica sem esse caminho. |
| S9 | `modernc.org/sqlite`: o tamanho do exe e o tempo do build incremental, que pesa no hot-reload. | `github.com/ncruces/go-sqlite3`, que também dispensa cgo. |

### 10.2 Riscos que ficam
- **Confiança em localhost.** Qualquer processo do usuário pode chamar `/interno/*`, como já pode chamar o `/mcp` hoje. Um ajudante com `--dangerously-skip-permissions` pode forjar um olá ou uma entrega de outro agente. Um token por agente só ajudaria em parte, porque o token estaria no `run.ps1` em disco. Fica a decisão D7.
- **asyncRewake e channels são recursos novos do Claude Code.** O channel (push de servidor MCP para a sessão) foi descartado: exige servidor **stdio**, `--channels` e o modo de pré-visualização de pesquisa. Não serve para o servidor HTTP compartilhado.
- **Disco.** Este projeto já tem 128 MB em `~\.claude\projects\C--compasso-dev`, e as cópias dobram isso. A decisão D6 define se a pasta `<session_id>\` entra.
- **Duas fontes de layout na fase WT.** O `paineis-M<n>.json` pode divergir do wt real se o dono mexer à mão, como já acontece hoje.
- **O CLAUDE.md global** ainda manda usar a skill `orquestrador` (harness antigo) para o compasso. O `prompt.md` já diz para ignorar, mas o conflito continua até o dono trocar o texto global.
- **Corrida no olá.** Entre o POST e o `OpenProcess`, o processo poderia morrer e o PID ser reaproveitado. Isso é tratado: a hora de criação tem de ser posterior a `agente.criado_em`, senão o olá é recusado.

### 10.3 Decisões do dono

| # | decisão | recomendação | decisão do dono (21/12/2026) |
|---|---|---|---|
| D1 | Quem avisa o orquestrador: o servidor (asyncRewake + resposta das `c-*`) ou o ajudante (SendMessage, como hoje)? | Servidor, se a S1 passar. O ajudante para de mandar SendMessage. | Servidor avisa (asyncRewake + resposta das `c-*`), se a S1 passar. |
| D2 | A skill `/orquestrador-nucleo` (uma sessão comum vira orquestrador) fica? Sem a variável de ambiente, ela não tem identidade. | Tirar. O orquestrador só abre pelo `nucleo orquestrador` ou pelo app. | Tirar a skill `/orquestrador-nucleo`. |
| D3 | O orquestrador novo de uma missão começa do zero com briefing ou com `--resume` da sessão do anterior? | Zero + briefing como padrão; `-retomar` como opção. | Zero + briefing; `-retomar` vira opção. **2026-12-22:** substituída. Um orquestrador por missão, que ao reabrir **retoma** a conversa; `-do-zero` é a opção para começar limpo (planejado). |
| D4 | O canal dev com dados à parte (`.compasso\dev\`, porta 7778, MCP `compasso-dev`)? | Sim. | Sim: `.compasso\dev\`, porta 7778, MCP `compasso-dev`. |
| D5 | Os arquivos do harness antigo em `<proj>\.compasso\` ficam onde estão ou vão para `.compasso\legado\harness\`? | Ficar até o harness antigo sair de todos os projetos. Depois, `nucleo migrar -legado`. | Vão para `.compasso\legado\harness\` (não ficam onde estão). |
| D6 | Copiar a pasta `<session_id>\` (subagents, tool-results) além do `.jsonl`? | Sim; medir com a S7. | Sim, copiar também a pasta `<session_id>\`. |
| D7 | Token por agente em `/interno/*`? | Não por enquanto (só cobre engano, não ataque local). | Não, sem token por agente por enquanto. |
| D8 | Dois cliques sem `-missao`: última missão ativa, M1 nova ou um seletor? | Última missão ativa (M1 se não há). O app terá a lista. | **Em aberto.** O dono perguntou como seria; o orquestrador propôs um seletor de missão depois da pasta (lista das missões do projeto + "nova missão…"). **2026-12-22:** fechada. Os dois cliques abrem o seletor de missão, com a última marcada (feito); ao abrir o app volta só a última missão usada, as outras com um clique (planejado). |
| D9 | 1 ajudante = 1 task, e re-delegar = ajudante novo? | Sim. | Sim: 1 ajudante = 1 task; re-delegar cria ajudante novo. |
| D10 | O limite de 8 ajudantes vale por workspace ou por missão? | Por workspace, como hoje. | **Sem limite** de ajudantes (nem por workspace nem por missão). |
| D11 | Trocar o nome `nucleo.exe` para `compasso.exe`? | Depois. Só muda o nome. | Renomear para `compasso.exe` depois. |

Onde a decisão do dono diverge da recomendação:
- **D5:** a migração F7 também move os arquivos do harness antigo para `legado\harness\`, em vez de deixá-los onde estão. Menos o `workflows\`, que hoje guarda os do projeto (5.6).
- **D10:** sai qualquer limite de ajudantes; o limite de 8 deixa de existir.

**Missões, decisões de 2026-12-22:** um projeto tem quantas missões quiser, cada uma com um orquestrador e quantos ajudantes precisar; separar em missões é opcional. Missão que acabou é arquivada (tabela de estados). Duas missões no mesmo arquivo só geram aviso, na resposta do `c-delegate`, sem impedir (`arquivos_em_uso.go`): valem os caminhos do "Onde mexer" das tasks delegadas e ainda não entregues, e cada pasta de `.compasso\…\trabalho\<nome>` é uma cópia à parte.

---

## 11. Fontes conferidas (documentação do Claude Code, lida em 2026-12-21)

A documentação foi lida por um subagente com WebFetch, que devolve o texto resumido pelo modelo. Por isso as frases
podem não estar palavra por palavra. O que não estava na página está marcado "a confirmar" na seção 10.1.

| ponto | o que diz | fonte |
|---|---|---|
| SessionStart `source` | startup, resume, clear, compact, fork; também pode vir `model` | https://code.claude.com/docs/en/hooks#sessionstart-input |
| SessionEnd `reason` | clear, resume, logout, prompt_input_exit, other | https://code.claude.com/docs/en/hooks#sessionend |
| campos comuns | `session_id`, `transcript_path`, `cwd`, `hook_event_name` (+ `agent_id`, `permission_mode`…) | https://code.claude.com/docs/en/hooks#common-input-fields |
| orçamento do SessionEnd | 1,5 s ao sair, no `/clear` e no `/resume` (`CLAUDE_CODE_SESSIONEND_HOOKS_TIMEOUT_MS`); o caso de aba fechada ou kill **não está na documentação** | https://code.claude.com/docs/en/hooks#timeouts |
| hook `command` com `args` | "A command hook runs as exec form when `args` is set": sem shell, `command` tem de ser um `.exe`; desde a 2.1.139 (CHANGELOG) | https://code.claude.com/docs/en/hooks#command-hook-fields, https://github.com/anthropics/claude-code/blob/main/CHANGELOG.md |
| `enabledMcpjsonServers` no `--settings` | vale mesmo em pasta não confiada; a do `settings.local.json` depende de o Claude Code rodar o Git | https://code.claude.com/docs/en/mcp |
| hook `http` | POST do JSON do hook; `url`, `headers` com `$VAR`, `allowedEnvVars` | https://code.claude.com/docs/en/hooks#http-hook-fields |
| `async` / `asyncRewake` | `asyncRewake`: "runs in the background and wakes Claude on exit code 2", com o stderr como lembrete do sistema; o `timeout` vale para ele | https://code.claude.com/docs/en/hooks#command-hook-fields, https://code.claude.com/docs/en/hooks#configure-an-async-hook |
| onde ficam os hooks | user, project, local; "Hook entries merge across settings levels" | https://code.claude.com/docs/en/hooks#hook-locations |
| `--settings` | sobrescreve chaves, "most lists merge"; a soma dos hooks não está dita (S2) | https://code.claude.com/docs/en/settings#change-a-setting-for-one-session |
| transcrição | `~/.claude/projects/<projeto>/<session-id>.jsonl`, com não-alfanuméricos trocados por `-`; o formato "can break on any release" | https://code.claude.com/docs/en/sessions#where-transcripts-are-stored |
| `cleanupPeriodDays` | 30 dias por padrão | https://code.claude.com/docs/en/data-usage#data-retention |
| `--session-id`, `-n`, `--resume`, `--mcp-config`, `--strict-mcp-config`, `--append-system-prompt-file` | `--session-id`: "Use a specific session ID … (must be a valid UUID)" | https://code.claude.com/docs/en/cli-reference#cli-flags |
| `${VAR}` no `.mcp.json` | expande em `command`, `args`, `env`, `url`, `headers`; `${VAR:-padrão}` | https://code.claude.com/docs/en/mcp#environment-variable-expansion-in-mcp-json |
| reconexão | 5 tentativas, exponencial a partir de 1 s; 1ª conexão: 3 tentativas e `failed` | https://code.claude.com/docs/en/mcp#automatic-reconnection, https://code.claude.com/docs/en/mcp#failed-first-connections |
| lista dinâmica | numa sessão interativa, busca a lista nova sem reconectar | https://code.claude.com/docs/en/mcp#dynamic-tool-updates |
| `/mcp` Reconnect, `reconnect all` | reconecta à mão | https://code.claude.com/docs/en/mcp#retry-failed-servers-yourself |
| `MCP_TIMEOUT`, `MCP_TOOL_TIMEOUT` | 30 s para subir, 60 s por pedido HTTP; ferramenta: cerca de 28 h | https://code.claude.com/docs/en/mcp#time-limits-on-mcp-tool-calls |
| channels | servidor stdio, `--channels`, pré-visualização de pesquisa; `.mcp.json` não basta | https://code.claude.com/docs/en/channels, https://code.claude.com/docs/en/channels-reference |
| mensagens entre sessões | SendMessage/ListAgents; inbox por sessão (named pipe no Windows), `CLAUDE_CODE_MESSAGING_SOCKET`/`_TOKEN` para hooks e Bash; o formato da mensagem **não está na documentação** | https://code.claude.com/docs/en/cross-session-messaging#the-sessions-inbox-socket |
| Bash em segundo plano / Monitor | não diz que o fim de um comando acorda uma sessão ociosa (por isso o desenho usa o asyncRewake) | https://code.claude.com/docs/en/tools-reference#background-commands, https://code.claude.com/docs/en/tools-reference#monitor-tool |

No código (conferido localmente):
- go-sdk v1.9.0, `mcp/streamable.go:148-163`: `Stateless` não usa `Mcp-Session-Id`, cria uma sessão temporária por pedido e só entrega notificação dentro de um pedido.
- go-sdk v1.9.0, `mcp/shared.go:729-731`: `RequestExtra.Header`.
- A transcrição deste worker está em `C:\Users\RLZ\.claude\projects\C--compasso-dev\1ad5c915-….jsonl`, e a pasta `1ad5c915-…\tool-results\` fica ao lado.

---

## 12. Fatias de implementação

Regra: um dono por arquivo. Fatias da mesma onda rodam em paralelo; a próxima onda espera as dependências.
Só a F1 mexe em `go.mod`/`go.sum`. As chamadas Win32 (job, handle) usam `syscall.NewLazyDLL` da stdlib, como o
`painel.go` já faz, sem dependência nova. Tipos combinados antes da onda 2, para ninguém esperar ninguém:
- `Comando{Exe, Args, Env, Cwd}`;
- o abridor: `interface { Abrir(Comando, agente) }`;
- o canal de eventos `Evento{Tipo, WS, Agente}`.

A tabela guarda o plano original. Depois dele (issue #7), os arquivos grandes foram divididos por assunto em `nucleo\`:
- `interno.go` saiu: `agente.go`, `sessao.go`, `espera.go`, `parado.go`, `avisos.go`, `eventos.go`, `orquestrador.go`, `arvore.go`, `http.go` e `cliente.go`;
- `nucleo.go` ficou com o `Nucleo`, subir e parar: `espaco.go`, `ferramentas.go` (servidor MCP e quem chama), `delegar.go`, `comando.go`, `entrega.go`, `fechar.go`, `status.go`, `renomear.go` e `arquivos.go`;
- `registro.go` ficou com os tipos e a base: `registro_global.go`, `registro_missao.go`, `registro_agente.go` e `registro_entrega.go`;
- `painel.go` ficou com o abridor e o arrumador: `painel_layout.go` e `painel_janela.go`.

| fatia | objetivo | arquivos (dono único) | depende de | pronto quando | modelo/effort |
|---|---|---|---|---|---|
| **F0** onda 1 | Testes reais S1–S9 em projeto temporário no scratchpad, sem tocar no stable | `C:\compasso-dev\docs\spikes-v2.md` (novo) | — | Cada S1–S9 com sim/não, a versão do Claude Code e a evidência (comando + saída) | sonnet / high |
| **F1** onda 1 | Bancos global e do projeto: esquema, migração por `user_version`, funções de transição | `nucleo\esquema.sql` (novo), `nucleo\registro.go` (novo), `nucleo\registro_test.go` (novo), `nucleo\go.mod`, `nucleo\go.sum` | — | `go test ./...` passa. Testes cobrem: 2º orquestrador vivo na missão recusado; 2º ajudante vivo na task recusado; `num` de M/O/A/task em sequência; renomear não muda `codigo`/`sessao_nome`; transição inválida (ex.: `encerrado`→`vivo`) recusada; banco com `user_version` maior recusado | sonnet / high |
| **F2** onda 1 | Processo por handle: abrir com a hora de criação, esperar o fim (callback), matar a árvore com o handle segurado, adotar por pid+início | `nucleo\processo.go` (novo), `nucleo\processo_test.go` (novo) | — | Teste com processo filho real: evento de fim com o código de saída; adoção recusada com hora diferente; matar pelo handle derruba o filho e o neto | sonnet / medium |
| **F3** onda 1 | Cópia de transcrição (`.jsonl` + pasta) e eventos por mês | `nucleo\transcricao.go` (novo), `nucleo\transcricao_test.go` (novo), `nucleo\log.go`, `nucleo\log_test.go` | — | Cópia sobrescreve com a versão maior e funciona com o arquivo aberto em escrita por outro processo; `eventos-AAAA-MM.jsonl`; `nucleo log` lê os meses e o `eventos-legado.jsonl` | sonnet / low |
| **F4** onda 1 | Vida do servidor (conta + timer) e `nucleo app` com job KILL_ON_JOB_CLOSE | `nucleo\vida.go` (reescrito), `nucleo\vida_test.go`, `nucleo\job.go` (novo), `nucleo\job_test.go` (novo) | — | Conta zerada → sai depois de N s (com fake de tempo), volta antes disso → não sai; job: o filho morre quando o processo dono do job sai | sonnet / medium |
| **F5** onda 2 | Servidor stateless, ferramentas `c-*` sobre o registro, API interna, aguardar, reconciliação | `nucleo\nucleo.go` (reescrito), `nucleo\interno.go` (novo), `nucleo\nucleo_test.go` | F1, F2, F3, F4; resultados de S1, S4, S5 | Teste ponta a ponta com httptest e abridor falso: prepare → delegate → olá → deliver → `aguardar` devolve o aviso → result → close → fim. Morte sem entrega → `sem_entrega` + aviso. `c-deliver` sem ajudante vivo recusado. Identidade pelo header. `Nucleo` novo no mesmo banco readota. Com abridor falso de 3 s, `c-delegate` responde em < 50 ms. `go test -race ./...` passa | opus / high |
| **F6** onda 3 | Adaptador WT: arrumador por janela de missão, alimentado por eventos; `run.ps1`/`abrir.ps1` com ambiente, olá, `--session-id`, `--settings` | `nucleo\painel.go`, `nucleo\painel_foco_test.go` | F5 | `vigiar`, `pidVivo`, `esperarPID` e `lerPID` não existem mais (`grep` vazio); teste: abrir e fechar com fakes ajusta o layout só na goroutine do arrumador; o `run.ps1` gerado tem o olá antes do claude | sonnet / high |
| **F7** onda 2 | Migração do `.nucleo\` | `nucleo\migrar.go` (novo), `nucleo\migrar_test.go` (novo) | F1 | Fixture com cópia de um `.nucleo\` real → linhas e arquivos da seção 8.1; 2ª execução não faz nada; nenhum arquivo apagado (tudo em `legado\nucleo\`); recusa com pid vivo | sonnet / medium |
| **F8** onda 3 | Lançador, `instalar`, canal stable/dev, textos | `nucleo\abrir.go`, `nucleo\main.go`, `nucleo\orquestrador.md`, `nucleo\modelo-task.md`, `nucleo\skills\triagem\SKILL.md` | F5, F7 (F6 em paralelo, pelo `Comando`) | `nucleo orquestrador -missao` abre pelo `/api/orquestrador`; o build sem `-ldflags` usa a porta 7778 e `.compasso\dev\` e nunca grava `~\.claude\skills`; `.mcp.json` com `X-Compasso-Agente`; triagem instalada pelo stable; `instalar` não aborta por causa do WT (P7); `go build` e `go test ./...` passam | sonnet / medium |
| **F9** onda 4 | Hot-reload do dev | `nucleo\recarga.go` (novo), `nucleo\dev.ps1` (novo), uma linha em `nucleo\main.go` (a F8 já terminou) | F5, F8 | Salvar um `.go` → build → troca → recarga em < 1 s (medido no evento `recarga`); um ajudante vivo continua `vivo` e com handle depois da recarga; a sessão do Claude Code chama `c-status` de novo sem `/mcp` (se S5 passar) | sonnet / medium |
| **F10** onda 4 | O app hospeda o servidor e os agentes | `app\src\main\servidor.ts` (novo), `app\src\main\index.ts`, `app\src\comum\ipc.ts`, `app\src\test\servidor.test.ts` (novo) | F4, F5, F8 | `nucleo app` abre o Electron no job; o app sobe o servidor, recebe `abrir` pelo SSE, abre o pty com o `Comando` e manda o olá; fechar o app → `/interno/encerrar` e, 2 s depois, nenhum pid dos agentes vivo (teste); `npm run build` e `npm test` passam | sonnet / high |

Fora deste plano: a tela de missões do app (lista, renomear, abrir orquestrador, arquivar)
(o esquema já tem espaço).

Ordem curta:
- **onda 1:** F0, F1, F2, F3 e F4 juntas;
- **onda 2:** F5 e F7;
- **onda 3:** F6 e F8;
- **onda 4:** F9 e F10.

A F5 é o caminho crítico e espera S1, S4 e S5 da F0 só para escolher o caminho dos avisos e da identidade. A
interface dela não muda com o resultado.
