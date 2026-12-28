# compasso: regras do código

App para Windows que orquestra sessões do Claude Code: servidor em Go (`nucleo\`) e tela em Electron (`app\`).
Vai crescer e receber manutenção por anos. O dono não programa em Go nem em Electron: quem vier depois só tem o código.

Antes de mexer: `README.md` (comandos e pastas), `app\README.md` (o papel de cada arquivo da tela), `docs\arquitetura-v2.md` (o desenho).

## Princípios
1. **Causa, não contorno.** Conserte onde nasce, uma vez. Não deu agora: comentário `shortcut: <limite>, <quando trocar>`.
2. **Procure antes de criar.** Função, peça ou padrão que já existe é usado. Mesma regra em dois lugares vira uma.
3. **O menor código que resolve inteiro**, com chamadores, testes e textos. Sem camada "para depois".
4. **Não misture.** Mudança de comportamento e arrumação de código vão em PRs separados.
5. **Código morto sai.** O git guarda.

## Onde cada coisa mora
| Assunto | Lugar |
|---|---|
| Regra e estado do trabalho (missões, tasks, frentes) | servidor; a tela só mostra |
| SQL | `nucleo\registro*.go`; o resto chama funções |
| Regra que dá para testar sem banco, rede ou tela | função pura, separada de quem lê e grava |
| Mensagens entre tela e lado principal | `app\src\comum\ipc.ts`, com tipo e validação |
| Botão, cartão, menu, janela | `pecas.ts` e `pecas.css` |
| Cor | variáveis de `tema.css`, nas três paletas |
| Regra do design (cor, letra, espaço, peças, textos da tela) | `app\DESIGN.md`; leia antes de mexer em `app\src\renderer` |

- Um arquivo, um assunto. Assunto novo é arquivo novo, com um comentário no alto dizendo o que ele faz.
- Arquivo com até 600 linhas no app e 800 no servidor; os testes automáticos cobram. No app, os que já passavam têm um teto próprio, que só pode **baixar**.
- Função que não cabe na tela (cerca de 60 linhas) costuma ser duas.
- Nomes em português, no vocabulário do projeto: missão, frente, etapa, task, orquestrador, ajudante, avulso, entrega. Não invente sinônimo.
- Comentário diz o porquê, não o que a linha já mostra.

## Configurações
Pedido do dono: toda função que age sozinha ou muda o jeito de trabalhar pode ser ajustada por ele.
- Tem ligar e desligar nas Configurações, e os ajustes que fazem sentido nela (tempo, limite, quantidade, ordem). Conserto e detalhe interno não viram opção.
- Já vem com um padrão que serve, escrito na tela. Desligada, o app continua funcionando, e a tela diz o que muda.
- O valor mora no servidor (`nucleo\config.go`), validado dos dois lados. Só aparência fica na tela.
- A opção só aparece quando funciona, e vale na hora ou diz quando passa a valer.
- Task que cria função assim entrega junto a configuração dela.
- Opção nova não ganha teste de faixa nem de "grava e volta": ganha a linha dela em `camposDaConfig` (`nucleo\config_test.go`); o `TestCadaCampoGravaEVolta` e o contrato conferem o resto.

## O que nunca pode quebrar
- **Banco:** `esquema*.sql` publicado não se edita. Mudança é migração nova, testada numa cópia, que preserva os dados.
- **Versão antiga aberta:** a tela recarrega antes do lado principal e do servidor. Campo novo é opcional no tipo, lido com padrão, e tem teste sem ele.
- **Entrada de fora** (tela, agente, arquivo, rede) é validada onde chega. Na tela, texto entra por `textContent`.
- **Erro aparece.** Não engula: quem lê precisa saber o que houve e o que fazer, em português simples.
- **Segredo** não vai para código, log, teste, linha de comando nem captura.
- **Processos:** quem abre fecha. Encerre pelo PID que você abriu, nunca pelo nome.
- **Windows:** caminhos com espaço e acento funcionam; arquivo importante é gravado inteiro num temporário e depois renomeado.
- **Dependência nova** só com motivo escrito no PR: o que ela faz, licença e por que não dá sem ela.

## Testes
- Lógica nova traz teste; conserto traz o teste que falhava antes.
- Sem depender do relógio, da ordem ou de máquina livre: use relógio falso e sinais, não esperas.
- Portas, pastas e bancos sempre temporários. Nunca as portas 7777 e 7778, nem `~\.compasso`.
- Mexeu na tela: olhe a captura, use só com teclado, confira as três paletas.

- Antes de criar teste, procure o que já cobre: caso novo entra na tabela que existe.
- Tirar um teste pede a prova: quebre o código de propósito e mostre quem mais acusa.

**Durante a construção**, rode só o que a mudança toca (da raiz):
```powershell
npm run testar --prefix app
.\nucleo\testar.ps1 -Mudou
```
Mudou `nucleo\`, rode os dois: o app lê o contrato e as frases do servidor. Sai com 2 e diz "SEM TESTE": nada foi provado sobre aqueles arquivos.

**Antes de entregar**, tudo tem de passar, uma vez, um lado depois do outro (juntos, teste com prazo já estourou):
```powershell
cd nucleo; gofmt -l .; go vet ./...; .\testar.ps1    # se mexeu em nucleo\
cd ..\app; npm run build; npm test                    # sempre
```
Falhou: conserte, rode o que falhou e só então tudo de novo. Os testes do atualizador, os mais lentos, só entram quando `atualizar.ps1` ou `atualizar_test.go` mudaram (no GitHub, sempre).

## Entrega
- Um assunto por PR, com o que muda para quem usa, como foi conferido e o que não foi.
- Mudou comportamento, comando ou pasta: o README muda no mesmo PR.
- Commit, push e PR são do orquestrador, liberado pelo dono em 22/12/2026; ajudante não escreve no git.
- Descobriu problema fora da sua task: relate, não conserte junto.
