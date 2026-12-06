# QA-320 live helper: read the "ignore CTRL+C" attribute (ConsoleFlags bit 0 of the process parameters) of other processes.
#   powershell -NoProfile -ExecutionPolicy Bypass -File QA-320-live-flags.ps1 -Pids 123,self -Out result.txt
# Read-only (OpenProcess QUERY_LIMITED + VM_READ). `self` = this PowerShell.
param([string[]]$Pids, [string]$Out)
$Pids = @($Pids | ForEach-Object { $_ -split ',' })
Add-Type -TypeDefinition @'
using System; using System.Runtime.InteropServices;
public static class CF {
  [DllImport("ntdll.dll")] static extern int NtQueryInformationProcess(IntPtr h, int c, ref PBI i, int l, out int r);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint a, bool i, int pid);
  [DllImport("kernel32.dll")] static extern bool ReadProcessMemory(IntPtr h, IntPtr a, byte[] b, int n, out IntPtr r);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] struct PBI { public IntPtr R1, Peb, R2a, R2b, Pid, R3; }
  public static long Flags(int pid) {
    IntPtr h = OpenProcess(0x1010, false, pid); if (h == IntPtr.Zero) return -1;
    try {
      PBI p = new PBI(); int r;
      if (NtQueryInformationProcess(h, 0, ref p, Marshal.SizeOf(typeof(PBI)), out r) != 0) return -2;
      byte[] b = new byte[8]; IntPtr n;
      if (!ReadProcessMemory(h, IntPtr.Add(p.Peb, 0x20), b, 8, out n)) return -3;
      IntPtr pp = (IntPtr)BitConverter.ToInt64(b, 0);
      byte[] f = new byte[4];
      if (!ReadProcessMemory(h, IntPtr.Add(pp, 0x18), f, 4, out n)) return -4;
      return BitConverter.ToUInt32(f, 0);
    } finally { CloseHandle(h); }
  }
}
'@
$lines = foreach ($x in $Pids) {
  $id = if ($x -eq 'self') { $PID } else { [int]$x }
  $name = (Get-Process -Id $id -ErrorAction SilentlyContinue).ProcessName
  $f = [CF]::Flags($id)
  "pid $id $name ConsoleFlags=$f ignoreCtrlC=$(if ($f -ge 0) { [bool]($f -band 1) } else { 'n/a' })"
}
if ($Out) { $lines | Set-Content -Path $Out } else { $lines }
