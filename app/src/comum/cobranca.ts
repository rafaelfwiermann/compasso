// O que os arquivos de configuração das IAs tentam pôr no lugar da assinatura: o que a tela recebe e a conferência da
// resposta do servidor (nucleo/cobranca_arquivo.go, GET /api/cobranca). Nenhum valor passa por aqui, só o nome dos campos.

import type { IaTela } from './ipc';

const TIPOS = ['chave', 'comando', 'endereco', 'certificado'] as const;
export type TipoCobranca = (typeof TIPOS)[number];
export interface ArquivoCobranca {
  /** O lado principal antigo não manda, e só conhece o Claude. */
  ia?: IaTela['chave'];
  de: 'projeto' | 'pessoa';
  arquivo: string; // curto: ".claude\settings.json"
  caminho: string;
  tipos: TipoCobranca[]; // na ordem de TIPOS; vazio só no que não deu para ler
  campos: string[];
  /** Dos campos, os que o compasso não consegue desfazer: valem mesmo sem liberar o projeto. */
  valem?: string[];
  semLer: string; // por que o servidor não conferiu o arquivo; '' = conferiu
}
export interface CobrancaTela {
  pasta: string;
  /** A pasta como em Config.arquivo_manda. */
  chave: string;
  arquivos: ArquivoCobranca[];
  erro: string; // por que não deu para saber; '' = soube
}

const objeto = (v: unknown) => (typeof v === 'object' && v ? (v as Record<string, unknown>) : {});
const texto = (v: unknown) => (typeof v === 'string' ? v.slice(0, 1000) : '');
const curto = (caminho: string) => /.*\\((?:\.claude|Anthropic|\.codex|\.gemini)\\.*)$/i.exec(caminho)?.[1] ?? caminho;

const IAS = ['claude', 'codex', 'antigravity'] as const satisfies IaTela['chave'][];

/** Um item por arquivo. A política do computador fica de fora porque ela vence o compasso. */
export function arquivosCobranca(v: unknown): ArquivoCobranca[] {
  const r = objeto(v);
  if (!Array.isArray(r.achados) || !Array.isArray(r.nao_lidos))
    throw new Error('resposta de /api/cobranca que não entendi');
  const arquivos = new Map<string, ArquivoCobranca>();
  for (const a of [...r.achados, ...r.nao_lidos].map(objeto)) {
    const { de } = a;
    const caminho = texto(a.arquivo);
    const ia = IAS.find(i => i === a.ia);
    if (!ia || (de !== 'projeto' && de !== 'pessoa') || !caminho) continue;
    const item: ArquivoCobranca = arquivos.get(caminho) ?? {
      ...{ ia, de, arquivo: curto(caminho), caminho },
      ...{ tipos: [], campos: [], valem: [], semLer: '' },
    };
    const tipo = TIPOS.find(t => t === a.tipo);
    const motivo = texto(a.motivo);
    if (!tipo && !motivo) continue;
    if (tipo) {
      item.tipos = TIPOS.filter(t => t === tipo || item.tipos.includes(t));
      const campo = texto(a.campo).replace(/^env\./, '');
      item.campos.push(campo);
      if (a.vale === true) item.valem?.push(campo);
    } else item.semLer = motivo;
    arquivos.set(caminho, item);
  }
  return [...arquivos.values()];
}
