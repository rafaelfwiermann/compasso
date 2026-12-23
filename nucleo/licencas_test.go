// Confere que as listas de licenças cobrem o que o nucleo.exe e o ai-memory.exe levam. Elas são geradas por
// licencas.mjs (docs\instalador.md), que escreve a tabela e os textos que este teste lê.
package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"testing"
)

const marcaLicencas = "######## Daqui para baixo é gerado por licencas.mjs"

// lerLicencas devolve as dependências ("nome versão") da tabela e as que têm texto ("Usado por:").
func lerLicencas(t *testing.T, arquivo string) (tabela, comTexto map[string]bool, inteiro string) {
	t.Helper()
	dados, err := os.ReadFile(arquivo)
	if err != nil {
		t.Fatalf("%v: rode node licencas.mjs", err)
	}
	inteiro = string(dados)
	_, gerado, _ := strings.Cut(inteiro, marcaLicencas)
	// só a primeira tabela é a nossa: há textos de licença que trazem tabelas próprias
	_, linhas, achou := strings.Cut(gerado, "| --- | --- | --- |\n")
	if !achou {
		t.Fatalf("%s sem a tabela gerada: rode node licencas.mjs", arquivo)
	}
	tabela, comTexto = map[string]bool{}, map[string]bool{}
	for _, linha := range strings.Split(linhas, "\n") {
		colunas := strings.Split(linha, " | ")
		if !strings.HasPrefix(linha, "| ") || len(colunas) < 3 {
			break
		}
		tabela[strings.TrimPrefix(colunas[0], "| ")+" "+colunas[1]] = true
	}
	for _, linha := range strings.Split(gerado, "\n") {
		if usado, ok := strings.CutPrefix(linha, "Usado por: "); ok {
			for _, nome := range strings.Split(usado, "; ") {
				comTexto[nome] = true
			}
		}
	}
	for nome := range tabela {
		if !comTexto[nome] {
			t.Errorf("%s: falta o texto da licença de %s", arquivo, nome)
		}
	}
	for nome := range comTexto {
		if !tabela[nome] {
			t.Errorf("%s: %s tem texto mas falta na tabela", arquivo, nome)
		}
	}
	return tabela, comTexto, inteiro
}

func TestLicencasDoNucleo(t *testing.T) {
	tabela, _, _ := lerLicencas(t, "THIRD_PARTY_LICENSES")
	ir := exec.Command("go", "list", "-deps", "-f",
		"{{with .Module}}{{if not .Main}}{{.Path}} {{.Version}}{{end}}{{end}}", ".")
	// o mesmo alvo do instalador.ps1, sem internet
	ir.Env = append(os.Environ(), "GOOS=windows", "GOARCH=amd64", "CGO_ENABLED=0", "GOPROXY=off")
	saida, err := ir.Output()
	if err != nil {
		t.Fatalf("go list: %v", err)
	}
	modulos := 0
	for _, modulo := range strings.Split(string(saida), "\n") {
		if modulo = strings.TrimSpace(modulo); modulo == "" {
			continue
		}
		modulos++
		if !tabela[modulo] {
			t.Errorf("falta a licença do módulo %s: rode node licencas.mjs", modulo)
		}
	}
	if modulos == 0 {
		t.Fatal("go list não achou módulo nenhum: a conferência não vale")
	}
	// a versão do Go é a de quem compila, por isso só o nome é cobrado
	temGo := false
	for nome := range tabela {
		temGo = temGo || strings.HasPrefix(nome, "Go (biblioteca padrão e runtime) ")
	}
	if !temGo {
		t.Error("falta a licença da biblioteca padrão do Go: rode node licencas.mjs")
	}
}

func TestLicencasDoAiMemory(t *testing.T) {
	var fixa memoriaVersao
	if err := json.Unmarshal(memoriaVersaoJSON, &fixa); err != nil {
		t.Fatal(err)
	}
	tabela, _, inteiro := lerLicencas(t, "THIRD_PARTY_LICENSES_AI_MEMORY")
	if !strings.Contains(inteiro, "ai-memory "+fixa.Versao+", sha256 do exe "+fixa.SHA+"\n") {
		t.Fatalf("a lista não é a do ai-memory %s fixado em memoria-versao.json: rode node licencas.mjs", fixa.Versao)
	}

	// Com o programa baixado (memoria.ps1), o próprio exe diz o que leva: os caminhos das bibliotecas ficam nele.
	exe, err := os.ReadFile("bin/memoria/ai-memory.exe")
	if err != nil {
		t.Skip("sem bin/memoria/ai-memory.exe: conferidas só a versão e a lista")
	}
	if soma := sha256.Sum256(exe); hex.EncodeToString(soma[:]) != fixa.SHA {
		t.Skip("o ai-memory.exe desta pasta é de outra versão: rode memoria.ps1")
	}
	nomes := map[string]bool{}
	for nome := range tabela {
		nomes[strings.Replace(nome, " ", "-", 1)] = true
	}
	achados := regexp.MustCompile(`registry[\\/]src[\\/][^\\/]+[\\/]([A-Za-z0-9_.+-]+)`).FindAllSubmatch(exe, -1)
	if len(achados) == 0 {
		t.Fatal("não achei nenhuma biblioteca dentro do exe: a conferência não vale")
	}
	for _, achado := range achados {
		if nome := string(achado[1]); !nomes[nome] {
			nomes[nome] = true // avisa uma vez só
			t.Errorf("o ai-memory.exe leva %s, que falta na lista: rode node licencas.mjs", nome)
		}
	}
}
