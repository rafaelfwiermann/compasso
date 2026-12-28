package main

// Registro: os agentes, com as mudanças de estado (delegar, reabrir, olá, falha, fechar, fim), e as sessões deles.

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"
)

// ---------- agente ----------

const regColAgente = "SELECT id, missao_id, papel, num, nome, COALESCE(pai_id,0), COALESCE(task_id,0), sessao_nome, terminal, " +
	"COALESCE(cli,''), COALESCE(modelo,''), COALESCE(effort,''), estado, COALESCE(pid,0), COALESCE(inicio_proc,0), codigo_saida, " +
	"COALESCE(motivo_fim,''), COALESCE(fechar_em,''), COALESCE(inbox,''), criado_em, COALESCE(vivo_em,''), COALESCE(fim_em,''), COALESCE(fila_em,''), " +
	"COALESCE(pausado_em,''), pausa_falha, conta FROM agente "

func regCamposAgente(a *RegAgente) []any {
	return []any{&a.ID, &a.MissaoID, &a.Papel, &a.Num, &a.Nome, &a.PaiID, &a.TaskID, &a.SessaoNome, &a.Terminal,
		&a.CLI, &a.Modelo, &a.Effort, &a.Estado, &a.PID, &a.InicioProc, &a.CodigoSaida,
		&a.MotivoFim, &a.FecharEm, &a.Inbox, &a.CriadoEm, &a.VivoEm, &a.FimEm, &a.FilaEm, &a.PausadoEm, &a.PausaFalha, &a.Conta}
}

func regAgente(q regQ, id int64) (RegAgente, error) {
	a, err := regUma(q, regCamposAgente, regColAgente+"WHERE id = ?", id)
	if err != nil {
		return a, fmt.Errorf("agente %d: %w", id, err)
	}
	return a, nil
}

func (r *Registro) Agente(id int64) (RegAgente, error) { return regAgente(r.db, id) }

// Agentes de uma missão (0 = todas), na ordem em que nasceram.
func (r *Registro) Agentes(missaoID int64) ([]RegAgente, error) {
	return regLinhas(r.db, regCamposAgente, regColAgente+"WHERE ?1 = 0 OR missao_id = ?1 ORDER BY id", missaoID)
}

// AgentesVivos inclui os que ainda estão abrindo.
func (r *Registro) AgentesVivos() ([]RegAgente, error) {
	return regLinhas(r.db, regCamposAgente, regColAgente+"WHERE "+regOndeDePe+" ORDER BY id")
}

// AjudanteDaTask é o último ajudante criado para a task (sql.ErrNoRows se nunca foi delegada), mesmo com um antigo de pé: é o
// que o c-close fecha e o que a fila guarda. Para mostrar, ou falar com ele, é o ajudanteAtual.
func (r *Registro) AjudanteDaTask(taskID int64) (RegAgente, error) {
	return regUma(r.db, regCamposAgente, regColAgente+"WHERE task_id = ? ORDER BY id DESC LIMIT 1", taskID)
}

// regVivo é quem ocupa o lugar: a task, ou (taskID 0) o orquestrador da missão.
func regVivo(q regQ, missaoID, taskID int64) (RegAgente, error) {
	return regUma(q, regCamposAgente, regColAgente+"WHERE "+regOndeDePe+" AND CASE WHEN ?1 = 0 THEN missao_id = ?2 AND papel = 'orquestrador' ELSE task_id = ?1 END", taskID, missaoID)
}

