-- Registro da v2 (docs/arquitetura-v2.md, seção 2). A linha "@projeto" separa o banco global (antes) do banco do projeto.
-- Mudança de esquema depois de publicado = uma migração nova em registro.go, nunca editar este texto.

CREATE TABLE workspace (
  id         TEXT PRIMARY KEY,
  caminho    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  nome       TEXT NOT NULL,
  slug       TEXT NOT NULL UNIQUE,
  criado_em  TEXT NOT NULL,
  usado_em   TEXT NOT NULL
);

CREATE TABLE servidor (
  id          INTEGER PRIMARY KEY,
  pid         INTEGER NOT NULL,
  inicio_proc INTEGER NOT NULL,
  porta       INTEGER NOT NULL,
  exe         TEXT NOT NULL,
  versao      TEXT NOT NULL,
  modo        TEXT NOT NULL CHECK (modo IN ('wt','app')),
  iniciado_em TEXT NOT NULL,
  fim_em      TEXT,
  motivo_fim  TEXT CHECK (motivo_fim IN ('ocioso','app','recarga','erro','sumiu'))
);

CREATE TABLE config (chave TEXT PRIMARY KEY, valor TEXT NOT NULL);

-- @projeto

CREATE TABLE projeto (
  id           INTEGER PRIMARY KEY CHECK (id = 1),
  workspace_id TEXT NOT NULL,
  criado_em    TEXT NOT NULL
);

CREATE TABLE missao (
  id           INTEGER PRIMARY KEY,
  num          INTEGER NOT NULL UNIQUE,
  nome         TEXT NOT NULL,
  objetivo     TEXT NOT NULL DEFAULT '',
  estado       TEXT NOT NULL DEFAULT 'ativa'
               CHECK (estado IN ('ativa','concluida','arquivada')),
  criada_em    TEXT NOT NULL,
  concluida_em TEXT,
  arquivada_em TEXT
);

CREATE TABLE task (
  id            INTEGER PRIMARY KEY,
  num           INTEGER NOT NULL UNIQUE,
  codigo        TEXT NOT NULL UNIQUE,
  nome          TEXT NOT NULL DEFAULT '',
  missao_id     INTEGER NOT NULL REFERENCES missao(id),
  criada_por    INTEGER REFERENCES agente(id),
  pedido        TEXT NOT NULL,
  estado        TEXT NOT NULL CHECK (estado IN ('preparada','delegada','done','blocked','failed','sem_entrega')),
  motivo        TEXT,
  criada_em     TEXT NOT NULL,
  atualizada_em TEXT NOT NULL
);

CREATE TABLE agente (
  id           INTEGER PRIMARY KEY,
  missao_id    INTEGER NOT NULL REFERENCES missao(id),
  papel        TEXT NOT NULL CHECK (papel IN ('orquestrador','ajudante')),
  num          INTEGER NOT NULL,
  nome         TEXT NOT NULL DEFAULT '',
  pai_id       INTEGER REFERENCES agente(id),
  task_id      INTEGER REFERENCES task(id),
  sessao_nome  TEXT NOT NULL UNIQUE,
  terminal     TEXT NOT NULL CHECK (terminal IN ('wt','app')),
  cli          TEXT, modelo TEXT, effort TEXT,
  estado       TEXT NOT NULL CHECK (estado IN ('abrindo','vivo','encerrado','falhou')),
  pid          INTEGER,
  inicio_proc  INTEGER,
  codigo_saida INTEGER,
  motivo_fim   TEXT CHECK (motivo_fim IN ('c-close','saiu','app','sumiu','prazo','nao_abriu','duplicado','importado')),
  fechar_em    TEXT,
  inbox        TEXT,
  criado_em    TEXT NOT NULL,
  vivo_em      TEXT,
  fim_em       TEXT,
  UNIQUE (missao_id, papel, num),
  CHECK ((papel = 'ajudante') = (task_id IS NOT NULL))
);
CREATE UNIQUE INDEX um_orq_vivo ON agente(missao_id) WHERE papel = 'orquestrador' AND estado IN ('abrindo','vivo');
CREATE UNIQUE INDEX um_aj_vivo  ON agente(task_id)   WHERE estado IN ('abrindo','vivo');
CREATE INDEX agente_vivo ON agente(estado) WHERE estado IN ('abrindo','vivo');

CREATE TABLE sessao (
  id          INTEGER PRIMARY KEY,
  agente_id   INTEGER NOT NULL REFERENCES agente(id),
  session_id  TEXT NOT NULL,
  origem      TEXT NOT NULL CHECK (origem IN ('startup','resume','clear','compact','fork')),
  transcricao TEXT NOT NULL,
  copia       TEXT,
  modelo      TEXT,
  aberta_em   TEXT NOT NULL,
  fechada_em  TEXT,
  motivo_fim  TEXT,
  copiada_em  TEXT,
  bytes       INTEGER,
  UNIQUE (agente_id, session_id)
);

CREATE TABLE entrega (
  id          INTEGER PRIMARY KEY,
  task_id     INTEGER NOT NULL REFERENCES task(id),
  ajudante_id INTEGER NOT NULL REFERENCES agente(id),
  n           INTEGER NOT NULL,
  estado      TEXT NOT NULL CHECK (estado IN ('done','blocked','failed')),
  resumo      TEXT NOT NULL,
  em          TEXT NOT NULL,
  lida_em     TEXT,
  lida_por    INTEGER REFERENCES agente(id),
  UNIQUE (task_id, n)
);

CREATE TABLE mensagem (
  id          INTEGER PRIMARY KEY,
  missao_id   INTEGER NOT NULL REFERENCES missao(id),
  de_id       INTEGER REFERENCES agente(id),
  para_id     INTEGER REFERENCES agente(id),
  tipo        TEXT NOT NULL CHECK (tipo IN ('entrega','sem_entrega','falhou_abrir','abriu_atrasado','texto')),
  task_id     INTEGER REFERENCES task(id),
  texto       TEXT NOT NULL,
  criada_em   TEXT NOT NULL,
  entregue_em TEXT,
  entregue_a  INTEGER REFERENCES agente(id),
  via         TEXT CHECK (via IN ('rewake','resposta','inbox','sendmessage'))
);
CREATE INDEX msg_pendente ON mensagem(missao_id) WHERE entregue_em IS NULL;
