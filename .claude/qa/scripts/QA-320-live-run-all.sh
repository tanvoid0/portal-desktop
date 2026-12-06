#!/bin/bash
# QA-320 live run, whole plan in one go (instance 2 only; vite from the worktree; teardown at the end or on any exit).
cd /d/projects/portal-desktop-qa-320 || exit 1
S=.claude/qa/scripts; export CDP_PORT=9223 QA_WV2='D:\build\qa320-wv2'
EXE=/d/build/cargo/portal-desktop/debug/portal_desktop.exe
teardown() {
  echo "=== TEARDOWN"; node $S/QA-321-live-stop-instance.mjs
  VPID=$(netstat -ano | grep -E ":1420 .*LISTEN" | awk '{print $5}' | head -1); [ -n "$VPID" ] && taskkill //PID $VPID //T //F | tail -1
  sleep 3
  rm -rf "/c/Users/tanvo/AppData/Roaming/com.tanvoid0.portal-desktop.dev.instance-2" "/c/Users/tanvo/AppData/Local/com.tanvoid0.portal-desktop.dev.instance-2" /d/build/qa320-wv2
  powershell -NoProfile -Command - <<'PS'
$t = @(cmdkey /list | Select-String 'Target:.*dev\.instance-2' | ForEach-Object { ($_ -replace '^\s*Target:\s*','').Trim() })
"credentials with dev.instance-2 before: $($t.Count)"; foreach ($x in $t) { cmdkey /delete:$x | Out-Null }
"after: $(@(cmdkey /list | Select-String 'Target:.*dev\.instance-2').Count)"
PS
  netstat -ano | grep -E ":(1420|9223|18422) .*LISTEN" || echo "ports 1420/9223/18422 free"
  echo "release pid 12572:"; tasklist //FI "PID eq 12572" | tail -1
  ls -d /c/Users/tanvo/AppData/*/com.tanvoid0.portal-desktop.dev.instance-2 2>&1 | head -2
}
trap teardown EXIT
until grep -q "^EXIT" /d/build/qa320-cargo-build.log; do sleep 10; done
tail -1 /d/build/qa320-cargo-build.log; ls -la --time-style=full-iso $EXE; date
grep -c "could not answer the startup cursor query" $EXE | head -1
grep -q "^EXIT 0" /d/build/qa320-cargo-build.log || { echo "BUILD FAILED"; exit 1; }
echo "=== vite (worktree)"; (pnpm exec vite dev > /d/build/qa320-vite.log 2>&1 &)
for i in $(seq 1 40); do curl -s -o /dev/null http://localhost:1420 && break; sleep 2; done; netstat -ano | grep -E ":1420 .*LISTEN" | head -1
echo "=== start instance 2 (QA-321-live-restart-instance.mjs: spawn(exe, [], {detached:true, stdio:'ignore'}) from node, PORTAL_INSTANCE=2 PORTAL_DAEMON_PORT=18422 CDP 9223)"
node $S/QA-321-live-restart-instance.mjs || exit 1
sleep 3; grep -h "Portal Desktop.*(dev, pid" "/c/Users/tanvo/AppData/Roaming/com.tanvoid0.portal-desktop.dev.instance-2/instance-2/logs/portal.jsonl" | tail -1 | cut -c1-300
grep -h "listening on" "/c/Users/tanvo/AppData/Roaming/com.tanvoid0.portal-desktop.dev.instance-2/instance-2/logs/portal.jsonl" | tail -1 | cut -c1-200
echo "=== D before any shell: flags of the instance exe"; node $S/QA-320-live-flags.mjs instance
echo "=== prep"; node $S/QA-320-live-prep.mjs D:/build/qa320-tabs.json
PS=$(node -p "require('D:/build/qa320-tabs.json').ps"); GB=$(node -p "require('D:/build/qa320-tabs.json').bash"); echo "PowerShell tab=$PS Git Bash tab=$GB"
echo "=== A: PowerShell ping x3 (shot on the first)"
for i in 1 2 3; do node $S/QA-320.mjs "$PS" "ping -n 30 127.0.0.1" $([ $i = 1 ] && echo QA-320-after-powershell-ping-interrupted) 2>&1 | cut -c1-260; done
echo "=== A: PowerShell Start-Sleep 20 x3"
for i in 1 2 3; do node $S/QA-320.mjs "$PS" "Start-Sleep 20" 2>&1 | cut -c1-260; done
echo "=== A, B, C: twice / empty prompt / History / hook regression"; node $S/QA-320-live-powershell.mjs "$PS" 2>&1 | cut -c1-1200
echo "=== D after: flags of the exe and the shells below it"; node $S/QA-320-live-flags.mjs instance
echo "=== A: Git Bash sleep 20 x2"
for i in 1 2; do node $S/QA-320.mjs "$GB" "sleep 20" 2>&1 | cut -c1-260; done
echo "=== C: restored PowerShell tab, 5 loads"; node $S/QA-309-live-restored-rate.mjs "$PS" 5 2>&1 | tail -12 | cut -c1-300
echo "=== C: New tab PowerShell, Windows PowerShell + Ctrl+C"; node $S/QA-320-live-newtab-ctrlc.mjs "PowerShell" "Windows PowerShell" 2>&1 | cut -c1-400
echo "=== F: pwsh tab, if the profile list offers one"; node $S/QA-320-live-newtab-ctrlc.mjs "PowerShell 7" 2>&1 | tail -3 | cut -c1-300
echo "=== E: typing, resize 1024x600 and back, History"; node $S/QA-320-live-terminal-regression.mjs "$PS" 2>&1 | cut -c1-400
echo "=== instance still alive after all Ctrl+C runs?"; node $S/QA-320-live-flags.mjs instance | head -1
LOG="/c/Users/tanvo/AppData/Roaming/com.tanvoid0.portal-desktop.dev.instance-2/instance-2/logs/portal.jsonl"
echo "=== instance log: lines total / panic / error-level"; wc -l < "$LOG"; grep -ci panic "$LOG"; grep -c '"level":"error"\|"level":"ERROR"' "$LOG"