func regNovo(tx *sql.Tx, missaoID, paiID, taskID int64, papel string, n RegNovoAgente) (RegAgente, error) {
	var a RegAgente
	var missao, num int
	var estado string
	if err := tx.QueryRow("SELECT num, estado FROM missao WHERE id = ?", missaoID).Scan(&missao, &estado); err != nil {
		return a, fmt.Errorf("missão %d: %w", missaoID, err)
	}
	if estado == estadoArquivada {
		return a, missaoArquivada(missao)
	}
	if err := tx.QueryRow("SELECT COALESCE(MAX(num),0)+1 FROM agente WHERE missao_id = ? AND papel = ?", missaoID, papel).Scan(&num); err != nil {
		return a, err
	}
	prefixo, letra := "orq", "O"
	if papel == "ajudante" {
		prefixo, letra = "aj", "A"
	}
	res, err := tx.Exec("INSERT INTO agente (missao_id, papel, num, pai_id, task_id, sessao_nome, terminal, cli, modelo, effort, conta, estado, criado_em) VALUES (?,?,?,?,?,?,?,?,?,?,?,'abrindo',?)",
		missaoID, papel, num, regNulo(paiID), regNulo(taskID), fmt.Sprintf("%s-%s-M%d-%s%d", prefixo, n.Slug, missao, letra, num),
		n.Terminal, regNulo(n.CLI), regNulo(n.Modelo), regNulo(n.Effort), n.Conta, agora())
	if err != nil {
		// os índices um_orq_vivo / um_aj_vivo recusam; aqui só se diz quem está no lugar
		vivo, e := regVivo(tx, missaoID, taskID)
		if e == nil {
			return a, fmt.Errorf("M%d já tem %s vivo (%s): feche antes de abrir outro", missao, vivo.Codigo(), vivo.SessaoNome)
		}
		return a, err
	}
	id, err := res.LastInsertId()
	if err != nil {
		return a, err
	}
	return regAgente(tx, id)
}

// Delegar cria um ajudante novo "abrindo" para a task e a põe em "delegada". Sem limite de ajudantes.
func (r *Registro) Delegar(taskID, paiID int64, n RegNovoAgente) (a RegAgente, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		t, err := regUma(tx, regCamposTask, regColTask+"WHERE id = ?", taskID)
		if err != nil {
			return fmt.Errorf("task %d: %w", taskID, err)
		}
		pai, err := regAgente(tx, paiID)
		if err != nil {
			return err
		}
		if pai.Papel != "orquestrador" || pai.MissaoID != t.MissaoID {
			return fmt.Errorf("%s não é da missão do orquestrador que pediu", t.Codigo)
		}
		if a, err = regNovo(tx, t.MissaoID, paiID, taskID, "ajudante", n); err != nil {
			return err
		}
		if t.Estado == "delegada" {
			if dono, err := regUma(tx, regCamposAgente, regColAgente+"WHERE task_id = ? AND id < ? ORDER BY id DESC LIMIT 1", taskID, a.ID); err == nil && dono.Pausado() {
				return fmt.Errorf("%s está com o %s, que o dono pausou: c-continue o traz de volta, e c-close o fecha: %w", t.Codigo, dono.Codigo(), ErrRegTransicao)
			}
			return fmt.Errorf("%s já está delegada: %w", t.Codigo, ErrRegTransicao)
		}
		return regEstadoTask(tx, taskID, "delegada", "")
	})
	if err != nil {
		a = RegAgente{}
	}
	return a, err
}

