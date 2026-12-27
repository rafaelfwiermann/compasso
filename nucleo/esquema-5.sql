-- 5ª migração do banco do projeto: pausar um agente.
-- Como o esquema.sql, não se edita depois de publicado: mudança nova = migração nova.

-- Hora em que o dono pausou o agente. Pausado = estado 'encerrado' com pausado_em preenchido; de pé com ele preenchido = está
-- voltando. Só se limpa quando o Claude dá o primeiro sinal, ou quando fecham o agente.
ALTER TABLE agente ADD COLUMN pausado_em TEXT;
ALTER TABLE agente ADD COLUMN pausa_falha TEXT NOT NULL DEFAULT ''; -- por que não voltou da última vez; '' = não tentou
