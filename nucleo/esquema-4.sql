-- 4ª migração do banco do projeto: o que o estado da frente não dá para calcular.
-- Como o esquema.sql, não se edita depois de publicado: mudança nova = migração nova.

ALTER TABLE frente ADD COLUMN ideia INTEGER NOT NULL DEFAULT 0 CHECK (ideia IN (0,1)); -- só uma ideia do dono
ALTER TABLE frente ADD COLUMN espera TEXT NOT NULL DEFAULT '';                         -- o que falta do dono; '' = nada
