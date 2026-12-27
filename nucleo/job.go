package main

import (
	"fmt"
	"os"
	"syscall"
	"time"
	"unsafe"
)

// Job: job object do Windows com KILL_ON_JOB_CLOSE. Quando o último handle fecha (Fechar, ou o dono do job morre),
// o Windows mata todos os processos dele e os que eles abriram. Sem BREAKAWAY_OK: ninguém sai do job.
type Job struct{ h syscall.Handle }

var (
	pCriarJob   = kernel32.NewProc("CreateJobObjectW")
	pLimitarJob = kernel32.NewProc("SetInformationJobObject")
	pPorNoJob   = kernel32.NewProc("AssignProcessToJobObject")
)

// limitesJob: JOBOBJECT_EXTENDED_LIMIT_INFORMATION (layout de 64 bits; o build é só amd64).
type limitesJob struct {
	TempoProcesso, TempoJob int64
	Flags                   uint32
	MinWS, MaxWS            uintptr
	Ativos                  uint32
	Afinidade               uintptr
	Prioridade, Classe      uint32
	IO                      [6]uint64
	Memoria                 [4]uintptr
}

func NovoJob() (*Job, error) {
	h, _, err := pCriarJob.Call(0, 0) // sem nome, handle não herdável: só este processo segura o job
	if h == 0 {
		return nil, fmt.Errorf("CreateJobObject: %w", err)
	}
	j := &Job{syscall.Handle(h)}
	if err := j.limitar(matarAoFechar); err != nil {
		_ = syscall.CloseHandle(j.h)
		return nil, err
	}
	return j, nil
}

const matarAoFechar = 0x2000 // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE

func (j *Job) limitar(flags uint32) error {
	info := limitesJob{Flags: flags}
	const classe = 9 // JobObjectExtendedLimitInformation
	if ok, _, err := pLimitarJob.Call(uintptr(j.h), classe, uintptr(unsafe.Pointer(&info)), unsafe.Sizeof(info)); ok == 0 {
		return fmt.Errorf("SetInformationJobObject: %w", err)
	}
	return nil
}

// Por: põe o processo no job (pode ser o próprio, os.Getpid()); o que ele abrir depois já nasce dentro, o que já
// tinha aberto fica fora. Processo que já está em outro job (o do Windows Terminal) é aninhado (Windows 8+): valem os
// dois, então morre quando este ou o de fora fechar. Se o Windows recusar o aninhamento, o erro volta daqui.
func (j *Job) Por(pid int) error {
	h, err := syscall.OpenProcess(0x0101, false, uint32(pid)) // PROCESS_SET_QUOTA | PROCESS_TERMINATE
	if err != nil {
		return fmt.Errorf("abrir o processo %d: %w", pid, err)
	}
	defer syscall.CloseHandle(h)
	if ok, _, err := pPorNoJob.Call(uintptr(j.h), uintptr(h)); ok == 0 {
		return fmt.Errorf("AssignProcessToJobObject no processo %d: %w", pid, err)
	}
	return nil
}

var (
	pConsultarJob = kernel32.NewProc("QueryInformationJobObject")
	pEstaNoJob    = kernel32.NewProc("IsProcessInJob")
)

// idsDoJob: os pids do que está no job. shortcut: até 1024; crescer a lista se algum job passar disso.
func idsDoJob(h syscall.Handle) []uintptr {
	var lista struct { // JOBOBJECT_BASIC_PROCESS_ID_LIST
		Total, N uint32
		IDs      [1024]uintptr
	}
	const classe = 3 // JobObjectBasicProcessIdList
	pConsultarJob.Call(uintptr(h), classe, uintptr(unsafe.Pointer(&lista)), unsafe.Sizeof(lista), 0)
	return lista.IDs[:lista.N]
}

// MatarOutros mata o que está no job, menos este processo, até não sobrar ninguém que dê para matar.
func (j *Job) MatarOutros() {
	for fim := time.Now().Add(5 * time.Second); time.Now().Before(fim); time.Sleep(50 * time.Millisecond) {
		mortos := 0
		for _, id := range idsDoJob(j.h) { // passando do máximo, o resto sai na volta seguinte
			if int(id) == os.Getpid() {
				continue
			}
			h, err := syscall.OpenProcess(0x1001, false, uint32(id)) // PROCESS_TERMINATE | PROCESS_QUERY_LIMITED_INFORMATION
			if err != nil {
				continue
			}
			var dentro int32 // o pid pode ter sido reusado por um processo de fora
			pEstaNoJob.Call(uintptr(h), uintptr(j.h), uintptr(unsafe.Pointer(&dentro)))
			if dentro != 0 && syscall.TerminateProcess(h, 1) == nil {
				mortos++
			}
			syscall.CloseHandle(h)
		}
		if mortos == 0 {
			return
		}
	}
}

// Fechar: mata tudo o que está no job. Se o próprio processo está nele, não volta.
func (j *Job) Fechar() error {
	if j.h == 0 {
		return nil
	}
	h := j.h
	j.h = 0
	return syscall.CloseHandle(h)
}
