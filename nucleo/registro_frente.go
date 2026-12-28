package main

// Registro das frentes, etapas, perguntas e provas (2ª migração), e a cópia do banco antes de migrar.

import (
	"database/sql"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

//go:embed esquema-2.sql
var regEsquema2 string

// ---------- cópia antes de migrar ----------

// regCopiar guarda <banco>-v<versão>-<data>-<pid>.db ao lado de um banco que já tem dados e vai subir para `ate`;
// ficam as 3 últimas. Roda fora de transação (o VACUUM INTO exige) e leva junto o que está no WAL.
// O pid é porque dois processos podem migrar o mesmo banco no mesmo milissegundo. O atualizar.ps1 -Voltar acha a cópia por
// este nome (Get-OutrosBancos): mudou aqui, mude lá.
func regCopiar(db *sql.DB, caminho string, ate int) error {
	var v, depois int
	if err := db.QueryRow("PRAGMA user_version").Scan(&v); err != nil {
		return err
	}
	if v == 0 || v >= ate {
		return nil
	}
	base := strings.TrimSuffix(caminho, ".db")
	destino := fmt.Sprintf("%s-v%d-%s-%d.db", base, v, time.Now().Format("20060102-150405.000"), os.Getpid())
	parcial := fmt.Sprintf("%s-copia-%d.parcial", base, os.Getpid()) // só vira cópia depois de completa
	os.Remove(parcial)
	_, err := db.Exec("VACUUM INTO ?", parcial)
	if err == nil {
		err = db.QueryRow("PRAGMA user_version").Scan(&depois)
	}
	if err == nil && depois != v { // outro processo migrou: a cópia boa é a dele, e esta pode já estar na versão nova
		os.Remove(parcial)
		return nil
	}
	if err == nil {
		err = os.Rename(parcial, destino)
	}
	if err != nil {
		os.Remove(parcial)
		return fmt.Errorf("não consegui copiar o banco antes de migrar, e sem cópia não migro (nada mudou): %w", err)
	}

	// só apaga o que tem exatamente o nome que esta função dá
	nossa := regexp.MustCompile(`^` + regexp.QuoteMeta(filepath.Base(base)) + `-v\d+-(\d{8}-\d{6}\.\d{3})(-\d+)?\.db$`)
	arqs, _ := os.ReadDir(filepath.Dir(caminho))
	var copias [][]string // {nome, data, pid}
	for _, a := range arqs {
		if m := nossa.FindStringSubmatch(a.Name()); m != nil {
			copias = append(copias, m)
		}
	}
	slices.SortFunc(copias, func(a, b []string) int { return strings.Compare(b[1], a[1]) })
	for _, m := range copias[min(3, len(copias)):] {
		os.Remove(filepath.Join(filepath.Dir(caminho), m[0]))
	}
	return nil
}

// ---------- frente e etapa ----------

type RegFrente struct {
	ID, MissaoID   int64
	Num            int
	Nome, Workflow string
	Parada         bool
	Ideia          bool   // só uma ideia do dono
	Espera         string // o que falta dele; "" = nada
	CriadaEm       string
	Etapas         []RegEtapa // na ordem do plano
}

// Codigo é o F<n> da frente.
func (f RegFrente) Codigo() string { return fmt.Sprintf("F%d", f.Num) }

type RegEtapa struct {
	ID, FrenteID          int64
	FrenteNum, Num, Ordem int
	Nome, Pronto, Passo   string
	Estado, Nota          string
	FechadaEm             string
	Tasks                 []RegEtapaTask // só em Frente, Frentes, CriarFrente e MudarFrente
}

// Codigo é o F<n>.<m> da etapa.
func (e RegEtapa) Codigo() string { return fmt.Sprintf("F%d.%d", e.FrenteNum, e.Num) }

type RegEtapaTask struct {
	RegTask
	Entrega *RegUltimaEntrega // nil se ainda não houve
}

type RegEtapaPlano struct{ Nome, Pronto, Passo string } // Passo é JSON

// RegPlano é o que o c-plan manda. Ao mudar, campo vazio (ou lista vazia) não mexe no que há.
type RegPlano struct {
	Nome, Workflow string
	Parada, Ideia  *bool
	Espera         *string // nil não mexe; "" limpa
	Etapas         []RegEtapaPlano
}

const regColFrente = "SELECT id, missao_id, num, nome, workflow, parada, ideia, espera, criada_em FROM frente "

func regCamposFrente(f *RegFrente) []any {
	return []any{&f.ID, &f.MissaoID, &f.Num, &f.Nome, &f.Workflow, &f.Parada, &f.Ideia, &f.Espera, &f.CriadaEm}
}

const regColEtapa = "SELECT e.id, e.frente_id, f.num, e.num, e.ordem, e.nome, e.pronto, COALESCE(e.passo,''), e.estado, " +
	"COALESCE(e.nota,''), COALESCE(e.fechada_em,'') FROM etapa e JOIN frente f ON f.id = e.frente_id "

func regCamposEtapa(e *RegEtapa) []any {
	return []any{&e.ID, &e.FrenteID, &e.FrenteNum, &e.Num, &e.Ordem, &e.Nome, &e.Pronto, &e.Passo, &e.Estado, &e.Nota, &e.FechadaEm}
}

// regFrentes monta a árvore das frentes da missão (num 0 = todas). Devolve também a última entrega de cada task, inclusive as
// avulsas, que não estão em frente nenhuma.
func regFrentes(q regQ, missaoID int64, num int) ([]RegFrente, map[int64]*RegUltimaEntrega, error) {
	fs, err := regLinhas(q, regCamposFrente, regColFrente+"WHERE missao_id = ?1 AND (?2 = 0 OR num = ?2) ORDER BY num", missaoID, num)
	if err != nil {
		return nil, nil, err
	}
	etapas, err := regLinhas(q, regCamposEtapa, regColEtapa+"WHERE f.missao_id = ?1 AND (?2 = 0 OR f.num = ?2) ORDER BY f.num, e.ordem", missaoID, num)
	if err != nil {
		return nil, nil, err
	}
	tasks, err := regLinhas(q, regCamposTask, regColTask+"WHERE missao_id = ? AND etapa_id IS NOT NULL ORDER BY num", missaoID)
	if err != nil {
		return nil, nil, err
	}
	ultima, err := regUltimasEntregas(q, missaoID)
	if err != nil {
		return nil, nil, err
	}
	for _, e := range etapas {
		for _, t := range tasks {
			if t.EtapaID == e.ID {
				e.Tasks = append(e.Tasks, RegEtapaTask{t, ultima[t.ID]})
			}
		}
		i := slices.IndexFunc(fs, func(f RegFrente) bool { return f.ID == e.FrenteID })
		fs[i].Etapas = append(fs[i].Etapas, e)
	}
	return fs, ultima, nil
}

// regGravarEtapas aplica o plano: etapa de mesmo nome (sem contar maiúscula) mantém id, número, estado e tasks;
// a que sumiu e estava aberta fica cancelada. Ordem: as feitas que sumiram, o plano, o resto que sumiu.
func regGravarEtapas(tx *sql.Tx, frenteID int64, plano []RegEtapaPlano) error {
	velhas, err := regLinhas(tx, regCamposEtapa, regColEtapa+"WHERE e.frente_id = ? ORDER BY e.ordem", frenteID)
	if err != nil {
		return err
	}
	num := 0
	for _, v := range velhas {
		num = max(num, v.Num)
	}
	var nomes []string
	var doPlano []int64
	for _, p := range plano {
		nome := strings.TrimSpace(p.Nome)
		mesmo := func(s string) bool { return strings.EqualFold(s, nome) }
		if nome == "" {
			return errors.New("etapa sem nome")
		}
		if slices.ContainsFunc(nomes, mesmo) {
			return fmt.Errorf("duas etapas com o nome %q", nome)
		}
		nomes = append(nomes, nome)
		if i := slices.IndexFunc(velhas, func(v RegEtapa) bool { return mesmo(v.Nome) }); i >= 0 {
			if _, err := tx.Exec("UPDATE etapa SET nome = ?, pronto = COALESCE(?, pronto), passo = COALESCE(?, passo) WHERE id = ?",
				nome, regNulo(p.Pronto), regNulo(p.Passo), velhas[i].ID); err != nil {
				return err
			}
			doPlano = append(doPlano, velhas[i].ID)
			continue
		}
		num++
		res, err := tx.Exec("INSERT INTO etapa (frente_id, num, ordem, nome, pronto, passo) VALUES (?,?,0,?,?,?)", frenteID, num, nome, p.Pronto, regNulo(p.Passo))
		if err != nil {
			return err
		}
		id, err := res.LastInsertId()
		if err != nil {
			return err
		}
		doPlano = append(doPlano, id)
	}
	var feitas, resto []int64
	for _, v := range velhas {
		switch {
		case slices.Contains(doPlano, v.ID):
		case v.Estado == "feita":
			feitas = append(feitas, v.ID)
		default:
			resto = append(resto, v.ID)
			if v.Estado == "aberta" {
				if _, err := tx.Exec("UPDATE etapa SET estado = 'cancelada', fechada_em = ? WHERE id = ?", agora(), v.ID); err != nil {
					return err
				}
			}
		}
	}
	for i, id := range slices.Concat(feitas, doPlano, resto) {
		if _, err := tx.Exec("UPDATE etapa SET ordem = ? WHERE id = ?", i+1, id); err != nil {
			return err
		}
	}
	_, err = regReabrirPausas(tx)
	return err
}

// CriarFrente cria a F<n> seguinte da missão, com as etapas na ordem dada (pode vir sem nenhuma).
func (r *Registro) CriarFrente(missaoID int64, p RegPlano) (f RegFrente, err error) {
	nome := strings.TrimSpace(p.Nome)
	if nome == "" {
		return f, errors.New("frente sem nome")
	}
	err = regTx(r.db, func(tx *sql.Tx) error {
		var num int
		if err := tx.QueryRow("SELECT COALESCE(MAX(num),0)+1 FROM frente WHERE missao_id = ?", missaoID).Scan(&num); err != nil {
			return err
		}
		res, err := tx.Exec("INSERT INTO frente (missao_id, num, nome, workflow, parada, ideia, espera, criada_em) "+
			"VALUES (?,?,?,?,COALESCE(?,0),COALESCE(?,0),COALESCE(?,''),?)", missaoID, num, nome, p.Workflow, p.Parada, p.Ideia, p.Espera, agora())
		if err != nil {
			return err
		}
		id, err := res.LastInsertId()
		if err != nil {
			return err
		}
		if err := regGravarEtapas(tx, id, p.Etapas); err != nil {
			return err
		}
		fs, _, err := regFrentes(tx, missaoID, num)
		if err == nil {
			f = fs[0]
		}
		return err
	})
	if err != nil {
		f = RegFrente{}
	}
	return f, err
}

// MudarFrente muda nome, workflow, parada, ideia, espera e, com lista, as etapas (ver regGravarEtapas).
func (r *Registro) MudarFrente(id int64, p RegPlano) (f RegFrente, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		if err := regMudou(tx.Exec("UPDATE frente SET nome = COALESCE(?, nome), workflow = COALESCE(?, workflow), parada = COALESCE(?, parada), "+
			"ideia = COALESCE(?, ideia), espera = COALESCE(?, espera) WHERE id = ?",
			regNulo(strings.TrimSpace(p.Nome)), regNulo(p.Workflow), p.Parada, p.Ideia, p.Espera, id)); err != nil {
			return fmt.Errorf("frente %d: %w", id, err)
		}
		if len(p.Etapas) > 0 {
			if err := regGravarEtapas(tx, id, p.Etapas); err != nil {
				return err
			}
		}
		atual, err := regUma(tx, regCamposFrente, regColFrente+"WHERE id = ?", id)
		if err != nil {
			return err
		}
		fs, _, err := regFrentes(tx, atual.MissaoID, atual.Num)
		if err == nil {
			f = fs[0]
		}
		return err
	})
	if err != nil {
		f = RegFrente{}
	}
	return f, err
}

