# Design do compasso

Regras para mexer na tela. Partem do visual atual, que é a base: a tarefa é polir, não refazer.

- Os valores moram em `src/renderer/tema.css` (os do terminal, em `tema.ts`). Aqui só entram os nomes.
- `src/test/design.test.ts` reprova valor solto no CSS. Cada arquivo tem um teto que só baixa; arquivo novo começa em zero.
- **Ainda não:** marca onde o app foge da regra. Não copie esse trecho nem o conserte junto com outra task.
- **A decidir com o dono:** está no fim, com o que vale até lá.

## Princípios

1. **O terminal vem primeiro.** Nada tira linha ou coluna dele. Moldura e selo são desenhados por cima, e enfeite que custa espaço sai.
2. **O mais forte da tela é quem espera o dono.** Se um elemento novo chama mais atenção que "precisa de você", ele está forte demais.
3. **O que importa existe fora do terminal.** Situação, pergunta e entrega aparecem também na tela em volta: um dia haverá uma conversa simples, com os terminais escondidos.
4. **Uma coisa, uma cara, um nome.** Antes de desenhar, ache a peça que já faz isso. Se faltar, crie a peça e depois use.
5. **Denso, mas legível.** Para caber mais, corte texto e caixas antes de diminuir a letra.

## Cor

Só por variável, e a mesma variável serve às três paletas: **Preto** (padrão), **Grafite** (cinza-escuro neutro) e **Claro**. Nenhuma regra de CSS ou de código pergunta qual é a paleta: o que precisa mudar numa delas vira variável com valor nas três.

**Decisão do dono (22/12/2026):** "preto, grafite e claro", no lugar de Vivo e Quente. Quem tinha uma das duas guardada passa para o Grafite (`lerAparencia`, em `tema.ts`). No Claro, os terminais seguem pretos.

| Variável                                       | Significa                                       | Não use para                     |
| ---------------------------------------------- | ----------------------------------------------- | -------------------------------- |
| `--aviso` e `--aviso-*`                        | o dono precisa agir; o resto, só `--perto`      | atenção genérica, "em breve"     |
| `--aviso-cheio`, `--aviso-letra`               | o amarelo que preenche e o que se lê nele       | ícone e letra, que são `--aviso` |
| `--erro`, `--erro-fundo`                       | falhou, não tem volta, ou a conta está no teto  | recado neutro, fechar comum      |
| `--ok`                                         | terminou bem: entregou, instalada               | "trabalhando", que é `--texto`   |
| `--destaque`                                   | foco, agulha e a linha de onde o terminal cai   | botão, texto, enfeite            |
| `--ajudante`                                   | código do agente; botão forte sob o mouse       | texto comum                      |
| `--texto`, `--texto-suave`, `--texto-fraco`    | o que se lê; apoio; ícone, rótulo e tempo       | um tom mais apagado que o fraco  |
| `--fundo`, `--superficie`, `--superficie-alta` | página; caixa sobre ela; o escolhido            | um quarto nível                  |
| `--moldura`                                    | a barra, a lateral e o vão                      | botão                            |
| `--topo`, `--topo-ativo`                       | cabeçalho do terminal, e o do terminal ativo    | outro cabeçalho                  |
| `--terminal`                                   | o fundo dos terminais, preto também no Claro    | página, que é `--fundo`          |
| `--borda-suave`, `--borda`, `--borda-media`    | divisa dentro da caixa; caixa; cartão, etiqueta | contorno de campo ou de botão    |
| `--borda-botao`, `--borda-forte`               | botão; campo                                    | divisa                           |
| `--borda-ativo`                                | escolhido, terminal ativo e mouse em cima       | divisa                           |

- `--medidor`, `--medidor-perto` e `--medidor-teto` enchem a linha do quadro dos limites, atrás do que se lê.
- **Exceção ao amarelo, pedida pelo dono:** a conta perto do teto usa `--perto` (barrinhas, tempo, fio e palavra). Só letra e barra: nunca fundo cheio nem contorno no botão, que são do "precisa de você". No Claro é um amarelo escuro, para a letra ter contraste.
- Cor nova nasce nas três paletas, com um significado que nenhuma outra tem.
- Na aba Código, o que entrou é `--entrou` (o `--ok`) e o que saiu é `--saiu` (o `--erro`), sempre com o sinal + ou −: a cor sozinha não diz.
- Código na conversa: na linha, fundo `--superficie-alta`, que ali não quer dizer "escolhido"; em bloco, caixa em `--superficie` com `--borda`.
- No Claro, `--aviso` é um âmbar escuro, para ícone e letra terem contraste; o amarelo de sempre fica em `--aviso-cheio`. No escuro os dois são iguais: use cada um no seu lugar e confira no Claro.
- O que imita um terminal (a amostra da letra, as miniaturas das paletas) leva `data-cores` com `TERMINAL_DE[paleta]` (`tema.ts`) e usa as variáveis comuns.
- Dentro do cabeçalho de quem chama, que é todo em `--aviso-cheio`, as variáveis de texto, ícone e foco viram `--aviso-letra` (`paineis.css`). O que entrar ali usa as de sempre e já sai certo.
- O recado de `avisar()` (`#aviso`) não tem cor: é "copiado" ou uma informação. Quando o que o dono pediu não aconteceu, leva o tom `'erro'` e sai em `--erro`.

## Relevo

