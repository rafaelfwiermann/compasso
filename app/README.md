# App do compasso (Electron + TypeScript + xterm.js + node-pty)

O app desktop do compasso: o orquestrador e os ajudantes lado a lado, cada um com o Claude Code **inalterado** (o
`claude.exe` nativo, num ConPTY). Missões e tasks são do núcleo (`..\nucleo`); o desenho está em `..\docs\arquitetura-v2.md`.

## Build

Pré-requisitos: Windows, Node 22+ e Claude Code (npm, instalador oficial ou winget).
Rode com o app fechado (o `npm ci` recria o `node_modules`).

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File app\build.ps1             # npm ci, binário do Electron, lint, compilação, testes
powershell -NoProfile -ExecutionPolicy Bypass -File app\build.ps1 -Autoteste  # + checklist do spike no app real
```

## Rodar

No dia a dia, `nucleo app` (ver o README da raiz). Sem o núcleo, para mexer na tela:

```powershell
cd app
npm start                                  # pergunta a pasta do projeto
npx electron . --pasta C:\caminho\projeto  # abre direto na pasta
```

O `claude` de todos os painéis é o que o `src/main/claude.ts` achar, nesta ordem: `COMPASSO_APP_CLAUDE` (troca o
executável; tem de ser o caminho de um arquivo), o primeiro `claude` do PATH (se for o `.cmd` do npm, vale o `.exe` do
pacote), o instalador oficial (`%USERPROFILE%\.local\bin`) e o winget. O `preparar.ps1` segue a mesma ordem.

Aberto pelo `nucleo app` a partir de um atalho, sem terminal, não fica janela preta: a saída vai para
`~\.compasso\app.log` (dev: `~\.compasso\dev\app.log`).

Pelo `nucleo app`, a janela confere antes o Claude Code e a conta, em menos de meio segundo; se falta algo, mostra
a tela "Vamos começar" (o que ela faz está no README da raiz). É outra página, `primeira.html`, na mesma
janela; pronta, dá lugar à Home. O terminal dela é o mesmo dos painéis, e `F6` leva o teclado dele aos botões e de volta.
Para testar a instalação sem baixar nada, `COMPASSO_APP_INSTALADOR` troca o endereço do instalador, e só aceita
`http://127.0.0.1:<porta>/<arquivo>`.

## Missões e lateral

Um projeto tem quantas missões quiser, cada uma com um orquestrador e seus ajudantes (à vista, os que couberem). Usar uma só é
o normal e não pede passo a mais. Pelo `nucleo app`, `-missao "<nome>"` abre ou cria a missão.

Com a fila de ajudantes ligada (Configurações, Ajudantes), quem espera para abrir aparece na missão dele com o lugar e o
motivo (na dica e com o foco do teclado), e a missão diz "2 na fila" se ninguém nela trabalha. O clique põe, na grade, o lugar
do terminal dele com a espera: a task, o lugar e o motivo, "Abrir agora", "Tirar da fila" (que pergunta ali mesmo, com o
teclado em "Manter na fila"; o × do cabeçalho faz a mesma pergunta) e "Esconder", que só tira o lugar. Nada abre por cima.
Quando ele abre, o terminal entra no mesmo lugar, e o teclado só vai para ele se já estava ali; na conversa, o lugar aparece na
aba Agentes. No Mapa, o cartão dele diz "na fila". Passado o tempo do aviso, a lateral diz há quanto ele espera, no lugar do modelo.
Quem sai da fila sem abrir (você ou o orquestrador tirou, o app foi fechado) vai para o Histórico como "não abriu",
sem aviso de falha; o título e o Mapa dizem o motivo.

Ajudante que parou sem entregar porque o app, o servidor ou o computador fechou aparece como **interrompido** (não como
"falhou"), com "interrompido · retomar" na linha; o clique reabre a mesma conversa, e ele espera a sua mensagem. Quem deu
erro sozinho segue "falhou", e quem você ou o orquestrador fechou, "encerrado". O × de um ajudante que ainda não entregou
avisa antes.

**Perguntas no próprio painel:** fechar um ajudante ou um avulso vivo e "Recomeçar a sessão" perguntam no pé do terminal
dele, sem janela por cima, com o teclado em ficar; `Esc` desiste e o teclado volta para onde estava. Com outro painel
ampliado ou na conversa, o app leva até o painel. Se a situação muda antes da resposta (entregou, saiu), a pergunta some,
com um aviso, e nada se faz.

**Fechar o app** com algum terminal aberto pergunta antes: de que tipo eles são, se algum ajudante para no meio e, no botão
vermelho, quantos processos vão encerrar. `Esc` ou Cancelar volta para onde você estava, sem mexer em ninguém. Se a tela não responde em 3 s, quem
pergunta é o Windows; desligar ou reiniciar o computador não espera resposta.

**Ao abrir**, aparece a última missão usada (orquestrador aberto, task pedida ou resposta sua a uma pergunta; a arquivada
não conta) e só o orquestrador dela retoma a conversa. Clicar em outra missão na lateral a mostra e retoma o orquestrador
dela; a setinha só abre e fecha a lista. Ajudante e avulso nunca voltam sozinhos.

A lateral tem no alto o botão "Nova missão", depois quem precisa de você (com a pergunta) e as missões. No pé, o Histórico.

- **Missão**: uma linha com a IA do orquestrador, o nome, quantos estão abertos, o "⋯" e, embaixo, a situação mais
  importante ("3 trabalhando", "1 precisa de você", "aberta", "clique para continuar"). O clique a leva à vista; a setinha só abre e fecha. O botão ao
  lado de "Missões" recolhe ou abre todas. Missão nova nasce aberta, e o que você fechou continua fechado ao reabrir o app.
- **Aberta**, mostra o orquestrador e, um nível para dentro, os ajudantes e os terminais avulsos: a IA, o nome, o modelo e o
  esforço, e à direita o sinal da situação. Código, tempo e o nome inteiro ficam na dica; código e tempo aparecem também no
  lugar do modelo quando a linha tem o foco do teclado. Terminal avulso fora de missão fica em "Sem missão", no fim.
- **"⋯" da missão**: o mesmo menu da barra (abaixo, em "Conversa e terminais"). "Informações" leva à aba **Missão**, ao
  lado da conversa, com o teclado no bloco delas, no fim da aba. **Renomear** troca a linha da missão por um campo: `Enter`
  renomeia, `Esc` ou o × desiste.
- **Fixar no topo** e **Soltar**, no "⋯": as fixadas vêm primeiro, na ordem em que foram fixadas, com um alfinete ao lado
  do número. É aparência: vale só na lateral e fica guardado neste computador, por projeto.
- **Arquivar**, no "⋯", tira da frente uma missão que acabou: ela sai da lateral, do Início, do Mapa e dos avisos, e os
  painéis dela somem. Nada é apagado, e onde ela estava fica "Arquivei <nome>", com **Desfazer**. Com o orquestrador aberto,
  a lateral pergunta antes, na linha, dizendo que ele fecha (o "Desfazer" não o reabre; o clique na missão, sim). O servidor
  recusa com agente trabalhando, abrindo ou na fila, e a frase dele aparece; terminal avulso na missão a tela recusa,
  dizendo qual fechar. Com servidor antigo, o item não aparece.
- **Arquivadas**: no fim da lista, recolhidas, com quantas são e **Trazer de volta** em cada uma. No Início, o nome
  de uma delas é recusado ali mesmo, com **Trazer de volta**. Recolhida a lateral, a seção não aparece.
- **Histórico**: frentes paradas e concluídas e agentes encerrados, por missão, com busca por código, nome, situação, modelo
  ou etapa, sem ligar para acento. Clicar num encerrado reabre a conversa. Mostra 30 encerrados por missão, e mais 30 a pedido.
- **Largura**: arraste a borda, ou use as setas do teclado com o foco nela (`Home` e `End` vão ao mínimo e ao máximo). Dois
  cliques ou `Enter` voltam ao padrão; `Esc` desiste. Os terminais só mudam de tamanho ao soltar. Fica guardada neste
  computador.
- **Recolhida**, fica só com os ícones, e mostra quem está na missão à vista.

A agulha da marca aponta para o terminal de quem precisa de você; com vários, para quem espera há mais tempo. O cabeçalho
desse terminal fica todo amarelo. Se ele não está à vista (outra missão, outro terminal ampliado, ou Mapa, Início e
Configurações na frente), a agulha aponta para o "N precisam de você" da barra, que acende e leva até ele. O orquestrador
tem uma agulha pequena ao lado do código. Com "reduzir movimento" no Windows, a agulha muda sem girar.

A barra de cima é uma só: a marca, o botão que recolhe a lateral, as abas (Home e projetos abertos), uma divisa, o **+** ("Nova missão ou
terminal": o mesmo menu da seta de "Nova missão", aberto logo abaixo dele, com as IAs em cima e, em "Abrir", Arquivos,
Terminal de comandos e Navegador), os limites das contas, "Conversa |
Terminais" e o menu "⋯" da missão à vista, "Mapa", o "N precisam de você", a versão, os avisos e, por último,
Configurações. Onde não há botão, ela arrasta a janela. Abaixo de 1000 px de largura somem o nome da marca, a palavra
"Mapa" e a versão; os limites encolhem antes (some o tempo, depois ficam só os ícones).

**Limites das contas:** um botão com o ícone de cada IA instalada, duas barrinhas (5 horas em cima, semana embaixo) e quanto
falta para renovar a janela mais perto do teto. A 10 pontos do teto a IA fica em amarelo; no teto, em vermelho. Número velho
ou sem leitura fica apagado, com o motivo ao passar o mouse. O menu do **+** e da seta mostra, ao lado de cada IA, a %
e o tempo da janela mais perto do teto; sem leitura, nada. O teto não impede abrir terminal. O clique abre o quadro: cada janela com o % usado e a marca do
teto, o botão de atualizar e "Ajustar tetos", que leva à página da IA ou, com mais de uma, a Suas IAs: cada uma tem os seus tetos. Limite de um modelo só aparece no quadro e não conta na barra nem no aviso, a não
ser na IA que não tem outro (o Antigravity). Abrir o quadro já pede a leitura nova, com os números de antes à vista
enquanto ela vem; o servidor não lê a mesma IA duas vezes em menos de 30 s. Sem IA instalada, com a opção desligada ou com servidor antigo, o botão não existe.

O orquestrador sem nada rodando diz "parado", com o tempo desde o fim do último turno, no painel Missão, na lateral, no Mapa e
no cabeçalho do terminal. Enquanto o Claude Code carrega ou mostra um aviso de abertura, ele diz "abrindo".

O × no cabeçalho de um ajudante o fecha: direto se já entregou ou o processo saiu; senão (ou se foi reaberto) pergunta, no próprio painel.

Os terminais formam uma grade de até 4 colunas, todos do mesmo tamanho, o orquestrador no alto à esquerda; a última fila
incompleta divide a largura toda. Ficam à vista os que couberem com pelo menos 50 colunas por 12 linhas de texto (no
máximo 12), e entre as grades possíveis vale a mais perto de 72x24. A conta usa o tamanho da área e da letra, e se refaz
quando um dos dois muda. Quem não cabe segue rodando na linha "Fora da tela"; nunca sai o ativo nem quem precisa de você.

### Mudar um terminal de lugar

