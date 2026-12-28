package main

// Onde cada IA guarda a configuração, as conversas e o login: a única resposta do servidor. Cada conta é uma pasta; id vazio é
// a conta do programa, a que a pessoa já usa fora do compasso.

import (
	"cmp"
	"os"
	"path/filepath"
)

// pastaDaConta: a mesma em que os terminais abrem. Eles não levam a CLAUDE_CONFIG_DIR do Windows (ptys.ts e scriptPS1), e por
// isso ela não vale aqui; a CODEX_HOME eles levam.
func (n *Nucleo) pastaDaConta(ia, id string) string {
	if id != "" {
		return filepath.Join(n.pastaDasContas(), id)
	}
	switch ia {
	case usoCodex:
		return cmp.Or(os.Getenv("CODEX_HOME"), filepath.Join(n.Casa, ".codex"))
	case usoAntigravity:
		return filepath.Join(n.Casa, ".gemini", "antigravity-cli")
	}
	pasta, _ := arquivosDoClaude(n.Casa, "")
	return pasta
}

// pastaDasContas: onde ficam as que não são a do programa.
func (n *Nucleo) pastaDasContas() string { return filepath.Join(n.dados(n.Casa), "contas") }

// pastaConfigClaude: a pasta da conta para quem também lê o .claude.json. Vazia na do programa, em que ele fica fora da pasta
// (arquivosDoClaude): com o caminho de sempre, os MCPs e a memória da pessoa sumiriam da leitura.
func (n *Nucleo) pastaConfigClaude(id string) string {
	if id == "" {
		return ""
	}
	return n.pastaDaConta(usoClaude, id)
}

// envDaConta: o que somar ao ambiente para a IA abrir nesta conta. Nada na do programa: com a CLAUDE_CONFIG_DIR escrita, mesmo
// com o caminho de sempre, o Claude Code troca o ~\.claude.json pelo de dentro da pasta, e os MCPs da pessoa somem.
func (n *Nucleo) envDaConta(ia, id string) []string {
	switch {
	case id != "" && ia == usoClaude:
		return []string{"CLAUDE_CONFIG_DIR=" + n.pastaDaConta(ia, id)}
	case id != "" && ia == usoCodex:
		return []string{"CODEX_HOME=" + n.pastaDaConta(ia, id)}
	}
	return nil // o Antigravity só tem uma conta
}

// arquivosDoClaude: a pasta de configuração do Claude Code e o .claude.json dele, que na conta do programa (pastaConfig vazia)
// fica ao lado da pasta e, nas outras, dentro dela.
func arquivosDoClaude(casa, pastaConfig string) (pasta, claudeJSON string) {
	if pastaConfig != "" {
		return pastaConfig, filepath.Join(pastaConfig, ".claude.json")
	}
	return filepath.Join(casa, ".claude"), filepath.Join(casa, ".claude.json")
}
