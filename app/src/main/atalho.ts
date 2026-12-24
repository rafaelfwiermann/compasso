// Dois cliques no programa instalado: o Compasso.exe chama o "nucleo app" e sai. Quem abre a janela é o nucleo, que põe
// tudo num job e abre o Compasso.exe de novo, com --nucleo. Sem Electron aqui: testado em node puro (test/atalho.test.ts).
import { execFile } from 'child_process';

/**
 * Sem -projeto, a Home; com -missao e sem ele, o último usado (-projeto vazio). Só passam as opções do "nucleo app": o
 * Windows e o instalador acrescentam outras.
 */
export function argsNucleo(argv: string[]): string[] {
  const args = ['app'];
  for (const nome of ['-projeto', '-missao', '-porta']) {
    const valor = argv[argv.indexOf(nome) + 1];
    if (argv.includes(nome) && valor !== undefined) args.push(nome, valor);
  }
  if (args.includes('-missao') && !args.includes('-projeto')) args.push('-projeto=');
  return args;
}

/**
 * Resolve quando o nucleo se relança sem janela e sai; daí em diante é ele quem mostra os erros. Sem `detached`: com ele,
 * o Ctrl+C deixaria de valer para tudo o que os terminais abrissem.
 */
export function chamarNucleo(exe: string, args: string[]): Promise<void> {
  return new Promise((ok, erro) => {
    execFile(exe, args, { windowsHide: true, maxBuffer: Infinity }, (e, _out, stderr) => {
      if (!e) return ok();
      if (e.code === 'ENOENT')
        return erro(
          new Error(
            `Falta uma parte do compasso: ${exe}\n\nO antivírus pode ter tirado o arquivo. Instale o compasso de novo; as suas missões não se perdem.`,
          ),
        );
      erro(new Error(`O compasso não abriu.\n\n${stderr.trim() || e.message}`));
    });
  });
}