Segure o cabeçalho de um terminal, arraste e solte: uma linha mostra onde ele vai cair, e os outros andam. Soltar na metade
esquerda de um terminal põe antes dele; na direita, depois (numa coluna só, em cima e embaixo). `Esc` ou soltar fora da
grade cancela. Vale para orquestrador, ajudante e avulso; ampliado ou sozinho, não se arrasta, e fixado na lateral o
orquestrador fica onde está. Pelo teclado, "Mover para antes", "Mover para depois" e "Voltar à ordem padrão", no menu "⋯".

A ordem é de cada missão e continua ao reabrir o app. Terminal novo entra no fim; ajudante reaberto volta ao lugar dele; quem
vem da "Fora da tela" continua tomando o lugar de quem sai. Terminal avulso não sobrevive ao fechar, nem o lugar dele. São
lembrados até 40 terminais por missão e 50 missões. Nenhum terminal muda de tamanho durante o arraste; ao soltar, só quem
entra ou sai de uma última fila esticada.

### O menu "⋯" de cada terminal

Todo terminal tem, no cabeçalho, o "⋯" e, ao lado dele, a setinha ↵, que põe o cursor no terminal e desce a rolagem até o
fim. O que não se aplica a um terminal não aparece no menu dele.

- **Buscar neste terminal** (`Ctrl+Shift+F`): uma caixa no canto do painel, por cima do texto, com quantas vezes achou. Começa
  da mais recente; `Enter` ou seta para cima vai à anterior, `Shift+Enter` ou seta para baixo à próxima, `Esc` fecha. Procura
  no que o terminal guarda (5000 linhas). O `Ctrl+F` fica com o programa de dentro: no Claude Code ele anda o cursor.
- **Copiar a conversa** (pedidos e respostas) e **Copiar com ferramentas** (também o que cada uma recebeu e mostrou): a
  conversa inteira, da transcrição, não só o que está na tela. Nos agentes, mesmo encerrados, e no Claude avulso aberto. Nos
  outros, **Copiar tudo**, que leva o texto do terminal.
- **Detalhes**: IA, modelo e esforço da abertura, task, pasta (a de verdade, se o ajudante trabalha numa cópia) e desde quando está aberto.
- **Pausar para poupar memória** (orquestrador e ajudantes do Claude): encerra o processo, com a conversa guardada, e devolve a
  memória; o número ao lado é a memória física que ele e o que abriu usam agora. Quando não dá, o item fica apagado com o
  motivo embaixo (trabalhando, pergunta aberta, segundo plano, texto não enviado, limite, ditado gravando…). O painel fica no
  lugar, com a placa "Pausado há X" e **Continuar**; enquanto o pedido não volta, o que você digita fica guardado e vai para a
  caixa dele, sem o Enter. Pausado não conta como trabalhando nem pede você; olhar a missão ou clicar nele não o traz de volta.
  Ao reabrir o app ele continua pausado. Terminal avulso, Codex e Antigravity não têm o item.
- **Recomeçar a sessão**: fecha a IA e abre de novo na mesma conversa, no mesmo lugar, depois de perguntar. O ajudante segue
  dono da task, o orquestrador não recebe aviso, e quem estava no meio do trabalho continua sozinho. O orquestrador e o
  avulso esperam você. Sem conversa gravada para retomar, nada é fechado. Codex e Antigravity não têm o item: o app não sabe
  qual conversa está aberta neles.

Com o servidor ou o lado principal antigos, copiar a conversa e recomeçar somem ou pedem para fechar e abrir o compasso.

O "⋯" do orquestrador tem também **Fixar na lateral**: ele ocupa a coluna da esquerda, de cima a baixo, e os
ajudantes dividem o resto pela mesma conta, com a "Fora da tela" embaixo deles. A coluna tem a largura de uma coluna da
grade com todos; com um ajudante, metade; sem nenhum, tudo. Vale para todas as missões e continua ao reabrir o app; vem solto. Se
alguém ficasse com menos de 50 colunas por 12 linhas, a grade comum volta sozinha até haver espaço, e o menu diz "falta
espaço". No mesmo menu, "Ampliar".

### Um terminal em outra janela

**Abrir em nova janela**, no "⋯" de qualquer terminal, leva o terminal para uma janela só dele, em outro monitor por exemplo. O
processo é o mesmo, e o histórico vai junto. Na janela, o cabeçalho do terminal é a barra dela, com a situação, o "⋯" (buscar,
copiar, detalhes, recomeçar) e **Trazer de volta**. Copiar, colar, imagem, link e `Ctrl+Shift+F` funcionam igual; `F6` leva o
teclado do terminal ao "⋯" e de volta.

- **Na grade**, o lugar dele fica guardado e diz "Este terminal está em outra janela", com "Mostrar a janela" e "Trazer de
  volta". O clique nele na lateral, o "precisa de você" e a setinha ↵ também levam à janela.
- **O ×** da janela só devolve o terminal à grade: nada para. Quem chega ao fim continua na janela, com o que disse; quando o
  painel sairia da grade (ajudante fechado, avulso fechado, missão arquivada), a janela fecha junto.
- **Fechar o projeto ou o app** pergunta como sempre, e as janelas vão junto. Ao abrir o app de novo, os terminais voltam na grade.
- **Lugar e tamanho** da última janela ficam guardados; se o monitor sumiu, abre no meio do principal. A segunda abre um
  degrau abaixo da primeira.
- Com o lado principal antigo, o item não aparece: feche e abra o compasso.

## Quando algo não abre

Uma caixinha no pé da lateral diz o que não abriu, por quê e o que fazer, e fica até abrir ou você fechar. Vale para o
orquestrador, os ajudantes, os terminais avulsos e o servidor do compasso.

- **Tentar de novo** abre só aquilo, uma vez, mesmo com dois cliques. Se a coisa abrir por outro caminho, o aviso some.
- **Conversa que não existe mais**: no orquestrador o botão é "Começar do zero", e nada começa sem ele; no ajudante é "Ir ao
  orquestrador", que é quem pode delegar a task de novo.
- **Servidor fora do ar**: a janela não fecha mais. O app segue tentando religar o servidor que caiu; na partida, espera o botão.
- **Detalhes** abre, na própria caixinha, a parte técnica, com "Copiar"; chaves e senhas saem dela. `Esc` fecha.
- **Quem o servidor não conseguiu abrir**: o item diz o motivo que o servidor deu. Sem motivo (servidor antigo, ou só o prazo
  estourado), diz "Não ficou pronto a tempo".
- **Caiu logo ao abrir**: orquestrador e ajudante que saem com erro nos primeiros 15 s, antes de o Claude dar sinal, abrem de
  novo sozinhos, uma vez, 15 s depois. É o que acontece quando o Claude Code se atualiza bem nessa hora. Até lá aparecem como
  "abrindo"; o aviso só vem se caírem outra vez. Quem você fechou, ou em cujo terminal digitou, não volta sozinho. Se o
  Claude Code ainda nem está no lugar, o app espera por ele, até 30 s.
- "Fechou logo em seguida" vale para quem sai com erro em até 15 s, ou sem erro em até 3 s.
- Aparecem duas de cada vez (uma em janela baixa), e o resto em "Mais N". Com a lateral recolhida, fica um selo com a conta, e
  a falha nova também sai num recado de 8 s, como com as Configurações na frente.

Ao abrir o app, a mesma caixinha diz "Abrindo 1 de 2" e some quando tudo abre. A recusa de um clique ("já tem O1 vivo") continua
sendo só um recado.

## Conversa e terminais

A missão à vista tem duas caras, trocadas pelo controle **Conversa | Terminais** da barra ou por `Ctrl+Shift+T`. É a mesma
sessão: trocar não reinicia nada, e nenhum terminal muda de lugar na página.

- **Conversa**: as mensagens do orquestrador e a caixa de escrever. Ao lado, um painel com as abas **Missão** (orquestrador,
  frentes com etapas, perguntas abertas), **Agentes** (os terminais dos ajudantes e avulsos, na mesma grade, sem o
  orquestrador), **Arquivos** e **Código** (abaixo). O botão no canto fecha e abre o painel. Ele começa aberto em Missão, que não mexe no tamanho dos terminais;
  em janela com menos de 1000 px, começa fechado.
- **Time**: na missão com um time, a aba Missão tem um bloco entre o orquestrador e as frentes, com cada membro pelo nome e
  pela IA: abrindo, na fila (com o motivo), trabalhando, entregou, não abriu (com o motivo), entra depois ou esperando o limite.
  **Chamar**, **Tentar de novo** e **Chamar de novo** (fechado sem entregar) ficam na linha; a recusa aparece embaixo dela, com o
  que fazer. Clicar na linha abre o terminal do membro.
- **O que o compasso escreve** na conversa (a pergunta de abertura ou reabertura e os avisos das tarefas) aparece como recado do
  compasso, em palavras, sem nome de ferramenta, e não como mensagem sua. O que o compasso recusa porque ainda não é a hora
  (esperar o seu ok, a vez de um passo) aparece na ação como "ainda não feita", e não como falha.
- **Pergunta e permissão** se respondem no terminal: "Responder no terminal", "Ver no terminal" e o "precisa de você" da barra
  levam ao orquestrador ampliado, e "Voltar à conversa" toma o lugar de "Conversa" na barra. Ajudante que chama aparece na aba
  Agentes.
- **A pausa de um workflow e a proposta** têm botões onde a pergunta já aparece (lateral, painel Missão e Mapa):
  "Pode seguir" e "Ainda não"; na proposta, também "Ver os passos". "Ainda não" abre o campo do que falta embaixo da
  pergunta, ali mesmo (`Esc` desiste). Se a pergunta deixa de esperar com o campo aberto, a tela diz, e o que você escreveu
  vai para a caixa da Conversa, sem enviar. Também dá para responder na conversa.
- **Orquestrador pausado**: a caixa diz isso antes, e enviar o traz de volta e entrega a mensagem. Se ele não voltar, ela
  continua na caixa.
- **Quando a caixa não envia**: com texto, menu ou pergunta aberta no terminal, ou quando não dá para saber. Tecla que não
  deixa texto lá, e texto digitado e apagado até o fim, não seguram. A mensagem recusada continua na caixa, e "Ver no
  terminal" leva até lá.
- **O que fica guardado**: vista e aba, por missão. Na recarga, tudo volta. Ao abrir o app, vale "Abrir a missão em", nas
  Configurações; a aba do painel é sempre a última.
- **Tamanhos**: atrás da conversa o orquestrador não muda de tamanho, nem abre em outro. Os ajudantes mudam de largura ao
  entrar na aba Agentes e ao sair dela.
- **Menu "⋯"**, o mesmo na lateral: Informações, Ver no Mapa, Abrir terminal nesta missão, Renomear, Copiar código,
  Fixar no topo (ou Soltar), Arquivar e Reorganizar a tela. Com alguém que entregou pronto,
  há também **Guardar como time**, que as arquivadas têm num "⋯" próprio.

Com o servidor ou o lado principal antigos, a missão abre em terminais, e a conversa diz para fechar e abrir o compasso.

### Arquivos e Código ao lado

- **Arquivos**: os abertos no leitor e, embaixo, os citados na conversa desta missão que existem no disco, do mais novo
  para o mais velho, sem repetir. Só entra o que a conversa já carregou na tela.
- **Código**: o que ainda não foi gravado no git, por arquivo (novo, mudado, apagado, renomeado, conflito), com as linhas
  que entraram e saíram. Abrir um mostra as mudanças; "Ver o arquivo" abre no leitor. No alto escolhe-se entre a pasta do
  projeto e as cópias de trabalho dos ajudantes de pé da missão. Atualiza a cada 5 s só enquanto está à vista, e tem
  botão. Arquivo com cara de senha ou chave só mostra as mudanças num segundo clique.
