---
name: triagem
description: Triagem de um pedido do dono pelo orquestrador do compasso (sessão aberta pelo `nucleo orquestrador` ou pelo app), antes de delegar. Use quando chegar uma demanda nova (ou várias) para quebrar em tasks pequenas e paralelas, uma por ajudante, separadas por arquivo.
---
<!-- gravada pelo compasso -->
# Triagem: pedido → plano de tasks paralelas → delegação

Adaptada de `/triage` (Matt Pocock, MIT). Lá a triagem classifica issues; aqui ela quebra um pedido em tasks.
As ferramentas `c-*` são as do MCP `compasso`.

## 1. Entender (sem perguntar à toa)
- Leia o pedido e faça uma busca direcionada no código que ele toca, sem ler o repositório inteiro.
- Procure se já existe: se o pedido já está atendido, diga isso ao dono e pare.
- Confirme a afirmação antes de delegar: bug → reproduza ou ache o caminho no código; "falta X" → confira que falta mesmo.
- Liste ou abra os arquivos-alvo que o pedido cita e confirme que existem e são o que a task supõe (contar arquivos por pasta não basta). Um alvo já removido gasta o ajudante à toa.
- Pergunte ao dono só o que muda o resultado (regra de negócio, banco, dinheiro). O resto, escolha você e diga o que escolheu.

## 2. Decidir o destino de cada pedaço
- **Pronto para ajudante**: dá para escrever objetivo, arquivos e critérios de pronto sem adivinhar.
- **Falta informação**: leve a pergunta ao dono; não delegue no escuro.
- **Não vale fazer** (já existe, fora de escopo): diga ao dono e não crie task.

## 3. Quebrar em tasks pequenas
- Uma task = um objetivo verificável e **arquivos próprios**. Dois ajudantes nunca no mesmo arquivo.
- Um pedaço que depende do resultado de outro entra em sequência (coluna "depende de"); o resto sai junto.
- Pesquisa e implementação são tasks separadas quando a implementação depende do que a pesquisa achar.

## 4. Plano (mostre ao dono em 1 tabela ANTES de qualquer c-delegate, depois siga)
| id | área | arquivos-alvo | cli | modelo | effort | depende de |
|---|---|---|---|---|---|---|
| (de c-prepare-task) | uma frase | caminhos completos | claude | sonnet | medium | — |

O dono vê o plano antes, não depois; só espere a resposta se algo exige decisão dele.
Modelo e effort pela tabela de Roteamento do seu prompt de orquestrador. Erro barato → nível menor; legado, banco, desenho → maior.

## 5. Delegar
Para cada linha sem dependência pendente, **todas na mesma rodada**:
1. `c-prepare-task(pedido)` → id e modelo da task.
2. Escreva a task no modelo: objetivo, contexto mínimo (inclua o que a verificação achou), fazer e não fazer, onde mexer (arquivos e pastas com caminho completo, como orientação), critérios de pronto testáveis, formato do resultado.
3. `c-delegate(id, task, cli, modelo, effort)`.

## 6. Esperar e fechar
- O aviso da entrega (ou da morte do ajudante) chega sozinho, pelo compasso. Não faça polling.
- Chegou: `c-result(id)`, revise e resuma ao dono em poucas linhas. Em `blocked`, leve a pergunta a ele. Depois, `c-close(id)`.
- Linha que dependia de uma `done`: delegue agora, com o que ela achou no contexto.
- Se o ajudante errou, delegue de novo um nível acima, com a task corrigida.

## Critérios de pronto bem escritos
Cada critério é verificável sozinho ("`go test ./...` passa", "o arquivo X contém Y"), nunca "funcionar direito". Diga também o que está **fora** do escopo.
