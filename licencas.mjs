// Gera as listas de licenças de terceiros que vão no compasso instalado, a partir das fontes instaladas: os módulos do
// Go, o node_modules do app e, para o ai-memory, as bibliotecas do Cargo.lock da versão fixa. Os testes
// (nucleo\licencas_test.go e app\src\test\licencas.test.ts) leem o mesmo formato. Como refazer: docs\instalador.md.
//   node licencas.mjs      (pede npm ci em app, Go, cargo e internet)
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const raiz = import.meta.dirname;
// o que vem antes desta linha nos dois THIRD_PARTY_LICENSES é escrito à mão e fica como está
const MARCA = '######## Daqui para baixo é gerado por licencas.mjs: não edite à mão ########';
const REGUA = '='.repeat(72);
const ARQUIVO_DE_LICENCA = /^(licen[cs]e|copying|copyright|notice|unlicense|patents)/i;
// pastas de código que não é compilado para o Windows (testes, exemplos, outras plataformas)
const FORA = new Set(['tests', 'test', 'benches', 'examples', 'target', 'winhttp', 'contrib', 'zlib-ng', 'node_modules']);

const rodar = (programa, args, opcoes) =>
  execFileSync(programa, args, { encoding: 'utf8', maxBuffer: 1 << 28, ...opcoes }).trim();
const limpar = texto =>
  texto.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/^\n+|\n+$/g, '');
const ler = arquivo => limpar(readFileSync(arquivo, 'utf8'));
const porTexto = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

// textos de licença de uma pasta; fundo = também nas subpastas (código de terceiros embutido)
function textos(pasta, fundo = false, prefixo = '') {
  return readdirSync(pasta, { withFileTypes: true })
    .sort((a, b) => porTexto(a.name, b.name))
    .flatMap(e => {
      const caminho = join(pasta, e.name);
      if (e.isDirectory()) return fundo && !FORA.has(e.name) ? textos(caminho, true, `${prefixo}${e.name}/`) : [];
      const serve = ARQUIVO_DE_LICENCA.test(e.name) && !/\.(rs|go|c|h|png|svg)$|LOGO/.test(e.name);
      return serve ? [{ arquivo: prefixo + e.name, texto: ler(caminho) }] : [];
    });
}

const mit = dono => `MIT License

Copyright ${dono}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`;

// A tabela e, depois, cada texto uma vez só, com quem o usa.
function secao(itens) {
  itens.sort((a, b) => porTexto(a.nome, b.nome) || porTexto(a.versao, b.versao));
  const grupos = new Map();
  for (const item of itens) {
    if (!item.textos.length) throw new Error(`${item.nome} ${item.versao} não tem texto de licença.`);
    for (const { texto } of item.textos) {
      const chave = texto.replace(/\s+/g, ' ');
      if (!grupos.has(chave)) grupos.set(chave, { texto, usado: new Set() });
      grupos.get(chave).usado.add(`${item.nome} ${item.versao}`);
    }
  }
  const tabela = itens.map(i => `| ${i.nome} | ${i.versao} | ${i.licenca} |`);
  const blocos = [...grupos.values()].map(g => `${REGUA}\nUsado por: ${[...g.usado].join('; ')}\n${REGUA}\n${g.texto}`);
  return ['| Dependência | Versão | Licença |', '| --- | --- | --- |', ...tabela, '', blocos.join('\n\n')].join('\n');
}

// grava inteiro num temporário e renomeia
function gravar(arquivo, conteudo) {
  writeFileSync(`${arquivo}.tmp`, `${conteudo}\n`);
  renameSync(`${arquivo}.tmp`, arquivo);
  console.log(`${arquivo}: ${(Buffer.byteLength(conteudo) / 1024).toFixed(0)} KB`);
}
const completar = (arquivo, gerado) =>
  gravar(arquivo, `${limpar(ler(arquivo).split(MARCA)[0])}\n\n${MARCA}\n\n${gerado}`);