A luz vem de cima, e a altura diz o que a coisa é: nas três paletas, o mais alto é o mais claro. Tudo por variável, em `tema.css`. A cor e a força da luz (`--luz`, `--luz-forca`) e o peso das sombras (`--sombra-forca`) são de cada paleta; sombra nova usa os três:

- **Tecla**, o que se aperta: `--tecla` com `--tecla-labio`, a base escura de 2px. Sob o mouse, `--tecla-sobre`. Apertada, a base some, o fundo escurece (`--tecla-funda`) e ela desce 1px (`--afunda`). A ação principal é a mesma tecla em marfim, quase preta no Claro (`--forte-*`).
- **Sulco**, onde se escreve ou se encaixa algo: `--fundo` com `--sulco`. É o campo, a chave e o trilho de "Conversa | Terminais"; o escolhido é uma tecla dentro dele.
- **Escolhido** numa lista ou aba: `--tecla-alta`, sem a base, porque já está encaixado.
- **Placa**, a caixa parada (`.p-caixa`, a lista de missões do Início): `--placa`, um degrau acima da página (`--placa-cor`). Entre as linhas dela, um vinco (`--vinco` e `--vinco-luz`). O que se escolhe dentro dela fica em `--fundo`, encaixado.
- **Cartão que se aperta** (Suas IAs, Mapa): `--superficie-alta` com a base de tecla e `--borda-botao`, e afunda como ela. A missão, no Mapa, um tom acima. No Mapa, o fio na base diz se entregou ou falhou, como no cabeçalho do terminal.
- Degradê mais forte que `--relevo` parece alumínio velho: não use.
- **Desligado** não tem relevo nenhum.
- **O terminal** é uma peça de canto redondo encaixada na moldura. Contorno, canto e vão são desenhados por cima (`.quadro::after`), em até 4px de cada lado: mais que isso cobre letra.

## Letra

- `--fonte-tela` em tudo; `--fonte-titulo` só no título de página e de janela; `--fonte-mono` só no terminal, na amostra dele, em teclas (`kbd`), em código dentro da conversa e nas mudanças da aba Código.
- `--letra-12`: barra, lateral, cabeçalho do painel, etiqueta. `--letra-13`: botão, campo, ajuda. `--letra-14`: texto de página. `--letra-16`: título de seção e caixa de escrever. `--letra-20`: título de janela. `--letra-24`: título de página.
- `--peso-normal` no texto, `--peso-medio` em rótulo e item, `--peso-forte` em nome, título e botão. A altura da linha é a que `pecas.css` já usa com aquele tamanho.
- Número que muda ao vivo usa `tabular-nums`, para não empurrar o vizinho. Nada em caixa alta.
- **Ainda não:** título de seção aparece em seis tamanhos; o detalhe do Mapa e as teclas estão fora da escala.

## Espaço e forma

- `--esp-2` e `--esp-4`: dentro de um grupo colado. `--esp-6` e `--esp-8`: ícone e texto, botões vizinhos. `--esp-10` e `--esp-12`: dentro de linha e cartão. `--esp-16`: laterais do cartão. `--esp-20` e `--esp-24`: entre blocos.
- Na dúvida entre dois, o menor. Fora da escala, só fio de 1px e margem de página.
- Canto: `--raio` na etiqueta, `--p-raio` no que se clica, `--raio-painel` no terminal, `--p-raio-cartao` no cartão e no que flutua, `--p-raio-janela` na janela, na caixa de escrever e no balão. Redondo só em rádio, chave e selo.
- Separe com tom, com um fio ou com espaço, um só. Divisa entre linhas usa `--fio`, que some nas pontas. Cartão dentro de cartão, nunca.
- `--sombra` só no que flutua: menu, janela, avisos. Camada só por `--camada-painel`, `--camada-pagina` e `--camada-aviso`.
- Tracejado quer dizer "não está de pé": encerrado, não instalada.

## Ícone

- `Pecas.icone(nome, lado)`: 12 em situação, seta que abre e botão do cabeçalho, 14 na lateral e em linha, 16 em botão, 20 em cartão de escolha, 24 em destaque. Não use outro lado. A grossura do traço sai do lado (`grossura`), para todos ficarem perto de 1 px.
- Todos os desenhos moram em `TRACOS` (`agentes.ts`). Desenho novo é do Lucide, copiado sem mudar, e diz uma coisa só: `fechar` fecha e `falhou` é situação, `engrenagem` é Configurações e `ajustes` são mais opções, `ampliar` é o painel e `ajustar` é caber na tela, `atualizar` lê de novo e `recomecar` reabre a sessão, `novaJanela` leva o terminal para uma janela e `voltar` o traz à grade.
- Ícone sozinho só quando o gesto é conhecido (fechar, ampliar, avisos, Configurações). No resto, leva palavra.
- Cada situação tem um desenho próprio, com a cor da classe `sit-*`. Não crie outro.

## Marcas das IAs

A marca diz qual IA está ali, e só isso: nunca vira logo do compasso nem sugere parceria. Moram em `marcas.ts`, em SVG local, e entram por `Pecas.icone('codex', 14)`.

**Decisão do dono (23/12/2026):** ícones fiéis e coloridos ("gostei dos icones, prioriza os com cor"). Havendo versão colorida, é ela; a de uma cor só quando a marca não tem outra. Vale para o app privado.

**Antes de publicar ou distribuir o compasso, rever:** a licença MIT vale para os arquivos, não para as marcas.

