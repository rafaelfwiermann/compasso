# Instalador: montar, provar e publicar

## Montar

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\instalador.ps1
```

Sai em `.compasso\instalador\Compasso Setup.exe`. O que ele confere e onde instala está no `README.md`, seção Instalador.
**Não distribua o exe** (o Release do repositório privado é só para teste do dono): falta a assinatura, há licenças que pedem mais que o aviso (abaixo) e os ícones das IAs são os coloridos.

## A memória dentro do instalador

`memoria.ps1` (chamado pelo `instalador.ps1`) traz para `nucleo\bin\memoria`, e o pacote leva para `resources\nucleo\memoria\`:

| Arquivo | De onde vem |
|---|---|
| `ai-memory.exe`, `LICENSE` | zip oficial do projeto no GitHub (MIT) |
| `vcruntime140.dll` | pacote `Microsoft.VC.14.52.CRT.Redist.X64.base` do catálogo do Visual Studio 2026 (`https://aka.ms/vs/stable/channel`) |

O `ai-memory.exe` pede a `vcruntime140.dll`, que não vem no Windows. Ao lado do programa, o Windows usa essa cópia e dispensa o
Visual C++ instalado e o administrador. Endereços, versões e sha256 estão em `nucleo\memoria-versao.json`, e a assinatura da
Microsoft é conferida ao baixar.