function app() {
  const pasta = join(raiz, 'app');
  const { packages } = JSON.parse(ler(join(pasta, 'package-lock.json')));
  // o que o electron-builder leva: as dependências que não são de desenvolvimento
  const itens = Object.entries(packages)
    .filter(([chave, p]) => chave && !p.dev && !p.devOptional)
    .map(([chave, p]) => ({
      nome: chave.split('node_modules/').pop(),
      versao: p.version,
      licenca: p.license,
      textos: textos(join(pasta, chave)),
    }));

  const modulos = join(pasta, 'node_modules');
  itens.push({
    nome: 'electron',
    versao: packages['node_modules/electron'].version,
    licenca: 'MIT; Chromium, ffmpeg (LGPL-2.1+) e o resto: LICENSES.chromium.html, na pasta do programa',
    textos: textos(join(modulos, 'electron')),
  });
  // programas prontos dentro do node-pty, que o package.json dele não declara
  const winpty = join(modulos, 'node-pty', 'deps', 'winpty');
  itens.push({
    nome: 'winpty (winpty.dll e winpty-agent.exe)',
    versao: ler(join(winpty, 'VERSION.txt')),
    licenca: 'MIT',
    textos: textos(winpty),
  });
  for (const nome of ['node-pty', 'node-pty-nativo']) {
    for (const versao of readdirSync(join(modulos, nome, 'third_party', 'conpty'))) {
      itens.push({
        nome: 'Microsoft Terminal (conpty.dll e OpenConsole.exe)',
        versao,
        licenca: 'MIT',
        textos: [{ texto: mit('(c) Microsoft Corporation. All rights reserved.') }],
      });
    }
  }
  completar(join(pasta, 'THIRD_PARTY_LICENSES'), secao(itens));
}

function licencaGo(arquivos, modulo) {
  const texto = arquivos.find(a => /^licen[cs]e(\.\w+)?$/i.test(a.arquivo))?.texto.replace(/\s+/g, ' ') ?? '';
  const nomes = [];
  if (texto.includes('Apache License')) nomes.push('Apache-2.0');
  if (texto.includes('Permission is hereby granted')) nomes.push('MIT');
  if (texto.includes('Redistribution and use in source and binary forms')) {
    nomes.push(/Neither the name|names? of .{0,60}contributors/i.test(texto) ? 'BSD-3-Clause' : 'BSD-2-Clause');
  }
  if (!nomes.length) throw new Error(`Não reconheci a licença de ${modulo}: confira e ensine o licencaGo.`);
  return nomes.join(' AND ');
}

function nucleo() {
  const cwd = join(raiz, 'nucleo');
  const env = { ...process.env, GOOS: 'windows', GOARCH: 'amd64', CGO_ENABLED: '0' };
  const formato = '{{with .Module}}{{if not .Main}}{{.Path}}|{{.Version}}|{{.Dir}}{{end}}{{end}}';
  const saida = rodar('go', ['list', '-deps', '-f', formato, '.'], { cwd, env });
  const itens = [...new Set(saida.split('\n').filter(Boolean))].map(linha => {
    const [nome, versao, pasta] = linha.split('|');
    const achados = textos(pasta);
    return { nome, versao, licenca: licencaGo(achados, nome), textos: achados };
  });
  itens.push({
    nome: 'Go (biblioteca padrão e runtime)',
    versao: rodar('go', ['env', 'GOVERSION'], { cwd }),
    licenca: 'BSD-3-Clause',
    textos: textos(rodar('go', ['env', 'GOROOT'], { cwd })),
  });
  completar(join(cwd, 'THIRD_PARTY_LICENSES'), secao(itens));
}

// o que a licença declarada pelo crate não conta: código de terceiros embutido nele
const EMBUTIDO = {
  'libgit2-sys': 'libgit2 embutido: GPL-2.0 com exceção de link; o xdiff dentro dele: LGPL-2.1+',
  'libsqlite3-sys': 'SQLite embutido: domínio público',
  'libz-sys': 'zlib embutida: Zlib',
};

async function baixar(endereco) {
  const resposta = await fetch(endereco);
  if (!resposta.ok) throw new Error(`Não consegui baixar ${endereco} (HTTP ${resposta.status}). Confira a internet.`);
  return Buffer.from(await resposta.arrayBuffer());
}

