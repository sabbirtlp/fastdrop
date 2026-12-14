import os from 'node:os';

export interface LanAddress {
  name: string;
  address: string;
}

const VIRTUAL_ADAPTER_PATTERN =
  /vethernet|vmware|virtualbox|vbox|hyper-v|docker|wsl|tailscale|wireguard|zerotier|loopback|teredo|isatap|hamachi|npcap|\btun\b|\btap\b/i;

function isPrivateLanIp(ip: string): boolean {
  if (ip.startsWith('192.168.') || ip.startsWith('10.')) {
    return true;
  }
  const parts = ip.split('.').map(Number);
  return parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31;
}

/**
 * Returns active non-loopback, non-virtual IPv4 LAN addresses,
 * ordered with standard private LAN ranges first.
 */
export function getLanAddresses(): LanAddress[] {
  const interfaces = os.networkInterfaces();
  const results: LanAddress[] = [];

  for (const [name, entries] of Object.entries(interfaces)) {
    if (!entries || VIRTUAL_ADAPTER_PATTERN.test(name)) {
      continue;
    }

    for (const entry of entries) {
      if (entry.family !== 'IPv4' || entry.internal) {
        continue;
      }
      if (entry.address.startsWith('127.') || entry.address.startsWith('169.254.')) {
        continue;
      }
      results.push({ name, address: entry.address });
    }
  }

  return results.sort((a, b) => Number(isPrivateLanIp(b.address)) - Number(isPrivateLanIp(a.address)));
}