| Serviço                          | Na tela             | O que a regra do dono da marca diz (lida em 12/2026)                                                                                               |
| -------------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code, API da Anthropic    | `claude-color`      | [logo só com aprovação antes, por escrito](https://www.anthropic.com/legal/trademark-guidelines)                                                   |
| Codex, API da OpenAI             | `codex-color`       | [símbolo só em branco ou preto, arquivo oficial](https://openai.com/brand/)                                                                        |
| Antigravity                      | `antigravity-color` | [ícone de produto só com pedido aprovado](https://partnermarketinghub.withgoogle.com/brands/google/branding-guidelines/how-to-show-googles-brand/) |
| OpenRouter (planejado, issue 25) | ainda não aparece   | [pode, sem esticar, recolorir nem alterar](https://openrouter.ai/brand)                                                                            |
| TypeSafe, Jev (idem)             | ainda não aparece   | não achei página de marca                                                                                                                          |

- **Fonte:** [lobe-icons](https://github.com/lobehub/lobe-icons), MIT (`THIRD_PARTY_LICENSES`). Os selos neutros "Cl" e "Ag" e o símbolo branco da OpenAI, de antes, estão no commit `14b9c94`; voltar é trocar o `traco` da marca.
- **O nome vai junto,** escrito ou no `title`, e o leitor de tela o diz uma vez só: se o título já traz o nome ("Codex 2"), a marca fica muda.
- **Cor:** a do arquivo, nas três paletas e também no cabeçalho de quem chama. Não pinte com variável do tema.
- **Tamanho:** `colorido(escala, …)` encolhe cada desenho em volta do centro, para os três pesarem igual no mesmo lado.
- **`id` no SVG** (degradê, máscara, filtro) leva `{n}`, trocado a cada uso: repetido, um ícone perde a cor quando o primeiro está escondido.
- **Na lateral vai em toda linha** (pedido do dono, 23/12/2026): orquestrador, ajudante, avulso e, na missão, a do orquestrador dela. Recolhida, o agente troca a marca pelo sinal e o código.
- **Onde não vai:** nos cartões de agente do Mapa, onde ela cortaria o modelo. No cabeçalho do terminal ele fica ao lado do modelo, e some com ele quando aperta.
- Marca nova: leia a regra do dono antes, use a versão colorida e anote aqui e em `THIRD_PARTY_LICENSES`.

## Efeitos

Pedido do dono: o app tem efeitos, curtos e com motivo. Efeito novo precisa caber nesta tabela.

| Quando                                   | O que acontece                                             | Tempo             |
| ---------------------------------------- | ---------------------------------------------------------- | ----------------- |
| mouse em cima, clique, foco              | muda a cor; a tecla desce 1px                              | `--tempo`         |
| menu e avisos abrem                      | descem 6px e aparecem                                      | `--tempo-entrada` |
| janela e recado abrem; página troca      | sobem 8px e aparecem                                       | `--tempo-entrada` |
| Mapa, conversa e Configurações na frente | aparecem                                                   | `--tempo-entrada` |
| alguém chama                             | o cabeçalho e o contorno acendem; o botão da barra surge   | `--tempo-entrada` |
| alguém entrega ou falha                  | um fio corre pela base do cabeçalho e fica                 | `--tempo-entrada` |
| a chave liga                             | o miolo desliza                                            | `--tempo-entrada` |
| o dono arrasta um terminal               | ele fica a meia força, e uma linha pula para onde vai cair | na hora           |
| alguém trabalha                          | o halo do ponto, na lateral, respira duas vezes e descansa | `--tempo-vida`    |
| o pedido do clique não voltou            | um fio corre no botão até a resposta                       | `--tempo-espera`  |
| os limites das contas estão sendo lidos  | o ícone de atualizar gira, só com o quadro aberto          | `--tempo-espera`  |

- **Limites:** até 200 ms, uma vez só. As três últimas linhas são as únicas exceções; só a espera se repete, e acaba com ela.
- **Nada sem fim com a tela parada.** O halo respirando sempre custava um quinto de um núcleo do processador.
- **Em volta do terminal** só mudam cor e o fio do cabeçalho, e só quando a situação muda. Dentro dele, nada.
- Só se anima `opacity`, `transform` e cor. Largura, altura, posição, desfoque e sombra, nunca: refazem a página ou pesam.
- Mudança num elemento que fica usa `transition`. `animation` só no que nasce ou estava escondido, senão ela se repete quando a lista é redesenhada.
- "Reduzir movimento", do Windows, desliga tudo num bloco só de `tema.css`. Tempo novo não precisa entrar lá.

## A agulha

- **Na marca** ela aponta para quem precisa do dono. A conta é `apontarAgulha` (`bussola.ts`), e nenhum outro desenho gira para apontar.
- **Pequena**, ao lado do código, ela diz "quem comanda": só no orquestrador atual, no terminal, no cartão de quem chama (lateral) e no Mapa (`.agulha`). Na árvore da lateral, quem comanda é a primeira linha e se chama "orquestrador". Ajudante não tem desenho de papel.

| Situação                                                                                                                   | Para onde aponta                                    |
| -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| ninguém chama                                                                                                              | parada a 45°, como no ícone, sem amarelo            |
| um chama, com o terminal à vista                                                                                           | o meio do terminal dele                             |
| vários chamam                                                                                                              | quem espera há mais tempo                           |
| pergunta aberta da missão                                                                                                  | o orquestrador dela; sem hora, é a primeira da fila |
| o terminal não está à vista: outra missão, outro ampliado, linha "Fora da tela", ou Mapa, Início e Configurações na frente | o "precisa de você" da barra, que leva até ele      |
| na conversa: o orquestrador, sempre; o ajudante, sem a aba Agentes na frente                                               | o "precisa de você" da barra, que leva até ele      |

- Lateral recolhida não muda a regra. Ela gira de novo quando os terminais mudam de lugar ou de tamanho.
- Ela não fala com o leitor de tela: quem diz é o chamado.

## Como o app chama você

- **Um lugar forte por chamado: onde o dono vai responder.** É o terminal de quem chama, com cabeçalho e moldura em `--aviso-cheio`. Vários chamando, cada terminal acende o seu.
- Quando a agulha aponta para a barra, o lugar forte é o botão dela (`#chamada.forte`).
- No resto fala baixo: na lateral e no botão da barra só o ícone é `--aviso`; o selo da missão é cinza, com o "?". Não crie outro lugar.
- A pausa e a proposta de workflow têm um cartão cada na lateral, com a pergunta e os botões, que são neutros. As
  outras perguntas seguem numa linha só, e nenhuma aparece nos dois.
- O pedido de um agente para usar uma credencial do cofre tem o mesmo cartão neutro, no alto da lateral, e os botões também no sino,
  que é onde a Home e a lateral recolhida o mostram (`cofre-perguntas.ts`).
- A pausa diz a frente dela ("pausa do workflow · F3"; no painel da missão e no Mapa, junto da pergunta): o mesmo workflow
  usado duas vezes repete o texto. Vai na linha que já existe, sem aumentar o cartão.
- A exceção é a faixa acima da caixa da conversa, só para o orquestrador: diz a pergunta inteira e leva ao terminal, em `--aviso-fundo`, mais fraca que o botão da barra.
- A frase é sempre "precisa de você": "1 precisa de você" na barra, com o código e a pergunta ao lado.
- **Uma regra e uma conta, em toda a tela:** a pergunta aberta é do orquestrador (`comPergunta`), e quem precisa do dono se
  conta por `quantosPrecisam` (cada pergunta vale um, como na Home). Lateral, Início, Mapa, painel, menu da missão e a faixa
  da conversa dizem o mesmo.
- Pergunta aberta diz, em letra fraca, "vence em 12 min", "só você decide" ou "esperando você". A que o prazo decidiu é um
  aviso no sino, com a agulha e sem cor: não é alarme nem erro.

## Voz e nomes

- Frase curta, em português simples, com "você". Botão diz o que acontece ("Abrir terminal"), nunca "OK". Só a primeira letra é maiúscula; situação vai toda em minúscula.
- Erro diz o que houve e o que fazer. Vazio diz o que vai aparecer ali. Espera usa gerúndio: "Procurando…".
- Valor interno não chega à tela: "Sonnet, esforço alto", não "sonnet high"; "orquestrador novo", não "085-orquestrador-novo".

| O que é                    | Nome na tela                                                                                                                                                     | Não use                               |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| o que a pessoa paga        | assinatura                                                                                                                                                       | OAuth, plano                          |
| situação de agente         | as de `PALAVRA` (`agentes.ts`): precisa de você, falhou, interrompido, trabalhando, abrindo, na fila, esperando o limite, parado, entregou, não abriu, encerrado | travou, esperando você, saiu, fechado |
| missão                     | aberta, fechada; na lista, a fechada diz o que o clique faz: "clique para continuar"                                                                             | encerrada, parada                     |
| o que se abre e se vê      | terminal; sem orquestrador, terminal avulso                                                                                                                      | painel (só no código)                 |
| avulso sem IA              | Terminal de comandos                                                                                                                                             | PowerShell como nome                  |
| trabalho de um ajudante    | task                                                                                                                                                             | tarefa                                |
| IA neste computador        | instalada, não instalada; a do Claude, que se desliga no compasso: ligada, desligada, falta entrar                                                               | conectada                             |
| opção que já vem escolhida | Padrão                                                                                                                                                           | padrão, automático                    |

**Ainda não:** quase todas as palavras da última coluna aparecem em algum lugar do app.

## Peças

Em `src/renderer/pecas.ts` (o menu, em `pecas-menu.ts`) e `pecas.css`. Tela nova monta tudo com `Pecas.h` e estas peças, dentro de `.p-tela`:

| Precisa de                                           | Use                                                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| ação                                                 | `Pecas.botao`: `forte` na principal, uma por área; `perigo` na sem volta; `liso` para desistir    |
| ação só com ícone                                    | `Pecas.botaoIcone`, que exige o nome; `.botao-icone` só na lateral e no cabeçalho do painel       |
| ligar e desligar                                     | `Pecas.chave`; vale na hora, sem botão de salvar                                                  |
| escolher 1 entre 2 a 4, com explicação               | `Pecas.escolha`                                                                                   |
| escolher 1 numa lista                                | `Pecas.seletor`                                                                                   |
| trocar a cara da mesma tela (2 ou 3)                 | `.lado-vistas` (`lado.css`): botões colados numa caixa, com `aria-pressed`                        |
| abas dentro de uma tela                              | `.lado-abas` (`lado.css`): `role="tab"`, setas trocam; o escolhido é o de sempre, sem laranja     |
| escrever                                             | `Pecas.campo`, com nome em cima, ajuda e erro embaixo                                             |
| ajuste com nome e controle                           | `Pecas.linha`, dentro de `Pecas.cartao`                                                           |
| agrupar por assunto                                  | `Pecas.cartao`; para uma coisa só, sem cartão                                                     |
| título de página                                     | `Pecas.cabecalho`                                                                                 |
| estado curto ao lado de um nome                      | `Pecas.etiqueta`                                                                                  |
| ações de um item                                     | `Pecas.menu`                                                                                      |
| sair do app ou fechar um projeto                     | `Pecas.confirmar` e `Pecas.janela`: só esses abrem janela por cima (`design.test.ts` cobra)       |
| desfazer ou apagar o que tem volta                   | faz na hora e oferece "Desfazer" ali mesmo, com o teclado nele                                    |
| sim ou não na própria página                         | `PerguntaOk.confirmar`: o teclado em "Cancelar", `Esc` desiste                                    |
| o mesmo, com mais de uma saída ou algo para ler      | `PerguntaOk.decidir`: o primeiro botão é o que não perde nada, e o teclado começa nele            |
| o "não" que pede o que falta                         | `PerguntaOk.campoNao`: o campo abre embaixo da pergunta                                           |
| o que não abriu, até resolver                        | a caixinha no pé da lateral (`falhas.ts`), com o motivo e o botão que resolve                     |
| o que se consulta de relance na barra                | um `popover` preso ao botão, como `#avisos` e `#uso-quadro`: Esc, clique fora e foco de volta     |
| confirmar o que não se desfaz num terminal           | `perguntas.perguntar` (`pergunta-painel.ts`): no pé dele, foco em ficar, some se a situação mudar |
| campo, pergunta ou "Desfazer" numa missão da lateral | `LateralLugar` (`lateral-lugar.ts`): no lugar da linha ou embaixo dela                            |
| sim ou ainda não a uma pausa                         | `PerguntaOk.botoes` (`pergunta-ok.ts`), onde a pergunta já aparece                                |
| copiar um texto                                      | `copiarConferido` (`copiar.ts`): "copiado" só depois de reler a área                              |
| recado que some                                      | `avisar()` (`aviso.ts`), `'erro'` na recusa; erro de um campo fica junto dele, em `.p-erro`       |

- Não há peça para linha de lista, aba da barra, selo e abre-e-fecha. Siga `.agente` (`lateral.css`), `.aba` (`barra.css`), `.selo` (`lateral.css`) e o ícone `seta` que gira (`setinha`, em `lateral.ts`), e diga no PR que faltou a peça.
- Peça nova vai em arquivo próprio, como o menu em `pecas-menu.ts`.
- **Ainda não:** há três desenhos de abre-e-fecha.

## Estados

Peça ou tela nova só está pronta com os oito:

- **Mouse em cima** `--sobre`; **pressionado** `--apertado`. Todo `button` já ganha os dois; a tecla tem os dela (Relevo).
- **Foco:** contorno `--destaque`, pelo `:focus-visible` do tema. Em campo, e em caixa que envolve o campo, `--foco-campo`: a borda e um halo de 4px. Dê lugar a ele em caixa que corta o que passa.
- **Escolhido:** fundo `--superficie-alta` e letra `--texto`; se tem contorno, ele vira `--borda-ativo`. Com o mouse, `--escolhido-sobre` e `--escolhido-apertado`. Contorno laranja é só foco: senão ninguém sabe onde o teclado está. A aba à frente fica com o sublinhado laranja até o dono decidir.
- **Desligado:** `disabled`, sem relevo e apagado, e um texto por perto diz o motivo.
- **Carregando:** o clique muda algo na hora, com a palavra no gerúndio e `aria-disabled="true"`: o botão fica aceso, afundado e com o fio correndo, e não perde o foco do teclado.
- **Vazio:** uma frase e, se houver, a ação que preenche. Nunca área em branco.
- **Erro:** em `--erro`, junto de onde aconteceu, sem perder o que a pessoa escreveu.

**Ainda não:** reabrir conversa não responde ao clique; lateral sem missão fica em branco; "A missão não apareceu" sai em cinza.

## Telas

- **Barra:** uma só, para o que vale no app inteiro. O lado direito começa numa divisa (`--fio-em-pe`) e no **+**, que abre o mesmo menu da seta de "Nova missão" e não some nem anda. Ação de uma tela fica na tela. A exceção é a missão à vista: "Conversa | Terminais" e o menu dela ficam na barra, porque uma segunda barra tiraria linha dos terminais.
- **Abas da barra** (`barra.ts`): Home, projetos e Configurações, nesta ordem. A aba encolhe até 128 px; as que ainda não cabem vão
  para "mais N", que leva o "?" em `--aviso` se alguém ali precisa do dono. A que está em uso nunca some. Antes de esconder
  aba, a barra cede os enfeites (`.apertada`): versão, "Mapa" e o tempo dos limites; mais estreita, o nome na marca, "Home" e as
  barras dos limites. O texto da pergunta também ganha esses enfeites; com menos de 96 px ele sai inteiro, em vez de virar "O…",
  e "1 precisa de você" fica. Só no limite (até 840 px, com as Configurações atrás e pergunta aberta) o × da aba em uso dá o lugar ao nome.
- **Home** (`home.ts`): uma coluna de 860 px. Linha inteira clicável, com o nome, a pasta e, à direita, quem precisa do dono, quem
  trabalha e quantos estão abertos sem trabalhar; sem aba e com terminais abertos, a linha tem o × da aba. O que não se sabe
  fica sem número, nunca zero. Cada motivo de a pasta não servir tem a sua frase na linha. A recusa fica em `--erro` no alto da lista até o próximo pedido: ela diz o que fazer, e não pode sumir sozinha. Pasta nova é tela, e
  não janela (decisão do dono, 24/12/2026). O sino só entra na barra dela com um aviso do limite para mostrar.
- **Fechar um projeto** (`fechar-projeto.ts`): a janela de confirmar, com "Cancelar" (onde começa o teclado), "Manter trabalhando"
  e, em vermelho, "Encerrar 3 processos". O número muda com ela aberta.
- **Limites das contas, na barra:** discretos (`--texto-fraco`) até perto do teto. Encolhem antes de empurrar o vizinho, nesta ordem: o tempo, as barras; ficam os ícones, com um fio embaixo de quem está perto ou no teto. O lugar de "Conversa | Terminais" fica guardado quando ele some, para o + e o botão não andarem.
- **Projeto liberado** (usa a chave ou o endereço dos arquivos dele): uma frase em letra comum no Claude do quadro dos limites, sem cor nem selo na barra.
- **Uso no menu de abrir:** ao lado de cada IA, no nível de cima, a janela mais perto do teto (barrinha, % e tempo), com as cores da barra; sem leitura, nada. Entra pela `nota` do item (`usoNoMenu`, `uso.ts`).
- **Conversa:** texto em até 820 px de largura. O dono num balão à direita; o orquestrador sem balão, para tabela e código terem a largura toda. O painel ao lado tem de 300 a 720 px, e a conversa continua legível com 300.
  As abas dele são **Missão**, **Agentes**, **Arquivos** (os abertos no leitor e os citados na conversa) e **Código** (o que
  ainda não foi gravado no git: novo, mudado, apagado, renomeado ou conflito, com as linhas que entraram e saíram; só
  leitura). Na tela é "Código" e "mudanças", nunca "diff". Estreito, o painel aperta as abas e, se preciso, quebra em duas linhas.
  **Time** (só na missão com um) fica na aba Missão, entre o orquestrador e as frentes: uma linha por membro, com a marca da IA, o
  nome, a situação em palavra e uma frase. O botão (Chamar, Tentar de novo, Chamar de novo) fica na própria linha, e a recusa,
  embaixo dela; sem janela por cima (pedido do dono). Valor interno de modelo ou esforço não aparece: "Sonnet, esforço alto".
- **Lateral** (decisão do dono, 23/12/2026: "mais minimalistas e cada missão ser retrátil"): quem precisa do dono, depois as
  missões. Missão e agente têm duas linhas: o nome e, em `--texto-fraco`, uma coisa só (na missão, a situação mais importante;
  no agente, modelo e esforço). Frente, encerrado e número novo não entram nela: vão para Informações ou para o Histórico.
  - O sinal da situação fica à direita, em 12, com a palavra na dica e em `.oculto`. Só o de quem chama é `--aviso`.
  - Código e tempo ficam na dica e no foco do teclado (`.quem`); o dono pode pedi-los de volta, e são duas regras do CSS.
  - O escolhido é a linha mais funda à vista: o agente ou, com a missão fechada, ela. A missão à vista fica em `--peso-forte`.
  - A linha que liga os níveis é um fio de `--borda-media`. O nome da missão ocupa até duas linhas; o do agente, uma.
  - A largura muda pela borda (`role="separator"`), por cima dos terminais: eles recebem um tamanho só, ao soltar.
  - A missão fixada no topo leva o alfinete de 12, em `--texto-fraco`, ao lado do número; sem cor e sem rótulo à vista.
  - **Arquivadas** é uma linha recolhida no fim da lista, com a conta, em `--texto-fraco`; sem nenhuma, não existe. Aberta,
    cada uma tem o nome e "Trazer de volta".
  - **Renomear** é um campo no lugar da linha: `Enter` renomeia, `Esc` ou o × desiste.
  - **Arquivar** não apaga: acontece na hora, e onde a missão estava fica "Arquivei X", com "Desfazer". Se o orquestrador
    está aberto, antes a linha pergunta, dizendo o que fecha, com o teclado em "Manter na lista" e botões neutros.
- **Histórico:** um `popover` preso ao botão do pé da lateral, ao lado dela. Lista longa mostra um tanto por vez, com "Mostrar
  mais", e fechada não deixa nada na página.
- **Sem janela no dia a dia** (pedido do dono): fechar ajudante ou avulso e recomeçar a sessão perguntam no pé do próprio
  terminal; o "Detalhes" do que não abriu abre na própria caixinha; "Informações" é um bloco no fim da aba Missão; o nome
  de uma missão arquivada é recusado no próprio Início, com "Trazer de volta".
- **O que não abriu** fica no pé da lateral, nunca sobre um terminal: ali não cobre a linha onde se digita nem tira coluna. Só
  o fio, o ícone e o título são em `--erro`: "precisa de você" continua mais forte. Recolhida, vira um selo com a conta.
- **Painel:** cabeçalho de uma linha. Quando aperta, some o modelo e, ao lado de uma palavra como "precisa de você", a
  setinha ↵; depois o tempo e a setinha em todos; por último o "⋯". Situação, código e nome ficam. Ação do terminal que não
  cabe em ícone conhecido vai no "⋯" dele, em quatro grupos: Conversa (ou Texto, sem conversa gravada), Quem faz, Janela e
  Avançado. O que não se aplica não aparece.
- **Terminal em janela própria** (`janela-terminal.*`): o cabeçalho dele é a barra da janela, na altura de `--barra`, sem
  outra em cima. Tem a situação, o "⋯" e "Trazer de volta", com palavra; fixar, ampliar, ↵ e o × de fechar são da grade e não
  aparecem. O lugar dele na grade (`em-janela.ts`) é uma página em `--fundo` com uma frase e dois botões neutros; o teclado cai
  em "Mostrar a janela". Quem chama acende nos dois: na janela é onde se responde, e na grade é o caminho até ela.
- **Quem espera na fila** (`fila.ts`): o clique dá a ele um lugar na grade, com a mesma página do terminal em janela própria: a
  task, o lugar, o motivo e os botões neutros "Abrir agora", "Tirar da fila" e "Esconder". A pergunta de tirar fica na própria
  página, com o teclado em "Manter na fila" e `Esc` para desistir; sem janela por cima (pedido do dono). O "⋯" só tem o que é da
  grade. Quando ele abre, o terminal entra no mesmo lugar.
- **Fechar o app** (`saida.ts`): a janela de confirmar de sempre. O corpo diz os tipos e quem para no meio; o total vai no botão
  de perigo ("Encerrar 6 processos"), e os dois mudam com o aviso aberto. Sem nada aberto, não aparece.
- **Busca no terminal** (`busca.ts`): flutua no canto do painel e não tira linha dele. As achadas têm contorno cinza e a da vez,
  branco (`BUSCA_CORES`, em `tema.ts`): amarelo ali pareceria chamado.
- **Faixa do ditado** (`ditado-faixa.ts`): flutua no alto do terminal, à direita, e desce se a busca está aberta: embaixo
  cobriria a linha em que se digita. Na conversa, fica acima da caixa. Com o destino fora da vista, vai ao alto da página e
  diz "Para A12". Só a falha é em `--erro`; gravar não tem cor, quem mostra é o nível.
- **Página** (Início, Configurações): `Pecas.cabecalho` e uma coluna. **Lista com detalhe** (Mapa): o detalhe à direita, sem cobrir a lista.
- **Página que se salva** (Quem faz cada tarefa): só quando um ajuste depende de outros e não dá para valer na hora. Uma barra
  no pé da página, que não some ao rolar, diz o que falta salvar, com Descartar e Salvar; sem isso nem um recado, ela não existe.
  A linha nova ou mudada leva uma etiqueta neutra. A recusa abre a linha e fica no campo. Sair não pergunta: o que falta
  salvar fica de rascunho, e a barra diz ao voltar. "Descartar" vale na hora, com "Desfazer" na mesma barra. Com o Salvar a
  caminho, a recusa que chega depois vira aviso.
- **Liberar um projeto** (Cobrança): a pergunta abre dentro do cartão, no lugar do botão, com o foco em Cancelar; `Esc` desiste.
  Voltar à assinatura não pergunta. O aviso do sino leva a chave, sem cor: nada parou, e ninguém espera o dono.
- **Página de uma IA** (`config-ia.ts`, igual para todas; o que cada uma tem vem da tabela dela, como `config-ia-claude.ts`,
  e o texto que se repete, de `config-ia-comum.ts`):
  dentro de Suas IAs, com o caminho no alto. O que vale "só no compasso" vem separado do
  que muda "no computador inteiro". Nada abre janela: o que roda um comando leva ao terminal, no projeto, e a pergunta antes de
  desligar aparece na própria página, com o teclado em Cancelar e Esc para desistir. Diz "assinatura", nunca "OAuth". Sem saber da conta,
  diz que não deu para conferir, e "Entrar" fica sem destaque. Os limites são as barras do quadro da barra de cima. Modelo tirado da lista fica no lugar, em `--texto-suave`, com "Pôr de volta".
- **Contas a mais** (`config-ia-contas.ts`, só no Claude e no Codex): com uma conta, a página não muda, e a entrada é um item no
  "⋯". Com mais de uma, "Contas" toma o lugar de "Assinatura" e de "Limites da conta": uma linha por conta, com o nome, as marcas,
  os limites, os tetos e o "⋯" dela. Adicionar, renomear e tirar abrem na própria página; tirar começa em Cancelar e diz os
  projetos que mudam. Com terminal aberto na conta, a mesma pergunta lista todos, cada um com "Ir até ele", e o botão vira
  "Fechar tudo e tirar". "Entrar de novo" também: avisa, na linha, para sair da outra conta no navegador. "Levar o que eu já configurei" (`config-ia-levar.ts`) é uma caixa marcada ao adicionar e um item no "⋯" das
  outras contas; o que iria, o que foi e o que não foi abrem na linha da conta, só com nomes, e trocar um arquivo pede marcar
  aquele. Na lista inteira, o item e o campo que podem ter uma senha levam a etiqueta "pode ter senha"; o aviso sobre senha sai uma vez só (o do servidor, quando vem). Servidor que não sabe levar não mostra nada disso. "Falta entrar" e "mesmo login" (nas duas, sem apontar uma) são em `--erro`, com o motivo e o que fazer, iguais na conta, no projeto e no
  Início (`ContasIa.problema`). O texto fala do assunto do
  projeto, nunca de folga: **nada na tela sugere trocar de conta por causa do limite.** Na barra e no quadro, o nome da conta só
  sai na IA com mais de uma: o da missão à vista ou, sem ela, o do projeto. Apertada, a barra tira o nome antes das barrinhas.
- **Quem faz, no Início** (`inicio-time.ts`): só existe se há time que valha no projeto. Escolhido um, a placa vem recolhida, com quem
  vem e o gasto; o que muda só desta vez abre nela, uma linha por membro, sem janela. Com algo que impede de começar, ela já vem
  aberta, com o motivo no membro. O que se muda ali não grava no time, e a placa diz isso, com "Voltar ao time".
- **Workflows** (`config-workflows.ts`): a página tem telas dentro, com o caminho no alto ("Workflows › nome"). Uma placa por passo;
  os que andam juntos, lado a lado, com um fio à esquerda; a pausa é uma linha própria entre eles, com `--borda-ativo`, sem
  amarelo, porque ali ninguém chama. O amarelo só entra no que o dono decide naquela tela: o aviso antes de aprovar. A decisão
  fica numa barra no pé, como na página que se salva, e a recusa do servidor aparece nela. A pausa que some numa proposta vem
  primeiro, em `--erro`. "Usar" abre o formulário embaixo do botão; apagar vale na hora, com "Desfazer" (só o que está com
  erro, que não volta, pergunta antes); no histórico, o texto da versão abre na linha. O "não" de uma proposta abre na barra.
- **Editor de workflow** (`workflow-editor.ts`): é uma página que se salva, com a barra sempre à vista. Cada passo é uma placa que
  abre e fecha; fechada, mostra o número, o nome e as etiquetas neutras "junto com o anterior" e "para e pergunta". As setas de
  subir e descer ficam à vista, porque se usam várias vezes seguidas; duplicar e tirar vão no "⋯". O que quase nunca muda fica
  em "Mais opções", que fechado resume o que há dentro. A recusa abre o passo e põe o teclado no primeiro campo errado. Nenhum
  YAML aparece ali; ele só existe em "Editar o texto" e "Ver o arquivo".
  Sair guarda o rascunho, e a lista o mostra com "Descartar" e "Continuar". Descartar e tirar um passo valem na hora, com
  "Desfazer". Um rascunho por vez: abrir outro leva ao que falta salvar e diz por quê. O que não tem volta se pergunta na barra,
  com o teclado em continuar: trocar entre formulário e texto com algo por salvar, salvar sem os comentários e gravar por cima
  do que mudou por fora, que mostra a diferença ali, com rolagem própria. Mudou algo no formulário, a pergunta sai.
- **Texto de fora** (workflow do projeto, proposta de agente): só como texto, com as quebras dele, sem link nem formatação.
- **Janela:** o dono não gosta de janela por cima. Ficam só sair do app e fechar projeto, e, por ora, "Detalhes do terminal" e
  "Arquivos citados". O resto cabe no lugar (menu, campo, pergunta na página) ou dá para desfazer.
- Cada tela tem um jeito visível de sair, mais o `Esc` em janela e menu.
- Nome cortado tem o texto inteiro no `title`. Pergunta para o dono aparece inteira em algum lugar a um clique.
- **Barra com a aba das Configurações:** o nome das abas não some. O texto da pergunta cede primeiro (em qualquer barra).
  Depois, até 1500 px com pergunta aberta, as barras dos limites; até 1240 px, também o nome na marca, a versão e o texto
  "Mapa"; até 1000 px, as folgas e o lugar do seletor coberto. Com a aba atrás e o seletor à vista, até 1000 px a pergunta
  vira só a conta; até 840 px, some " precisa de você" (ficam ícone e número). Nenhum botão some.
- Confira em 1920x1030, 1280x720 e 800x500.
- **Ainda não:** Configurações tem três jeitos de fechar; em 800 de largura o detalhe do Mapa corta a árvore.

## Acessibilidade

- Texto com contraste de 4,5:1 nas três paletas. `config.test.ts` confere texto, situações, contorno e foco sobre os fundos de sempre; cor nova sobre fundo novo, confira você.
- Contorno que sozinho mostra onde clicar usa `--borda-forte` ou `--borda-botao`, os dois com 3:1 ou mais: os outros são fracos demais para isso.
- Sobre o fundo do escolhido e do mouse, `--texto-fraco` não chega a 4,5:1: ali o tempo e a conta usam `--texto-suave`.
- Nada só pela cor: situação tem desenho e palavra, nem que seja em `.oculto` para o leitor de tela.
- O terminal segura o Tab, que é do programa de dentro. Por isso o ativo é o primeiro na ordem do Tab (`reading-order`, em
  `paineis.css`): `F6` e Tab chegam aos botões dele.
- Tudo se faz pelo teclado. O escolhido leva `aria-current`, o que abre leva `aria-expanded`. Lista que se redesenha usa `redesenhar()` e `data-k`, para o foco não sumir.

## De propósito, não "conserte"

Cores escritas em `tema.ts` (o xterm exige); terminal sem foco mais apagado e cinza em quem entregou; traço mais grosso nos ícones de situação; selo de falha quadrado e de pergunta redondo.

## A decidir com o dono

| Assunto        | Até lá                                                                                                                           |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Quanto laranja | foco, agulha e etiqueta do orquestrador e aba à frente; o único uso novo é a linha de onde o terminal arrastado cai (23/12/2026) |
