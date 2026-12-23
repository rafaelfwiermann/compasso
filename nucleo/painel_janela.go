package main

// A janela do Windows Terminal pelo Win32: medir os painéis, saber quem está na frente, focar e teclar o ajuste.

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var (
	kernel32       = syscall.NewLazyDLL("kernel32.dll")
	pFreeConsole   = kernel32.NewProc("FreeConsole")
	pAttachConsole = kernel32.NewProc("AttachConsole")
	pCSBI          = kernel32.NewProc("GetConsoleScreenBufferInfo")
	user32         = syscall.NewLazyDLL("user32.dll")
	pFrente        = user32.NewProc("GetForegroundWindow")
	pPorNaFrente   = user32.NewProc("SetForegroundWindow")
	pClasse        = user32.NewProc("GetClassNameW")
	pAchar         = user32.NewProc("FindWindowExW")
	pDonoThread    = user32.NewProc("GetWindowThreadProcessId")
	pJanelaDe      = user32.NewProc("GetWindow")
	pTexto         = user32.NewProc("GetWindowTextW")
	pEntrada       = user32.NewProc("SendInput")
	pUltimaEntrada = user32.NewProc("GetLastInputInfo")
	pTick          = kernel32.NewProc("GetTickCount")
)

// medirConsole: linhas e colunas visíveis do console do pid (no wt, o tamanho do painel). Troca o console deste
// processo: só roda no "nucleo medir", um processo à parte.
func medirConsole(pid int) Tam {
	pFreeConsole.Call()
	if r, _, _ := pAttachConsole.Call(uintptr(pid)); r == 0 {
		return Tam{}
	}
	defer pFreeConsole.Call()
	nome, _ := syscall.UTF16PtrFromString("CONOUT$")
	h, err := syscall.CreateFile(nome, syscall.GENERIC_READ|syscall.GENERIC_WRITE, syscall.FILE_SHARE_READ|syscall.FILE_SHARE_WRITE, nil, syscall.OPEN_EXISTING, 0, 0)
	if err != nil {
		return Tam{}
	}
	defer syscall.CloseHandle(h)
	var i struct{ sx, sy, cx, cy, attr, l, t, r, b, mx, my int16 }
	if r, _, _ := pCSBI.Call(uintptr(h), uintptr(unsafe.Pointer(&i))); r == 0 {
		return Tam{}
	}
	return Tam{L: int(i.b-i.t) + 1, C: int(i.r-i.l) + 1}
}

// medirPaineis roda "nucleo medir <pid>..." (o console do servidor não muda).
func medirPaineis(pids []int) ([]Tam, error) {
	exe, err := os.Executable()
	if err != nil {
		return nil, err
	}
	args := []string{"medir"}
	for _, p := range pids {
		args = append(args, strconv.Itoa(p))
	}
	out, err := exec.Command(exe, args...).Output()
	if err != nil {
		return nil, err
	}
	var ts []Tam
	for _, l := range strings.Split(strings.TrimSpace(string(out)), "\n") {
		var t Tam
		if _, err := fmt.Sscan(l, &t.L, &t.C); err != nil {
			return nil, fmt.Errorf("medir: %q", l)
		}
		ts = append(ts, t)
	}
	return ts, nil
}

func frente() uintptr { h, _, _ := pFrente.Call(); return h }

func ehWT(h uintptr) bool {
	b := make([]uint16, 64)
	n, _, _ := pClasse.Call(h, uintptr(unsafe.Pointer(&b[0])), 64)
	return h != 0 && syscall.UTF16ToString(b[:n]) == "CASCADIA_HOSTING_WINDOW_CLASS"
}

// ---- foco: o núcleo nunca tira o dono de onde ele está ----
// Medido no wt 1.25: todo "wt -w <janela que existe> ..." (move-focus, split-pane) traz a janela para a frente, e as
// teclas Alt+Shift+seta só valem com ela na frente. Por isso o reajuste só tecla quando o dono já está na janela do
// núcleo e parado (senão fica pendente e o arrumador o faz quando ele chegar), o split devolve a janela de antes no
// instante em que o wt a toma, e o painel ativo volta a ser o de antes (o título da janela do wt é o do painel ativo).

