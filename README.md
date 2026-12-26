# compasso

Orquestra sessões Claude Code no Windows: um núcleo MCP em Go (`nucleo\`) e um app desktop (`app\`, Electron + xterm + node-pty).
Um projeto tem quantas missões quiser; cada missão tem um orquestrador, que delega tasks a quantos ajudantes precisar pelas ferramentas `c-*`.
Quem registra tudo é o servidor local, em SQLite; o desenho está em `docs\arquitetura-v2.md`.

## Compilar

PC novo, do zero: siga `docs\outro-pc.md`. `preparar.ps1` confere os pré-requisitos e compila; `levar.ps1` junta num
`.zip` os planos e prints das missões, que o git não leva. `memoria.ps1` baixa e confere o ai-memory e a DLL do Visual C++ que ele pede, nas versões de `nucleo\memoria-versao.json`, e deixa em `nucleo\bin\memoria` (o `preparar.ps1` e o `instalador.ps1` já o chamam).

```powershell
cd nucleo
go build -o bin\nucleo.exe .                                                                # dev: porta 7778, MCP compasso-dev
go build -ldflags "-X main.canal=stable" -o $HOME\.compasso\nucleo\nucleo.exe .             # stable: porta 7777, MCP compasso
cd ..\app
npm install; npm run electron:baixar; npm run build
```

Para atualizar o dev em uso, feche o app e dê dois cliques em `atualizar.cmd` (ou rode `atualizar.ps1`). Ele baixa a `main`,
monta e testa a versão nova em `.compasso\atualizando`, troca e abre; se algo falhar, a versão anterior volta e abre.
Logo depois de fechar, o servidor ainda leva uns 30 s para sair: o atualizador espera até 40 s. Com o app aberto, recusa.
Quem monta e testa é o `atualizar.ps1` da versão que chega, chamado pelo de hoje, que guarda a cópia, troca e desfaz. Assim, uma
versão que mude o jeito de montar ou testar passa numa atualização só. O contrato entre os dois está no alto do `atualizar.ps1`:
os nomes, os parâmetros e as pastas dele não mudam, porque quem chama é sempre uma versão mais velha.
`atualizar.ps1 -Voltar` repõe a anterior depois, código inclusive. O registro fica em `.compasso\atualizar.log`, e as 3 últimas
cópias em `.compasso\copia-*` (as feitas pelo script antigo não são apagadas).
Se o PC desligar no meio, rode de novo: com a versão nova já aberta e inteira no lugar, ele conclui; senão, desfaz. Quando a
versão nova mudou o formato do banco, voltar traz também o banco de antes: ele pergunta primeiro, dizendo quantas missões e
tasks deixam de aparecer, e guarda o banco de agora em `.compasso\banco-guardado-*`. Sem a sua resposta, não desfaz.

## Instalador

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\instalador.ps1
```

Gera `.compasso\instalador\Compasso Setup.exe` (Windows x64, por usuário, sem administrador), com o servidor no canal stable,
e diz o caminho, o tamanho e o sha256. Pede Go, Node e npm; a primeira vez baixa o NSIS da internet. Roda `npm ci`, então
feche o compasso aberto a partir desta pasta. Não executa o instalador nem instala nada.

A memória entre conversas vai dentro: o `ai-memory.exe` e, ao lado dele, a `vcruntime140.dll` da Microsoft, para funcionar em
Windows sem o Visual C++. Quem distribui o instalador precisa ter licença do Visual
Studio (`docs\instalador.md`). As licenças de terceiros são geradas por `node licencas.mjs` (mesma página).

O próprio script confere o pacote e sai com código 1, sem deixar o instalador, se faltar o `node-pty-nativo`, o patch do
node-pty, o `nucleo.exe` ou um arquivo da memória (ou se o sha256 dele não for o fixado), ou se algum `.exe`, `.dll` ou `.node`
pedir uma DLL que não vem no Windows nem no pacote.
`-ConferirPacote <pasta win-unpacked>` repete só a conferência. O que entra no pacote está em `app\electron-builder.json`.

O programa vai para `%LOCALAPPDATA%\Programs\Compasso`, e os dados da janela, para `%APPDATA%\Compasso` (no código-fonte
seguem em `%APPDATA%\compasso-app`). O atalho abre a Home: o `Compasso.exe` chama o `nucleo.exe app` sem
janela e sai, e o nucleo abre o `Compasso.exe` de novo. Com o compasso já aberto, a janela dele ganha o foco.
Para ir direto a um projeto: `Compasso.exe -projeto "<pasta>"` (também aceita `-missao` e `-porta`; `-missao` sem
`-projeto` vale no último usado). Com o compasso aberto, isso leva à aba dele.

A prova do instalador (instala, abre com um Claude de mentira, desinstala; no GitHub Actions, só a pedido), como rodar
a parte que não instala e os testes num PC formatado e no Windows Sandbox estão em `docs\instalador.md`; o roteiro da prova
fica em `instalador-prova\`.

**Publicar uma versão:** a rotina `publicar versão` (manual, só da `main`) roda a prova e deixa o `.exe` e o sha256 num
rascunho de Release, com o texto de `docs\versoes\<versão>.md`. Os comandos estão em `docs\instalador.md`.

Ainda falta: a assinatura e a atualização.

**Assinatura, nunca chave paga:** agentes, avulsos e leituras de limite abrem sem as chaves, os tokens, os cabeçalhos e os endereços de API do ambiente do Windows (`ANTHROPIC_API_KEY` e afins; a lista está em `nucleo\cobranca.go`). O código do projeto que um agente roda também não as vê; o PowerShell avulso continua com elas. No Claude, a assinatura também vence a chave, o endereço ou o comando de acesso postos num arquivo de configuração (o `settings.json` da pessoa ou do projeto e o perfil em `%APPDATA%\Anthropic`), sem mexer no arquivo; só a política instalada pela empresa ainda vale. O certificado em que o Claude confia (`NODE_EXTRA_CA_CERTS` e `NODE_TLS_REJECT_UNAUTHORIZED`) é sempre o da pessoa, do `settings.json` dela ou, sem ele, do Windows; o que o projeto pede é ignorado, e quem precisa do certificado da empresa o põe num desses dois lugares. O token do `claude setup-token` (`CLAUDE_CODE_OAUTH_TOKEN`), que é a assinatura da própria pessoa, continua valendo; o Claude não o aceita de um arquivo do projeto. Um aviso no sino diz qual arquivo tenta trocar o quê, uma vez por projeto e a cada mudança. Quem usa gateway ou nuvem de propósito, ou tem um programa que lê a própria `ANTHROPIC_API_KEY` de um `.env` dentro do agente, libera só aquele projeto em Configurações, Cobrança (`arquivo_manda` no `config.json` do servidor; vem desligado, nunca é lido de um arquivo do projeto e vale nos terminais novos). Ao delegar, o orquestrador fica sabendo em que arquivo do projeto algo foi ignorado. No Codex e no Antigravity que você abre, o provedor e o endereço que você pôs nos arquivos deles (`model_provider`, `openai_base_url` e `chatgpt_base_url` do Codex; `modelProvider` do Antigravity) também dão lugar à assinatura, com o mesmo aviso e a mesma liberação por projeto. Três coisas o compasso não desfaz: `gcp` e `customModelsConfig` do Antigravity continuam valendo, e o aviso diz isso; e com `forced_login_method = "api"`, seu ou do projeto, o Codex não abre, porque abrir apagaria o seu login do ChatGPT. `GET /api/cobranca` lista tudo o que há, sem nunca mostrar o valor.

### Primeira abertura

Antes da Home, o compasso confere o Claude Code e a conta. Se falta algo, aparece a tela "Vamos começar", com linhas que se
conferem sozinhas. A pasta só é pedida quando o app foi chamado para abrir o último projeto (`nucleo app -projeto=`) e não há
nenhum, ou a pasta dele foi apagada:

- **Claude Code:** procura; se falta, instala pelo comando oficial da Anthropic, num terminal à vista e só depois do clique.
  Abaixo da 2.1.139, oferece atualizar.
- **Conta do Claude:** `claude auth status` diz se já entrou; o botão roda `claude auth login`. O compasso não lê nem guarda
  senha, código ou e-mail.
- **Pasta do projeto:** escolher uma ou usar a sugerida (`%USERPROFILE%\Compasso\Meu projeto`, criada no clique). Avisa se ela
  está no OneDrive, ou se é o disco inteiro, a pasta do usuário ou do Windows.

"Abrir o compasso" segue na mesma janela, para a Home ou para o projeto escolhido. As perguntas do Claude (confiar na pasta
e trabalhar sem pedir permissão) continuam sendo respondidas por você. Fechou no meio, a tela volta no ponto certo.

Depois da primeira vez, ela só aparece se faltar o Claude Code, se ele for antigo ou se a conta tiver saído ("Abrir assim mesmo" pula a
conta). No código-fonte, ela abre com `nucleo app -projeto=`.

Com o Claude Code e a conta em ordem, a primeira coisa que aparece é a Home, ainda sem projeto: "Abrir pasta" escolhe a
pasta, mostra o que o compasso vai gravar nela e só grava com o seu ok ("Gravar e abrir"). O projeto novo abre no Início, e o
orquestrador abre com o primeiro pedido.

Dependência de desenvolvimento: `electron-builder` 26.18.0 (MIT), versão exata. Ele monta o instalador NSIS por usuário,
com atalho e desinstalação, e copia o Electron e os módulos nativos; sem ele, tudo isso seria um script de empacotamento
nosso para manter. Não vai dentro do app.

## Testes

```powershell
cd nucleo; gofmt -l .; go vet ./...; .\testar.ps1
cd ..\app;  npm run build; npm test
```

O que o servidor e a tela dizem um ao outro fica em `nucleo\testdata\contrato`, conferido dos dois lados (`contrato_test.go` e
`app\src\test\contrato.test.ts`). Mudou um campo de propósito: acerte os dois lados e grave de novo com
`cd nucleo; go test . -run TestContrato -regravar-contrato`.

Ao atualizar o Claude Code, `cd nucleo; $env:COMPASSO_CLAUDE_REAL='1'; go test -count=1 -v -run TestMCPsNoClaudeReal .`
confere, com o Claude de verdade e uma API de mentira, que os MCPs negados ao ajudante continuam sem abrir.

`nucleo\testar.ps1` compila o teste do servidor uma vez, roda em partes ao mesmo tempo e mostra só o resumo e as falhas; sai com erro
se um teste falhar ou não rodar. `-Filtro <nome>` roda só os testes cujo nome casa; `-Partes N` muda a divisão (padrão: 4).

Ao preparar uma versão, `node atualizar-memoria.mjs` mostra se há ai-memory mais novo que o fixado e o que muda; com
`--trocar`, troca e roda as provas de `memoria-prova\`, com o ai-memory e o Claude Code reais e uma API de mentira
(`docs\instalador.md`).

O GitHub roda os mesmos comandos em cada pull request e em cada push na `main` (`.github\workflows\testes.yml`, Windows).
Lá roda também o detector de corrida do Go (`go test -race`), num job à parte: corrida achada reprova o PR.

## Comandos

```
nucleo                  (dois cliques) escolhe a pasta, depois a missão, e abre o orquestrador
nucleo orquestrador     [-projeto .] [-missao <nome|M<n>>] [-do-zero] [-porta N] [-imprimir]
nucleo app              [-porta N] [-app <pasta do app>]   abre na Home, a lista de projetos
nucleo app              -projeto <pasta> [-missao <nome|M<n>>] [-do-zero] [-porta N] [-app <pasta do app>]   direto num projeto
nucleo subir            [-porta N]   sobe o servidor em segundo plano
nucleo serve            [-porta N]
nucleo instalar         [-projeto .] [-porta N] [-wt <arq> | -sem-wt] [-atalho <pasta>|""] [-atalho-app] [-iniciar-com-windows]
nucleo log              [-projeto .] [-task <id>] [-erros] [-n 50]
nucleo arquivar         -missao <nome|M<n>> [-projeto .] [-porta N]
nucleo desarquivar      -missao <nome|M<n>> [-projeto .] [-porta N]
```

`hook`, `aguardar`, `medir` e `preparar` (o app o chama quando a pasta é escolhida) são de uso interno.

O app é achado sozinho a partir da pasta do `nucleo.exe` (`..\app`, `..\..\app` ou `app`; no repositório, `nucleo\bin\` serve); em outro lugar, use `-app`.
No programa instalado, ele acha o `Compasso.exe` duas pastas acima. `-projeto=`, vazio, abre o último projeto usado; sem nenhum, a tela "Vamos começar".
`-missao` e `-do-zero` pedem `-projeto` (`-projeto .` é a pasta de agora). A pasta do usuário do Windows não pode ser um projeto.
Se outro programa estiver na porta do compasso, nada abre, e a mensagem diz qual é.
`nucleo app` abre o app, com os terminais em grade: o orquestrador no alto à esquerda e os ajudantes ao lado. O "⋯" no cabeçalho dele o fixa na lateral, de cima a baixo. Arrastar um terminal pelo cabeçalho muda o lugar dele. "Abrir em nova janela", no "⋯", leva qualquer terminal para uma janela só dele, em outro monitor por exemplo, sem parar o trabalho; "Trazer de volta", ou fechar a janela, o devolve à grade. Fechar o app encerra tudo; com algum terminal aberto, ele antes diz quantos processos vão encerrar e pergunta.
Aberto por atalho, sem terminal, ele fica em segundo plano, sem janela preta, e a saída vai para `~\.compasso\app.log` (dev: `~\.compasso\dev\app.log`).

Atalho do app na Área de Trabalho (também no OneDrive): `nucleo\bin\nucleo.exe instalar -projeto . -atalho-app`.
Sai **Compasso dev** (stable: **Compasso**). Ele abre na Home, também o que já existia com a pasta de um projeto dentro (`-projeto`, sozinho ou com `-app` e `-porta`); com qualquer outra opção, faz o que está escrito nele. Para um atalho que abra direto num projeto, copie-o e mude o nome. Sem `-atalho-app`, o `instalar` cria o **Orquestrador**, do modo terminal.

## Missões

Dividir o trabalho em missões é opcional: quem faz tudo numa missão só não tem passo a mais.

- **Criar:** no app, "Nova missão" leva ao Início: escreva o pedido e o orquestrador começa por ele. Também "Nova missão…" nos dois cliques, ou `-missao "<nome>"`.
- **Reabrir:** cada missão mantém o mesmo orquestrador, e reabri-lo retoma a conversa (`-do-zero` começa sem ela, no mesmo agente). Clicar num orquestrador ou ajudante encerrado retoma a conversa dele.
- **Ao abrir o app:** aparece a Home, com a lista de projetos, e nenhum agente abre. Clicar num projeto abre a aba dele na última missão usada, e só o orquestrador dela retoma a conversa (`projeto_retomar` no `config.json` do servidor, ligada por padrão; desligada, a missão só aparece). O das outras retoma quando você clica na missão; ajudante, um a um. Com `-projeto`, o app abre direto nele.
- **Pasta de rede ou disco fora do ar:** não atrasa a abertura do compasso nem os outros projetos. Quando a pasta volta, o projeto entra sozinho, em até 1 minuto, sem reiniciar nada.
- **Tirar da lista:** só na Home, para a pasta que sumiu. Nada é apagado, e o nome do projeto na memória entre conversas continua dele: outra pasta com o mesmo nome começa com a dela, vazia.
- **O mesmo projeto por outro caminho:** aberto por um atalho de pasta, pela letra ou pelo caminho de rede, ele continua sendo um só, na mesma linha da Home. Uma lista que já tinha o projeto repetido se junta sozinha ao abrir o compasso.
- **Vários projetos:** cada um tem a sua aba, e trocar de aba não para ninguém. Fechar uma aba com alguém trabalhando ou esperando você pergunta antes: manter trabalhando (a aba sai, a Home mostra quantos seguem abertos, traz de volta ou fecha no ×) ou encerrar só os daquele projeto. Fechado e sem ninguém de pé, a pasta dele pode ser movida ou renomeada com o compasso aberto; o mantido fecha sozinho quando o último acaba. Sair do app encerra os de todos, e o aviso soma a conta.
- **Conversa ou terminais:** `Ctrl+Shift+T`, ou o controle na barra, troca entre os terminais e a conversa com o orquestrador, sem reiniciar nada. Ao lado da conversa, um painel mostra a missão e os ajudantes. Como cada missão abre se escolhe nas Configurações.
- **Reorganizar a tela:** se o desenho do app sair do lugar, `F5` (ou "Reorganizar a tela", no menu "⋯" da missão) redesenha a tela e acerta o tamanho dos terminais sem parar ninguém: os programas seguem rodando e tudo volta onde estava, com a rolagem no fim. Com uma janela do app aberta, ele não recarrega e diz por quê. Em Configurações, Terminal, "F5 reorganiza a tela" (ligada por padrão) desliga a tecla, e o `F5` volta a ir para o programa de dentro do terminal.
- **Quem faz o quê:** o orquestrador conversa, confere o pedido no código, acha ou abre a issue (em projeto no GitHub), delega e revisa. Pesquisa a fundo, código, testes e capturas são dos ajudantes, até no pedido pequeno. Ele abre sem as ferramentas de subagente e de workflow do Claude Code; os ajudantes continuam podendo abrir subagentes. Vale na próxima abertura de cada orquestrador.
- **Frentes:** o orquestrador divide um assunto grande em frente (`F3`) e etapas (`F3.2`), e o app mostra em que pé cada uma está: as em andamento em "Informações", no "⋯" da missão, e as paradas e concluídas no Histórico, no pé da lateral. Para isso ele usa a skill `planejar`, que junta as dúvidas numa lista só. Pedido pequeno, ou de várias tasks independentes, segue como task avulsa. Com duas tasks ou mais, ele mostra a divisão numa tabela antes de delegar. O `missao.md` da missão é gerado com tudo isso; anotações suas vão no fim dele, abaixo da marca.
- **Pergunta com prazo:** o orquestrador registra as perguntas que faz a você e segue com o que não depende delas. Sem resposta em 30 min, ele segue com a opção que recomendou, e a mensagem seguinte dele começa dizendo o que foi decidido sem você. O tempo só corre com ele aberto e trabalhando: recomeça quando você fala com ele, quando o compasso ou o computador volta, e quando o limite da conta acaba e volta. Responda "espera" para tirar o prazo; responder depois também vale, e ele ajusta o que já fez. Nunca vence sozinho o que é de dinheiro, publicar ou enviar para fora, apagar dado, banco em uso, regra de negócio, senha ou acesso: quem marca é o orquestrador, e o compasso segura também as que falam disso com as palavras mais comuns. As decisões, com quem decidiu, ficam no `missao.md`. Liga, desliga e muda o tempo em Configurações, "Orquestrador" (de 1 min a 24 horas; vale em poucos segundos, com a contagem do zero). Enquanto há texto seu por enviar a ele, na caixa da conversa ou no terminal, nada vence; o app só avisa que há texto, sem mandá-lo. No terminal ele se guia pelas suas teclas, e quando não dá para saber se sobrou texto, segura por 1 min depois da última. Na lateral, no painel Missão e no Mapa, a pergunta aberta diz "vence em 12 min", "só você decide" ou "esperando você"; o que o prazo decidiu vira um aviso no sino, "Decidido sem você", com o que valeu, até você falar com o orquestrador.
- **Workflows:** a receita de um trabalho que se repete: as perguntas, os passos em ordem, o que prova cada um e onde parar para o seu ok. Peça na conversa ("usa o Teste rápido", que já vem com o compasso) e o orquestrador cria uma frente com os passos. O compasso garante a ordem, a prova e as pausas: nada depois de uma pausa anda sem o seu sim, ela nunca vence sozinha, e pular um passo não pula a pausa dele. O orquestrador só registra o seu sim se você escreveu na conversa depois de a pausa abrir. **O limite disso:** a trava evita engano, como ele seguir sem perguntar; não é uma barreira contra um agente que aja de má-fé, porque ele roda com o seu usuário do Windows. Orquestrador e ajudantes podem propor workflows novos ou mudanças, que ficam à espera do seu ok, com esse mesmo limite. Um workflow que veio na pasta do projeto se usa como os outros: você pede e ele começa, com as pausas que o texto dele tiver. Editar um workflow não mexe no que já está andando. Em Configurações, Workflows, você vê os que tem, lê os passos, manda usar, aprova ou recusa uma proposta (com o que ela muda), volta a uma versão antiga, apaga e traz de volta. Também cria (**Novo workflow**), duplica e edita por formulário, sem ver YAML: o erro aparece no campo, e o que você não salvou fica num rascunho, mesmo fechando o app. O do compasso não muda; duplique para ter o seu. A pausa e a proposta também se respondem em "Precisa de você", na lateral, com **Pode seguir** e **Ainda não**. Dá para pedir um novo na conversa, ou mexer direto no arquivo `.yaml`, em `~\.compasso\workflows` (dev: `~\.compasso\dev\workflows`) ou no `.compasso\workflows` do projeto (dev: `.compasso\dev\workflows`), e o formato está em `docs\arquitetura-v2.md`, 5.6.
- **Prova:** o ajudante que muda arquivo diz, na entrega, o que conferiu, o que falhou e o que ficou sem conferir.
- **Quem faz cada tarefa:** uma tabela sua diz com que modelo, esforço e skills nasce o ajudante de cada tipo de trabalho. Vem vazia, e vazia nada muda: o orquestrador escolhe. Com linhas, ele delega dizendo a linha, e só troca o modelo ou o esforço dela escrevendo o motivo, que aparece na resposta. Skill que não existe no computador não impede de abrir: o ajudante abre sem ela, com aviso. Mudar a tabela vale para as próximas delegações; quem já foi delegado, mesmo na fila ou reaberto, segue com o que recebeu. Ela se preenche em Configurações, "Quem faz cada tarefa", que traz um exemplo de 3 linhas, histórico e desfazer; nada vale antes de Salvar. Fica no arquivo `~\.compasso\quem-faz.json` (dev: `~\.compasso\dev\quem-faz.json`), e um `quem-faz.json` no `.compasso` do projeto troca linhas só nele. Conta e agente já cabem na tabela, mas o compasso ainda não os usa, e avisa; a tela não os mostra, e mantém os que estiverem no arquivo.
- **Decisor (quem escolhe a linha da tabela):** desligado de fábrica. Liga-se no alto de Configurações, "Quem faz cada tarefa" ("Ligar o Jev"; no `config.json`, `decisor_ligado` e `decisor_servico`), onde se escolhe o serviço perguntado primeiro, grava, testa, troca e apaga a chave de cada um, e uma frase diz se ele está rodando ou o que falta. Ligado, com a chave de um serviço e com linhas na tabela, um modelo de decisão (o Jev, pelo OpenRouter ou pela TypeSafe) lê um trecho de cada tarefa ao delegar e escolhe a linha; o orquestrador deixa de opinar. O que você pedir na conversa ("usa o opus nessa") e o que o passo do workflow manda valem mais que ele, também quando ele falha. Frase com negação antes do nome ("não usa o opus") não é pedido, "baixo", "médio", "alto" e "máximo" só valem como esforço com "esforço" ou "effort" por perto, e resposta de uma palavra vale quando é a mensagem inteira. Falhou em até 3 tentativas (erro, mais de 3 s, ou nenhuma linha com 70% de certeza), ninguém abre, e aí o orquestrador escolhe a linha daquela tarefa. A resposta da delegação diz a linha, a certeza e o serviço, e a tela mostra quem escolheu ("Escolha", nos Detalhes do terminal do ajudante e no painel dele no Mapa).
  - **Sai do computador:** o título, o objetivo, o que fazer e os nomes de arquivo da tarefa, sem as pastas, e as linhas da tabela. **Não sai:** contexto, prints, caminhos e entregas. Trecho com cara de e-mail, telefone, IP, CPF, CNPJ, RG (com o rótulo), cartão, texto de conexão, chave, senha ou token reconhecível não é enviado. O que vem depois de "senha", "password", "token" e parecidos, e pode ser o valor, é trocado por "(oculto)" até o fim da frase ou da linha; caminho vira o nome do arquivo ou "(pasta)". A trava não reconhece nome de cliente, senha escrita sem essas palavras antes, nem o fim de um nome de pasta com espaço. Desligado ou sem chave no meio das tentativas, nada mais sai. "Testar" a chave funciona também com o Jev desligado: só roda no seu clique e não leva texto. Ao OpenRouter o compasso exige que o texto não seja guardado; na TypeSafe isso só existe em contrato.
  - **A chave** fica num arquivo por serviço, `decisor-<serviço>.chave`, ao lado do `config.json`, cifrado pelo Windows para o seu usuário. Não aparece na tela, no log nem no `config.json`, e não abre em outro computador.
- **Voz (falar em vez de digitar):** desligada de fábrica e ainda sem tela nem tecla; o servidor já faz a parte dele (`voz_servico`, `voz_tecla`, `voz_modo`, `voz_vocabulario` e `voz_modelo` no `config.json`, e a chave e a transcrição pelas rotas `/api/voz`).
  - **`groq`:** o app manda a gravação (até 5 minutos) e o Whisper do Groq devolve o texto (`whisper-large-v3`, o mais preciso, de fábrica; ou `whisper-large-v3-turbo`, mais barato e rápido). **Sai do computador:** o áudio e o vocabulário. O compasso não guarda o áudio nem o texto, e a chave fica cifrada em `voz-groq.chave`, como a do decisor. Nada é enviado à conversa sozinho.
  - **`claude`:** liga o `/voice` do próprio Claude Code nos Claudes que o compasso abrir depois, sem mexer no seu `settings.json`. Vale a tecla dele (Espaço, ou a do seu `~\.claude\keybindings.json`), sempre segurando, com conta claude.ai. O `voz_tecla` e o `voz_modo` não valem aqui, e o idioma do Claude passa a português se você não escolheu inglês ou espanhol.
- **MCPs do ajudante:** ligado por padrão. O ajudante abre com o compasso, a memória (a do compasso ou a sua), os MCPs do projeto (`.mcp.json` do repositório) e os que o orquestrador pedir em `mcps`; os seus outros MCPs, os de plugin e os de um `.mcp.json` acima do repositório (o da sua pasta de usuário, por exemplo) nem abrem, e cada ajudante usa menos memória. O ajudante sabe quais ficaram de fora e, se não der para fazer sem um, entrega dizendo qual. Em Configurações, "Ajudantes", desligando, ele volta a abrir com todos; vale na próxima abertura de cada um. O compasso só lê os arquivos do Claude Code, sem mexer neles; se não conseguir ler algum, o ajudante abre com todos e o log diz por quê. Orquestrador e terminais avulsos não mudam.
- **Fila de ajudantes:** ligada por padrão. Com o computador apertado, o ajudante novo espera e abre sozinho quando há espaço (sem ninguém trabalhando, um sempre abre). Em Configurações, "Ajudantes", se desliga e se ajusta quanto deixar livre na memória (10%) e no processador (40%) e depois de quanto tempo de espera avisar o orquestrador (15 min). No primeiro minuto depois que o compasso sobe, ainda não há média do processador, e o segundo ajudante espera por ela.
- **Permissão de ajudante:** o Claude Code ainda pergunta antes de alguns comandos, como apagar um alvo que só se descobre na hora. Quando um ajudante cai nisso, o compasso recusa por você: o comando não roda, e ele refaz de outro jeito ou entrega dizendo o que falta. Depois de 3 recusas no mesmo turno, a pergunta aparece para você. Em Configurações, "Ajudantes", dá para voltar a esperar a sua resposta, e vale na hora. Perguntas, planos, o orquestrador e os terminais avulsos não mudam.
- **Limite da conta:** quem o compasso abriu e parou pelo limite de 5 horas continua sozinho quando ele volta, com a janela aberta. Quem já entregou não volta. Quem o Claude Code não espera (a semana, faltando mais de 24 horas, ou depois de tentar várias vezes), o compasso guarda e faz continuar: com o app aberto, 1 min depois da hora ele lê quanto já se usou e, só se houver espaço nas 5 horas **e** na semana, manda um aviso único ao orquestrador (quem segue sozinho, quem o compasso acorda, quem precisa dele) e acorda os ajudantes um de cada vez, com 30 s entre eles. O orquestrador, se também parou, continua primeiro. Se o limite acabar de novo no meio, a fila para. O menu que o Claude Code deixa na tela nesse caso é fechado com um Esc, que não escolhe nada; no Windows Terminal, só você pode fechá-lo. Com o app fechado ninguém lê: quem está no Windows Terminal é acordado quando o app abrir. Com a leitura desligada ou falhando, com a espera cancelada por você, ou com a opção de continuar desligada, quem manda continuar é o orquestrador. Janela fechada não reabre sozinha: o aviso diz qual foi. O `c-status` mostra quem está parado e a hora da volta, quando conhecida. Na tela, ele aparece "esperando o limite", com a hora da volta; se não vai continuar sozinho, passa a "precisa de você", com o que fazer. O sino avisa uma vez quando o limite acaba e outra quando volta. Continuar e avisar se desligam em Configurações, "Limite de uso": o primeiro vale na próxima abertura de cada agente, o segundo na hora. O seu `~\.claude` não muda.
- **Quanto já se usou do limite:** ligada por padrão. Com o app aberto, o servidor pergunta ao Claude Code, ao Codex e ao Antigravity instalados quanto já se usou das 5 horas e da semana, pelos comandos deles e com o login que já está neles, sem gastar mensagem. Lê uma IA por vez: a cada 5 min com algum agente aberto (ajustável, de 5 a 60), a cada 15 min sem nenhum (ou o seu intervalo, se for maior) e 1 min depois da hora em que um limite volta. **No Claude o número é quase na hora:** cada Claude que o compasso abre (orquestrador, ajudante e avulso) conta quanto já se usou logo depois de cada resposta, sem consulta nem gasto, e a barra muda em cerca de 1 s. Com esses números chegando, a leitura do Claude espera até 15 min; ela continua trazendo o limite de cada modelo e vale quando não há terminal aberto. Os números vêm pela linha de status do Claude Code (`statusLine`), e por isso o compasso põe a dele na sessão e roda a sua por dentro, igual: a sua, a do projeto ou nenhuma, sem mexer nos seus arquivos. Trocar a sua no meio da sessão aparece na resposta seguinte. Com uma linha de status imposta pela empresa, ou num computador sem Git Bash, fica só a leitura de tempos em tempos. Projeto liberado na página Cobrança não conta: lá os números podem não ser da sua conta, e a sua linha de status fica como é. Terminais do Claude já abertos passam a contar quando reabrirem. **No Codex também:** com um Codex aberto pelo compasso, a barra muda logo depois de cada resposta. O número vem do arquivo em que o próprio Codex guarda a conversa: o compasso tira dele só os números do limite, e não guarda nem mostra o texto. Codex aberto fora do compasso ou em projeto liberado não é lido, e sem nenhum aberto nada fica olhando. Quando a leitura falha, espera 10, 20 e depois 60 min; pedir para atualizar lê já, com pelo menos 30 s entre duas leituras da mesma IA. Se uma leitura gastar tokens, aquela IA não é mais lida até o servidor reiniciar. Na barra de cima do app, cada IA instalada mostra duas barrinhas (5 horas e semana) e quanto falta para renovar; clicar abre o quadro com tudo, o botão de atualizar e "Ajustar tetos". Os tetos (90% nas 5 horas e na semana, de 50 a 100; cada IA tem o seu, que começa igual ao do Claude) só servem para mostrar e avisar, uma vez no sino por janela: não impedem abrir ajudante. Tudo se ajusta em Configurações, "Limite de uso", menos os tetos, que ficam na página de cada IA em "Suas IAs", e vale na hora (`uso_ligado`, `uso_a_cada_min`, `uso_teto_5h_pct` e `uso_teto_semana_pct`, os do Claude; `codex_teto_*` e `antigravity_teto_*`, os das outras). Desligada (`uso_ligado` falso), nenhum programa é aberto para ler, a leitura em andamento é encerrada e o que os terminais contam é ignorado. O app lê tudo em `GET /api/uso`.
- **O Claude do seu jeito:** em Configurações, Suas IAs, Claude Code. A página diz se você entrou com a sua assinatura e abre o login num terminal, que roda na sua pasta de usuário, e não na do projeto; mostra os limites da conta, com os tetos de aviso, e quais deles aparecem na barra de cima; e cuida da lista de modelos do menu: ordem, padrão, esforço de cada um, tirar, pôr de volta, atualizar e adicionar pelo ID. Também são ali a permissão dos terminais que você abre, a saída detalhada, o idioma das respostas, o auto-compact, a assinatura dos commits, a versão instalada (checar, atualizar num terminal e diagnóstico), a ordem das IAs e desligar o Claude no compasso. Sem escolher nada, tudo abre como antes: o modelo é o do seu Claude, e a sua configuração dele não é tocada. Cada escolha vale no próximo terminal; saída detalhada, idioma, auto-compact e assinatura dos commits, também no orquestrador e nos ajudantes. A permissão do terminal avulso começa igual à do orquestrador e, daí em diante, mudar uma não muda a outra. Desligado no compasso, o Claude não abre nada novo, nem missão; quem está aberto continua, e quem está na fila espera. Atualizar a lista de modelos pergunta à Anthropic sem gastar mensagem; adicionar um modelo pelo ID gasta um pedido mínimo.
- **O Codex e o Antigravity do seu jeito:** em Configurações, Suas IAs, cada um com a página dele, igual à do Claude no que ele também faz (`codex_*` e `antigravity_*`). Vale só para os terminais que você abre. Nos dois, ligar e desligar, permissão, saída detalhada, lista de modelos com esforço e padrão, e tetos; só no Codex, idioma das respostas (somado às instruções que você já tem nele), auto-compact e resposta rápida, que gasta mais do limite. Sem escolher nada, a linha de comando é a de sempre, e vale o que está no programa. Se o servidor não responder, os dois não abrem e a tela diz por quê.
- **Mandar continuar:** peça ao orquestrador, e ele acorda o ajudante parado de onde ele estava (`c-continue`), no app ou no Windows Terminal, sem mexer no que você deixou escrito no terminal. Quem está trabalhando, esperando uma resposta sua, conversando com você ou parado por um Esc seu não é acordado. Vale para ajudante aberto a partir desta versão. Se o compasso reiniciar com um ajudante parado sem entregar, o orquestrador é avisado do mesmo jeito, uma vez só.
- **Arquivo de configurações com erro:** se o `config.json` for editado à mão e ficar com erro, nada é apagado: valem as últimas configurações boas e, se não houver, o que dá permissão ou gasta sem você fica desligado. O sino avisa qual é o arquivo.
- **Histórico no terminal:** o orquestrador e os ajudantes abrem sempre no modo clássico do Claude Code, o que deixa rolar para cima, mesmo que você tenha escolhido tela cheia no seu Claude. A sua configuração não muda, e os terminais avulsos seguem a sua escolha (num usuário novo, o padrão do Claude é tela cheia: `/tui default` neles traz o histórico).
- **Imagem no terminal:** colar um print (`Ctrl+V`) ou arrastar imagens guarda os arquivos em `prints`, na pasta da missão, e escreve o caminho na linha, sem enviar; assim o orquestrador consegue passá-los aos ajudantes. Num terminal avulso sem missão, vão para `prints` no `.compasso` do projeto. PNG, JPG, GIF e WebP, até 10 por vez, de até 20 MB. Em Configurações, Terminal, "Ao colar imagem" volta ao jeito antigo (o programa lê a área de transferência), e vale na hora.
- **Memória entre conversas:** ligada por padrão. O compasso guarda, só neste computador (`~\.compasso\memoria`), os seus pedidos ao orquestrador e as decisões de cada projeto, e os agentes consultam antes de perguntar de novo. É o ai-memory como ele vem: o orquestrador tem as ferramentas e skills dele, a conversa retoma o fio depois de compactar, e uma preferência sua que vale em geral aparece em todos os projetos. O recado de uma conversa para a seguinte é só avisado na abertura, e o orquestrador o aceita, uma vez; o automático só aparece para a mesma missão. Só o orquestrador grava, e arquivos lidos e saídas de comandos não são guardados. Sem chave de IA nem modelo baixado, ficam de fora os resumos feitos por IA e a busca por sentido. Um filtro tira senhas escritas nos formatos mais comuns, não todos. Uma cópia de segurança por dia de uso fica em `~\.compasso\memoria-copias` (as 7 últimas); se ela falhar, a página Memória das Configurações diz por quê. Quem já usa o ai-memory por conta própria continua só com o seu. Fora do ar, os agentes abrem sem ela. Liga e desliga em Configurações, Memória, que mostra se está funcionando, tenta de novo quando para e abre a pasta dela. A mudança vale para os agentes abertos depois; ao desligar, os já abertos precisam ser fechados e reabertos.
- **Quem usa as ferramentas do compasso:** só os agentes que ele abriu, o app e os comandos `nucleo`. Um Claude aberto por fora na mesma pasta, ou num terminal avulso, não vê nenhuma e abre sem erro. Cada agente recebe uma chave sorteada ao abrir, que só serve para ele e acaba quando ele fecha. A do app e dos comandos fica em `~\.compasso\servidor-<porta>.chave` (dev: `~\.compasso\dev\`), que só o seu usuário do Windows abre, e muda toda vez que o servidor sobe. **O limite disso:** protege de acesso por engano e de outros programas comuns, não de um vírus nem de um agente que aja de má-fé. Um programa que rode com o seu usuário pode ler esse arquivo ou a memória de outro programa, e a chave de um agente fica à vista dos comandos que ele roda. Se o agente mostrar o próprio ambiente (um `printenv`, por exemplo), a chave entra na conversa e pode sair no "Copiar com ferramentas"; quando o agente fecha, ela deixa de valer. Não é uma opção.
- **Depois de atualizar:** os agentes que já estavam abertos continuam até fechar. Se o app avisar "Feche e abra o compasso", é porque ele e o servidor são de versões diferentes. Na primeira abertura de um agente, o compasso acrescenta a chave no `.mcp.json` do projeto; se o arquivo estiver somente leitura (lock do SVN), ele não o destrava: avisa qual é, e você trava o arquivo ou desmarca "Somente leitura".
- **Arquivar:** "Arquivar", no menu "⋯" da missão (ou `nucleo arquivar -missao M2`), tira da frente uma missão que acabou, sem apagar nada: tasks, frentes, entregas, conversas, prints e o `missao.md` ficam. É recusado, dizendo quem, com ajudante aberto, abrindo, na fila ou esperando o limite, ou com o orquestrador trabalhando ou com uma pergunta na tela; orquestrador parado é fechado junto. Arquivada, ela não recebe aviso, não abre agente, sai do `c-status` e não é a que volta ao abrir o app; com todas arquivadas, comece uma nova. "Trazer de volta", em "Arquivadas", no fim da lista (ou `nucleo desarquivar -missao M2`), devolve tudo, e o orquestrador reabre com a conversa. O servidor não vê os terminais avulsos da missão: pelo app, a tela pede que você os feche antes; pelo comando, feche-os você. No mesmo menu, "Fixar no topo" deixa primeiro na lista a missão que você mais usa.
- **Ajudante numa cópia de trabalho:** o orquestrador pode dizer, ao delegar, em que pasta o ajudante trabalha (uma cópia do repositório, feita com `git worktree`, ou uma pasta dentro do projeto), e ele já abre nela. Assim um engano fica na cópia, e não no que você está usando. A pasta aparece em "Detalhes", no "⋯" do terminal, e vale também ao reabrir, recomeçar ou sair da fila; se ela não existe mais, ele não abre, e o aviso diz qual é. O compasso não cria nem apaga cópias. No repositório do próprio compasso, de onde o app roda, os ajudantes têm ainda uma trava contra engano: a pasta de um `cd` não passa para o comando seguinte, e apagar o `node_modules` ou o `dist` do app é recusado. Ela não pega o comando que escreve a pasta do app por extenso no `npm`, nem o que apaga a pasta `app` inteira.
- **Mesmos arquivos:** ao delegar, o compasso compara o "Onde mexer" da task com o das tasks em andamento das outras missões ativas do projeto. Se o caminho for o mesmo, ou um estiver dentro do outro, o orquestrador é avisado de qual missão, task e arquivos, e delega assim mesmo. Na dúvida ele não avisa: um nome solto sem pasta conhecida pode passar.

Para desenvolver o núcleo com hot-reload, rode `nucleo\dev.ps1` (`[-Porta 7778] [-Fonte <pasta do go.mod>] [-Uma]`): ele vigia os `.go`, `.md` e `.sql`, recompila e troca o servidor dev sem derrubar as sessões.

## Pastas

- `nucleo\` (servidor e comandos; um arquivo por assunto, dito no alto de cada um), `app\` (janela), `docs\` (desenho e testes reais).
- `memoria-prova\` — as provas que rodam a cada troca de versão do ai-memory (`atualizar-memoria.mjs`).
- `<projeto>\.compasso\` — registro do projeto (`compasso.db`), eventos por mês, `clis.json` e `missoes\M<n>\`. O dev usa a subpasta `dev\`.
- `~\.compasso\` — banco global, logs, a tabela `quem-faz.json` e as cópias dela em `quem-faz-historico\`, os seus workflows em `workflows\` (com `propostas\` e `historico\`), a memória entre conversas em `memoria\` e as cópias dela em `memoria-copias\`, o `nucleo.exe` stable em `nucleo\` e o canal dev em `dev\`.
- `config\statusline.ps1` — statusline do Claude Code (PowerShell).
- `orquestra\lib\` — apoio em PowerShell para scripts de skills: leitura do `.env` e cofre de chaves.
