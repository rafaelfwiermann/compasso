# Instalar o compasso em outro PC (Windows)

Do zero até o app aberto, para continuar o desenvolvimento lá. Siga na ordem. Tudo é digitado no **PowerShell**
(menu Iniciar, escreva `powershell`). Os exemplos usam a pasta `C:\compasso-dev`; pode ser outra, inclusive com
espaço ou acento: troque em todos os comandos.

## Se quem segue é o Claude Code

O dono pode pedir ao Claude Code deste PC para fazer a instalação. Claude, siga assim:

- **Confira antes de fazer.** Cada passo diz o que deve aparecer; o que já estiver certo, pule. `preparar.ps1 -SoConferir`
  mostra de uma vez o que falta.
- **Faça você:** os `winget` e o `npm` da seção 1, o clone, o `preparar.ps1` e o atalho da seção 3.
- **Peça ao dono, um por vez, e espere:** os logins do GitHub e do Claude (é ele quem digita senha e código), a permissão
  de administrador que o Windows pedir, e a tela de confiança e do Bypass. Nunca peça senha, código ou chave na conversa.
- **PATH novo só vale em terminal novo.** Depois de instalar, se um programa não for achado, peça ao dono para fechar e
  abrir o Claude Code e continue de onde parou.
- **Nome e e-mail do Git:** pergunte ao dono. Para não expor o e-mail, use o `noreply` da conta dele
  (`gh api user --jq '"\(.id)+\(.login)@users.noreply.github.com"'`).
- **Já existe `C:\compasso-dev`?** Olhe o que há dentro e pergunte. Não apague nem clone por cima.
- **Falhou?** Leia a saída, veja a seção 6 e tente uma vez. Continuou, mostre o erro ao dono. Não contorne: nada de
  desligar antivírus, mudar a política de scripts do Windows ou editar o código para compilar.
- **Pare no fim da seção 3**, com o atalho criado. O teste da seção 4 é o dono quem faz, no app aberto por ele.
- No fim, diga o que instalou, as versões, o que pulou e o que ficou pendente. Se um passo daqui estava errado, abra uma
  issue no repositório com o que aconteceu, sem nome de usuário nem e-mail.

## 1. Instalar os programas

| Programa | Versão | Comando | Deve aparecer ao conferir |
|---|---|---|---|
| Git | recente (testado 2.54) | `winget install -e --id Git.Git` | `git --version` |
| Go | 1.27 ou mais nova | `winget install -e --id GoLang.Go` | `go version` |
| Node.js 22 | 22.13 ou mais nova | `winget install -e --id OpenJS.NodeJS.22` | `node --version` → `v22.…` |
| GitHub CLI | recente (testado 2.102) | `winget install -e --id GitHub.cli` | `gh --version` |

- O Windows pode pedir permissão de administrador em cada instalação.
- Se `winget` não existir, instale o "Instalador de Aplicativo" pela Microsoft Store.
- Use o Node **22**, que é o testado. O pacote "Node LTS" do winget instala uma versão mais nova, não testada aqui.

Depois **feche o PowerShell e abra outro** (só assim ele enxerga os programas novos) e instale o Claude Code:

```powershell
npm.cmd install -g @anthropic-ai/claude-code
claude.cmd --version
```

Deve aparecer algo como `2.1.356 (Claude Code)`. Precisa ser **2.1.139 ou mais novo**: abaixo disso os hooks do compasso não
funcionam.

Se o Claude Code já veio pelo instalador do site (`irm https://claude.ai/install.ps1 | iex`) ou pelo
`winget install -e --id Anthropic.ClaudeCode`, não precisa instalar de novo: o app acha os três, estejam ou não no PATH.
Ele procura nesta ordem: a variável `COMPASSO_APP_CLAUDE`, o primeiro `claude` do PATH, a pasta do instalador do site
(`%USERPROFILE%\.local\bin`) e a do winget. O `winget` não atualiza o Claude sozinho.

Opcionais: PowerShell 7 (`winget install -e --id Microsoft.PowerShell`) e Windows Terminal (só para usar o compasso
fora do app). Não é preciso Visual Studio.

## 2. Entrar no GitHub e no Claude

O repositório é **privado**: entre com a conta `rafaelfwiermann`, ou com uma conta que ela tenha convidado.

```powershell
gh auth login --hostname github.com --git-protocol https --web
gh auth setup-git
gh repo view rafaelfwiermann/compasso --json visibility
```