**Para distribuir**, a licença da Microsoft pede:
- licença válida do Visual Studio de quem distribui. A Community é gratuita para pessoa física e, em empresa, até 5 usuários;
  não vale para empresa com mais de 250 PCs ou usuários, ou mais de US$ 1 milhão de receita anual
  ([lista do que se redistribui](https://learn.microsoft.com/en-us/visualstudio/releases/2026/redistribution),
  [termos](https://visualstudio.microsoft.com/license-terms/));
- que quem instala aceite termos que protejam a DLL. **O instalador ainda não mostra termos.**

O Windows Update não atualiza essa cópia. Ao subir a versão do ai-memory, ou quando a Microsoft corrigir o runtime, troque os
quatro campos `vc_*` e `sha256_dll` pelos do catálogo, numa versão igual ou mais nova que a das ferramentas que compilaram o
programa e fora de prévia.

## Trazer o ai-memory mais novo

A cada versão do compasso que for sair, traga a versão final mais nova do
[ai-memory](https://github.com/akitaonrails/ai-memory/releases). É um assunto próprio: PR separado, na `main` antes de
publicar. Rode numa cópia do repositório em que o compasso **não** esteja aberto, porque as provas trocam o
`nucleo\bin\memoria`. Pede Node, Go, [cargo](https://rustup.rs), o Claude Code instalado (as provas usam uma API de mentira:
não gastam mensagem) e internet.

1. `node atualizar-memoria.mjs`: só mostra. Se a fixada já é a mais nova, acabou. Senão, mostra o que o `CHANGELOG.md` do
   projeto diz das versões no meio (a primeira frase de cada item; o texto inteiro em
   `.compasso\memoria-prova\<versão>\notas.md`), o que mudou nos dois programas (ferramentas do MCP, skills, eventos, opções do `config.toml` e ajuda) e o que há
   para decidir. Avisa se a DLL do Visual C++ precisa ser mais nova.
2. `cd app; npm ci; cd ..` e `node atualizar-memoria.mjs --trocar`: baixa, confere o sha256 com o do Release e as DLLs que o
   exe pede, grava `nucleo\memoria-versao.json` (sem tocar nos campos `vc_*`) e roda as provas: cerca de 10 minutos. Se o
   download ou uma conferência falhar, nada muda.
3. Resolva o "decidir". Ferramenta ou skill nova, ou que sumiu, reprova os testes até entrar em `nucleo\memoria_ligar.go`,
   liberada ou negada (os ajudantes abrem em bypass: o que não está em lista nenhuma roda sem perguntar). Opção nova fica
   no padrão do programa; se o compasso precisa de outro, é em `nucleo\memoria.go`.
4. Mudou algo? `node atualizar-memoria.mjs --provar` repete as provas.
5. Olhe o `git diff` e siga com o PR. Diga no texto da versão que a memória de quem já usa é convertida ao abrir.

As provas (registro de cada uma em `.compasso\memoria-prova\<versão>\`):

| Prova | O que mostra |
|---|---|
| `go test` com `COMPASSO_MEMORIA_REAL=1` | o servidor com o programa real: abrir, projetos, senhas, cópia, restaurar, apagar, ferramentas e skills novas; e a lista de licenças |
| `memoria-prova\banco.js` | a memória criada pela versão anterior abre na nova, com as páginas e as sessões; diz se dá para voltar |
| `memoria-prova\vazamento.js` | nada do que as ferramentas mostram fica gravado, com o Claude Code real. A proteção contra importar a transcrição depende de um efeito do programa que não é promessa dele |
| `memoria-prova\recado.js` e `fluxo.js` | recado entre conversas, preferências, skills e um projeto do começo ao fim, com o Claude Code real |

**Antivírus:** o Defender já barrou um `nucleo.exe` recém-compilado (`Trojan:Win32/Bearfoos.A!ml`, um palpite por
aprendizado de máquina), e a prova para em `compilar o servidor` com `contains a virus`. Não desligue o antivírus nem crie
exceção às cegas: rode `--provar` mais tarde. Se continuar, mande o arquivo à Microsoft para análise
(<https://www.microsoft.com/wdsi/filesubmission>).

**Voltar:** antes de outra versão abrir o banco, o compasso faz uma cópia em `~\.compasso\memoria-copias`. Da 3.7.8 para a
3.8.0, a anterior **não abre** o banco já convertido: voltar é restaurar a cópia, e se perde o que foi gravado depois dela.

A rotina `publicar versão` avisa, sem reprovar, quando há versão mais nova que a fixada.

## Licenças de terceiros

| Lista | O que cobre | No instalado |
|---|---|---|
| `app\THIRD_PARTY_LICENSES` | Electron, pacotes npm, winpty, Terminal da Microsoft, NSIS, `elevate.exe` e ícones | dentro do `app.asar` |
| `nucleo\THIRD_PARTY_LICENSES` | módulos Go, biblioteca do Go, textos adaptados, ai-memory e a DLL da Microsoft | `resources\nucleo` |
| `nucleo\THIRD_PARTY_LICENSES_AI_MEMORY` | o que vai dentro do `ai-memory.exe` (Windows x64) | `resources\nucleo` |

Electron e Chromium têm ainda os próprios arquivos (`LICENSE.electron.txt` e `LICENSES.chromium.html`), postos pelo empacotador.

**Refazer** ao mudar uma dependência, a versão do Go ou a do ai-memory. Pede `npm ci` feito em `app`, Go,
[cargo](https://rustup.rs) e internet (baixa o fonte público do ai-memory e os pacotes do crates.io):

```powershell
node licencas.mjs
```

O que vem antes da linha `Daqui para baixo é gerado` é escrito à mão: ícones, textos adaptados, NSIS, ai-memory e a DLL.
Confira à mão também ao subir o `electron-builder`.

Os testes (`go test` e `npm test`) reprovam, sem internet, quando entra um módulo Go ou um pacote npm sem licença, ou quando
muda o ai-memory fixado. A conferência das bibliotecas contra o próprio `ai-memory.exe` só roda onde o `memoria.ps1` já o
baixou.

**Pedem mais que o aviso** (decidir antes de distribuir):

| O quê | Onde vai | Licença | O que falta |
|---|---|---|---|
| xdiff, dentro do libgit2 | `ai-memory.exe` | LGPL-2.1+ | oferecer o fonte e o jeito de religar o programa com o xdiff alterado |
| libgit2 | `ai-memory.exe` | GPL-2.0 com exceção de link | a exceção libera o programa ligado a ele; confirmar que o fonte do libgit2 não precisa ir junto |
| `elevate.exe` | `resources` | LGPL-2.1+ | oferecer o fonte, ou tirar do pacote (`packElevateHelper`, não testado) |
| StdUtils e nsis7z (7-Zip) | instalador | LGPL | oferecer o fonte; conferir a do nsis7z |
| ffmpeg do Electron (`ffmpeg.dll`) | pasta do programa | LGPL-2.1+ | oferecer o fonte da versão usada pelo Electron |
| option-ext | `ai-memory.exe` | MPL-2.0 | dizer onde está o fonte; a lista aponta o crates.io, confirmar que basta |
| vcruntime140.dll | ao lado do `ai-memory.exe` | termos da Microsoft | quem instala aceitar termos (acima) |

## Provar no GitHub Actions

A rotina `prova do instalador` (`.github\workflows\instalador.yml`) roda só quando alguém pede. Na página do repositório:
Actions → prova do instalador → Run workflow. Ou:

```powershell
gh workflow run instalador.yml --ref <ramo>
gh run watch
```

O botão e o comando só aparecem depois que o arquivo da rotina estiver na `main`.

O resultado de cada conferência, com o motivo da falha, fica no resumo da execução. As capturas e os logs ficam no artefato
`prova`, por 5 dias. O instalador só é guardado (um dia) quando é a `publicar versão` que roda a prova.

Ela monta o instalador, instala em silêncio, abre pelo `Compasso.exe` sem Go, Node, npm e Git no PATH, cai na Home,
abre uma pasta nova (nada é gravado antes do ok), cria uma missão com um orquestrador de mentira, faz um ajudante entregar e o orquestrador ser acordado, dá o
segundo clique, fecha e desinstala. O Claude de mentira (`instalador-prova\claude-falso.mjs`) roda os hooks, chama as
ferramentas `c-*` e consulta a memória; nada vai para a Anthropic. A prova confere que a memória é a do compasso, que o
`ai-memory.exe` carregou a `vcruntime140.dll` do pacote (e não a do System32), que fechar não o deixa de pé e que desinstalar
deixa os dados dela.

### Rodar aqui, sem instalar

A parte que abre e confere roda em qualquer computador, sobre o pacote desempacotado, com usuário, pasta e porta
temporários (a memória fica na porta do servidor mais 2) e com as janelas numa área de trabalho separada do Windows. Pede
Node 22 ou mais novo.

```powershell
node instalador-prova\prova.mjs abrir .compasso\instalador\win-unpacked
```

O usuário e as pastas temporários têm acento, porque é aí que um caminho costuma se estragar. `--saida <pasta>` diz onde
ficam as capturas, os logs (com os eventos do servidor) e o `resumo.md`. A parte que instala e desinstala recusa rodar fora do GitHub Actions.

## O que ela não prova

- **Computador limpo.** A máquina do GitHub vem com Git, Node e várias DLLs. Ficam fora do PATH, mas estão instalados.
  Por isso o `instalador.ps1` confere também as DLLs que cada programa do pacote pede.
- **Instalar sem administrador.** A máquina do GitHub roda como administrador. A prova confere que o instalador não pede
  elevação, que o programa fica na pasta do usuário e que nada é registrado para o computador todo.
- **A tela "Vamos começar":** o Claude de mentira já está instalado e na conta, e ela não aparece (testada em `app\src\test\primeira.test.ts`).
- **O seletor de pastas do Windows:** a prova responde no lugar dele.
- **Claude de verdade:** instalação, login, as perguntas de confiança e de Bypass, e os hooks sem Git.
- **SmartScreen, antivírus,** atualização por cima e o foco da janela na tela.

## Publicar uma versão

A rotina `publicar versão` (`.github\workflows\publicar.yml`) roda a prova acima e, só se ela passar, cria um **rascunho**
de Release, marcado como pré-lançamento, com o mesmo `.exe` que passou (`Compasso-Setup-<versão>.exe`) e o `.sha256` dele.
Ninguém além de quem escreve no repositório vê o rascunho.

Antes, traga o ai-memory mais novo (acima). Depois, na `main`: a versão nova em `app\package.json` e no lock (`npm version <versão> --no-git-tag-version`, em `app`) e o
texto dela em `docs\versoes\<versão>.md`. No texto, confira os itens guardados em comentário. Depois:

```powershell
gh workflow run publicar.yml --ref main
gh run watch
gh release view v<versão> --web    # confira o texto e os dois arquivos
gh release edit v<versão> --draft=false
```

A etiqueta `v<versão>` só nasce ao publicar. A rotina recusa, sem criar nada, fora da `main`, sem o texto ou com a etiqueta
já usada por uma etiqueta, um Release ou um rascunho (a lógica é o `publicar.mjs`, testado no `npm test`). Ela nunca apaga
nem troca arquivo: rascunho que não serviu se apaga à mão. Release publicado não se troca; suba a versão.

## Testar num PC formatado

O que as outras provas não alcançam: Windows sem nenhum programa de desenvolvimento, SmartScreen, o Claude Code de verdade.
Anote a versão do Windows (`Win+R`, `winver`) e siga; parou num passo, mande o que a coluna pede.

| Passo | Tem de acontecer | Se falhar, mande |
|---|---|---|
| 1. Baixar o `.exe` da página do Release | O sha256 bate: `Get-FileHash <arquivo>` | foto da página e do resultado |
| 2. Dois cliques; **Mais informações → Executar assim mesmo** | Não pede senha de administrador; o compasso abre sozinho | foto do aviso ou do erro, e o nome do antivírus |
| 3. **Instalar o Claude Code** | A linha fica "pronto", com a versão | foto da tela inteira, com o terminal |
| 4. **Entrar na conta** | O navegador abre e a linha fica "pronto" | foto da tela, **sem o código** do login |
| 5. **Abrir o compasso** | Aparece a Home, só com **Abrir pasta** | foto e os logs |
| 6. **Abrir pasta** (crie uma no próprio seletor) e **Gravar e abrir** | A tela diz o que vai gravar; depois do ok, o projeto abre no Início, sem orquestrador | foto e os logs |
| 7. Escrever um pedido e **Começar** | A missão abre com o orquestrador | foto e os logs |
| 8. Responder às perguntas do Claude | O Claude fica pronto para escrever | foto do terminal e os logs |
| 9. Pedir: "delegue a um ajudante criar o arquivo oi.txt" | O ajudante abre e entrega; o orquestrador avisa sozinho; o arquivo existe | foto e os logs |
| 10. Configurações → Memória | Estado "funcionando" | foto e os logs |
| 11. Fechar e olhar o Gerenciador de Tarefas | Não sobra `Compasso.exe`, `nucleo.exe`, `ai-memory.exe` nem `claude.exe` | foto da lista |
| 12. Abrir pelo atalho | Aparece a Home, sem "Vamos começar" e sem agente; o projeto está em "Abertos da última vez", e o clique nele traz a mesma missão | foto e os logs |
| 13. Desinstalar (Configurações → Aplicativos) | Saem o programa e os atalhos; ficam `%USERPROFILE%\.compasso` e a pasta do projeto | o que sobrou |

Se no passo 2 o Windows bloquear **sem** "Executar assim mesmo", é o Controle de Aplicativo Inteligente (o texto da versão
diz o que fazer). Anote que aconteceu.

**Os logs:** feche o compasso e rode no PowerShell. Sai o `compasso-logs.zip` na Área de Trabalho.

```powershell
$c = "$env:USERPROFILE\.compasso"
$logs = "$c\*.log", "$c\eventos-*.jsonl", "$c\memoria\saida.log" | Where-Object { Test-Path $_ }
Compress-Archive -Path $logs -DestinationPath "$([Environment]::GetFolderPath('Desktop'))\compasso-logs.zip" -Force
```

| Arquivo | O que conta |
|---|---|
| `%USERPROFILE%\.compasso\app.log` | a abertura e a janela, inclusive a tela "Vamos começar" |
| `%USERPROFILE%\.compasso\serve.log` | o servidor |
| `%USERPROFILE%\.compasso\eventos-AAAA-MM.jsonl` e o da pasta `.compasso` do projeto | o que cada agente fez e por que não abriu |
| `%USERPROFILE%\.compasso\memoria\saida.log` | a memória entre conversas |

Mande também o `eventos-*.jsonl` de `<projeto>\.compasso`, se a falha foi depois de abrir o projeto. Olhe antes de mandar:
eles podem citar o texto dos seus pedidos. **Não mande** as pastas `%USERPROFILE%\.claude` e
`%USERPROFILE%\.compasso\contas` (guardam logins), o `compasso.db` nem a pasta `memoria` inteira.

## Provar no Windows Sandbox

Sem um PC limpo, o Sandbox serve: Windows limpo e descartável (Windows Pro; ligue em Ativar ou desativar recursos do
Windows → Área Restrita do Windows). Copie o `Compasso Setup.exe` para dentro dele e siga a tabela acima a partir do passo 2.
Fechar a Área Restrita apaga tudo, inclusive o login e os logs: copie-os para fora antes.
