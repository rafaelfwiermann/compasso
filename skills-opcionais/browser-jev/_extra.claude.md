## Navegador: Playwright × browser-jev

- Para **testar** telas e fluxos, use o Playwright (MCP). A skill `browser-jev` serve para **capturar
  o PNG de uma tela** e **agir numa aba já logada** no Chrome real do dono.
- browser-jev acessa qualquer site no Chrome do dono (inclusive o atendimento); em produção/dado real, só leitura salvo pedido do dono.
- Só o orquestrador e sessões interativas usam o browser-jev; **workers não usam**.
- Sem Chrome com depuração remota autorizada, peça ao dono para liberar; não abra nem controle o Chrome por conta própria.
