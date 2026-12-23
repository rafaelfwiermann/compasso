package main

// Onde ficam as imagens que o dono cola ou arrasta num terminal do app (GET /api/prints). Quem grava é o app.

import (
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
)

// dirPrints: a pasta de prints da missão do agente ou, no terminal avulso, da missão dele (M<n>); vazia, a do projeto.
func (e *espaco) dirPrints(agente int64, missao string) (string, error) {
	if agente != 0 {
		a, err := e.reg.Agente(agente)
		if errors.Is(err, sql.ErrNoRows) {
			return "", fmt.Errorf("agente desconhecido: %d", agente)
		}
		if err != nil {
			return "", err
		}
		m, err := e.reg.Missao(a.MissaoID)
		return filepath.Join(e.dirMissao(m), "prints"), err
	}
	if missao == "" {
		return filepath.Join(e.dir, "prints"), nil
	}
	ms, err := e.reg.Missoes()
	if err != nil {
		return "", err
	}
	for _, m := range ms {
		if strings.EqualFold(missao, fmt.Sprintf("M%d", m.Num)) {
			return filepath.Join(e.dirMissao(m), "prints"), nil
		}
	}
	return "", fmt.Errorf("missão desconhecida: %s", missao)
}

func (n *Nucleo) printsHTTP(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	var agente int64
	if s := q.Get("agente"); s != "" {
		var err error
		if agente, err = strconv.ParseInt(s, 10, 64); err != nil || agente < 1 {
			http.Error(w, "agente inválido: "+s, http.StatusBadRequest)
			return
		}
	}
	e, err := n.espacoID(q.Get("ws"))
	pasta := ""
	if err == nil {
		pasta, err = e.dirPrints(agente, q.Get("missao"))
	}
	responder(w, map[string]string{"pasta": pasta}, err)
}