- **Só leitura** (`main/codigo.ts`, `main/git.ts`): precisa do Git 2.31 ou mais novo no PATH; SVN não entra. O git roda
  sem travar o repositório e sem rodar filtro, diff externo, hook ou monitor que o projeto configure, então arquivo
  tratado por um filtro do próprio repositório (um Git LFS instalado só nele, por exemplo) pode aparecer como mudado.
  A lista para em 2000 arquivos e um diff em 3000 linhas, e a tela diz. Mudança dentro de submódulo não aparece. A
  página escolhe a pasta por número: caminho nenhum vai dela para o git.

**Enquanto você escreve**, a pergunta com prazo não vence: com texto na caixa da conversa, ou no terminal do orquestrador,
o app avisa o servidor a cada 3 s, sem mandar o texto. No terminal vale a sua tecla, não o que o programa escreve; quando
não dá para saber se sobrou texto (depois de um Esc, um Ctrl+C ou um Enter com "@"), o aviso dura 1 min depois da última.
A pergunta aberta diz quanto falta ("vence em 12 min"), "só você decide" ou "esperando você", na lateral, no painel Missão
e no Mapa. A que venceu vira um aviso no sino, "Decidido sem você", até você falar com o orquestrador.

## Navegador

O botão da barra, `Ctrl+Shift+B` ou "Navegador" no menu do **+** abrem um painel à direita (`renderer/navegador.ts`). Cada aba
é uma `WebContentsView` própria, por cima da página do projeto (`main/navegador.ts`): o painel diz onde ela fica, e quando um
menu, uma janela, as Configurações, o Mapa ou o leitor estão na frente ela some. "Limpar dados deste navegador" pergunta numa faixa do próprio painel. Fechar o painel ou o projeto encerra os
processos; os endereços ficam no `navegador.json` do app, e a aba só carrega quando é olhada.

- **Endereço:** sem protocolo vira `https`, ou `http` se for deste computador. O que não parece endereço é recusado: nada vai
  a buscador.
- **Endereço à vista:** é o da página que está ali, segundo o Chromium, sem `usuario:senha@`. O que você digitou aparece enquanto
  carrega; se não abrir, volta o de antes. Aba escrita por outra página diz `about:blank`.
- **Abas:** `window.open` e link de nova janela viram aba, até 20, ligadas a quem abriu (popup de login), uma por clique ou tecla
  sua: a que o site tenta abrir sozinho é negada, com recado. Aba que abre não tira o teclado de um terminal. O Google pode
  recusar o login dentro de um programa: a tela avisa e oferece o navegador do Windows.
- **Perguntas do site** (`main/navegador-perguntas.ts`): sair com algo por salvar, `alert` e `confirm` aparecem no painel, acima da
  página, e só a aba delas espera. Se quem quis sair foi a página (um link), depois de "Sair" é preciso clicar de novo.
- **Imprimir:** é a janela do Windows, num processo à parte, para não parar os terminais (`EnableOopPrintDrivers`, em `index.ts`).
- **Download:** o Windows pergunta onde guardar; o andamento aparece no painel, e o arquivo nunca abre sozinho. Um por clique: os
  que o site começa sozinho são negados, com recado.
- **Perfil:** um por projeto (`persist:nav-<id>`): cookies, logins e dados de um não aparecem no outro.
- **O que o site não faz** (`main/navegador-regras.ts` e `main/navegador-sessao.ts`): não tem preload, Node nem canal com o app;
  só `http` e `https` (nada de `file:`, `javascript:` ou protocolo de outro programa); permissões negadas com recado;
  certificado inválido só é aceito neste computador, com aviso; certificado digital seu (e-CPF) não é entregue; as portas do
  compasso não respondem a ninguém ali; site de fora não chama este computador nem a rede interna, nem quando o nome dele passa a
  apontar para cá com a página aberta. Uma VPN ligada no meio do uso faz o mesmo: feche e abra o projeto.
- **De fora para dentro, com pergunta** (`main/navegador-volta.ts`): link ou redirecionamento de um site de fora para um endereço
  deste computador ou da rede espera o "Abrir" no painel, com a página de antes no lugar e sem o pedido sair. A volta de um login
  não pergunta: a aba (ou a que a abriu) partiu daquele endereço, e você não foi a outro site pela barra depois. Formulário não passa.
- **Limites:** o "voltar" do navegador a uma página daqui não pergunta, porque foi você que a abriu antes. WebRTC e WebTransport não passam por esses
  bloqueios: tocam a porta, sem conseguir falar HTTP com ela. WebSocket não passa pela conferência depois da conexão. A senha pedida em janela do
  navegador (autenticação HTTP) não é atendida.

### As abas dos agentes

Os agentes têm as ferramentas `c-browser-open`, `-read`, `-act`, `-shot` e `-close` (`nucleo/navegador.go`). O servidor manda o
pedido pela ligação dos eventos, o app faz na aba daquele agente e responde (`docs/arquitetura-v2.md`, 6.6).

- **Uma aba por agente**, em perfil só na memória (`nav-…-agente-<n>`), apagado quando ela fecha: no `c-browser-close`, quando o
  processo do agente sai, ao desligar a opção ou ao fechar o projeto. No máximo 8 por projeto.
- **Aonde vai** (`navegador-sites.ts`): este computador, sempre; sites, conforme `navegador_sites` (`todos`, `lista` ou `nenhum`); rede
  interna, e nome que aponta para ela ou para cá, só com `navegador_rede`. Vale para página e quadro; o que a página carrega (letra,
  script, imagem) não entra na lista. A lista é por nome de site, com os subdomínios. Servidor antigo ou `config.json` com erro: só
  este computador. A recusa diz ao agente o que o dono pode mudar e onde. Mudou a escolha, a aba que está fora dela fecha.
- **De fora para dentro, nunca** (`navegador-agente-perfil.ts`), com a rede liberada ou não: link, redirecionamento, formulário, quadro,
  janela, WebSocket e "voltar" de um site para este computador ou a rede são barrados. O agente recebe o endereço inteiro e, se é aonde
  quer ir (a volta de um login), abre ele mesmo.
- **O guarda** (`navegador-guarda.ts`): toda conexão do perfil passa por um SOCKS5 só dele, em `127.0.0.1` e porta sorteada. O nome é
  resolvido uma vez, o IP é conferido e é nele que se liga: não sobra instante para a troca de DNS, nem no WebSocket. O WebRTC também
  passa por ali. Com proxy no Windows o guarda não entra (ele acha os sites sozinho): fica a conferência antes do pedido.
- **Página nova** (`window.open`, link em nova aba): passa a ser a da aba, ligada à de antes, uma por ação e até quatro. O passo `voltar` a
  fecha; se ela mesma se fecha (popup de login), a de antes volta. Sem página nova, `voltar` anda no histórico. Download é negado.
- **Quadro de outro site** (`navegador-quadros.ts`): lido e usado como parte da página, com códigos como `f1e12`. O que pergunta se quem usa
  é gente (captcha) aparece, mas não é lido nem clicado: o agente chama o dono. O site sabe que é o compasso (a identificação não é
  disfarçada) e pode recusar.
- **Página pesada:** a que nunca acaba de carregar é usada 4 s depois de já dar para usar. Com mais de 20 mil nós
  (`navegador-perto.ts`), lê-se só o que está na tela e perto dela; com mais de 300 mil nós (uns 100 mil elementos), contados pelo
  Chromium e não pela página, ou mais de 10 milhões de letras, a leitura é recusada, com o motivo.
- **Página que não para** (`navegador-ritmo.ts`): console, pedidos, título ou quadros em laço passam pelo processo principal e parariam
  todos os terminais. Acima do teto, a aba do agente fecha, e ele é avisado para não abrir de novo. A do dono não fecha: a
  página sai (o que estava digitado se perde), e o painel diz o que houve, com o endereço mantido e "Abrir de novo". O teto
  dela é o triplo (45 mil contra 15 mil), para um sistema de 3 mil arquivos recarregado duas vezes seguidas não parar.
- **Área de transferência:** é do dono. Com o agente na vez, copiar, recortar e colar são barrados em toda página, antes de ela ver:
  um site leria o que o dono copiou, ou poria ali um comando para ele colar num terminal. Com a aba assumida, funcionam.
- **Digitar** é tecla por tecla até 200 letras, para a máscara que só reage a elas; texto maior ou de várias linhas entra de uma vez.
- **Sempre 1280x800**, com foco e tamanho emulados: sem isso, a view que nasce escondida tem 0x0, e o clique é aceito sem fazer
  nada. À vista, a mesma página aparece reduzida, e o dono só assiste, até assumir: o mouse e o teclado dele não chegam a ela.
- **Leitura:** a árvore de acessibilidade em texto, com um código (`e12`) no que se usa. O código vale até a página mudar.
- **Senhas** (`navegador-segredos.ts`): os campos de senha e o que tinham são vistos antes de cada ação. O valor some de toda resposta e
  é coberto na foto, também depois de "mostrar senha" ou repetido na página. Com menos de 4 letras, só o campo é coberto. O que a
  página desenha num canvas não é visto. O que veio do cofre é procurado também disfarçado (`navegador-formas.ts`): espaçado, ao
  contrário, em base64, hexadecimal, codificado de endereço, HTML ou JSON, e repartido em campos ou pedaços de texto. O resumo (hash) dele
  e o que a página embaralhar por conta própria passam.
- **A foto** é tirada com a página inteira e escondida: na escala reduzida, o que cobre a senha cairia fora do lugar. Quem assiste vê
  um pisca.
- **Pergunta da página** (`alert`, `confirm`, sair) volta na resposta, e o agente responde com o passo `responder`.
- **Assumir e Devolver:** assumida, o que aquele agente fazia é cortado e o que ele pedir é recusado (`NO_CONTROLE`), fechar
  também; o mouse e o teclado do dono passam à página. Esc, F6 e os atalhos do app continuam do app
  (`navegador-assumido.ts`); F5 e o resto são da página. Console, rede e os avisos desse período não vão para o agente.
- **Senha digitada pelo dono:** um script num mundo à parte, que a página não vê, anota cada campo de senha em que ele mexe,
  também depois de "mostrar senha". Valem o que está no campo, o entregue (Enter ou saída do campo) e o apagado; depois saem
  cobertos como as outras. Não vê campo comum que a página mascara por conta própria.
- **"Parar agentes"** (`Freio`, em `navegador-pedidos.ts`) vale para todos os projetos, até "Liberar agentes" ou o app fechar.
- **Endereço e conexão:** a faixa mostra o endereço da página que está ali. O cadeado só aparece em `https` já aberto e com certificado
  válido.
- **Log:** nem o que o agente digita nem o que a página diz vai para ele, nem o endereço de página que não abriu. O que ele digita fica na conversa do próprio Claude Code.
- O app desliga a detecção de janela coberta do Windows (`CalculateNativeWinOcclusion`): sem isso, o clique se perde com outra janela
  por cima. O custo é o app continuar desenhando mesmo coberto.

## Home e abas dos projetos

- **Home** (`home.html`): os projetos, os "Abertos da última vez" em cima e os outros por uso, com quem precisa de
  você, quem trabalha e quantos estão abertos sem trabalhar ("2 abertos") em cada um; o que não se sabe fica sem número. Um clique abre. Com mais de 8 há busca. Pasta que sumiu tem "Procurar"
  e "Tirar da lista"; disco desligado e pasta sem permissão dizem isso, e o clique tenta de novo. Achada no lugar novo, as
  conversas continuam de onde pararam.