// regReabrir devolve um agente "encerrado" ou "falhou" a "abrindo", na mesma linha. Ajudante que ainda é
// o último de uma task "sem_entrega" a põe de volta em "delegada".
func regReabrir(tx *sql.Tx, id int64, terminal string) (RegAgente, error) {
	a, err := regAgente(tx, id)
	if err != nil {
		return a, err
	}
	if a.DePe() {
		return a, regRecusa(a, estadoAbrindo)
	}
	var missao, atual int
	var estado string
	if err := tx.QueryRow("SELECT m.num, m.estado, (SELECT COALESCE(MAX(num),0) FROM agente WHERE missao_id = m.id AND papel = 'orquestrador') FROM missao m WHERE m.id = ?",
		a.MissaoID).Scan(&missao, &estado, &atual); err != nil {
		return a, err
	}
	if estado == estadoArquivada {
		return a, missaoArquivada(missao)
	}
	if a.Papel == "orquestrador" && a.Num < atual {
		return a, fmt.Errorf("%s é um orquestrador anterior da M%d e não reabre; o atual é o O%d: %w", a.Codigo(), missao, atual, ErrRegTransicao)
	}
	vivo, err := regVivo(tx, a.MissaoID, a.TaskID)
	switch {
	case err == nil && a.Papel == "ajudante":
		return a, fmt.Errorf("a task está com o %s: %w", vivo.Codigo(), ErrRegTransicao)
	case err == nil:
		return a, fmt.Errorf("M%d já tem %s vivo (%s): %w", missao, vivo.Codigo(), vivo.SessaoNome, ErrRegTransicao)
	case !errors.Is(err, sql.ErrNoRows):
		return a, err
	}
	// do pausado ficam a hora da pausa, até ele dar sinal, e a de quando abriu, de onde se lê se o dono falava com ele
	if _, err := tx.Exec("UPDATE agente SET estado = 'abrindo', terminal = ?, pid = NULL, inicio_proc = NULL, codigo_saida = NULL, motivo_fim = NULL, fechar_em = NULL, "+
		"vivo_em = CASE WHEN pausado_em IS NULL THEN NULL ELSE vivo_em END, fim_em = NULL, fila_em = NULL, pausa_falha = '' WHERE id = ?",
		terminal, id); err != nil {
		return a, err
	}
	if a.Papel == "ajudante" {
		superado, err := regSuperado(tx, a)
		if err != nil {
			return a, err
		}
		if !superado {
			if _, err := tx.Exec("UPDATE task SET estado = 'delegada', motivo = NULL, atualizada_em = ? WHERE id = ? AND estado = 'sem_entrega'", agora(), a.TaskID); err != nil {
				return a, err
			}
		}
	}
	return regAgente(tx, id)
}

// Reabrir continua o mesmo agente (mesmo id e código) no terminal dado; depois vem o Ola, como num novo.
func (r *Registro) Reabrir(id int64, terminal string) (a RegAgente, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		a, err = regReabrir(tx, id, terminal)
		return err
	})
	if err != nil {
		a = RegAgente{}
	}
	return a, err
}

// Recomecar leva quem está vivo de volta a "abrindo", na mesma linha e com a task como está. Não passa por "encerrado": é o
// mesmo ajudante, e não há entrega que faltou nem o que avisar. Depois vem o Ola, como ao reabrir.
func (r *Registro) Recomecar(id int64) (RegAgente, error) {
	return r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if a.Estado != estadoVivo || a.FecharEm != "" {
			return regRecusa(a, estadoAbrindo)
		}
		if _, err := tx.Exec("UPDATE sessao SET fechada_em = ?, motivo_fim = 'recomecou' WHERE agente_id = ? AND fechada_em IS NULL", agora(), id); err != nil {
			return err
		}
		return regVoltarAAbrir(tx, id)
	})
}

// VoltarAAbrir é o Recomecar de quem caiu ao abrir (de_novo.go): a conversa nem começou, e a linha da sessão segue aberta
// à espera dela.
func (r *Registro) VoltarAAbrir(id int64) (RegAgente, error) {
	return r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if a.Estado != estadoVivo || a.FecharEm != "" {
			return regRecusa(a, estadoAbrindo)
		}
		return regVoltarAAbrir(tx, id)
	})
}

func regVoltarAAbrir(tx *sql.Tx, id int64) error {
	_, err := tx.Exec("UPDATE agente SET estado = 'abrindo', pid = NULL, inicio_proc = NULL, vivo_em = NULL WHERE id = ?", id)
	return err
}