// Frentes lista as da missão, com etapas, tasks e a última entrega de cada.
func (r *Registro) Frentes(missaoID int64) ([]RegFrente, error) {
	fs, _, err := r.FrentesEEntregas(missaoID)
	return fs, err
}

// FrentesEEntregas: as Frentes e a última entrega de cada task da missão, lidas uma vez só.
func (r *Registro) FrentesEEntregas(missaoID int64) (fs []RegFrente, ultima map[int64]*RegUltimaEntrega, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		fs, ultima, err = regFrentes(tx, missaoID, 0)
		return err
	})
	return fs, ultima, err
}

// Frente é a F<num> da missão, completa como em Frentes; sql.ErrNoRows se não há.
func (r *Registro) Frente(missaoID int64, num int) (RegFrente, error) {
	fs, err := r.Frentes(missaoID)
	if err != nil {
		return RegFrente{}, err
	}
	if i := slices.IndexFunc(fs, func(f RegFrente) bool { return f.Num == num }); i >= 0 {
		return fs[i], nil
	}
	return RegFrente{}, fmt.Errorf("F%d: %w", num, sql.ErrNoRows)
}

// Etapa acha a F<frente>.<num> da missão, sem as tasks.
func (r *Registro) Etapa(missaoID int64, frente, num int) (RegEtapa, error) {
	e, err := regUma(r.db, regCamposEtapa, regColEtapa+"WHERE f.missao_id = ? AND f.num = ? AND e.num = ?", missaoID, frente, num)
	if err != nil {
		return e, fmt.Errorf("F%d.%d: %w", frente, num, err)
	}
	return e, nil
}

