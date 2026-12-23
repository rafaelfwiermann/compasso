package main

// O job de cada agente: tudo o que ele abre nasce dentro, e fechar o agente encerra o job. Quem precisa sobreviver a ele (o
// servidor que o "nucleo subir" abre) nasce fora, pendurado em quem abriu o agente.

import (
	"errors"
	"fmt"
	"syscall"
	"unsafe"
)

var (
	pTerminarJob = kernel32.NewProc("TerminateJobObject")
	pAbrirJob    = kernel32.NewProc("OpenJobObjectW")
)

// nomeJob: pelo pid e pela hora de criação da âncora, que o registro guarda, o servidor seguinte acha o mesmo job.
func nomeJob(pid uint32, inicio uint64) *uint16 {
	nome, _ := syscall.UTF16PtrFromString(fmt.Sprintf(`Local\compasso-agente-%d-%x`, pid, inicio))
	return nome
}

// jobAgente põe a âncora num job próprio, ou reabre o que o servidor anterior criou. O Matar não basta: anda pelo pid do
// pai, e não acha o neto cujo pai já saiu.
//   - Sem BREAKAWAY_OK: o Git Bash, quando o job deixa, tira dele todo comando que roda.
//   - Com KILL_ON_JOB_CLOSE e um handle dentro da âncora: o servidor que cai ou recarrega não leva ninguém, porque a âncora
//     segura o job; e a âncora que morre sem servidor leva o que era dela.
//
// Com erro e job diferente de 0, o job vale, mas só enquanto este servidor viver.
func jobAgente(pid uint32, inicio uint64) (syscall.Handle, error) {
	// PROCESS_SET_QUOTA | PROCESS_TERMINATE | PROCESS_DUP_HANDLE | PROCESS_QUERY_LIMITED_INFORMATION
	ancora, err := syscall.OpenProcess(0x0100|0x0001|0x0040|0x1000, false, pid)
	if err != nil {
		return 0, fmt.Errorf("abrir o processo %d: %w", pid, err)
	}
	defer syscall.CloseHandle(ancora)
	if criado, err := procCriacao(ancora); err != nil || criado != inicio {
		return 0, fmt.Errorf("o pid %d já é de outro processo (%v)", pid, err)
	}
	r, _, err := pCriarJob.Call(0, uintptr(unsafe.Pointer(nomeJob(pid, inicio))))
	if r == 0 {
		return 0, fmt.Errorf("CreateJobObject: %w", err)
	}
	h := syscall.Handle(r)
	if errors.Is(err, syscall.ERROR_ALREADY_EXISTS) {
		return h, nil
	}
	if ok, _, err := pPorNoJob.Call(r, uintptr(ancora)); ok == 0 {
		syscall.CloseHandle(h)
		return 0, fmt.Errorf("AssignProcessToJobObject no processo %d: %w", pid, err)
	}
	eu, _ := syscall.GetCurrentProcess()
	var nela syscall.Handle
	if err := syscall.DuplicateHandle(eu, h, ancora, &nela, 0, false, syscall.DUPLICATE_SAME_ACCESS); err != nil {
		return h, fmt.Errorf("DuplicateHandle no processo %d: %w", pid, err)
	}
	return h, (&Job{h}).limitar(matarAoFechar) // só depois de a âncora segurar o job
}

// paiForaDoAgente: se este processo roda dentro de um agente, o processo que abriu a âncora dele (o app ou o Windows
// Terminal), que não é do agente. Quem nasce com ele de pai nasce fora do job. 0 = não roda em agente, ou não deu.
// Agente dentro de agente: vale o de fora, que é o mais antigo.
func paiForaDoAgente() (pai syscall.Handle) {
	snap, err := syscall.CreateToolhelp32Snapshot(syscall.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		return 0
	}
	defer syscall.CloseHandle(snap)
	eu, _ := syscall.GetCurrentProcess()
	antigo := ^uint64(0)
	var it syscall.ProcessEntry32
	it.Size = uint32(unsafe.Sizeof(it))
	for err = syscall.Process32First(snap, &it); err == nil; err = syscall.Process32Next(snap, &it) {
		inicio := inicioProc(int(it.ProcessID))
		if inicio == 0 || inicio >= antigo {
			continue
		}
		j, _, _ := pAbrirJob.Call(0x4, 0, uintptr(unsafe.Pointer(nomeJob(it.ProcessID, inicio)))) // JOB_OBJECT_QUERY
		if j == 0 {
			continue
		}
		var dentro int32
		pEstaNoJob.Call(uintptr(eu), j, uintptr(unsafe.Pointer(&dentro)))
		syscall.CloseHandle(syscall.Handle(j))
		if dentro == 0 {
			continue
		}
		// PROCESS_CREATE_PROCESS | PROCESS_DUP_HANDLE | PROCESS_QUERY_LIMITED_INFORMATION
		h, err := syscall.OpenProcess(0x0080|0x0040|0x1000, false, it.ParentProcessID)
		if err != nil {
			continue
		}
		if criado, err := procCriacao(h); err != nil || criado > inicio { // o pai saiu, e o pid dele já é de outro
			syscall.CloseHandle(h)
			continue
		}
		if pai != 0 {
			syscall.CloseHandle(pai)
		}
		pai, antigo = h, inicio
	}
	return pai
}