// AbrirOrquestrador reabre o orquestrador da missão (o de maior num) ou, se não há nenhum, cria o O1.
// Reaberto, mantém cli, modelo e effort da linha: de n só vale o Terminal e, se a conversa é do zero, a Conta e as Contas.
func (r *Registro) AbrirOrquestrador(missaoID int64, n RegNovoAgente) (a RegAgente, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		var id int64
		err := tx.QueryRow("SELECT id FROM agente WHERE missao_id = ? AND papel = 'orquestrador' ORDER BY num DESC LIMIT 1", missaoID).Scan(&id)
		switch {
		case errors.Is(err, sql.ErrNoRows):
			a, err = regNovo(tx, missaoID, 0, 0, "orquestrador", n)
		case err == nil:
			a, err = regReabrir(tx, id, n.Terminal)
		}
		if err != nil || !n.DoZero {
			return err
		}
		a.Conta = n.Conta
		_, err = tx.Exec("UPDATE agente SET conta = ?, escolha = ? WHERE id = ?", n.Conta, regNulo(n.Contas), a.ID)
		return err
	})
	if err != nil {
		a = RegAgente{}
	}
	return a, err
}

// ContasDaMissao: as que o AbrirOrquestrador gravou quando a conversa deste começou do zero, em JSON; "" = ela é de antes de haver contas.
func (r *Registro) ContasDaMissao(orqID int64) (string, error) {
	return regUma(r.db, func(c *string) []any { return []any{c} }, "SELECT COALESCE(escolha, '') FROM agente WHERE id = ?", orqID)
}

// regSuperado: já nasceu outro agente para o mesmo lugar (mesma task, ou orquestrador da mesma missão).
func regSuperado(q regQ, a RegAgente) (bool, error) {
	var n int
	err := q.QueryRow("SELECT count(*) FROM agente WHERE id > ? AND missao_id = ? AND papel = ? AND COALESCE(task_id,0) = ?",
		a.ID, a.MissaoID, a.Papel, a.TaskID).Scan(&n)
	return n > 0, err
}

// regSemEntrega: o ajudante acabou e a task ainda está delegada a ele.
func regSemEntrega(tx *sql.Tx, a RegAgente, tipo, motivo string) error {
	if a.Papel != "ajudante" {
		return nil
	}
	var estado string
	if err := tx.QueryRow("SELECT estado FROM task WHERE id = ?", a.TaskID).Scan(&estado); err != nil {
		return err
	}
	superado, err := regSuperado(tx, a)
	if err != nil || superado || estado != "delegada" {
		return err
	}
	if err := regEstadoTask(tx, a.TaskID, "sem_entrega", motivo); err != nil {
		return err
	}
	return regAviso(tx, a, 0, tipo, "sem_entrega", motivo)
}

// textoDoParado: o que vem depois do código de quem parou. ParadaAvisada procura por ele.
func textoDoParado(codigo, texto string) string { return codigo + " " + texto }

// AvisarParado manda ao orquestrador o aviso do ajudante que parou sem entregar; texto vem depois do código dele.
// false = a task já não espera por ele (entregue, outro ajudante no lugar, ou ele não está mais vivo).
func (r *Registro) AvisarParado(id int64, texto string) (avisou bool, err error) {
	_, err = r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		deve, err := regDeveEntrega(tx, a)
		if err != nil || !deve {
			return err
		}
		avisou = true
		return regAviso(tx, a, 0, "texto", "parado", textoDoParado(a.Codigo(), texto))
	})
	return avisou && err == nil, err
}

// ParadaAvisada: desde então, saiu ao orquestrador um aviso de que este ajudante parou.
func (r *Registro) ParadaAvisada(a RegAgente, desde time.Time) (avisada bool, err error) {
	err = r.db.QueryRow("SELECT EXISTS (SELECT 1 FROM mensagem WHERE task_id = ? AND tipo = 'texto' AND instr(texto, ?) > 0 AND julianday(criada_em) >= julianday(?))",
		a.TaskID, "] parado — "+a.Codigo()+" ", desde.Format(time.RFC3339)).Scan(&avisada)
	return avisada, err
}

// DeveEntrega: o ajudante está vivo e a task ainda espera a entrega dele.
func (r *Registro) DeveEntrega(id int64) (bool, error) {
	a, err := regAgente(r.db, id)
	if err != nil {
		return false, err
	}
	return regDeveEntrega(r.db, a)
}

