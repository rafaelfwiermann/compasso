---
name: jev
description: Consultar o Jev (modelo TypeSafe) para decidir escolhas pequenas e reversiveis sem interromper o dono - qual de 2 ou mais abordagens seguir, com confianca e um aviso se a escolha e pequena o bastante para decidir sozinho. Use quando houver uma duvida de implementacao entre opcoes e nada no pedido, no task.md ou no projeto a resolva; e para conferir se a chave do Jev esta configurada (status).
---

# Jev - escolhas pequenas

Tudo passa pelo script (a chave nunca aparece: vem do cofre do compasso ou da variavel de processo `TYPESAFE_API_KEY`):

```
# jevps = powershell -NoProfile -ExecutionPolicy Bypass -File '{{SKILLS_DIR}}\jev\jev.ps1'   (digite o prefixo inteiro, com as aspas simples; vale na ferramenta Bash e na PowerShell. `jevps` e so o apelido deste texto)
jevps status                 # de onde vem a chave: processo | compasso | kit | nenhuma (nenhuma = sai com codigo 1)
jevps status -Testar         # alem disso faz 1 chamada minima ao Jev: ok | recusada | status N | falha de rede
jevps escolher "<pergunta com contexto>" "<opcao 1>" "<opcao 2>" [...]
```

`escolher` precisa de pergunta e **pelo menos 2 opcoes**. Saida (JSON):

```
{ "escolha": "<texto da opcao>", "confianca": 0.0-1.0, "decidirSozinho": true|false, "pDecidirSozinho": 0.0-1.0 }
```

`decidirSozinho` = o Jev acha a escolha pequena e reversivel (probabilidade >= 0,7). Erro (sem chave, chave recusada, rede) sai com codigo 1 e uma linha em stderr: siga sem o Jev e decida pelo padrao do projeto.

## Quando usar

- Escolha pequena e reversivel entre abordagens (nome, estrutura de arquivo, qual helper usar), sem regra no pedido ou no projeto.
- Ponha contexto na pergunta (arquivo, padrao do repo, restricoes): o Jev so ve o texto que voce passar.

## Quando NAO usar

- Regra de negocio, banco, dinheiro, dado de producao ou decisao de produto: **vai para o dono**, mesmo que o Jev diga `decidirSozinho: true`.
- Escolha que ja esta decidida no task.md, no AGENTS.md ou numa regra do projeto: siga-a, nao pergunte.
- `decidirSozinho: false` ou `confianca` baixa: trate como sugestao e leve ao dono.

Nunca passe segredos (senhas, chaves, dados de clientes) na pergunta ou nas opcoes.
