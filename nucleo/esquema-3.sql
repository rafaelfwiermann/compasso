-- 3ª migração do banco do projeto: a fila de ajudantes.
-- Como o esquema.sql, não se edita depois de publicado: mudança nova = migração nova.

-- Hora em que o ajudante entrou na fila. Na fila = estado 'abrindo' com fila_em preenchido. Abrir limpa; quem saiu
-- sem abrir ('falhou') guarda a hora.
ALTER TABLE agente ADD COLUMN fila_em TEXT;