// LigarTask põe a task numa etapa da mesma missão (etapaID 0 = volta a ser avulsa).
func (r *Registro) LigarTask(taskID, etapaID int64) error {
	err := regMudou(r.db.Exec("UPDATE task SET etapa_id = ?1 WHERE id = ?2 AND (?1 IS NULL OR EXISTS "+
		"(SELECT 1 FROM etapa e JOIN frente f ON f.id = e.frente_id WHERE e.id = ?1 AND f.missao_id = task.missao_id))", regNulo(etapaID), taskID))
	if err != nil {
		return fmt.Errorf("ligar a task %d à etapa %d (são da mesma missão?): %w", taskID, etapaID, err)
	}
	return nil
}

// MudarEtapa fecha ("feita"), cancela ("cancelada") ou reabre ("aberta"), com a nota.
// Fechada só muda reabrindo: repetir ou trocar feita por cancelada é ErrRegTransicao. pausa (só a primeira vale): a pergunta
// ao dono que abre junto com o fechamento. Reabrir retira a que ainda esperava: quando fechar de novo, abre outra.
func (r *Registro) MudarEtapa(id int64, estado, nota string, pausa ...string) (e RegEtapa, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		if e, err = regUma(tx, regCamposEtapa, regColEtapa+"WHERE e.id = ?", id); err != nil {
			return fmt.Errorf("etapa %d: %w", id, err)
		}
		if (e.Estado == "aberta") == (estado == "aberta") {
			return fmt.Errorf("%s está %s, não pode ir para %s: %w", e.Codigo(), e.Estado, estado, ErrRegTransicao)
		}
		fechada := agora()
		if estado == "aberta" {
			fechada = ""
		}
		if _, err := tx.Exec("UPDATE etapa SET estado = ?, nota = ?, fechada_em = ? WHERE id = ?", estado, regNulo(nota), regNulo(fechada), id); err != nil {
			return err
		}
		if estado == "aberta" {
			if err = regRetirar(tx, "a etapa foi reaberta", "tipo = 'pausa' AND etapa_id = ?", id); err == nil {
				_, err = regReabrirPausas(tx)
			}
		} else if len(pausa) > 0 && pausa[0] != "" {
			p := RegPergunta{EtapaID: id, Tipo: "pausa", Texto: pausa[0], SoDono: true}
			if err = tx.QueryRow("SELECT missao_id FROM frente WHERE id = ?", e.FrenteID).Scan(&p.MissaoID); err == nil {
				_, err = regCriarPergunta(tx, p)
			}
		}
		if err != nil {
			return err
		}
		e, err = regUma(tx, regCamposEtapa, regColEtapa+"WHERE e.id = ?", id)
		return err
	})
	if err != nil {
		e = RegEtapa{}
	}
	return e, err
}