async function memoria() {
  const fixa = JSON.parse(ler(join(raiz, 'nucleo', 'memoria-versao.json')));
  const temp = mkdtempSync(join(tmpdir(), 'licencas-'));
  try {
    const fontes = `https://github.com/akitaonrails/ai-memory/archive/refs/tags/v${fixa.versao}.tar.gz`;
    writeFileSync(join(temp, 'fontes.tar.gz'), await baixar(fontes));
    rodar('tar', ['-xzf', 'fontes.tar.gz'], { cwd: temp });
    const projeto = join(temp, `ai-memory-${fixa.versao}`);
    // cwd fora do projeto: dentro dele, o rust-toolchain.toml faria o rustup instalar outro Rust
    const cargo = args =>
      rodar('cargo', [...args, '--locked', '--manifest-path', join(projeto, 'Cargo.toml')], { cwd: temp });
    const alvo = 'x86_64-pc-windows-msvc';
    // só o que é ligado no exe do Windows: sem dependências de teste, de compilação e sem macros
    const arvore = cargo(['tree', '-p', 'ai-memory-cli', '--target', alvo, '-e', 'normal,no-proc-macro',
      '--prefix', 'none', '-f', '{p}']);
    const usados = new Set(arvore.split('\n').map(l => l.split(' ').slice(0, 2).join(' ').replace(/ v/, ' ')));
    const { packages } = JSON.parse(cargo(['metadata', '--format-version', '1', '--filter-platform', alvo]));
    const crates = packages
      .filter(p => p.source && usados.has(`${p.name} ${p.version}`)) // sem source = o próprio ai-memory
      .map(p => ({ ...p, textos: textos(dirname(p.manifest_path), true) }));

    // o texto da Apache-2.0 que mais crates trazem é o oficial: serve a quem a declara e não traz arquivo
    const vezes = new Map();
    for (const c of crates) {
      for (const t of c.textos.filter(t => t.arquivo === 'LICENSE-APACHE')) {
        vezes.set(t.texto, (vezes.get(t.texto) ?? 0) + 1);
      }
    }
    const apache = [...vezes].sort((a, b) => b[1] - a[1] || porTexto(a[0], b[0]))[0][0];

    const itens = crates.map(c => {
      let licenca = [c.license, EMBUTIDO[c.name]].filter(Boolean).join('; ');
      let achados = c.textos;
      if (!achados.length) {
        if (/Apache-2\.0/.test(c.license)) achados = [{ texto: apache }];
        else if (/\bMIT\b/.test(c.license)) achados = [{ texto: mit(`(c) ${c.authors.join(', ')}`) }];
        else throw new Error(`${c.name} ${c.version} (${c.license}) não traz o texto e não há padrão para ela.`);
        licenca += ' (o pacote não traz o arquivo: vai o texto padrão)';
      }
      return { nome: c.name, versao: c.version, licenca, textos: achados };
    });

    // o que vai dentro do exe e não é crate
    const rust = /channel\s*=\s*"([^"]+)"/.exec(ler(join(projeto, 'rust-toolchain.toml')))[1];
    itens.push({
      nome: 'Rust (biblioteca padrão)',
      versao: rust,
      licenca: 'MIT OR Apache-2.0',
      textos: [{ texto: apache }, { texto: mit('(c) The Rust Project Contributors') }],
    });
    const web = join(projeto, 'crates', 'ai-memory-web');
    const tailwind = /TAILWIND_VERSION: &str = "([^"]+)"/.exec(ler(join(web, 'build.rs')))[1];
    const licencaTailwind = await baixar(`https://raw.githubusercontent.com/tailwindlabs/tailwindcss/v${tailwind}/LICENSE`);
    itens.push({
      nome: 'Tailwind CSS (folha de estilo da tela web)',
      versao: tailwind,
      licenca: 'MIT',
      textos: [{ texto: limpar(licencaTailwind.toString('utf8')) }],
    });
    const fontesWeb = ler(join(web, 'static', 'fonts', 'font-licenses.txt'));
    itens.push({
      nome: 'Fontes Chakra Petch, IBM Plex Sans e JetBrains Mono',
      versao: /jetbrains-mono (\d+\.\d+\.\d+)/.exec(fontesWeb)[1],
      licenca: 'OFL-1.1',
      textos: [{ texto: fontesWeb }],
    });

    gravar(
      join(raiz, 'nucleo', 'THIRD_PARTY_LICENSES_AI_MEMORY'),
      `Bibliotecas e outros materiais de terceiros dentro do ai-memory.exe (Windows x64).
A licença do próprio ai-memory está em THIRD_PARTY_LICENSES.

ai-memory ${fixa.versao}, sha256 do exe ${fixa.sha256_exe}
O código-fonte de cada biblioteca está em https://crates.io/crates/<nome>/<versão>.

${MARCA}

${secao(itens)}`,
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

app();
nucleo();
await memoria();
