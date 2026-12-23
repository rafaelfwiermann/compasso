# Instalador: montar e provar

## Montar

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\instalador.ps1
```

Sai em `.compasso\instalador\Compasso Setup.exe`. O que ele confere e onde instala está no `README.md`, seção Instalador.
**Não distribua o exe:** falta a assinatura, as licenças não estão completas e os ícones das IAs são os coloridos.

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
segundo clique, fecha e desinstala. O Claude de mentira (`instalador-prova\claude-falso.mjs`) roda os hooks e chama as
ferramentas `c-*`; nada vai para a Anthropic.

### Rodar aqui, sem instalar

A parte que abre e confere roda em qualquer computador, sobre o pacote desempacotado, com usuário, pasta e porta
temporários e com as janelas numa área de trabalho separada do Windows. Pede Node 22 ou mais novo.

```powershell
node instalador-prova\prova.mjs abrir .compasso\instalador\win-unpacked
```

`--saida <pasta>` diz onde ficam as capturas, os logs e o `resumo.md`. A parte que instala e desinstala recusa rodar fora
do GitHub Actions.

`--acento` usa usuário e pastas com acento e **hoje falha**: o Claude Code manda o caminho do projeto em latin1 no header
`X-Nucleo-Projeto`, o servidor o lê como UTF-8 e responde que a pasta não existe. Enquanto isso não for consertado, o
compasso não funciona em pasta (ou usuário do Windows) com acento, e a prova roda sem acento por padrão.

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
   avisar sozinho que ele entregou.
7. Feche o compasso. No Gerenciador de Tarefas não pode sobrar `Compasso.exe`, `nucleo.exe` nem `claude.exe`.
8. Abra de novo pelo atalho: volta a mesma missão, sem a tela "Vamos começar".
9. Desinstale em Configurações → Aplicativos. O programa e os atalhos saem; `%USERPROFILE%\.compasso` e a pasta do
   projeto ficam.

Fechar a Área Restrita apaga tudo, inclusive o login.