O primeiro comando mostra um código e abre o navegador: cole o código e autorize. O último deve responder
`{"visibility":"PRIVATE"}`. Se disser que não achou o repositório, a conta é a errada (`gh auth status` mostra qual é).

O Git precisa saber quem assina os commits (uma vez por PC):

```powershell
git config --global user.name "Seu Nome"
git config --global user.email "seu@email"
```

## 3. Baixar, compilar e abrir

```powershell
gh repo clone rafaelfwiermann/compasso C:\compasso-dev
cd C:\compasso-dev
powershell -NoProfile -ExecutionPolicy Bypass -File .\preparar.ps1
```

O `preparar.ps1` confere os programas do passo 1 (uma linha `OK` para cada), compila e roda os testes do app. Leva
alguns minutos na primeira vez (2 min e 20 s no PC antigo, com internet boa). No fim aparecem `# fail 0`, `Compilado.`
e o comando para abrir. Se faltar algo, ele diz o quê e o comando, sem mudar nada.

Agora entre no Claude, **dentro da pasta do projeto** (uma vez):

```powershell
claude.cmd
```

Se o Claude veio pelo instalador do site e o PowerShell não achar o comando, use `& "$HOME\.local\bin\claude.exe"`; pelo
winget, `claude`.

Escolha o tema, faça o login no navegador e responda que **confia na pasta**. Depois saia com `/exit`.

### Criar o atalho

Na pasta `C:\compasso-dev`:

```powershell
.\nucleo\bin\nucleo.exe instalar -projeto . -atalho-app
```

Deve aparecer `atalho em …\Compasso dev.lnk`.

Aparece **Compasso dev** na Área de Trabalho. Dois cliques: a janela do compasso abre em poucos segundos, na Home, a lista
de projetos. Nenhum agente abre sozinho. Se a lista estiver vazia, use "Abrir pasta" e escolha `C:\compasso-dev`. Clique no
projeto, escreva o primeiro pedido e clique em "Começar": o orquestrador (`O1`) abre com ele. Fechar a janela encerra tudo.

## 4. Conferir que deu certo

1. Abra pelo atalho, clique no projeto e comece uma missão com o pedido do passo 2. Se o Claude perguntar sobre o modo
   **Bypass Permissions**, escolha "Yes, I accept": os agentes do compasso trabalham sem pedir permissão a cada passo.
2. O pedido:
   > Teste de instalação: peça a um ajudante para criar o arquivo `teste-instalacao.txt` na raiz do projeto com a
   > palavra `ok`, sem commit, e me avise quando ele entregar.
3. Um painel de ajudante (`A1`) aparece à direita, trabalha e entrega. O `O1` avisa você.
4. Confira no PowerShell e apague o arquivo de teste:
   ```powershell
   Get-Content C:\compasso-dev\teste-instalacao.txt   # ok
   Remove-Item C:\compasso-dev\teste-instalacao.txt
   ```

## 5. Continuar o desenvolvimento

### O que levar do PC antigo

