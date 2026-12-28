// Qual conversa um Claude Code avulso tem aberta. Os agentes contam a deles ao servidor; o avulso, não: vale o registro que
// o próprio Claude Code mantém em sessions/<pid>.json, na pasta da conta em que abriu, que acompanha o /clear e o /resume.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/** O id da sessão; '' se não há conversa gravada para retomar. desde: quando o processo abriu (ms). pasta: a da conta dele. */
export function conversaAberta(
  pid: number,
  desde: number,
  casa = os.homedir(),
  pasta = path.join(casa, '.claude'),
): string {
  // shortcut: o formato é interno do Claude Code; se mudar, o avulso deixa de copiar e recomeçar, e a tela diz que não há
  // conversa. Trocar quando houver um hook no avulso.
  try {
    const s = JSON.parse(fs.readFileSync(path.join(pasta, 'sessions', `${pid}.json`), 'utf8')) as Record<
      string,
      unknown
    >;
    const id = s.sessionId;
    // o Windows reaproveita o pid: registro de antes deste processo é de outro
    if (s.pid !== pid || !(Number(s.startedAt) >= desde - 2000)) return '';
    if (typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id)) return '';
    const projetos = path.join(pasta, 'projects');
    const arquivo = fs.readdirSync(projetos).map(d => path.join(projetos, d, `${id}.jsonl`));
    // depois do /clear o arquivo já existe, sem resposta nenhuma: aí ainda não há o que retomar
    return arquivo.some(a => fs.existsSync(a) && fs.readFileSync(a, 'utf8').includes('"type":"assistant"')) ? id : '';
  } catch {
    return ''; // sem o registro, ou no meio de uma gravação
  }
}
