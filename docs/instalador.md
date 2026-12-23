# Instalador: montar e provar

## Montar

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\instalador.ps1
```

Sai em `.compasso\instalador\Compasso Setup.exe`. O que ele confere e onde instala está no `README.md`, seção Instalador.
**Não distribua o exe:** falta a assinatura, há licenças que pedem mais que o aviso (abaixo) e os ícones das IAs são os coloridos.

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
`prova`, por 5 dias. O instalador não é guardado.

Ela monta o instalador, instala em silêncio, abre pelo `Compasso.exe` sem Go, Node, npm e Git no PATH, passa pela tela de
boas-vindas, cria uma missão com um orquestrador de mentira, faz um ajudante entregar e o orquestrador ser acordado, dá o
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
- **Claude de verdade:** instalação, login, as perguntas de confiança e de Bypass, e os hooks sem Git.
- **SmartScreen, antivírus,** atualização por cima e o foco da janela na tela.

## Provar no Windows Sandbox

O Sandbox é um Windows limpo e descartável. Precisa do Windows Pro. Para ligar, uma vez: Painel de Controle → Programas →
Ativar ou desativar recursos do Windows → Área Restrita do Windows (pede administrador e reiniciar).

1. Monte o instalador e abra a **Área Restrita do Windows**.
2. Copie o `Compasso Setup.exe` e cole dentro dela.
3. Dois cliques. Não pode pedir senha de administrador. No aviso do Windows: Mais informações → Executar assim mesmo.
4. Na tela "Vamos começar": Instalar o Claude Code, Entrar na conta (plano pago) e Usar a sugerida.
5. Abrir o compasso e responder às duas perguntas do Claude.
6. Peça: "delegue a um ajudante criar o arquivo oi.txt". O ajudante tem de abrir e entregar, e o orquestrador tem de
   avisar sozinho que ele entregou. Em Configurações → Memória, o estado tem de ser "funcionando": o Sandbox não tem o
   Visual C++.
7. Feche o compasso. No Gerenciador de Tarefas não pode sobrar `Compasso.exe`, `nucleo.exe`, `ai-memory.exe` nem `claude.exe`.
8. Abra de novo pelo atalho: volta a mesma missão, sem a tela "Vamos começar".
9. Desinstale em Configurações → Aplicativos. O programa e os atalhos saem; `%USERPROFILE%\.compasso` e a pasta do
   projeto ficam.

Fechar a Área Restrita apaga tudo, inclusive o login.