O código já está no GitHub. Ficam só no PC antigo os planos, as entregas, os rascunhos, as referências e os prints.
Para levar, **no PC antigo**, na pasta do projeto:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\levar.ps1
```

Ele lista os arquivos, pede `s` e grava `compasso-levar-<data>.zip` na Área de Trabalho. Os prints e textos mostram
seu e-mail: o arquivo é **só para você**. Leve por pendrive ou pela sua nuvem pessoal, nunca pelo GitHub. No PC novo:

```powershell
Expand-Archive -LiteralPath "$HOME\Downloads\compasso-levar-<data>.zip" -DestinationPath C:\compasso-dev\.compasso -Force
```

Depois peça ao orquestrador: *"Leia `.compasso\herdado\LEIA.txt`, o `missao.md` e os planos em `.compasso\herdado` e
me diga onde paramos."*

### O que não levar

| O quê | Por quê |
|---|---|
| A pasta `.compasso` inteira (banco, conversas, logs) | É grande, tem tudo que você digitou e os caminhos do PC antigo |
| `.mcp.json`, `.claude\settings.local.json`, `.nucleo` | São de um PC só; o compasso cria os do novo sozinho |
| `C:\Users\<você>\.compasso` | Registro e programas instalados do PC antigo, e o login das outras contas do Claude e do Codex (`contas\`): entre de novo em cada uma |
| Logins (Claude, GitHub), `.env`, chaves | Entre de novo no PC novo; segredo não se copia |
| `C:\Users\<você>\.claude` (skills, `CLAUDE.md`) e o ai-memory | Apontam para programas do PC antigo; o compasso não depende deles |

A memória do ai-memory e suas instruções pessoais do Claude não vão junto: o Claude do PC novo começa sem elas.

### Trabalhar em dois PCs sem um atropelar o outro

- **Antes de começar** em qualquer um: `git switch main` e `git pull`.
- Cada assunto num **ramo próprio**, que vira um **PR**. Peça ao orquestrador; o outro PC recebe depois do merge, com
  `git pull`.
- **Não mexa no mesmo ramo nos dois ao mesmo tempo.** Para passar um trabalho pela metade: commit e push num, pull no
  outro.
- Antes de trocar de PC, confira que não ficou nada para trás: `git status`.
- **Missões, tasks e conversas não se sincronizam.** Cada PC tem as suas, e os números (`M1`, task 001) se repetem.
  O que o outro PC precisa saber vai para o PR ou para um arquivo do repositório. Não copie o banco (`compasso.db`)
  nem ponha `.compasso` numa pasta sincronizada.

### Atualizar o app

Feche o app e dê dois cliques em `atualizar.cmd`, na pasta do projeto, ou rode:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\atualizar.ps1
```

Não precisa de `git pull`: ele baixa a `main`, guarda uma cópia, instala o que faltar, compila, testa, troca e abre. Se um
passo falhar, a versão anterior volta e abre. Ele recusa, sem mudar nada, com o app aberto, fora do ramo `main` ou com
arquivo do projeto alterado. Se faltar alguma peça do app, ele conserta, mesmo sem versão nova. Para desfazer depois, feche o app e rode o mesmo comando com `-Voltar`: ele volta também os outros projetos da lista, e pergunta antes se algo sai da tela. O registro fica em
`.compasso\atualizar.log`.

## 6. Problemas prováveis

| O que aparece | O que fazer |
|---|---|
| "a execução de scripts foi desabilitada neste sistema" | Use os comandos como estão aqui: `powershell -ExecutionPolicy Bypass -File …`, `npm.cmd` e `claude.cmd` |
| `preparar.ps1` diz que falta um programa que você acabou de instalar | Feche o PowerShell e abra outro. Se só o atalho não achar, saia do Windows e entre de novo |
| "Não achei o Claude Code" | A mensagem lista onde o app procurou. Instale por um dos comandos do passo 1; se a lista citar `COMPASSO_APP_CLAUDE`, corrija ou apague essa variável |
| Porta em uso, ou "ja ha um app aberto na porta" | Feche o outro compasso. Se for outro programa (`Get-NetTCPConnection -LocalPort 7778 -State Listen`), troque a porta: crie o atalho de novo, com `-porta 7790` no fim do comando da seção 3 (e `-Porta 7790` no `atualizar.ps1`) |
| O atalho não abre nada | Dê dois cliques em `atualizar.cmd`: se faltar alguma peça, ele conserta. Se continuar, leia o fim de `$HOME\.compasso\dev\app.log` |
| `não achei o app` | O `nucleo.exe` saiu de `nucleo\bin` ou falta a pasta `app`. Rode o `preparar.ps1` e use o `nucleo.exe` que ele compila |
| Antivírus apaga ou bloqueia o `nucleo.exe` | Acontece com programa compilado em casa. Veja o histórico em "Segurança do Windows" e, se você concordar, crie uma exceção para `C:\compasso-dev\nucleo\bin` |
| Erro com `node-pty` ou `node-gyp` | O `node-pty` já vem compilado para o Node 22 de 64 bits. Confira `node --version` e rode o `preparar.ps1` de novo |
| Falha só na etapa `Testes` | O app já foi compilado e abre. Mande a saída para o orquestrador investigar |

## O que ainda não foi verificado

Este passo a passo foi seguido num clone limpo, em pasta temporária com espaço e acento, no PC antigo, com um programa
de mentira no lugar do Claude. Só o PC novo prova: a instalação pelo `winget`, o login no GitHub e no Claude, as telas
de primeira vez do Claude (inclusive a do Bypass), o teste da seção 4 com o Claude de verdade, o antivírus e o Windows
ARM.