- **Abrir pasta**: a pasta nova mostra o que o compasso vai gravar nela, e nada é gravado antes de "Gravar e abrir". A de um
  projeto da lista abre direto, mesmo por um atalho de pasta ou pela rede, e a linha dele diz "abrindo…".
- **Abertos da última vez**: o app os guarda a cada aba que abre ou fecha. O grupo aparece também depois de uma queda.
- **Recusa**: diz de que projeto é (`erro`, em `comum/ipc.ts`); a de um não solta o "abrindo…" de outro. Erro técnico
  fica no log, e a tela recebe uma frase.
- **Teclado**: ao trocar de aba, por clique ou tecla, ele vai ao que está na frente (terminal, conversa, Início, Mapa ou Home),
  e também ao voltar de outra janela ou de minimizada.
- **Aviso do teto**: um só, no sino da página à vista. Na Home, o sino só aparece quando há aviso.
- **Abas**: a Home, os projetos abertos e as Configurações. As que não cabem vão para "mais N", com o sinal de quem precisa de
  você; a que está em uso nunca some. O × pergunta se há alguém trabalhando ou esperando você: "Manter trabalhando" tira só a aba.
- **Mantido trabalhando**: a linha dele na Home ganha um ×, igual ao da aba. Quando o último acaba, ele fecha sozinho e a pasta
  do projeto fica solta.
- Cada projeto é uma página, com a barra dela. As Configurações abrem na página em que você está; na Home, sem "Cobrança", que é
  do projeto aberto, e o que precisa de terminal pede para abrir um projeto. A paleta e a letra mudam em todas.
- Lado principal ou servidor antigo: na página do projeto fica só a aba dele; a Home pede para fechar e abrir o compasso.

## Início, Mapa e terminais avulsos

- **Início** ("Nova missão"): a caixa do pedido cria a missão, e o orquestrador começa por ele. Abaixo,
  as missões do projeto. Abre sozinho quando não há missão nem terminal. A aba do projeto, na barra, volta para a
  missão que estava à vista, com os terminais ou a conversa; só abre o Início se não há missão aberta nem terminal.
  Com um time salvo que valha no projeto, "Quem faz" escolhe com quem a missão começa (`inicio-time.ts`). O servidor confere tudo
  antes de criar a missão, e a recusa volta para o Início, com o pedido e o time no lugar, também depois de um F5.
- **Terminais avulsos** (o **+** da barra, a seta ao lado de "Nova missão", ou "Eu abro os terminais" no Início): Claude, Codex, Antigravity
  (só as instaladas) ou o terminal de comandos (Configurações, Terminal), sem orquestrador, na missão à vista ou em "Sem missão". O × fecha, perguntando se
  estiver vivo. Sobrevivem à recarga da tela, não a fechar o app. No Claude, quem diz como abrir (modelo padrão, permissão,
  idioma e o resto) é o servidor, em `POST /api/ia/claude/abrir`; com servidor antigo, vale a permissão do orquestrador. O
  "claude update" e o login da conta abrem num painel desses, mas rodam na pasta do usuário (os Detalhes dizem qual): na do
  projeto, os arquivos dele escolheriam em que conta entrar. As IAs são lidas de novo quando eles acabam.
- **Mapa**: missões, orquestradores, ajudantes e avulsos em árvore, com o detalhe ao lado.

A tela recarrega antes do lado principal: campo novo do estado é opcional no tipo, e método novo da ponte também.

## Atalhos e mouse

| Ação                       | O que faz                                                                        |
| -------------------------- | -------------------------------------------------------------------------------- |
| `Ctrl+Shift+Enter`         | amplia o painel ativo e volta (também duplo clique no cabeçalho)                 |
| `Ctrl+Shift+F`             | busca no terminal ativo                                                          |
| `Ctrl+Shift+N`             | abre um terminal avulso com a última escolha                                     |
| `Ctrl+Shift+T`             | troca entre a conversa e os terminais                                            |
| `Ctrl+Shift+B`             | abre o navegador e vai ao endereço; com o teclado nele, volta à missão           |
| `F6` no navegador          | leva o teclado à página do site e traz de volta ao endereço                      |
| `F6`                       | leva o teclado do terminal à lateral e volta; nas Configurações, menu e conteúdo |
| setas, na lateral          | andam pelas linhas; para os lados, fecham e abrem a missão                       |
| `F6` na conversa           | da caixa ao painel ao lado, à lateral e de volta                                 |
| `F5`                       | reorganiza a tela sem parar os terminais (desliga nas Configurações)             |
| setas, nas abas e na Home  | andam pelas abas e pelos projetos                                                |
| `Ctrl+Tab` (`Shift` volta) | troca de painel                                                                  |
| arrastar, duplo clique     | copia a seleção                                                                  |
| clique num link            | copia o endereço de verdade e o mostra; não abre o navegador                     |
| arrastar o cabeçalho       | muda o terminal de lugar (`Esc` cancela)                                         |
| `Ctrl+C` com texto marcado | copia em vez de interromper (também `Ctrl+Shift+C` e `Ctrl+Insert`)              |
| `Ctrl+V`                   | cola texto; imagem é guardada, e o caminho dela entra na linha                   |
| arrastar imagem            | o mesmo, com um ou vários arquivos                                               |
| `Ctrl+clique` num caminho  | abre o arquivo no leitor, ao lado                                                |
| no leitor                  | `Esc` volta, `Ctrl+F` busca, `Ctrl+Shift+Enter` amplia, `F6` vai à lateral       |
| setas e `Delete`, na lista | nos arquivos abertos: andam e fecham                                             |
| `↑` e `↓`, ao lado         | andam pelos arquivos das abas Arquivos e Código                                  |

### Arquivos abertos

Quem lê o disco é o lado principal (`main/arquivos.ts`), que confere caminho, tipo e tamanho; a página só pede. Caminho
relativo vale a partir da pasta em que o agente daquele terminal abriu e, depois, da pasta do projeto. O que decide se um
trecho vira link é o arquivo existir. O leitor fica por cima, sem redimensionar terminal nenhum: ao lado do terminal de
onde veio, quando sobra lugar; senão, sobre tudo à direita da lateral. Lê até 2 MB ou 50.000 linhas e avisa que cortou.

**Abrir e executar** (`main/programas.ts`): o lado principal decide, pelo nome e pelo registro do Windows, se o arquivo
abre num programa ou se roda, e confere de novo na hora de entregar (`shell.openPath`, como um clique duplo). O preload só
deixa o pedido passar de dentro de um clique ou tecla de verdade, um por vez. Executar leva a marca do arquivo que foi
mostrado. Sem extensão, ou com ponto, espaço ou letra invisível no fim do nome, não abre. Em teste, o `openPath` é sempre
de mentira. Com o leitor por cima do destino, o ditado não grava.

### Imagem colada ou arrastada

`Ctrl+V` com um print, ou arrastar arquivos para um terminal, guarda a imagem e cola o caminho na linha, sem Enter. Com texto
junto, cola o texto. Vai para `<projeto>\.compasso\missoes\M<n>\prints` (dev: `.compasso\dev\missoes\…`); do terminal avulso
sem missão, para `<projeto>\.compasso\prints` (dev: `.compasso\dev\prints`). O nome é a data mais o de origem
(`2026-12-23-143015-captura-de-tela.png`).

- **Aceita** PNG, JPG, GIF e WebP, pelo conteúdo e não pelo nome; até 10 por vez, de até 20 MB. O arquivo arrastado é copiado.
- **Na linha**: o Claude Code e o Codex trocam o caminho por `[Image #1]`. O Claude manda ao modelo a imagem e o caminho. No
  PowerShell o caminho entra entre aspas simples.
- **Com pergunta aberta** no Claude, a imagem vai para a resposta escrita, sem escolher opção.
- Nada é apagado sozinho, e o `.compasso` fica fora do git. A caixa da Conversa ainda não aceita imagem.

## Configurações

A engrenagem no fim da barra de cima abre "Configurações" numa aba depois das dos projetos, em tela cheia abaixo das abas, com um
menu de categorias e busca (`Ctrl+F`): Suas IAs, Cobrança, Orquestrador, Workflows, Ajudantes, Quem faz cada tarefa, Limite de uso, Memória,
Áudio, Ditado, Terminal, Navegador e Aparência; os terminais seguem rodando atrás.

- **Áudio** (`config-audio.ts`): microfone e alto-falante, com "Padrão do Windows" primeiro, o nível ao vivo e "Testar", que
  grava até 5 s e toca de volta. O microfone só abre no teste e fecha quando ele termina, ao sair da página e ao fechar as
  Configurações. A escolha fica no `localStorage` deste computador (`compasso.voz.microfone` e `compasso.voz.alto-falante`);
  aparelho que sumiu dá lugar ao padrão, com aviso, e volta quando religado. O teste toca por `AudioContext`, porque a CSP
  não deixa um `<audio>` abrir o que foi gravado. O bipe do ditado se desliga ali (`compasso.voz.bipe`; de fábrica, ligado).
- **Ditado** (`config-ditado.ts`): quem transcreve (Desligado, de fábrica; Groq; Claude Code) e só os ajustes da escolha.
  Vale na hora. A chave do Groq usa a mesma linha das do Jev (`chave-linha.ts`). Com servidor antigo, a seção some.
- **Ditar** (`ditado.ts`), só com o Groq: a tecla é presa antes do terminal, e nada dela chega ao programa. O destino é fixado
  no começo (`ditado-destinos.ts`): a conversa da missão ou o terminal, inclusive na janela própria, que tem o ditado dela. A
  faixa (`ditado-faixa.ts`) flutua no alto do terminal, sem mudar linhas nem colunas; com o destino fora da vista, vai para o
  alto da página. O texto entra com o `paste` do xterm e um espaço, nunca Enter; terminal que fechou ou recomeçou, ou com
  pergunta aberta (menos o avulso, que não diz se tem), segura o texto. Uma gravação por vez em todas as páginas
  (`navigator.locks`, em `gravador.ts`). O áudio vai no pedido `voz-fala` e só existe na memória; na conversa, o texto vira
  rascunho, guardado como o digitado. Recarregar a página ou fechar a janela própria no meio perde a gravação.
- **Permissões** (`main/permissoes.ts`): a página do app pode usar o microfone, escolher o alto-falante e a área de
  transferência. Câmera, o resto e qualquer outra origem são negados.

- **Suas IAs**: quais CLIs este computador tem, e a página de cada uma, com a mesma peça: conta, limites e tetos, modelos do menu,
  como ela trabalha, versão e atualização. O que uma IA não faz não aparece na página dela. Com servidor antigo, a do Codex e a do
  Antigravity só dizem a versão e o caminho.

- **Cobrança**: o que os arquivos de configuração do projeto aberto e os da pessoa tentam pôr no lugar da assinatura, com o nome do
  arquivo e dos campos, nunca o valor. "Liberar este projeto" pergunta na própria página e vale nos terminais novos; os abertos
  continuam como estão. "Voltar à assinatura" desfaz, também nos outros projetos liberados. Padrão: nenhum liberado. Com servidor
  antigo, a página diz que está indisponível.
  - O sino avisa uma vez por projeto e a cada mudança do que o arquivo tenta, também num projeto liberado. O clique leva à opção.
  - A pergunta avisa que o login da conta também pode ir para o endereço do projeto.
  - Com o projeto liberado, o quadro dos limites diz, no Claude, que o gasto pode ficar fora daqueles números, e os terminais dele
    não mandam número para a barra.