func regDeveEntrega(q regQ, a RegAgente) (bool, error) {
	if a.Estado != estadoVivo {
		return false, nil
	}
	return regEsperaEntrega(q, a)
}

func regEsperaEntrega(q regQ, a RegAgente) (bool, error) {
	if a.Papel != "ajudante" {
		return false, nil
	}
	var estado string
	if err := q.QueryRow("SELECT estado FROM task WHERE id = ?", a.TaskID).Scan(&estado); err != nil {
		return false, err
	}
	superado, err := regSuperado(q, a)
	return estado == "delegada" && !superado && err == nil, err
}

// regMudarAgente roda f com o agente lido na mesma transação e devolve como ele ficou.
func (r *Registro) regMudarAgente(id int64, f func(*sql.Tx, RegAgente) error) (a RegAgente, err error) {
	err = regTx(r.db, func(tx *sql.Tx) error {
		if a, err = regAgente(tx, id); err != nil {
			return err
		}
		if err = f(tx, a); err != nil {
			return err
		}
		a, err = regAgente(tx, id)
		return err
	})
	if err != nil {
		a = RegAgente{}
	}
	return a, err
}

func regRecusa(a RegAgente, para string) error {
	return fmt.Errorf("%s está %s, não pode ir para %s: %w", a.Codigo(), a.Estado, para, ErrRegTransicao)
}

// Ola leva o agente a "vivo". Repetido com o mesmo processo não muda nada. Olá atrasado (agente "falhou")
// revive e devolve a task para "delegada"; se o lugar já foi ocupado ou houve c-close, volta
// "encerrado"/"duplicado" e quem chamou deve matar o processo.
func (r *Registro) Ola(id int64, pid int, inicioProc int64) (RegAgente, error) {
	return r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if pid <= 0 {
			return fmt.Errorf("olá com pid inválido: %d", pid)
		}
		switch a.Estado {
		case estadoVivo:
			if a.PID == pid && a.InicioProc == inicioProc {
				return nil
			}
			return regRecusa(a, "vivo de novo com outro processo")
		case estadoAbrindo, estadoFalhou:
		default:
			return regRecusa(a, estadoVivo)
		}
		atrasado := a.Estado == estadoFalhou
		if atrasado {
			superado, err := regSuperado(tx, a)
			if err != nil {
				return err
			}
			m, err := regUma(tx, regCamposMissao, regColMissao+"WHERE id = ?", a.MissaoID)
			if err != nil {
				return err
			}
			if superado || a.FecharEm != "" || m.Estado == estadoArquivada {
				_, err := tx.Exec("UPDATE agente SET estado = 'encerrado', motivo_fim = 'duplicado', pid = ?, inicio_proc = ?, fim_em = ? WHERE id = ?",
					pid, inicioProc, agora(), id)
				return err
			}
		}
		if _, err := tx.Exec("UPDATE agente SET estado = 'vivo', pid = ?, inicio_proc = ?, vivo_em = ?, fim_em = NULL, motivo_fim = NULL WHERE id = ?",
			pid, inicioProc, agora(), id); err != nil {
			return err
		}
		if !atrasado || a.Papel != "ajudante" {
			return nil
		}
		// reaberto de task já entregue: ela fica como está
		res, err := tx.Exec("UPDATE task SET estado = 'delegada', motivo = NULL, atualizada_em = ? WHERE id = ? AND estado = 'sem_entrega'", agora(), a.TaskID)
		if err != nil {
			return err
		}
		if n, err := res.RowsAffected(); err != nil || n == 0 {
			return err
		}
		return regAviso(tx, a, 0, "abriu_atrasado", "delegada", fmt.Sprintf(abriuAtrasado, a.Codigo()))
	})
}

// semComando, semPasta e porRecusa: motivos do Falhou. No registro ficam "nao_abriu", porque o banco só aceita os motivos do esquema.sql.
const (
	semComando = "sem_comando"
	semPasta   = "sem_pasta" // a pasta em que o ajudante trabalha sumiu
	porRecusa  = "recusa: "  // e o texto, que vai inteiro ao aviso
)