// ReabrirPausas pergunta de novo ao dono nas etapas fechadas em que falta o sim da pausa e não há pergunta aberta. Uma versão
// antiga deixa isso: ela fecha a etapa sem pausa, ou grava a resposta como a de uma pergunta comum, sem o sim ou o não.
// Devolve as missões que mudaram.
func (r *Registro) ReabrirPausas() (missoes []int64, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		missoes, err = regReabrirPausas(tx)
		return err
	})
	return missoes, err
}

// regReabrirPausas fica de fora a cancelada de uma frente sem passo aberto: não há o que a pausa segure. Por isso roda
// também em quem dá um passo aberto à frente (reabrir, c-plan, o não de outra pausa).
func regReabrirPausas(tx *sql.Tx) (missoes []int64, err error) {
	ps, err := regLinhas(tx, func(p *RegPergunta) []any { return []any{&p.EtapaID, &p.MissaoID, &p.Texto} },
		"SELECT e.id, f.missao_id, json_extract(e.passo, '$.pausa') FROM etapa e JOIN frente f ON f.id = e.frente_id "+
			"WHERE e.estado <> 'aberta' AND COALESCE(json_extract(e.passo, '$.pausa'), '') <> '' AND NOT COALESCE("+
			"(SELECT p.respondida_em IS NULL OR p.ok = 1 FROM pergunta p WHERE p.etapa_id = e.id AND p.tipo = 'pausa' ORDER BY p.num DESC LIMIT 1), 0) "+
			"AND (e.estado = 'feita' OR EXISTS (SELECT 1 FROM etapa a WHERE a.frente_id = e.frente_id AND a.estado = 'aberta')) "+
			"ORDER BY e.id")
	if err != nil {
		return nil, err
	}
	for _, p := range ps {
		p.Tipo, p.SoDono = "pausa", true
		if _, err := regCriarPergunta(tx, p); err != nil {
			return nil, err
		}
		if !slices.Contains(missoes, p.MissaoID) {
			missoes = append(missoes, p.MissaoID)
		}
	}
	return missoes, nil
}