- **Paleta de cores**: Preto (padrão), Grafite ou Claro. Vale na hora, inclusive nos botões da janela, que ficam no tom da barra de cima.
  No Claro, os terminais seguem pretos. Quem usava Vivo ou Quente, que saíram, fica no Grafite.
- **Tamanho da letra dos terminais**: de 12 a 18 (padrão 13).
- **Ao colar imagem** (página Terminal): guardar na missão e escrever o caminho (padrão), ou deixar o programa ler a área de
  transferência (`Alt+V`, como era). Vale na hora; arrastar guarda sempre. Com servidor antigo, a opção não aparece e vale o `Alt+V`.
- **Terminal de comandos abre com** (página Terminal): o PowerShell mais novo (padrão), o Windows PowerShell, o Git Bash ou o
  Prompt de comando; só os instalados aparecem. Vale no próximo terminal de comandos; os abertos não mudam. Se o escolhido sumir
  da máquina, abre no padrão e avisa. Com servidor antigo, a opção não aparece.
- **F5 reorganiza a tela** (página Terminal): ligado por padrão. Desligado, o `F5` vai para o programa de dentro do
  terminal, e o item do menu "⋯" continua. Vale na hora. Com servidor antigo, a opção não aparece e o `F5` fica ligado.
- **Trabalhar sem pedir permissão** (bypass permissions, só o orquestrador): vale na próxima abertura. Os ajudantes seguem sempre em bypass. Se
  o Claude Code já usa bypass como modo padrão, desligar não muda nada. Precisa do app aberto pelo `nucleo app`.

- **Se eu não responder, seguir com a recomendação** (página "Orquestrador"): ligada por padrão, com o tempo para
  responder (30 min; de 1 a 1440). Dinheiro, publicar ou enviar para fora, apagar dado, banco em uso, regra de negócio,
  senha ou acesso nunca são decididos sozinhos. Desligada, toda pergunta espera. Vale na hora. Com servidor antigo, o
  cartão não aparece.

- **Orquestrador pausado volta sozinho quando chega um aviso** (página "Orquestrador"): ligada por padrão. Desligada, o aviso
  espera por ele, a placa diz quantos são e o sino conta. Vale na hora. Com servidor antigo, o cartão não aparece.

- **Abrir a missão em**: Terminais (padrão), Conversa ou Como eu deixei. Vale na primeira vez que a missão aparece depois de
  abrir o app. Com servidor antigo, a opção não aparece.

- **Continuar quando o limite voltar** (orquestrador e ajudantes): ligado por padrão. Quem parou pelo limite de 5 horas da
  conta continua sozinho. Vale na próxima abertura de cada agente. Com servidor antigo, a opção não aparece.
- **Avisar quando o limite acabar e voltar**: ligado por padrão, na mesma página. Desligado, só o aviso do sino some. Vale
  também para o aviso de conta que passou do teto: um por janela até ela renovar, sem repetir ao reabrir o app.
- **Mostrar os limites na barra de cima** (mesma página): ligado por padrão. Desligado, nenhuma IA é lida e o botão some na
  hora. O Claude aberto pelo compasso também atualiza o número
  a cada resposta. Ajusta de quanto em quanto tempo ler (5 min) e os tetos das 5 horas e da semana (90%). Com servidor
  antigo, o cartão não aparece.
- **Ajudante novo espera quando as 5 horas estão no teto** (mesma página): ligado por padrão. Na fila ele diz "esperando o limite do
  Claude" e a hora da volta. **Passar para o Codex quando o Claude estiver no teto** (página "Ajudantes"): desligado por padrão, e só
  aparece com "Ajudantes em Codex" ligada, como a marca por linha em "Quem faz cada tarefa". Com servidor antigo, nada disso aparece.
- **No Codex, só abrir a task que cabe** (página "Ajudantes", só com "Ajudantes em Codex" ligada): ligado por padrão. Quem espera um
  limite, do Codex ou do Claude, troca o modelo na lateral pelo motivo e pela hora da volta; a frase inteira está no Mapa e na
  lugar de quem espera. Com servidor antigo, a opção não aparece e a lateral mostra o modelo.

Quem parou pelo limite e continua sozinho diz "esperando o limite" e a hora da volta, sem amarelo. Vale também para
quem o compasso vai acordar na volta. Quem ninguém faz continuar (espera cancelada, opção desligada, sem a hora da volta, ou meia
hora depois dela sem a leitura provar que voltou) precisa de você, com o motivo na lateral. No sino, um
aviso por acontecimento, não por agente: o "voltou" espera 2 minutos para juntar quem volta um a um.

- **Fila de ajudantes** (página "Ajudantes"): ligada por padrão. O ajudante novo espera com o computador apertado.
  Ajusta quanto deixar livre na memória (10%) e no processador (40%; 0% não olha) e o aviso de quem espera (15 min). Vale em
  até 5 segundos. Com servidor antigo, a opção não aparece.

- **Quem faz cada tarefa**: a tabela que diz com que modelo, esforço e skills nasce o ajudante de cada tipo de tarefa. Vem vazia,
  e "Usar um exemplo" preenche 3 linhas sem salvar. Ao contrário das outras páginas, nada vale na hora: a barra de baixo diz o que
  falta salvar. Sair não pergunta nada (com o Salvar a caminho, se ele for recusado, aparece um aviso); "Descartar" vale na hora e a barra oferece "Desfazer". O que falta salvar fica num rascunho na tela (`localStorage`), um por projeto
  (o da Home é à parte), e volta depois do `F5` ou de fechar o app.
  - A recusa do servidor abre a linha e aparece no campo. Skill se digita pelo nome: o servidor não lista as que existem.
  - Se outra janela salvou antes, "Recarregar" traz a dela e mantém o que você mudou, campo a campo; a tela diz em quais linhas os
    dois mexeram.
  - "Desfazer a última mudança" e o Histórico (até 20) também se desfazem. Com algo por salvar, ficam parados.
  - Conta, agente e outra CLI, escritos no arquivo, não aparecem e são mantidos. Com servidor antigo, a categoria não aparece.
  - No alto dela fica o **Jev**, o modelo que escolhe a linha: ligar, o serviço perguntado primeiro e as chaves. Ali tudo vale na
    hora, sem a barra de salvar. A chave sai do campo assim que é mandada, não volta do servidor, não vai para rascunho nem log, e
    as recusas da validação não a repetem. Com servidor antigo, só essa seção some.
  - Quem escolheu a linha de cada ajudante vem pronto do servidor (`escolha`, na árvore) e aparece nos Detalhes e no Mapa.

- **Workflows**: as propostas que esperam o seu ok, os Seus, os do projeto e os do compasso; os com erro ficam no fim, com a
  frase e sem "Usar". Com servidor antigo, a categoria não aparece.
  - Aberto, mostra as perguntas, os passos em ordem (os que andam juntos, lado a lado), as pausas e o que você recebe no fim. O
    texto fica em "Ver o arquivo".
  - "Usar" abre embaixo do botão o formulário (o que você quer e as perguntas dele) e, em "Começar", manda ao orquestrador da missão à vista, pelo mesmo caminho da caixa da Conversa. Do
    workflow vai só o nome: o resto pode ser texto de fora. Com ele fechado, abre a missão, e o pedido espera até 3 minutos
    (também na recarga da tela). O que não for enviado fica na caixa da Conversa.
  - A proposta mostra o que muda, e a pausa que sai vem primeiro. Se algo mudou depois da leitura, nada é gravado, e a tela lê
    de novo.
  - Seus e os do projeto têm Histórico e Apagar. No Histórico, cada versão mostra o texto na própria linha e "Voltar a esta" vale na hora. Apagar também, com "Desfazer"; o que está com erro o servidor não aceita de volta, e por isso a página pergunta antes. Os últimos 20 apagados, e os nomes trocados, ficam no fim da lista, com "Trazer
    de volta".
  - "Novo workflow", "Duplicar" e "Editar" abrem o formulário; o do compasso só se duplica. Novo e cópia vão para Seus. O
    servidor gera o YAML e confere com o mesmo validador; cada erro aparece no campo dele, com o passo aberto. Os passos sobem,
    descem, se duplicam e saem (até 12); tirar vale na hora, com "Desfazer", que devolve também a pausa dele.
  - O que não foi salvo é um rascunho só do app (`localStorage`), que volta na recarga e depois de fechar. Um por vez em cada
    projeto, e um na Home: só aparece onde foi escrito, e um projeto não apaga o do outro. Sair não pergunta nada:
    a lista diz que há um por salvar, com "Continuar" e "Descartar" (com "Desfazer", até sair dali).
  - Se o arquivo mudou por fora, nada é gravado: a barra do editor mostra a diferença e oferece gravar por cima (a outra vai para o
    histórico) ou salvar como cópia.
  - "Editar o texto" abre o YAML numa caixa, com a mesma conferência. É o que mantém os comentários escritos à mão: o formulário
    não os guarda, e avisa antes de salvar. Também é por ela que se conserta o que está com erro.
  - Com um servidor que não grava pelos campos, só somem criar, duplicar, editar e os apagados.

Paleta, letra, o orquestrador fixado, a ordem dos terminais, a largura da lateral e as missões fechadas ficam no `localStorage` da
tela; o resto, no `config.json` do servidor.

**`config.json` com erro** (editado à mão, por exemplo): nada é apagado, e valem as últimas configurações sem erro. Se não houver, o que
dá permissão ou gasta sem você fica desligado: o bypass do orquestrador, continuar sozinho depois do limite, a pergunta que segue sem
resposta e os projetos liberados. O sino avisa uma vez, com o arquivo e o motivo, e o clique abre as Configurações. Mudar algo nelas
guarda antes uma cópia do arquivo ilegível ao lado dele.

**Cofre.** A página e o lado principal trocam `cofre` (`comum/cofre.ts`); o servidor não participa. Quem guarda é
`main/cofre.ts`, um para todos os projetos, com o `safeStorage` assíncrono (`index.ts`). O arquivo é
`{compasso: 'cofre', versao: 1, cifrado: <base64>}`; decifrado, `{itens: [{id, nome, tipo, endereco, usuario,
observacao, projetos (ids `ws`, ou null = todos), segredo, doisFatores?: {segredo, algoritmo, digitos, periodo},
agentes?: 'perguntar' | 'liberada' | 'nao', subdominios?, respostas?: [{ws, missao, endereco, pode}], ultimoUso?}]}`. Os quatro
últimos são de depois: sem eles, vale "perguntar"; um valor desconhecido em `agentes` fecha; e a versão anterior os mantém ao regravar.
A tela manda `conferir` (sem segredo) e só depois `gravar`: um endereço errado não faz perder a senha colada. O segredo
só sai por `achar` e `doProjeto`, para o lado principal; nada disso volta à página.
Cada gravação troca o arquivo e a cópia `cofre.json.antes`, com o mesmo conteúdo. Na primeira partida de todas ela espera a
chave do `safeStorage` chegar ao `Local State` (uns 10 s): antes disso, um app morto à força não abriria mais o cofre.

**O cofre com os agentes** (`cofre-uso.ts`, `navegador-login.ts`). O passo `cofre` do `c-browser-act` diz a credencial e o campo:

- **Onde serve** (`mesmoSite`): protocolo, nome e porta do documento em que o campo está, também o de um quadro; subdomínio, só se o
  dono marcou, e nunca num endereço de muitos donos (`com.br`, `github.io`), que o cofre não grava com essa marca. Credencial que não serve, de outro projeto, que não é de site ou fechada aos agentes: a mesma recusa, que não diz qual é
  o caso. O modo `cofre` da leitura lista só as que servem à página, sem o usuário.