var errPendente = errors.New("pendente: o dono não está na janela do núcleo")

var (
	pGanchoEvento = user32.NewProc("SetWinEventHook")
	pMensagem     = user32.NewProc("GetMessageW")
)

// aoMudarFrente avisa em sinal a cada troca da janela da frente (evento do Windows). O gancho vive até o processo sair;
// o Windows entrega o aviso à thread que o pôs, por isso ela fica presa no GetMessage.
func aoMudarFrente(sinal chan<- struct{}) {
	go func() {
		runtime.LockOSThread()
		cb := syscall.NewCallback(func(_, _, _, _, _, _, _ uintptr) uintptr {
			select {
			case sinal <- struct{}{}:
			default:
			}
			return 0
		})
		if h, _, _ := pGanchoEvento.Call(3, 3, 0, cb, 0, 0, 0); h == 0 { // EVENT_SYSTEM_FOREGROUND, fora do processo alvo
			return
		}
		var msg [64]byte // MSG
		for {
			if r, _, _ := pMensagem.Call(uintptr(unsafe.Pointer(&msg[0])), 0, 0, 0); int32(r) <= 0 {
				return
			}
		}
	}()
}

// pronto: a janela do núcleo na frente (posta lá pelo dono) e 1 s sem tecla nem mouse, para não misturar com o que ele digita.
func pronto(h uintptr) bool { return h != 0 && frente() == h && ocioso() >= time.Second }

// janelaDe: cada painel do wt tem uma PseudoConsoleWindow do pid do shell, cujo dono é a janela do wt (medido no 1.25).
func janelaDe(pids map[uint32]bool) uintptr {
	if len(pids) == 0 {
		return 0
	}
	classe, _ := syscall.UTF16PtrFromString("PseudoConsoleWindow")
	for w := uintptr(0); ; {
		w, _, _ = pAchar.Call(0, w, uintptr(unsafe.Pointer(classe)), 0)
		if w == 0 {
			return 0
		}
		var pid uint32
		pDonoThread.Call(w, uintptr(unsafe.Pointer(&pid)))
		if pids[pid] {
			if dono, _, _ := pJanelaDe.Call(w, 4); ehWT(dono) { // GW_OWNER
				return dono
			}
		}
	}
}

func titulo(h uintptr) string {
	if h == 0 {
		return ""
	}
	b := make([]uint16, 256)
	n, _, _ := pTexto.Call(h, uintptr(unsafe.Pointer(&b[0])), 256)
	return syscall.UTF16ToString(b[:n])
}

// painelPorTitulo: o painel ativo pelo título da janela: o worker de mesmo id (1..n) ou o orquestrador (0).
func painelPorTitulo(t string, ids []string) int {
	return slices.Index(ids, t) + 1
}

// focoDepois: onde fica o painel p depois que o worker novo entra logo após o painel k.
func focoDepois(p, k int) int {
	if p > k {
		return p + 1
	}
	return p
}

// devolverQuandoTomar: o wt toma a frente no summon e de novo a cada painel que foca (medido). Devolve a janela de
// antes a cada tomada, no mesmo instante (evento, não espera fixa), até o commandline acabar: o painel novo (título id)
// ganhou o foco e o perdeu para o painel de volta. limite é a rede para um wt que não mostre o título.
// Se o dono trocou de programa por conta própria nesse meio-tempo, não mexe mais.
func devolverQuandoTomar(antes, nosso uintptr, id string, limite time.Duration) {
	viuNovo := false
	for fim := time.Now().Add(limite); time.Now().Before(fim); time.Sleep(time.Millisecond) {
		if h := frente(); h != antes && h != 0 {
			if nosso == 0 && ehWT(h) {
				nosso = h
			}
			if h != nosso {
				return
			}
			porNaFrente(antes)
			for t := time.Now(); frente() == nosso && time.Since(t) < 100*time.Millisecond; { // a troca é assíncrona: um Alt por tomada
				time.Sleep(time.Millisecond)
			}
		}
		if t := titulo(nosso); t == id {
			viuNovo = true
		} else if viuNovo && t != "" {
			return
		}
	}

}