// ---------- prova ----------

// RegProva é o que o ajudante declara na entrega; os nomes JSON são os do c-deliver.
type RegProva struct {
	Arquivos   []string       `json:"arquivos,omitempty" jsonschema:"os que você criou, mudou ou apagou"`
	Provas     []RegProvaItem `json:"provas,omitempty" jsonschema:"o que você conferiu, inclusive o que falhou"`
	NaoConferi string         `json:"nao_conferi,omitempty" jsonschema:"o que ficou sem conferir e por quê; vazio se nada"`
}

type RegProvaItem struct {
	Rodou     string `json:"rodou" jsonschema:"o comando ou o que olhou"`
	Resultado string `json:"resultado"`
	Passou    bool   `json:"passou"`
}

// Scan lê a coluna entrega.prova.
func (p *RegProva) Scan(v any) error {
	s, _ := v.(string)
	return json.Unmarshal([]byte(s), p)
}

// regProvaJSON: nada declarado vira NULL.
func regProvaJSON(prova []RegProva) (any, error) {
	if len(prova) == 0 {
		return nil, nil
	}
	b, err := json.Marshal(prova[0])
	if err != nil || string(b) == "{}" {
		return nil, err
	}
	return string(b), nil
}

// ---------- pergunta ----------

type RegPergunta struct {
	ID, MissaoID      int64
	Num               int
	EtapaID           int64
	Tipo, Alvo, Texto string // Tipo: "pergunta", "pausa" ou "workflow", que é também o da proposta de um time (alvoTime)
	Opcoes            RegOpcoes
	Recomendada       string
	SoDono            bool
	CriadaEm, VenceEm string // VenceEm "" = não vence, ou o prazo não está correndo; respondida: quando venceu, se venceu
	Segurada          bool
	Resposta          string
	Ok                *bool
	Por, RespondidaEm string // Por: "dono", "prazo" ou, na que foi retirada sem resposta, ""
	DonoFalouEm       string
}

// Codigo é o P<n> da pergunta.
func (p RegPergunta) Codigo() string { return fmt.Sprintf("P%d", p.Num) }

// Aberta: ainda sem resposta.
func (p RegPergunta) Aberta() bool { return p.RespondidaEm == "" }