- **Quem deixa:** na primeira vez de cada credencial em cada missão, o cartão de `renderer/cofre-perguntas.ts` pergunta, na lateral e no
  sino de todas as páginas; o agente recebe na hora que está esperando. "Deixar nesta missão" e "Não" ficam no arquivo cifrado, com o
  endereço; "Sempre" vira a escolha da credencial. Regravar a credencial esquece as respostas. A pergunta aberta mora na memória:
  fechado o app, some, e volta quando o agente tentar de novo.
- **Como digita:** conferir o endereço e o campo e escrever nele é uma função só, dentro do documento e num mundo à parte. Nenhuma tecla
  é mandada: ela iria para a página que estivesse na frente. A senha entra inteira; o usuário e o código, letra por letra, também em
  caixas de um algarismo. O que não ficou como se escreveu é apagado.
- **Depois:** o valor sai coberto de tudo (acima, em Senhas), e o agente não mexe no campo preenchido, a não ser com Enter, Tab e Esc.
  Com a aba assumida, o dono pode.

## Reorganizar a tela (F5)

`F5` (ou o item do menu "⋯") recarrega só a página. Os processos ficam no lado principal, que repõe cada terminal
(`recarga.ts`); o resto a própria tela guarda no `sessionStorage`.

- **Volta**: missão à vista, Conversa ou Terminais, ampliado, ordem dos painéis, ativo e foco, texto digitado no terminal e
  na caixa da conversa, avisos, limites e o painel de quem já saiu. A rolagem vai para o fim.
- **Não volta**: menu ou quadro aberto, número digitado nas Configurações e ainda não confirmado, e o histórico além do
  limite de cada terminal (abaixo).
- **Não recarrega** com uma janela do app aberta, para não perder o digitado; um recado diz por quê.
- Quem não mudou de tamanho não recebe aviso de tamanho: o ConPTY repintaria a tela, e o Claude Code repetiria linhas.
- Na tela "Vamos começar", o `F5` é do programa.

## Atualizar ao vivo

Com o app aberto a partir do código-fonte por `nucleo app -recarga` (`src` ao lado de `dist`; nunca no `--autoteste`), salvar
um arquivo atualiza a tela sem reiniciar as sessões dos terminais. Sem `-recarga`, o app segura os arquivos que usa e nada é
vigiado: montar, instalar ou apagar na pasta dele falha com "arquivo em uso" (`README.md` da raiz, "Compilar").

- CSS de `src/renderer`: a folha é trocada na página, sem recarregar.
- HTML ou TypeScript de `src/renderer`, `src/preload` ou `src/comum`: compila o projeto e recarrega a página. Com erro de
  compilação a tela fica como está e o erro sai no console do main.

Exigem reabrir o app: `src/main`, o servidor núcleo e o que o main usa de `src/comum` (ex.: canal novo de IPC ou a
validação). Na recarga (desta ou do `F5`), cada terminal repõe no máximo os últimos 2 Mi de caracteres, nos mesmos
tamanhos de terminal em que saíram. Com a janela minimizada, o terminal só reaparece quando ela volta.

## Estrutura

