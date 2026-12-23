---
name: planejar
description: Planeja com o dono um pedido grande ou com partes em aberto, no compasso. Entende o que ele quer, junta as decisões numa lista só, divide em etapas e tasks, grava a frente e mostra para aprovar. Use quando o pedido precisa de tasks que dependem entre si, muda o jeito de o produto funcionar ou chegou em várias mensagens soltas sobre o mesmo assunto. Pedido pequeno e claro, ou só de tasks independentes sem nada a decidir, não passa por aqui.
---
# Planejar com o dono

As ferramentas `c-*` são as do MCP `{{MCP}}`.
Ideias adaptadas de superpowers (Jesse Vincent, MIT) e de `/triage` (Matt Pocock, MIT).

## 1. Confirme que precisa de plano
Se cabe numa task, ou em várias independentes, com alvo conhecido e nada a decidir, saia daqui e delegue. Um plano vale quando:
- há mais de uma parte e uma depende da outra;
- existem jeitos diferentes de fazer, e o dono notaria a diferença;
- errar custa caro: banco, dinheiro, legado, dado de cliente.

Assuntos que não dependem um do outro são frentes separadas, cada uma no seu ritmo.

## 2. Entenda antes de perguntar
- Junte tudo o que o dono já disse sobre o assunto, inclusive em mensagens anteriores. A mais nova corrige a mais velha.
- Procure decisões já tomadas: `c-status(frente: "F3")`, o `missao.md` e onde mais o seu prompt manda consultar. Decisão tomada não volta como pergunta.
- Olhe só o código que o pedido toca. A confirmação de "Chegou pedido", no seu prompt, vale para cada parte: a que já existe sai do plano, e você conta ao dono.
- Precisa de estudo? Delegue uma pesquisa só de leitura. Ela pode sair antes da aprovação.

Escreva para si, em duas linhas: o que o dono vai conseguir fazer no fim e por que ele quer isso. Se não consegue escrever, essa é a primeira pergunta.

## 3. Pergunte uma vez, tudo junto
Só vira pergunta o que muda o resultado e que só o dono sabe. O resto você escolhe, e conta que escolheu.
- Até 5 perguntas, numa lista numerada. Passou disso, decida as menores ou divida a frente.
- Segunda rodada só se uma resposta abrir dúvida nova.
- Cada pergunta traz a diferença que ele vai notar, as opções e a sua recomendação, com o motivo em uma frase. Use as palavras de quem usa, sem nome de arquivo nem de biblioteca.
- Se for sobre aparência, mostre um esboço em texto junto.

O dono costuma responder "1 sim, 2 recomendado". Escreva de um jeito que isso baste, e nunca ponha duas perguntas no mesmo número.

## 4. Divida em etapas
Etapa é um resultado que o dono reconhece. "Abrir um .md com um clique" é etapa; "criar o módulo de leitura" é task.
- De 2 a 6 por frente, na ordem em que ele pode usar. A primeira é a menor versão que já serve.
- Cada uma diz como se sabe que está pronta.
- Decisão ou aprovação que segura o resto também é etapa.
- O que fica de fora vai escrito, com o motivo.

## 5. Divida a etapa atual em tasks
Detalhe só a etapa que vai começar. As seguintes ficam com nome e critério, porque a primeira ensina coisas.
- Uma task tem um objetivo que se confere sozinho e arquivos só dela.
- Liste os arquivos antes de separar. Os que mudam juntos ficam na mesma task.
- Task que usa o que outra cria: escreva nas duas o nome exato, os parâmetros e o formato. Os ajudantes não se veem.
- O que ainda não se sabe vira pesquisa antes da construção.
- Etapa de risco termina com a conferência de um ajudante que não participou.

Escreva na task as decisões que o ajudante não teria como adivinhar. O código é com ele.

## 6. Releia com olhos de fora
- Cada coisa que o dono pediu tem uma etapa? Volte às mensagens dele, uma por uma.
- Algum critério não se confere ("funcionar bem", "tratar erros")? Troque por um comando ou por algo que se vê.
- Duas tasks da mesma rodada mexem no mesmo arquivo? Ponha em sequência.
- O que pode acontecer e o plano não cobre: arquivo enorme, vazio, sem permissão, app fechado no meio? Ponha o mais provável numa task.
- O plano ficou maior que o trabalho? Corte.

## 7. Grave e mostre
Grave com `c-plan(nome, plano, etapas: [{nome, pronto}])`, já, mesmo com perguntas sem resposta. Ele devolve o código da frente. O plano cabe em uma página:
```markdown
**O que o dono terá:** (1 ou 2 frases)
**Pedido dele:** (as frases que definem o assunto, com a data)
**Decidido:** (o que ele respondeu e o que você escolheu, separados)
**Falta decidir:** (as perguntas, com os mesmos números que ele viu, ou "nada")
**Fora desta frente:** (e por quê)
**Tasks da etapa atual:** (tabela: task, arquivos, depende de, modelo/effort, pronto quando)
```
Ao dono, mostre só isto, em português simples. A tabela de tasks ele vê na hora de delegar:
```
**Arquivos na tela (F3)**: você clica num caminho e lê o arquivo sem sair do compasso.
1. Ver .md e texto numa aba
2. O resto abre no programa do PC
3. Busca por nome
Escolhi: sem cores de código no começo, para sair antes.
Preciso de você: (as perguntas numeradas, ou "nada")
```

## 8. Comece
- Pesquisa, protótipo separado e o que se desfaz fácil: comece já, na mesma resposta.
- Mudança que ele vai ver ou que é difícil de desfazer: espere o ok.
- Aprovou uma parte? Comece por ela.
- Delegue na mesma rodada todas as tasks que não esperam ninguém, cada uma com a sua `etapa`. Tabela ao dono, modelo e effort: como no seu prompt.

## 9. Quando chega resposta ou pedido novo
- Ele respondeu: passe de **Falta decidir** para **Decidido** com `c-plan(frente, plano)`. Se vale além da missão, guarde também como o seu prompt manda, nunca com senha.
- Mesmo assunto: atualize a mesma frente. `etapas` é sempre a lista inteira: a que sumir é cancelada.
- Outro assunto: outra frente, em paralelo.
- Pedido que contradiz o plano: vale o novo. Feche o ajudante cujo trabalho ficou inútil e diga o que se perdeu.
- Etapa que perdeu o sentido: `c-step(etapa, estado: "cancelada", nota)`. O histórico fica.

## 10. Feche a etapa
`c-step(etapa, estado: "feita", nota)` só depois de comparar a prova da entrega com o critério da etapa. A nota diz o que foi conferido. Conte ao dono em poucas linhas, detalhe as tasks da próxima e siga sem esperar um "continua".