// Falhou: "abrindo" → "falhou". motivo é "prazo" (sem olá), "nao_abriu" (wt/pty falhou), semComando ou semPasta.
// Depois do olá devolve ErrRegTransicao: o timer do prazo pode ignorar.
func (r *Registro) Falhou(id int64, motivo string) (RegAgente, error) {
	return r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if a.Estado != estadoAbrindo {
			return regRecusa(a, estadoFalhou)
		}
		if a.PausadoEm != "" && porqueNaoAbriu[motivo] != "" { // não voltou: continua pausado, e a task é dele
			return regPorPausado(tx, id, nil, porqueNaoAbriu[motivo])
		}
		switch motivo {
		case "prazo", "nao_abriu":
			return regFalhar(tx, a, motivo, regNaoAbriu(a, motivo))
		case semComando, semPasta:
			return regFalhar(tx, a, "nao_abriu", regNaoAbriu(a, motivo))
		}
		if strings.HasPrefix(motivo, porRecusa) {
			return regFalhar(tx, a, "nao_abriu", regNaoAbriu(a, motivo))
		}
		return fmt.Errorf("motivo de falha inválido: %q", motivo)
	})
}

var porqueNaoAbriu = map[string]string{
	"prazo":     "não ficou pronto a tempo",
	"nao_abriu": "o terminal dele não chegou a abrir",
	semComando:  "o compasso não conseguiu ler o que precisava para abrir o terminal dele",
	semPasta:    "a pasta de trabalho dele não existe mais; crie a pasta de novo no mesmo lugar",
}

// regNaoAbriu é o aviso (e o motivo da task) de quem não abriu. A primeira frase vai ao sino do app (falhas.ts).
func regNaoAbriu(a RegAgente, motivo string) string {
	porque := porqueNaoAbriu[motivo]
	if recusa, ok := strings.CutPrefix(motivo, porRecusa); ok {
		porque = recusa
	}
	return a.Codigo() + " não abriu: " + porque + ". Delegue de novo se ainda precisar"
}

// Os avisos de quem acaba ou demora sem entregar; o primeiro %s é o código do ajudante.
const (
	abriuAtrasado     = "%s abriu depois do prazo e segue trabalhando"
	fechadoAoAbrir    = "%s não abriu (c-close)"
	acabouSemEntregar = "%s %s sem c-deliver"
	fechadoPeloDono   = "%s foi fechado pelo dono antes de entregar: não refaça sem falar com ele"
)

// comoAcabou: o que diz o aviso de quem acabou sem entregar, pelo motivo do fim.
var comoAcabou = map[string]string{"saiu": "saiu", "c-close": "foi fechado (c-close)", "app": "parou com o app fechado", "sumiu": "sumiu"}

// regFechadoPeloDono é o aviso (e o motivo da task) de quando o dono fecha pela tela quem não entregou.
func regFechadoPeloDono(a RegAgente) string { return fmt.Sprintf(fechadoPeloDono, a.Codigo()) }

func regFalhar(tx *sql.Tx, a RegAgente, motivo, aviso string) error {
	if _, err := tx.Exec("UPDATE agente SET estado = 'falhou', motivo_fim = ?, fim_em = ? WHERE id = ?", motivo, agora(), a.ID); err != nil {
		return err
	}
	return regSemEntrega(tx, a, "falhou_abrir", aviso)
}

// PedirFechar marca o c-close. Se voltar "vivo", quem chamou mata o processo e o fim chega por Encerrar;
// "abrindo" vira "falhou" na hora e um olá atrasado é recusado como duplicado. Em quem já acabou só grava
// fechar_em, para o app tirar o painel. O pausado acaba aqui, sem abrir: para a task e para o orquestrador, é o fim de quem
// estava vivo.
func (r *Registro) PedirFechar(id int64) (RegAgente, error) { return r.pedirFechar(id, false) }

