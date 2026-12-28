// Quanto já se usou do limite em cada IA: o que a tela recebe e a conferência da resposta do servidor
// (nucleo/limites_ligar.go, GET /api/uso).
import { IAS } from './ias';
import type { IaTela } from './ipc';

export interface JanelaUso {
  /** "5 horas", "semana" ou outra duração ("3 dias"). */
  nome: string;
  /** Modelo ou grupo de modelos a que se limita; '' = a conta toda. */
  grupo: string;
  /** % já usado, de 0 a 100. */
  usado: number;
  volta: string; // ISO; '': não se sabe
}
export interface UsoIa {
  ia: IaTela['chave'];
  /** O id da conta ("claude-2-7f3a"); sem ele, é a do programa. */
  conta?: string;
  janelas: JanelaUso[];
  usoPago: boolean; // uso extra pago ligado; false também quando não se sabe
  quando: string; // ISO de quando são os números; '': nunca foi lida
  velha: boolean; // os números não valem como o uso de agora
  semLeitura: string; // a frase do servidor; '' = leu
  ausente: boolean; // não está neste computador
  /** % usado a partir do qual avisar. O lado principal antigo não manda: valem os de UsoTela. */
  teto5h?: number;
  tetoSemana?: number;
}
export interface UsoTela {
  ligado: boolean;
  lendo: boolean;
  /** Os do Claude; os de cada IA estão nela. */
  teto5h: number;
  tetoSemana: number;
  ias: UsoIa[];
  /** Todas as contas da IA que tem mais de uma, com a do programa. O servidor antigo não manda. */
  contas?: UsoIa[];
}

const objeto = (v: unknown) => (typeof v === 'object' && v ? (v as Record<string, unknown>) : {});
const lista = (v: unknown) => (Array.isArray(v) ? v.map(objeto) : []);
const texto = (v: unknown) => (typeof v === 'string' ? v.slice(0, 300) : '');
const data = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : '');
const numero = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** A resposta do servidor. Campo que falta vira o padrão; IA e janela que não dá para entender ficam de fora. */
export function usoTela(v: unknown): UsoTela {
  const r = objeto(v);
  if (typeof r.ligado !== 'boolean' || !Array.isArray(r.ias)) throw new Error('resposta de /api/uso que não entendi');
  const teto = (t: unknown, reserva = 90) => (numero(t) && t > 0 && t <= 100 ? t : reserva);
  const [teto5h, tetoSemana] = [teto(r.teto5h), teto(r.tetoSemana)];
  const linhas = (v: unknown): UsoIa[] =>
    lista(v)
      .filter(i => (IAS as readonly unknown[]).includes(i.ia))
      .map(i => ({
        ia: i.ia as IaTela['chave'],
        ...(texto(i.conta) && { conta: texto(i.conta) }),
        janelas: lista(i.janelas)
          .filter(j => texto(j.nome) && numero(j.usado))
          .map(j => ({
            nome: texto(j.nome),
            grupo: texto(j.grupo),
            usado: Math.min(100, Math.max(0, j.usado as number)),
            volta: data(j.volta),
          })),
        usoPago: i.usoPago === true,
        quando: data(i.quando),
        velha: i.velha === true,
        semLeitura: texto(i.semLeitura),
        ausente: i.ausente === true,
        teto5h: teto(i.teto5h, teto5h), // servidor antigo: um teto para as três
        tetoSemana: teto(i.tetoSemana, tetoSemana),
      }));
  return {
    ligado: r.ligado,
    lendo: r.lendo === true,
    teto5h,
    tetoSemana,
    ias: linhas(r.ias),
    ...(Array.isArray(r.contas) && { contas: linhas(r.contas) }),
  };
}