// porNaFrente: põe h na frente. O Windows só libera o SetForegroundWindow de quem não está na frente depois de um Alt
// (AttachThreadInput não basta no Windows 11, medido). O Alt sintético entra antes da troca, então vai para o wt
// (a frente naquele instante), que não faz nada com um Alt sozinho, e não para o programa do dono.
func porNaFrente(h uintptr) {
	if r, _, _ := pPorNaFrente.Call(h); r == 0 || frente() != h {
		enviar([]entrada{{tipo: 1, vk: 0x12}, {tipo: 1, vk: 0x12, flags: 2}})
		pPorNaFrente.Call(h)
	}
}

func ultimaEntrada() uint32 {
	i := struct{ tam, hora uint32 }{tam: 8}
	pUltimaEntrada.Call(uintptr(unsafe.Pointer(&i)))
	return i.hora
}

func ocioso() time.Duration {
	t, _, _ := pTick.Call()
	return time.Duration(uint32(t)-ultimaEntrada()) * time.Millisecond
}

// entrada: o INPUT do SendInput para teclado (40 bytes em 64 bits: o MOUSEINPUT da union é o maior).
type entrada struct {
	tipo  uint32
	_     uint32
	vk    uint16
	scan  uint16
	flags uint32
	hora  uint32
	_     uint32
	extra uintptr
	_     [8]byte
}

// toques: Alt+Shift+<seta> n vezes (as setas são teclas estendidas: flag 1; soltar: flag 2).
func toques(vk uint16, n int) []entrada {
	var es []entrada
	k := func(v uint16, f uint32) { es = append(es, entrada{tipo: 1, vk: v, flags: f}) }
	for range n {
		k(0x12, 0)
		k(0x10, 0)
		k(vk, 1)
		k(vk, 3)
		k(0x10, 2)
		k(0x12, 2)
	}
	return es
}

// enviar: um SendInput só; o Windows não intercala com teclas do dono no meio da sequência.
func enviar(es []entrada) {
	if len(es) > 0 {
		pEntrada.Call(uintptr(len(es)), uintptr(unsafe.Pointer(&es[0])), unsafe.Sizeof(es[0]))
	}
}

// focar: leva o foco ao painel k e espera o título da janela mostrar que ele é o ativo (evento, não tempo fixo).
func focar(jan string, h uintptr, ids []string, agora *int, k int) error {
	if *agora == k {
		return nil
	}
	if err := exec.Command("wt.exe", focoArgs(jan, k)...).Run(); err != nil {
		return fmt.Errorf("wt: %w", err)
	}
	for fim := time.Now().Add(2 * time.Second); time.Now().Before(fim); time.Sleep(10 * time.Millisecond) {
		if painelPorTitulo(titulo(h), ids) == k {
			*agora = k
			return nil
		}
	}
	return errors.New("o wt não mostrou o painel focado no título da janela; painéis não ajustados")
}

// ajustarWT: só com a janela do núcleo já na frente e o dono parado (senão errPendente: o arrumador refaz quando ele
// chegar). Foca cada painel, tecla, e devolve o foco ao painel em que o dono estava. Se ele mexer no meio, para.
func ajustarWT(jan string, h uintptr, ids []string, ps []passo) error {
	if h == 0 {
		return errors.New("não achei a janela do núcleo no Windows Terminal; painéis não ajustados")
	}
	if !pronto(h) {
		return errPendente
	}
	vk := map[string]uint16{"left": 0x25, "up": 0x26, "right": 0x27, "down": 0x28}
	volta := painelPorTitulo(titulo(h), ids)
	agora := volta
	defer func() { _ = focar(jan, h, ids, &agora, volta) }()
	marca := ultimaEntrada()
	for _, p := range ps {
		if err := focar(jan, h, ids, &agora, p.K); err != nil {
			return err
		}
		if frente() != h || ultimaEntrada() != marca {
			return errPendente // o dono voltou a mexer: paro, devolvo o painel e termino quando ele parar
		}
		enviar(toques(vk[p.Seta], p.Vezes))
		marca = ultimaEntrada()
	}
	return nil
}
