# Roda a linha de PROVA_LINHA numa area de trabalho propria do Windows: as janelas do teste nao aparecem na tela nem
# pegam o foco. Os processos que ela abrir herdam a area. Devolve o codigo de saida dela. Usado pelo prova.mjs.
# Sem acentos de proposito: o PowerShell 5 le arquivo sem BOM como ANSI.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class Mesa {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct STARTUPINFO {
        public int cb; public string reserved, desktop, title;
        public int x, y, largura, altura, colunas, linhas, preenchimento, flags;
        public short mostrar, reservado2; public IntPtr reservado3, entrada, saida, erro;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct PROCESS_INFORMATION { public IntPtr processo, thread; public int pid, tid; }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateDesktopW(string nome, IntPtr dispositivo, IntPtr modo, int flags, uint acesso, IntPtr seguranca);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcessW(string app, StringBuilder linha, IntPtr p, IntPtr t, bool herdar, int flags,
        IntPtr ambiente, string pasta, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
    [DllImport("kernel32.dll")] static extern IntPtr GetStdHandle(int qual);
    [DllImport("kernel32.dll")] static extern int WaitForSingleObject(IntPtr h, int ms);
    [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out int codigo);

    public static int Rodar(string nome, string linha) {
        if (CreateDesktopW(nome, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero) == IntPtr.Zero)
            throw new System.ComponentModel.Win32Exception();
        var si = new STARTUPINFO();
        si.cb = Marshal.SizeOf(typeof(STARTUPINFO));
        si.desktop = "winsta0\\" + nome;
        si.flags = 0x100; // STARTF_USESTDHANDLES: a saida continua indo para quem chamou
        si.entrada = GetStdHandle(-10); si.saida = GetStdHandle(-11); si.erro = GetStdHandle(-12);
        PROCESS_INFORMATION pi;
        if (!CreateProcessW(null, new StringBuilder(linha), IntPtr.Zero, IntPtr.Zero, true, 0, IntPtr.Zero, null, ref si, out pi))
            throw new System.ComponentModel.Win32Exception();
        WaitForSingleObject(pi.processo, -1);
        int codigo;
        GetExitCodeProcess(pi.processo, out codigo);
        return codigo;
    }
}
'@
exit [Mesa]::Rodar("prova-compasso-$PID", $env:PROVA_LINHA)
