/**
 * Free TCP ports before starting dev servers.
 * Usage:
 *   node scripts/free-ports.js              → frees all app ports
 *   node scripts/free-ports.js 3001 5173    → frees specific ports
 */
const { execSync } = require('child_process');

const ALL_PORTS = [3001, 3002, 5173, 5174, 5175];
const cliPorts = process.argv.slice(2).map(Number).filter((p) => p > 0);
const ports = cliPorts.length ? cliPorts : ALL_PORTS;

function sleep(ms) {
  if (process.platform === 'win32') {
    execSync(`ping -n ${Math.ceil(ms / 500) + 1} 127.0.0.1 > nul`, { stdio: 'ignore' });
  } else {
    execSync(`sleep ${(ms / 1000).toFixed(2)}`, { stdio: 'ignore' });
  }
}

function pidsOnPortWindows(port) {
  const pids = new Set();

  // Primary: PowerShell (handles IPv4 + IPv6 reliably)
  try {
    const ps = [
      'Get-NetTCPConnection',
      `-LocalPort ${port}`,
      '-State Listen',
      '-ErrorAction SilentlyContinue',
      '| Select-Object -ExpandProperty OwningProcess -Unique',
    ].join(' ');
    const out = execSync(`powershell -NoProfile -Command "${ps}"`, {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
    }).trim();
    for (const pid of out.split(/\s+/)) {
      if (pid && pid !== '0') pids.add(pid);
    }
    if (pids.size) return pids;
  } catch {
    /* fall through to netstat */
  }

  // Fallback: parse LOCAL address column only (not remote :0)
  try {
    const out = execSync('netstat -ano -p tcp', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
    for (const line of out.split(/\r?\n/)) {
      if (!line.includes('LISTENING')) continue;
      const parts = line.trim().split(/\s+/);
      if (parts.length < 5 || parts[0] !== 'TCP') continue;
      const local = parts[1];
      const localPort = local.includes(':') ? local.slice(local.lastIndexOf(':') + 1) : '';
      if (Number(localPort) !== port) continue;
      const pid = parts[parts.length - 1];
      if (pid && pid !== '0') pids.add(pid);
    }
  } catch {
    /* nothing listening */
  }

  return pids;
}

function pidsOnPortUnix(port) {
  const pids = new Set();
  try {
    const out = execSync(`lsof -nP -iTCP:${port} -sTCP:LISTEN -t`, {
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    for (const pid of out.split('\n')) {
      if (pid.trim()) pids.add(pid.trim());
    }
  } catch {
    /* port not in use */
  }
  return pids;
}

function pidsOnPort(port) {
  return process.platform === 'win32' ? pidsOnPortWindows(port) : pidsOnPortUnix(port);
}

function killPid(pid) {
  if (process.platform === 'win32') {
    execSync(`taskkill /PID ${pid} /F /T`, { stdio: 'ignore' });
  } else {
    execSync(`kill -9 ${pid}`, { stdio: 'ignore' });
  }
}

let freed = 0;
for (const port of ports) {
  for (const pid of pidsOnPort(port)) {
    if (String(pid) === String(process.pid)) continue;
    try {
      killPid(pid);
      console.log(`Freed port ${port} (PID ${pid})`);
      freed++;
    } catch {
      /* process may have already exited */
    }
  }
}

if (freed > 0 && process.platform === 'win32') {
  sleep(800);
}

if (freed === 0) {
  console.log(`Ports ready: ${ports.join(', ')}`);
} else {
  console.log(`Done — freed ${freed} process(es) on port(s) ${ports.join(', ')}`);
}
