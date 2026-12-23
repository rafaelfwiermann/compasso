// O que as provas do ai-memory e o atualizar-memoria.mjs repetem: rodar um programa sem encostar em nada da pessoa.
const net = require('net');
const path = require('path');

/** O ambiente sem variáveis do compasso, do Claude, do ai-memory nem proxy herdados, com o perfil em casa. */
function isolado(casa, extra = {}) {
  const herdado = Object.entries(process.env).filter(
    ([k]) => !/^(COMPASSO_|NUCLEO_|CLAUDE|ANTHROPIC|AI_MEMORY_|BASE$|PROGRAMA$)|_proxy$/i.test(k),
  );
  return {
    ...Object.fromEntries(herdado),
    USERPROFILE: casa,
    HOME: casa,
    APPDATA: path.join(casa, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(casa, 'AppData', 'Local'),
    AI_MEMORY_NO_VERSION_CHECK: '1',
    ...extra,
  };
}

const dormir = ms => new Promise(r => setTimeout(r, ms));

/** Uma porta livre agora. */
const livre = () =>
  new Promise(r => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => r(port));
    });
  });

/** O ambiente para o Windows PowerShell: o PSModulePath do PowerShell 7, herdado, quebra os comandos dele. */
const paraPowershell = (extra = {}) => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PSMODULEPATH')),
  ...extra,
});

module.exports = { isolado, dormir, livre, paraPowershell };