func (r *Registro) pedirFechar(id int64, dono bool) (RegAgente, error) {
	return r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if _, err := tx.Exec("UPDATE agente SET fechar_em = COALESCE(fechar_em, ?) WHERE id = ?", agora(), id); err != nil {
			return err
		}
		if a.PausadoEm != "" { // também quem está voltando: fechado, não torna a ficar pausado
			if _, err := tx.Exec("UPDATE agente SET pausado_em = NULL, pausa_falha = '' WHERE id = ?", id); err != nil {
				return err
			}
		}
		if a.Pausado() {
			if _, err := tx.Exec("UPDATE agente SET motivo_fim = 'c-close' WHERE id = ?", id); err != nil {
				return err
			}
			aviso := fmt.Sprintf(acabouSemEntregar, a.Codigo(), comoAcabou["c-close"])
			if dono {
				aviso = regFechadoPeloDono(a)
			}
			return regSemEntrega(tx, a, "sem_entrega", aviso)
		}
		if a.Estado == estadoAbrindo {
			aviso := fmt.Sprintf(fechadoAoAbrir, a.Codigo())
			if dono {
				aviso = regFechadoPeloDono(a)
			}
			return regFalhar(tx, a, "c-close", aviso)
		}
		return nil
	})
}

// Encerrar grava o fim do processo: fecha as sessões abertas e, sem entrega, a task vai para "sem_entrega".
// motivo: "saiu" (vira "c-close" se foi pedido), "app" ou "sumiu"; os dois últimos valem também para "abrindo".
// "dono" é o fim pedido pela tela: grava "c-close" e só o aviso muda.
func (r *Registro) Encerrar(id int64, motivo string, codigoSaida *int) (RegAgente, error) {
	return r.regMudarAgente(id, func(tx *sql.Tx, a RegAgente) error {
		if motivo != "saiu" && motivo != "app" && motivo != "sumiu" && motivo != "dono" {
			return fmt.Errorf("motivo de fim inválido: %q", motivo)
		}
		if a.Estado != estadoVivo && !(a.Estado == estadoAbrindo && motivo != "saiu") {
			return regRecusa(a, estadoEncerrado)
		}
		if a.PausadoEm != "" { // acabou antes de o Claude dar sinal: continua pausado, e a task é dele
			return regPorPausado(tx, id, codigoSaida, regFalhaAoVoltar(motivo, codigoSaida))
		}
		dono := motivo == "dono"
		if dono || motivo == "saiu" && a.FecharEm != "" {
			motivo = "c-close"
		}
		if _, err := tx.Exec("UPDATE agente SET estado = 'encerrado', motivo_fim = ?, codigo_saida = ?, fim_em = ? WHERE id = ?", motivo, codigoSaida, agora(), id); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE sessao SET fechada_em = ?, motivo_fim = 'processo saiu' WHERE agente_id = ? AND fechada_em IS NULL", agoraMs(), id); err != nil {
			return err
		}
		como := comoAcabou[motivo]
		if codigoSaida != nil {
			como += fmt.Sprintf(" (código %d)", *codigoSaida)
		}
		aviso := fmt.Sprintf(acabouSemEntregar, a.Codigo(), como)
		if dono {
			aviso = regFechadoPeloDono(a)
		}
		return regSemEntrega(tx, a, "sem_entrega", aviso)
	})
}

// GravarInbox guarda o CLAUDE_CODE_MESSAGING_SOCKET da sessão.
func (r *Registro) GravarInbox(agenteID int64, inbox string) error {
	return regMudou(r.db.Exec("UPDATE agente SET inbox = ? WHERE id = ?", inbox, agenteID))
}

func (r *Registro) RenomearAgente(id int64, nome string) error {
	return regMudou(r.db.Exec("UPDATE agente SET nome = ? WHERE id = ?", nome, id))
}

// ---------- sessão ----------