| Caminho                    | Papel                                                                                          |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| `DESIGN.md`                | regras do design; `src/renderer/CLAUDE.md` as entrega sozinho a quem abre um arquivo da tela   |
| `src/main/index.ts`        | janela, ciclo de vida, a página de cada projeto por cima da Home, e o que junta as partes      |
| `src/main/projetos.ts`     | os projetos abertos: lista viva, abrir, procurar a pasta, fechar um só, sair                   |
| `src/main/abas.ts`         | quais projetos têm aba, qual está à vista, e o `abas.json` ("Abertos da última vez")           |
| `src/main/projeto.ts`      | o conjunto de um projeto: terminais, avulsos, servidor, conversa e os pedidos da página dele   |
| `src/main/gerais.ts`       | o que é um só para todos: configuração, limites, IAs da máquina, tabela, workflows, memória    |
| `src/main/pagina.ts`       | uma página (Home, projeto ou terminal): mensagens só do canal dela, validadas, e a recarga     |
| `src/main/janelas.ts`      | terminal em janela própria: leva, traz e manda cada mensagem à página em que ele está          |
| `…/janela-terminal.ts`     | a janela do Windows dele, com o lugar lembrado                                                 |
| `src/main/moldura.ts`      | o que toda janela tem igual: a barra e as cores guardadas                                      |
| `src/main/terminais.ts`    | os processos de uma página ligados às mensagens dela                                           |
| `src/main/sem-nucleo.ts`   | o app sem o servidor (`npm start` e autoteste)                                                 |
| `src/main/atalho.ts`       | dois cliques no programa instalado: chama o `nucleo app` e sai                                 |
| `src/main/primeira.ts`     | tela "Vamos começar": confere Claude Code, conta e pasta, e roda a instalação e o login        |
| `src/main/imagens.ts`      | imagem colada ou arrastada: confere, guarda nos prints da missão e cita o caminho              |
| `src/main/arquivos.ts`     | arquivos abertos: recusa, procura, lê, decodifica e vigia, sem Electron                        |
| `src/main/codigo.ts`       | a aba Código: as pastas oferecidas, a lista e as mudanças, um pedido por vez, sem Electron     |
| `src/main/git.ts`          | roda o git só para ler: ambiente fechado, prazo e teto de tamanho                              |
| `src/main/git-saida.ts`    | a leitura da saída do git e o que parece senha ou chave (puras)                                |
| `src/main/programas.ts`    | o que abre e o que executa, e a conferência antes de entregar ao Windows                       |
| `src/main/ptys.ts`         | sessões node-pty: lotes de saída de 8 ms, ambiente limpo, liberação do ConPTY                  |
| `src/main/claude.ts`       | onde está o Claude Code e como abrir o `.exe` ou o `.cmd`                                      |
| `src/main/noPath.ts`       | procura um programa no PATH (o Claude, as outras IAs, o PowerShell)                            |
| `src/main/servidor.ts`     | lado do app no servidor núcleo (`--nucleo`): assina os eventos, abre os agentes                |
| `src/main/opcoes.ts`       | o que o `servidor.ts` recebe de quem o cria: a porta, os terminais e os avisos à tela          |
| `src/main/ias.ts`          | as páginas de "Suas IAs": o que é comum às três (modelos, versão, conta, terminais)            |
| `src/main/ia-claude.ts`    | o que é só do Claude: a conta, de onde vem a versão nova e o `claude doctor`                   |
| `src/main/ia-codex.ts`     | o mesmo do Codex, com o `codex doctor`                                                         |
| `…/ia-antigravity.ts`      | o mesmo do Antigravity, que não tem diagnóstico                                                |
| `src/main/contas.ts`       | as contas a mais: a pasta de cada uma (regra única), a repetida, tirar com o logout            |
| `…/ia-codex-conta.ts`      | de quem é o login do Codex e o plano, pelo `codex app-server`                                  |
| `src/main/diagnostico.ts`  | a saída do `claude doctor` em lista; o que não se reconhece vira aviso, com o texto dele       |
| `src/main/config.ts`       | as configurações do servidor: lê e muda, em fila, e como abrir uma IA avulsa                   |
| `src/main/aberturas.ts`    | a abertura de um agente: conta a queda ao servidor e espera o programa em troca                |
| `src/main/pedido.ts`       | um pedido HTTP ao servidor, a recusa dele como erro, e a escuta dos eventos                    |
| `src/main/estado.ts`       | o estado da tela: traduz a árvore do servidor no que a janela mostra                           |
| `src/main/memoria.ts`      | a memória entre conversas: estado, tentar de novo e abrir a pasta que o servidor informar      |
| `src/main/cobranca.ts`     | o que tenta trocar a assinatura no projeto aberto: pergunta ao servidor quando a tela pede     |
| `src/main/uso.ts`          | os limites das contas: busca quando o servidor avisa e pede a leitura do botão de atualizar    |
| `src/main/tabela.ts`       | a tabela "Quem faz cada tarefa": lê, salva e desfaz no servidor, já com o histórico            |
| `src/main/cofre.ts`        | o cofre de credenciais: regras, arquivo cifrado, e o que o lado principal usa, sem Electron    |
| `src/main/cofre-uso.ts`    | quando um agente usa uma credencial: onde serve, a pergunta ao dono e o registro, sem Electron |
| `src/main/dois-fatores.ts` | o código de dois fatores da hora (RFC 6238), do texto ou do `otpauth://`                       |
| `src/main/decisor.ts`      | as chaves do Jev: lê, grava, testa e apaga no servidor, um pedido por vez                      |
| `src/main/extras.ts`       | skills, agents, plugins e MCPs: pede a lista e cada mudança ao servidor, um por vez            |
| `src/main/mensagens.ts`    | as mensagens automáticas: pede os textos ao servidor                                           |
| `src/main/voz.ts`          | a voz: a chave (lê, grava, testa, apaga), a fala que vira texto e a página do ditado do Claude |
| `src/main/permissoes.ts`   | o que a página pode pedir ao Electron: só o app, e de mídia só áudio                           |
| `src/main/workflows.ts`    | os workflows: lê, grava, apaga, desfaz e responde às propostas e às pausas no servidor         |
| `src/main/times.ts`        | os times: lê, grava, apaga, desfaz e responde às propostas no servidor                         |
| `src/main/time-comecar.ts` | missão que começa com um time, e Chamar um membro: o pedido ao servidor e a recusa de volta    |
| `src/main/arquivar.ts`     | arquivar e trazer de volta: o pedido ao servidor e se ele sabe fazer isso                      |
| `src/main/falhas.ts`       | o que não abriu: a lista da caixinha, o andamento da partida e os textos                       |
| `src/main/icone.ts`        | ícone do compasso na janela e na barra de tarefas (`recursos/`)                                |
| `src/main/conversa.ts`     | conversa em balões: escreve no terminal do orquestrador, confirma e repassa as páginas         |
| `src/main/escrevendo.ts`   | avisa o servidor de que há texto por enviar ao orquestrador, para a pergunta não vencer        |
| `src/main/rascunho.ts`     | o que pode haver na caixa do terminal, pelas teclas: a conversa não escreve por cima           |
| `src/main/avulsos.ts`      | terminais avulsos e quais IAs a máquina tem                                                    |
| `src/main/shells.ts`       | o programa do terminal de comandos: quais há na máquina e como abrir o escolhido               |
| `src/main/sessaoClaude.ts` | qual conversa um Claude avulso tem aberta, para copiar e recomeçar                             |
| `src/main/pausa.ts`        | pausar e continuar: as teclas presas, a saída esperada e a conversa que traz o orquestrador    |
| `src/main/recomeco.ts`     | "Recomeçar a sessão": a saída do processo velho não é queda; reabre o orquestrador             |
| `src/main/copia.ts`        | "Copiar a conversa": do servidor à área de transferência, sem passar pela página               |
| `src/main/saida.ts`        | fechar o app: a conta e o texto do aviso, e o do Windows quando a tela não responde            |
| `src/main/recarga.ts`      | recarga da interface (F5 e, com `-recarga`, ao salvar): repõe abas e saída                     |
| `src/main/navegador.ts`    | o navegador de um projeto: abas, views, estado para o painel e o `navegador.json`              |
| `…/navegador-regras.ts`    | o que é endereço, o que se bloqueia e os textos, sem Electron                                  |
| `…/navegador-sessao.ts`    | o perfil: requisições, permissões, certificado e download                                      |
| `…/navegador-nomes.ts`     | o que cada nome já mostrou ser: da internet ou de dentro, sem Electron                         |
| `…/navegador-volta.ts`     | site de fora que leva a aba do dono para dentro: a pergunta e a volta de login                 |
| `…/navegador-baixar.ts`    | onde guardar cada download do navegador do dono e como ele vai                                 |
| `…/navegador-perguntas.ts` | o que o site pergunta (sair, `alert`, `confirm`), respondido no painel                         |
| `…/navegador-agentes.ts`   | as abas dos agentes de um projeto e o que o painel mostra delas                                |
| `…/navegador-agente.ts`    | a aba de um agente: a view, o perfil, a foto e os prazos                                       |
| `…/…-agente-perfil.ts`     | o perfil de um agente: o que cada pedido pode, as páginas dele e a rede                        |
| `…/…-agente-espera.ts`     | as esperas da página de um agente, todas com prazo                                             |
| `…/navegador-sites.ts`     | aonde um agente vai, e o que se diz a ele, sem Electron                                        |
| `…/navegador-guarda.ts`    | o SOCKS5 por onde o agente se liga: confere o IP na hora, sem Electron                         |
| `…/navegador-foto.ts`      | a foto da página, com as senhas cobertas                                                       |
| `…/navegador-assumido.ts`  | o dono na aba de um agente: as senhas que ele digita e as teclas que continuam do app          |
| `…/navegador-pedidos.ts`   | os pedidos dos agentes: um por vez, cancelar, "Parar agentes" e a resposta, sem Electron       |
| `…/navegador-ler.ts`       | a página em texto curto, com os códigos, sem Electron                                          |
| `…/navegador-perto.ts`     | da página enorme, o que está na tela e perto dela, sem Electron                                |
| `…/navegador-quadros.ts`   | os quadros de outro site como parte da página, sem Electron                                    |
| `…/navegador-agir.ts`      | os passos: clicar, digitar, teclar, escolher, rolar, esperar e responder, sem Electron         |
| `…/navegador-segredos.ts`  | as senhas que a aba já viu, para não saírem dela, sem Electron                                 |
| `…/navegador-formas.ts`    | acha um valor do cofre escrito de outro jeito; pura                                            |
| `…/navegador-login.ts`     | o passo `cofre` dentro da página, a trava do campo e a do copiar e colar, sem Electron         |
| `…/navegador-console.ts`   | o console de uma página de agente, sem Electron                                                |
| `…/navegador-ritmo.ts`     | a página (do agente ou do dono) que não para, e prenderia o app                                |
| `…/navegador-teclado.ts`   | quem tem o teclado, a tela ou a página do site, e as teclas que o levam de volta               |
| `src/main/autoteste.ts`    | checklist do spike com o Claude Code real (`npm run autoteste`)                                |
| `src/comum/ipc.ts`         | contrato do IPC (tipos e validação)                                                            |
| `…/estado.ts`              | o que a tela mostra: missões, agentes, frentes, perguntas, limites e o que não abriu           |
| `…/avulsos.ts`             | os terminais avulsos e as IAs que os abrem                                                     |
| `src/comum/primeira.ts`    | os tipos e as ações da tela "Vamos começar"                                                    |
| `…/janela-terminal.ts`     | as mensagens que levam o terminal a uma janela própria e o trazem                              |
| `src/comum/config.ts`      | as configurações do dono: campos e validação                                                   |
| `src/comum/ia-claude.ts`   | a página de cada IA: tipos dos modelos, pedidos e respostas, e a conferência do pedido         |
| `src/comum/contas.ts`      | as contas a mais: o que a tela pede, como cada uma está e o que é um id de conta               |
| `src/comum/conversa.ts`    | a conversa em balões: tipos e conferência do que a tela envia                                  |
| `src/comum/imagens.ts`     | o que a tela manda de uma imagem colada, e os limites                                          |
| `src/comum/arquivos.ts`    | o contrato dos arquivos abertos: tipos, limites e conferência                                  |
| `src/comum/pausa.ts`       | o que a tela pede sobre pausar e continuar, e a resposta                                       |
| `src/comum/codigo.ts`      | o contrato da aba Código: tipos e conferência do pedido                                        |
| `src/comum/times.ts`       | os times: tipos, pedidos e a conferência do que chega                                          |
| `src/comum/cobranca.ts`    | o que tenta trocar a assinatura: o que a tela recebe, um item por arquivo                      |
| `src/comum/uso.ts`         | os limites das contas: o que a tela recebe e a conferência da resposta do servidor             |
| `src/comum/tabela.ts`      | a tabela "Quem faz cada tarefa": tipos e conferência do que vai e do que volta                 |
| `src/comum/cofre.ts`       | o cofre: tipos e conferência do que a tela pede, sem repetir o segredo no erro                 |
| `src/comum/decisor.ts`     | as chaves do Jev: tipos e conferência, sem repetir a chave no erro                             |
| `src/comum/extras.ts`      | a lista deles: tipos, o pedido da tela e a conferência do que vem do servidor                  |
| `src/comum/mensagens.ts`   | as mensagens automáticas: tipos e conferência do que vem do servidor                           |
| `src/comum/voz.ts`         | a voz: tipos e conferência da chave e da fala, sem repetir nada delas no erro                  |
| `src/comum/workflows.ts`   | os workflows: tipos, conferência e limite do texto, que pode ser de fora                       |
| `src/preload/index.ts`     | ponte mínima `window.ponte` (contextIsolation + sandbox)                                       |
| `src/renderer/home.*`      | a Home: a lista, a primeira vez e a pasta nova                                                 |
| `…/home-pagina.ts`         | liga a Home, a barra, os limites e as Configurações na página dela                             |
| `src/renderer/barra.*`     | as abas da barra, nas duas páginas: quais cabem, "mais N" e o ×                                |
| `…/fechar-projeto.ts`      | a pergunta antes de fechar um projeto com alguém trabalhando                                   |
| `src/renderer/aviso.ts`    | o recado que some sozinho                                                                      |
| `src/renderer/renderer.ts` | a tela: liga a lateral, os painéis e as vistas aos terminais                                   |
| `…/barra-de-cima.ts`       | recolher a lateral, as abas, o Mapa e as Configurações, ligados à tela                         |
| `…/avisos-ligados.ts`      | o sino e o uso das contas ligados à tela                                                       |
| `…/falhas-ligadas.ts`      | a recusa de um pedido e o que não abriu, ligados à tela                                        |
| `…/chegada.ts`             | a chegada de um terminal: onde ele entra e quem ganha o teclado                                |
| `…/config-ligada.ts`       | as Configurações e a aparência ligadas à tela                                                  |
| `…/atalhos.ts`             | os atalhos de teclado da tela do projeto                                                       |
| `src/renderer/primeira.*`  | a página "Vamos começar": as três linhas, os textos, os botões e o terminal                    |
| `src/renderer/terminal.ts` | um xterm.js por sessão: Ctrl+V nativo, tamanho e saída                                         |
| `src/renderer/imagens.ts`  | imagem colada ou arrastada: manda guardar e cola o caminho; na opção antiga, vira Alt+V        |
| `src/renderer/arquivos.ts` | a lista na lateral, o lugar do leitor, arrastar para ler e "Arquivos citados"                  |
| `…/lado-arquivos.ts`       | a aba Arquivos ao lado da conversa: os abertos e os citados                                    |
| `…/lado-codigo.ts`         | a aba Código: a lista do que mudou, as linhas e a escolha da pasta (`lado-abas.css`)           |
| `…/lado-time.ts`           | o bloco Time da aba Missão, com Chamar e Tentar de novo (`lado-time.css`)                      |
| `src/renderer/leitor.*`    | o leitor: cabeçalho, texto numerado, `.md`, busca e o que não é texto                          |
| `src/renderer/caminhos.ts` | acha caminhos no texto do terminal, inclusive quebrados, e faz o link do `Ctrl+clique`         |
| `src/renderer/chamada.ts`  | a barra "precisa de você"                                                                      |
| `src/renderer/fechar.ts`   | o × de ajudante e avulso (confirmação e prazo) e a retirada do terminal                        |
| `…/pergunta-painel.ts`     | a pergunta no pé de um terminal (fechar, recomeçar), que some se a situação mudar              |
| `…/no-lugar-ligado.ts`     | essa pergunta e "Informações" ligadas à tela: levam o dono até onde elas estão                 |
| `src/renderer/config-*`    | uma página das Configurações cada; `config-memoria.ts` é a da memória                          |
| `…/config-imagem.ts`       | os cartões "Ao colar imagem" e "Teclado" (F5), da página Terminal                              |
| `…/config-shell.ts`        | o cartão "Terminal de comandos", da página Terminal                                            |
| `src/renderer/navegador.*` | o painel do navegador: abas, endereço, largura e onde a página do site fica                    |
| `…/navegador-agentes.ts`   | a faixa das abas dos agentes no painel: assumir, devolver e o "Parar agentes"                  |
| `…/navegador-agentes.ts`   | em `src/comum`: o que essa faixa e o lado principal dizem um ao outro                          |
| `src/comum/navegador.ts`   | o que o painel e o lado principal dizem um ao outro, com a conferência                         |
| `…/config-navegador.ts`    | a página "Navegador" das Configurações                                                         |
| `src/renderer/fila.ts`     | o lugar, na grade, de quem espera na fila: a espera, "Abrir agora" e "Tirar da fila"           |
| `src/renderer/saida.ts`    | mostra o aviso de fechar o app e devolve a resposta                                            |
| `src/renderer/falhas.*`    | a caixinha do que não abriu, no pé da lateral                                                  |
| `src/renderer/agentes.ts`  | nome, situação, tempo e ordem de cada agente; todos os ícones                                  |
| `src/renderer/marcas.*`    | o ícone colorido de cada IA; as regras de uso estão no `DESIGN.md`                             |
| `src/renderer/lateral.*`   | quem precisa do dono, as missões que abrem e fecham com quem está nelas, e a largura           |
| `…/missoes-lista.ts`       | a ordem das fixadas, a seção Arquivadas e arquivar (com "Desfazer") ou trazer de volta         |
| `…/lateral-lugar.ts`       | o que entra no lugar de uma linha de missão (renomear) ou embaixo dela (pergunta, "Desfazer")  |
| `src/renderer/historico.*` | o Histórico, no pé da lateral: frentes paradas e concluídas e os encerrados, com busca         |
| `…/menu-missao.ts`         | o menu "⋯" da missão (barra e lateral), Informações, renomear e o desenho de frente e etapa    |
| `…/frentes-estado.ts`      | as frentes da aba Missão em grupos por estado, com o abre e fecha                              |
| `src/renderer/paineis.*`   | os painéis na página: cabeçalho, itens da janela, quem está à vista e quem sai da tela         |
| `…/arranjo.ts`             | quem fica à vista, em que ordem e quem é o ativo: funções puras                                |
| `src/renderer/opcoes.ts`   | o menu "⋯" de cada terminal: o que aparece em cada tipo, os detalhes e o recomeçar             |
| `src/renderer/pausa.*`     | a placa do pausado no lugar dele e o item do "⋯" com a memória e o motivo                      |
| `…/em-janela.ts`           | o lugar, na grade, de um terminal em janela própria, e os itens do menu dele                   |
| `…/janela-terminal.*`      | a página da janela própria de um terminal                                                      |
| `src/renderer/busca.*`     | a caixa de buscar no terminal                                                                  |
| `src/renderer/grade.ts`    | a conta da grade: quantos cabem e onde cada um fica, com o orquestrador fixado ou não          |
| `src/renderer/arrastar.ts` | mudar um terminal de lugar: a ordem, onde ela fica guardada, onde ele cai e o movimento        |
| `src/renderer/bussola.ts`  | a agulha da marca: para onde aponta e quando o chamado da barra fica forte                     |
| `src/renderer/tema.*`      | as três paletas (página e terminais), a barra de cima e a aparência guardada                   |
| `src/renderer/pecas.*`     | botões, cartões, janela e menu                                                                 |
| `…/pecas-menu.ts`          | o menu em cascata, entregue como `Pecas.menu`                                                  |
| `src/renderer/abrir.*`     | botão "Nova missão", o + da barra, o menu dos dois e o de abrir um terminal numa missão        |
| `src/renderer/inicio.*`    | o Início do projeto                                                                            |
| `…/inicio-time.*`          | "Quem faz", no Início: o time, quem vem, o gasto e o que muda só desta vez                     |
| `…/inicio-contas.ts`       | "Contas deste projeto", no Início, e o login que falta ou se repete; só com mais de uma        |
| `src/renderer/mapa.*`      | o Mapa                                                                                         |
| `src/renderer/conversa.ts` | a conversa com o orquestrador: o que chega e o que se envia; estilos em `conversa.css`         |
| `…/conversa-lista.ts`      | a lista de balões, a rolagem e o recado de lista vazia                                         |
| `…/conversa-linhas.ts`     | quais são as linhas da conversa e como cada uma aparece                                        |
| `…/conversa-caixa.ts`      | a caixa de escrever: rascunho, textos colados e as frases de cada situação de envio            |
| `src/renderer/lado.*`      | Conversa ou Terminais, o painel ao lado e a memória de como cada missão ficou                  |
| `src/renderer/marcacao.ts` | negrito, listas, tabelas e código (e, no leitor, links e títulos), sem HTML                    |
| `src/renderer/config.*`    | a aba de Configurações                                                                         |
| `…/config-ias.ts`          | a página "Suas IAs": as que este computador tem                                                |
| `…/config-cobranca.ts`     | a página "Cobrança": o que os arquivos tentam trocar e os projetos liberados                   |
| `…/config-extras.*`        | a página "Skills e MCPs": as abas, a busca, as chaves e "Ligar todos"                          |
| `…/config-cofre.*`         | a página "Cofre": lista, busca, criar, editar sem ver o segredo e apagar                       |
| `…/extras-regras.ts`       | as contas dela: as abas, os grupos por origem, os nomes e o tamanho                            |
| `…/config-automatico.*`    | a página "O que é automático": os grupos, a busca, o filtro e as chaves                        |
| `…/config-automatico-*`    | a lista dela (função nova entra aqui ou em `-ajudantes`: ajudantes e limite) e as regras puras |
| `…/config-mensagens.*`     | a página "Mensagens automáticas": os textos, o exemplo e o texto do dono no fim                |
| `…/config-ia*`             | página de uma IA; o de cada uma em `-<ia>`, e o que as três dizem igual em `-comum`            |
| `…/config-ia-contas*`      | as contas a mais na página da IA; `-linha`, `-form`, `-tirar` e, por projeto, `-projetos`      |
| `…/config-ia-levar.ts`     | levar o configurado para uma conta: a caixa, o que iria, o que foi e o que não foi             |
| `…/pedidos-numerados.ts`   | pedidos com número e resposta: os dos workflows e os das páginas das IAs                       |
| `…/config-orquestrador.ts` | a página "Orquestrador": permissão, prazo das perguntas, como a missão abre e a volta da pausa |
| `…/config-ajudantes.ts`    | a página "Ajudantes": fila, permissão, aviso de parado e o que o ajudante leva                 |
| `…/config-tabela.*`        | a página "Quem faz cada tarefa": a lista, o que falta salvar e o histórico                     |
| `…/config-tabela-linha.ts` | a linha aberta dela: os campos                                                                 |
| `…/config-tabela-teto.ts`  | a marca "No teto do Claude, abrir no Codex", da linha e do ajudante sem linha                  |
| `…/config-decisor.*`       | a seção do Jev no alto dela: ligar, serviço, chaves e a situação em uma frase                  |
| `…/config-audio.ts`        | a página "Áudio": os aparelhos, o teste, e `abrirMicrofone()` para quem for gravar             |
| `…/config-ditado.ts`       | a página "Ditado"; o estilo das duas em `config-voz.css`                                       |
| `…/ditado.ts`              | o ditado: a tecla, a gravação em curso, cada falha e o que fazer com o texto                   |
| `…/ditado-regras.ts`       | as decisões do ditado, puras                                                                   |
| `…/ditado-destinos.ts`     | onde o texto entra: um terminal ou a caixa da conversa                                         |
| `…/ditado-faixa.ts`        | a faixa do ditado; o estilo em `ditado.css`                                                    |
| `…/gravador.ts`            | abre o microfone, mede, dá o bipe e devolve o áudio, só na memória                             |
| `…/chave-linha.*`          | a linha de uma chave (gravar, testar, trocar, apagar), a mesma no Jev e na voz                 |
| `…/tabela-regras.ts`       | as contas dela: o que mudou, juntar com outra janela, onde está o erro, os exemplos            |
| `…/config-workflows.*`     | a página "Workflows": um aberto, a proposta, o histórico e apagar                              |
| `…/workflows-lista.ts`     | a lista dela, só o desenho                                                                     |
| `…/workflow-passos.ts`     | o desenho dos passos e do que muda, o mesmo para ver e para aprovar                            |
| `…/workflow-regras.ts`     | as contas dela: os grupos, o que muda numa proposta e o texto do pedido                        |
| `…/workflows-pedidos.ts`   | os pedidos ao lado principal, cada um com a resposta dele                                      |
| `…/workflow-editor*`       | criar, copiar e editar: a página (`.ts`), um passo, as outras partes e as contas dela          |
| `…/config-times.*`         | a página Times: a lista, a proposta de um agente e apagar                                      |
| `…/time*`                  | o editor de time, o cartão de um membro, as contas e os pedidos ao lado principal              |
| `…/usar-time.ts`           | o "Usar" de um time na Home: o projeto, e o recado à página dele                               |
| `…/usar-workflow.ts`       | o "Usar": o formulário e a entrega ao orquestrador, aberto ou fechado                          |
| `…/pergunta-ok.*`          | a pausa e a proposta ("Pode seguir" e "Ainda não") e o sim ou não dito na própria página       |
| `…/config-limite.ts`       | a página "Limite de uso"                                                                       |
| `…/config-prazo.ts`        | o cartão "Perguntas" da página Orquestrador: o prazo                                           |
| `…/contas-regras.ts`       | as contas a mais como a tela as lê da configuração: quais há, o nome e a do projeto            |
| `src/renderer/uso.*`       | os limites das contas: o botão da barra, o quadro e as contas (tempo, janela, perto do teto)   |
| `src/renderer/avisos.*`    | caixa de avisos                                                                                |
| `…/cofre-perguntas.*`      | o cartão "A3 quer entrar com…", no sino e na lateral                                           |
| `…/avisos-cobranca.ts`     | o aviso de arquivo que tenta trocar a assinatura: quando nasce e o que diz                     |
| `…/avisos-limite.ts`       | os avisos do limite da conta e do teto: quando nascem e o que dizem                            |
| `…/clique-inteiro.ts`      | segura o estado novo enquanto o mouse está apertado num botão, para o clique não se perder     |
| `src/renderer/copiar.ts`   | copiar conferido, para a tela toda, e o copiar dos terminais                                   |
| `src/renderer/emenda.ts`   | ao mudar a altura ou a largura, tira do histórico o que repetiria e repõe o que sumiria        |
| `src/test/`                | testes em `node --test`: PTY com processo falso, validação do IPC, app contra servidor falso   |
| `src/test/carregar.ts`     | carrega os scripts da tela num teste, na ordem pedida, com o que fizer as vezes do navegador   |