// NaoVista: o prazo decidiu, e o dono ainda não falou com o orquestrador depois disso.
func (p RegPergunta) NaoVista() bool {
	respondida, _ := time.Parse(time.RFC3339, p.RespondidaEm)
	falou, _ := time.Parse(time.RFC3339, p.DonoFalouEm)
	return p.Por == "prazo" && !falou.After(respondida)
}

type RegOpcoes []string

// Scan lê a coluna pergunta.opcoes.
func (o *RegOpcoes) Scan(v any) error {
	s, _ := v.(string)
	if s == "" {
		*o = nil
		return nil
	}
	return json.Unmarshal([]byte(s), o)
}

const regColPergunta = "SELECT id, missao_id, num, COALESCE(etapa_id,0), tipo, alvo, texto, COALESCE(opcoes,''), recomendada, so_dono, criada_em, " +
	"COALESCE(vence_em,''), segurada, resposta, ok, COALESCE(por,''), COALESCE(respondida_em,''), COALESCE(dono_falou_em,'') FROM pergunta "

func regCamposPergunta(p *RegPergunta) []any {
	return []any{&p.ID, &p.MissaoID, &p.Num, &p.EtapaID, &p.Tipo, &p.Alvo, &p.Texto, &p.Opcoes, &p.Recomendada, &p.SoDono, &p.CriadaEm,
		&p.VenceEm, &p.Segurada, &p.Resposta, &p.Ok, &p.Por, &p.RespondidaEm, &p.DonoFalouEm}
}

func regPergunta(q regQ, id int64) (RegPergunta, error) {
	p, err := regUma(q, regCamposPergunta, regColPergunta+"WHERE id = ?", id)
	if err != nil {
		return p, fmt.Errorf("pergunta %d: %w", id, err)
	}
	return p, nil
}

// CriarPergunta usa MissaoID, EtapaID, Tipo ("" = pergunta), Alvo, Texto, Opcoes, Recomendada, SoDono e VenceEm (RFC3339).
// VenceEm é ignorado no que nunca vence: pausa, workflow, só do dono ou sem recomendada.
func (r *Registro) CriarPergunta(p RegPergunta) (out RegPergunta, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		out, err = regCriarPergunta(tx, p)
		return err
	})
	if err != nil {
		out = RegPergunta{}
	}
	return out, err
}

func regCriarPergunta(tx *sql.Tx, p RegPergunta) (out RegPergunta, err error) {
	if strings.TrimSpace(p.Texto) == "" {
		return out, errors.New("pergunta sem texto")
	}
	if p.Tipo == "" {
		p.Tipo = "pergunta"
	}
	if p.Tipo != "pergunta" || p.SoDono || p.Recomendada == "" {
		p.VenceEm = ""
	}
	var opcoes any
	if len(p.Opcoes) > 0 {
		b, err := json.Marshal(p.Opcoes)
		if err != nil {
			return out, err
		}
		opcoes = string(b)
	}
	res, err := tx.Exec("INSERT INTO pergunta (missao_id, num, etapa_id, tipo, alvo, texto, opcoes, recomendada, so_dono, criada_em, vence_em) "+
		"SELECT ?1, COALESCE(MAX(num),0)+1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10 FROM pergunta WHERE missao_id = ?1",
		p.MissaoID, regNulo(p.EtapaID), p.Tipo, p.Alvo, p.Texto, opcoes, p.Recomendada, p.SoDono, agora(), regNulo(p.VenceEm))
	if err != nil {
		return out, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return out, err
	}
	return regPergunta(tx, id)
}

// regRetirar fecha sem resposta as perguntas abertas que o filtro pega: o que elas perguntavam não vale mais.
func regRetirar(q regQ, motivo, filtro string, args ...any) error {
	_, err := q.Exec("UPDATE pergunta SET resposta = ?, respondida_em = ? WHERE respondida_em IS NULL AND "+filtro, append([]any{motivo, agora()}, args...)...)
	return err
}

// RetirarPropostas tira as perguntas abertas de workflow com este começo de alvo, em todas as missões.
func (r *Registro) RetirarPropostas(alvo, motivo string) error {
	return regRetirar(r.db, motivo, "tipo = 'workflow' AND instr(alvo, ?) = 1", alvo)
}

