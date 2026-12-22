-- 2ª migração do banco do projeto: frentes, etapas, perguntas e prova das entregas.
-- Como o esquema.sql, não se edita depois de publicado: mudança nova = migração nova.

CREATE TABLE frente (
  id        INTEGER PRIMARY KEY,
  missao_id INTEGER NOT NULL REFERENCES missao(id),
  num       INTEGER NOT NULL,            -- F3: por missão, nunca reaproveitado
  nome      TEXT NOT NULL,
  workflow  TEXT NOT NULL DEFAULT '',    -- nome do workflow usado
  parada    INTEGER NOT NULL DEFAULT 0 CHECK (parada IN (0,1)),
  criada_em TEXT NOT NULL,
  UNIQUE (missao_id, num)
);

CREATE TABLE etapa (
  id         INTEGER PRIMARY KEY,
  frente_id  INTEGER NOT NULL REFERENCES frente(id),
  num        INTEGER NOT NULL,           -- o .2 de F3.2: por frente, nunca reaproveitado
  ordem      INTEGER NOT NULL,           -- posição mostrada, muda com o plano
  nome       TEXT NOT NULL,
  pronto     TEXT NOT NULL DEFAULT '',
  passo      TEXT CHECK (passo IS NULL OR json_valid(passo)), -- passo do workflow; vazio em frente comum
  estado     TEXT NOT NULL DEFAULT 'aberta' CHECK (estado IN ('aberta','feita','cancelada')), -- o resto é calculado
  nota       TEXT,
  fechada_em TEXT,
  UNIQUE (frente_id, num)
);

CREATE TABLE pergunta (
  id            INTEGER PRIMARY KEY,
  missao_id     INTEGER NOT NULL REFERENCES missao(id),
  num           INTEGER NOT NULL,        -- P7: por missão
  etapa_id      INTEGER REFERENCES etapa(id),
  tipo          TEXT NOT NULL DEFAULT 'pergunta' CHECK (tipo IN ('pergunta','pausa','workflow')),
  alvo          TEXT NOT NULL DEFAULT '',
  texto         TEXT NOT NULL,
  opcoes        TEXT CHECK (opcoes IS NULL OR json_valid(opcoes)),
  recomendada   TEXT NOT NULL DEFAULT '',
  so_dono       INTEGER NOT NULL DEFAULT 0 CHECK (so_dono IN (0,1)),
  criada_em     TEXT NOT NULL,
  vence_em      TEXT,                    -- NULL = não vence
  segurada      INTEGER NOT NULL DEFAULT 0 CHECK (segurada IN (0,1)), -- o dono disse "espera"
  resposta      TEXT NOT NULL DEFAULT '',
  ok            INTEGER CHECK (ok IN (0,1)), -- só pausa e proposta de workflow
  por           TEXT CHECK (por IN ('dono','prazo')),
  respondida_em TEXT,
  dono_falou_em TEXT,                    -- última mensagem do dono depois de a pergunta abrir (só a hora)
  UNIQUE (missao_id, num),
  CHECK (vence_em IS NULL OR (tipo = 'pergunta' AND so_dono = 0 AND recomendada <> ''))
);

ALTER TABLE task ADD COLUMN etapa_id INTEGER REFERENCES etapa(id); -- NULL = avulsa
ALTER TABLE entrega ADD COLUMN prova TEXT CHECK (prova IS NULL OR json_valid(prova));
ALTER TABLE agente ADD COLUMN linha TEXT NOT NULL DEFAULT '';
ALTER TABLE agente ADD COLUMN escolha TEXT CHECK (escolha IS NULL OR json_valid(escolha));
ALTER TABLE agente ADD COLUMN conta TEXT NOT NULL DEFAULT '';