## Scripts

`npm run build` (lint + Prettier + tsc), `npm test`, `npm run testar`, `npm run format`, `npm start`, `npm run autoteste`
(saída em `out/autoteste/`: `autoteste.json` e capturas). Os testes de colar precisam da sessão do Windows
desbloqueada: com a tela bloqueada o Windows nega o clipboard e eles saem como `n/a`.

`npm run testar` compila e roda, com prioridade baixa, só os testes que a mudança toca (`testar.mjs`; o que entra e o que
escapa está em "Testes", no README da raiz). Ele também apaga do `dist` o que sobrou de arquivo apagado. Sai com 1 se algo
falhar e com 2 se há arquivo mudado sem teste nenhum.

O `eslint` e o Prettier guardam cache em `.cache/`, e o `tsc` compila só o que mudou, com o registro em `dist/.tsbuildinfo`
(fora do instalador). Regra, configuração ou versão da ferramenta que muda invalida o cache; apagar o `dist` recompila tudo.
Apagou à mão um `.js` de dentro do `dist`: apague o `dist` (o `tsc` sozinho não o refaz).

## Patch do node-pty (`patches/node-pty+1.1.0.patch`)

Aplicado pelo `patch-package` no `postinstall`. São quatro trechos independentes, marcados no código com o número:

1. **Saída natural**: quando o processo da sessão sai sozinho, o código nativo (1.1.0 e 1.2.0-beta.19) descarta o
   pseudoconsole sem `ClosePseudoConsole`, e a limpeza em JS não fecha o pipe de entrada nem o worker do conout. O
   `conhost.exe --headless` ficaria vivo e o Electron não terminaria; o patch fecha os dois. O conhost ainda escreve ao
   encerrar, então o patch também deixa de fechar a leitura antes dele: o worker repassava essa escrita a um socket já
   fechado, e o `EPIPE` sem tratamento abria a janela de erro do Electron. A leitura agora termina junto com o conhost
   ou, se ele demorar, com o worker, 1 s depois. Coberto pelos testes "trecho 1 do patch" e "saida sozinha nao deixa
   conhost do ConPTY vivo".
2. **Binário com trava**: o `conpty.node` da 1.1.0 derruba o app inteiro quando dois terminais terminam juntos
   ([#921](https://github.com/microsoft/node-pty/issues/921)). O patch carrega o da 1.2.0-beta.19, já compilado pela
   Microsoft, do pacote `node-pty-nativo` (apelido no `package.json`). O resto do node-pty segue na 1.1.0: na beta, o `pid`
   só existe depois de o `spawn` voltar, e o app usa o `pid` na hora.
3. **Encerramento atrasado**: 5 s depois de fechar um terminal, o node-pty matava o PID antigo mesmo com o processo já
   terminado; o Windows pode ter dado o número a outro programa. Agora só mata se ainda não terminou.
4. **Saída só depois do fim**: o node-pty avisava a saída quando o pipe fechava, às vezes antes de o processo terminar. O
   app encerrava nesse intervalo, o aviso do código nativo chegava com o Node já sendo desmontado e o Electron abortava
   (`0xC0000409`). Agora o `onExit` espera o processo terminar. No winpty (Windows abaixo da
   build 18309) o fim do processo não é avisado à parte, e o `onExit` sai quando o pipe fecha, como no node-pty original.

Quando sair a 1.2.0 estável: tire o `node-pty-nativo`, atualize o `node-pty`, trate o `pid` atrasado, confira se cada
trecho ainda é preciso e regenere com `npx patch-package node-pty`.