// PerguntasDeWorkflow: as abertas com este começo de alvo, em todas as missões.
func (r *Registro) PerguntasDeWorkflow(alvo string) ([]RegPergunta, error) {
	return regLinhas(r.db, regCamposPergunta, regColPergunta+"WHERE tipo = 'workflow' AND respondida_em IS NULL AND instr(alvo, ?) = 1 ORDER BY id", alvo)
}

var errDonoCalado = errors.New("o dono ainda não escreveu nada nesta conversa depois que ela abriu")

// ResponderOk grava o sim ou o não do dono numa pausa ou num workflow, uma vez só; o não da pausa reabre a etapa com o que
// ele disse. aviso é a mensagem ao orquestrador de quem respondeu pelo app; sem ela (c-ask), o dono tem de ter falado na
// conversa depois de a pergunta abrir.
func (r *Registro) ResponderOk(id int64, ok bool, resposta, aviso string) error {
	return regTx(r.db, func(tx *sql.Tx) error {
		p, err := regPergunta(tx, id)
		switch {
		case err != nil:
			return err
		case !p.Aberta():
			return recusado("%s não espera mais resposta", p.Codigo())
		case aviso == "" && p.DonoFalouEm == "":
			return fmt.Errorf("%s: %w", p.Codigo(), errDonoCalado)
		}
		if err := regMudou(tx.Exec("UPDATE pergunta SET resposta = ?, ok = ?, por = 'dono', respondida_em = ? WHERE id = ?", resposta, ok, agora(), id)); err != nil {
			return err
		}
		if p.Tipo == "pausa" && !ok {
			nota := strings.TrimSuffix("o dono disse ainda não: "+resposta, ": ")
			if err := regMudou(tx.Exec("UPDATE etapa SET estado = 'aberta', nota = ?, fechada_em = NULL WHERE id = ?", nota, p.EtapaID)); err != nil {
				return err
			}
			if _, err := regReabrirPausas(tx); err != nil {
				return err
			}
		}
		if aviso == "" {
			return nil
		}
		return regMensagem(tx, RegMensagem{MissaoID: p.MissaoID, Tipo: "texto", Texto: aviso})
	})
}

// Pergunta é a P<num> da missão; sql.ErrNoRows se não há.
func (r *Registro) Pergunta(missaoID int64, num int) (RegPergunta, error) {
	p, err := regUma(r.db, regCamposPergunta, regColPergunta+"WHERE missao_id = ? AND num = ?", missaoID, num)
	if err != nil {
		return p, fmt.Errorf("P%d: %w", num, err)
	}
	return p, nil
}

// Perguntas da missão em ordem de num; abertas = só as sem resposta.
func (r *Registro) Perguntas(missaoID int64, abertas bool) ([]RegPergunta, error) {
	return regLinhas(r.db, regCamposPergunta, regColPergunta+"WHERE missao_id = ?1 AND (?2 = 0 OR respondida_em IS NULL) ORDER BY num", missaoID, abertas)
}

// PerguntasComPrazo: as do projeto que podem vencer. Só do dono, sem recomendada ou segurada, nunca vence.
func (r *Registro) PerguntasComPrazo() ([]RegPergunta, error) {
	return regLinhas(r.db, regCamposPergunta, regColPergunta+
		"WHERE respondida_em IS NULL AND segurada = 0 AND tipo = 'pergunta' AND so_dono = 0 AND recomendada <> '' ORDER BY id")
}

// GravarPrazo muda quando a pergunta vence; "" = o prazo não corre. Não mexe na que já foi respondida ou segurada.
func (r *Registro) GravarPrazo(id int64, venceEm string) error {
	_, err := r.db.Exec("UPDATE pergunta SET vence_em = ? WHERE id = ? AND respondida_em IS NULL AND segurada = 0", regNulo(venceEm), id)
	return err
}

// DonoFalou anota a hora nas perguntas abertas da missão e nas que o prazo decidiu, que ele passa a ter visto.
func (r *Registro) DonoFalou(missaoID int64, em time.Time) error {
	_, err := r.db.Exec("UPDATE pergunta SET dono_falou_em = ? WHERE missao_id = ? AND (respondida_em IS NULL OR por = 'prazo')",
		em.Format(time.RFC3339), missaoID)
	return err
}

