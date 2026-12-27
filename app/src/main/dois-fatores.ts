// O código de dois fatores que muda com a hora (TOTP, RFC 6238): lê o que o dono cola (o texto da chave ou o endereço
// otpauth://) e gera o código. Nenhum erro daqui repete o que veio.
import { createHmac } from 'crypto';

export interface DoisFatores {
  /** Base32, sem espaço. */
  segredo: string;
  algoritmo: 'sha1' | 'sha256' | 'sha512';
  digitos: number;
  periodo: number;
}

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function lerDoisFatores(colado: string): DoisFatores {
  const ruim = () =>
    new Error(
      'Não entendi o código de dois fatores: cole o texto da chave ou o endereço que começa com otpauth://totp/.',
    );
  let segredo = colado.trim();
  let algoritmo = 'sha1';
  let digitos = 6;
  let periodo = 30;
  if (/^otpauth:/i.test(segredo)) {
    let u: URL;
    try {
      u = new URL(segredo);
    } catch {
      throw ruim();
    }
    // o hotp conta usos, não hora
    if (u.host.toLowerCase() !== 'totp') throw ruim();
    segredo = u.searchParams.get('secret') ?? '';
    algoritmo = (u.searchParams.get('algorithm') ?? algoritmo).toLowerCase();
    digitos = Number(u.searchParams.get('digits') ?? digitos);
    periodo = Number(u.searchParams.get('period') ?? periodo);
  }
  segredo = segredo.replace(/[\s-]/g, '').replace(/=+$/, '').toUpperCase();
  if (!/^[A-Z2-7]{16,256}$/.test(segredo)) throw ruim();
  if (algoritmo !== 'sha1' && algoritmo !== 'sha256' && algoritmo !== 'sha512') throw ruim();
  if (![6, 7, 8].includes(digitos) || !Number.isInteger(periodo) || periodo < 5 || periodo > 300) throw ruim();
  return { segredo, algoritmo, digitos, periodo };
}

function bytes(base32: string): Buffer {
  const saida: number[] = [];
  let resto = 0;
  let bits = 0;
  for (const letra of base32) {
    resto = ((resto << 5) | BASE32.indexOf(letra)) & 0xfff;
    bits += 5;
    if (bits >= 8) saida.push((resto >> (bits -= 8)) & 0xff);
  }
  return Buffer.from(saida);
}

/** agora: em milissegundos. */
export function codigoDaHora({ segredo, algoritmo, digitos, periodo }: DoisFatores, agora = Date.now()): string {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(Math.floor(agora / 1000 / periodo)));
  const h = createHmac(algoritmo, bytes(segredo)).update(contador).digest();
  const n = h.readUInt32BE(h[h.length - 1] & 0xf) & 0x7fffffff;
  return String(n % 10 ** digitos).padStart(digitos, '0');
}