const regColSessao = "SELECT id, agente_id, session_id, origem, transcricao, COALESCE(copia,''), COALESCE(modelo,''), aberta_em, " +
	"COALESCE(fechada_em,''), COALESCE(motivo_fim,''), COALESCE(copiada_em,''), COALESCE(bytes,0) FROM sessao "

func regCamposSessao(s *RegSessao) []any {
	return []any{&s.ID, &s.AgenteID, &s.SessionID, &s.Origem, &s.Transcricao, &s.Copia, &s.Modelo, &s.AbertaEm,
		&s.FechadaEm, &s.MotivoFim, &s.CopiadaEm, &s.Bytes}
}

// AbrirSessao grava o olá ou o SessionStart (AgenteID, SessionID, Origem, Transcricao, Modelo).
// A mesma sessão de novo reabre a linha e renova aberta_em; campo vazio não apaga o que já havia.
func (r *Registro) AbrirSessao(s RegSessao) error {
	_, err := r.db.Exec(`INSERT INTO sessao (agente_id, session_id, origem, transcricao, modelo, aberta_em) VALUES (?,?,?,?,?,?)
		ON CONFLICT(agente_id, session_id) DO UPDATE SET origem = excluded.origem,
		transcricao = CASE excluded.transcricao WHEN '' THEN transcricao ELSE excluded.transcricao END,
		modelo = COALESCE(excluded.modelo, modelo), aberta_em = excluded.aberta_em, fechada_em = NULL, motivo_fim = NULL`,
		s.AgenteID, s.SessionID, s.Origem, s.Transcricao, regNulo(s.Modelo), agoraMs()) // desempata a UltimaSessao
	return err
}

// FecharSessao não muda sessão já fechada (o SessionEnd e o fim do processo correm juntos).
func (r *Registro) FecharSessao(agenteID int64, sessionID, motivo string) error {
	return regMudou(r.db.Exec("UPDATE sessao SET motivo_fim = CASE WHEN fechada_em IS NULL THEN ? ELSE motivo_fim END, fechada_em = COALESCE(fechada_em, ?) WHERE agente_id = ? AND session_id = ?",
		motivo, agoraMs(), agenteID, sessionID))
}

func (r *Registro) SessaoCopiada(agenteID int64, sessionID, copia string, bytes int64) error {
	return regMudou(r.db.Exec("UPDATE sessao SET copia = ?, bytes = ?, copiada_em = ? WHERE agente_id = ? AND session_id = ?",
		copia, bytes, agoraMs(), agenteID, sessionID))
}

func (r *Registro) Sessoes(agenteID int64) ([]RegSessao, error) {
	return regLinhas(r.db, regCamposSessao, regColSessao+"WHERE agente_id = ? ORDER BY id", agenteID)
}

// UltimaSessao é a que o agente abriu por último e que de fato começou (com transcrição), para o --resume;
// sql.ErrNoRows se nenhuma começou.
func (r *Registro) UltimaSessao(agenteID int64) (RegSessao, error) {
	return regUma(r.db, regCamposSessao, regColSessao+"WHERE agente_id = ? AND transcricao <> '' ORDER BY julianday(aberta_em) DESC, id DESC LIMIT 1", agenteID)
}

// ContaDaConversa: a conta do agente que abriu esta conversa por último; sql.ErrNoRows se ninguém abriu.
func (r *Registro) ContaDaConversa(sessionID string) (string, error) {
	return regUma(r.db, func(c *string) []any { return []any{c} },
		"SELECT a.conta FROM sessao s JOIN agente a ON a.id = s.agente_id WHERE s.session_id = ? ORDER BY s.id DESC LIMIT 1", sessionID)
}

// SessoesSemCopia são as que a reconciliação precisa copiar: sem cópia, ou com uma de antes do fim (a da entrega), que o servidor
// não chegou a refazer.
func (r *Registro) SessoesSemCopia() ([]RegSessao, error) {
	return regLinhas(r.db, regCamposSessao, regColSessao+"WHERE copiada_em IS NULL OR julianday(copiada_em) < julianday(fechada_em) ORDER BY id")
}