const venceu = " venceu" // o começo do aviso, depois do código

// avisoVenceu: código da pergunta, o texto dela e a recomendada.
const avisoVenceu = "%s" + venceu + " sem resposta do dono (%s). Não é resposta dele: é o prazo que ele deixou ligado no compasso. " +
	"Siga com a recomendada: %s. Comece a sua próxima mensagem ao dono dizendo o que foi decidido sem ele. " +
	"Se ele já respondeu na conversa, vale a resposta dele: grave com c-ask."

// regCalarPrazo tira o aviso de que o prazo decidiu, se o orquestrador ainda não o leu: o dono já disse outra coisa.
func regCalarPrazo(tx *sql.Tx, p RegPergunta) error {
	_, err := tx.Exec("UPDATE mensagem SET entregue_em = ? WHERE missao_id = ? AND entregue_em IS NULL AND tipo = 'texto' AND instr(texto, ?) = 1",
		agora(), p.MissaoID, p.Codigo()+venceu)
	return err
}

// ResponderPergunta grava a resposta do dono (ok só em pausa e proposta). Responder de novo troca, inclusive o que o
// prazo decidiu: aí o vence_em fica, e é ele que diz que o prazo tinha decidido antes.
func (r *Registro) ResponderPergunta(id int64, resposta string, ok *bool) (RegPergunta, error) {
	if resposta == "" && ok == nil {
		return RegPergunta{}, errors.New("resposta vazia")
	}
	return r.mudarPergunta(id, func(tx *sql.Tx) error {
		return regMudou(tx.Exec("UPDATE pergunta SET resposta = ?, ok = ?, por = 'dono', respondida_em = ?, "+
			"vence_em = CASE WHEN respondida_em IS NOT NULL THEN vence_em END WHERE id = ?", resposta, ok, agora(), id))
	})
}

// SegurarPergunta: o dono pediu para esperar. A que o prazo decidiu volta a ficar aberta; a que ele respondeu, não.
func (r *Registro) SegurarPergunta(id int64) (RegPergunta, error) {
	return r.mudarPergunta(id, func(tx *sql.Tx) error {
		return regMudou(tx.Exec("UPDATE pergunta SET segurada = 1, vence_em = NULL, resposta = '', por = NULL, respondida_em = NULL "+
			"WHERE id = ? AND COALESCE(por, '') <> 'dono'", id))
	})
}

func (r *Registro) mudarPergunta(id int64, f func(*sql.Tx) error) (p RegPergunta, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		if err := f(tx); err != nil {
			return fmt.Errorf("pergunta %d: %w", id, err)
		}
		if p, err = regPergunta(tx, id); err != nil {
			return err
		}
		return regCalarPrazo(tx, p)
	})
	if err != nil {
		p = RegPergunta{}
	}
	return p, err
}

// VencerPergunta marca vencida: grava a recomendada por "prazo" e, na mesma transação, a mensagem ao orquestrador.
// Só vale em pergunta aberta, não segurada e com o prazo já passado em "em"; senão ErrRegTransicao (quem confere pode ignorar).
func (r *Registro) VencerPergunta(id int64, em time.Time) (p RegPergunta, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		err := regMudou(tx.Exec("UPDATE pergunta SET resposta = recomendada, por = 'prazo', respondida_em = ?1 "+
			"WHERE id = ?2 AND respondida_em IS NULL AND segurada = 0 AND julianday(vence_em) <= julianday(?1)", em.Format(time.RFC3339), id))
		if errors.Is(err, sql.ErrNoRows) {
			return fmt.Errorf("pergunta %d não está para vencer: %w", id, ErrRegTransicao)
		} else if err != nil {
			return err
		}
		if p, err = regPergunta(tx, id); err != nil {
			return err
		}
		return regMensagem(tx, RegMensagem{MissaoID: p.MissaoID, Tipo: "texto",
			Texto: fmt.Sprintf(avisoVenceu, p.Codigo(), umaLinha(p.Texto, 200), p.Resposta)})
	})
	if err != nil {
		p = RegPergunta{}
	}
	return p, err
}
