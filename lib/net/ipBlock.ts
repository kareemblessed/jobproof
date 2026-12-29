// Decides whether an IP address is one the server may connect to. Only public unicast addresses pass: loopback,
// private ranges, link local (cloud metadata lives at 169.254.169.254), carrier grade NAT, multicast, reserved and
// documentation ranges are refused, for IPv4, IPv6 and IPv4 written inside IPv6. No framework code, so plain Node
// tests load it.

import { isIP } from 'node:net';

// [first address, prefix length] of every IPv4 range the server must never reach.
const BLOCKED_V4: Array<[string, number]> = [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8], // private
  ['100.64.0.0', 10], // carrier grade NAT
  ['127.0.0.0', 8], // loopback
  ['169.254.0.0', 16], // link local, cloud metadata
  ['172.16.0.0', 12], // private
  ['192.0.0.0', 24], // IETF protocol assignments
  ['192.0.2.0', 24], // documentation
  ['192.88.99.0', 24], // 6to4 relay
  ['192.168.0.0', 16], // private
  ['198.18.0.0', 15], // benchmarking
  ['198.51.100.0', 24], // documentation
  ['203.0.113.0', 24], // documentation
  ['224.0.0.0', 4], // multicast
  ['240.0.0.0', 4], // reserved, broadcast
];

function v4ToInt(address: string): number {
  return address.split('.').reduce((total, part) => (total * 256) + Number(part), 0);
}

function inV4Range(address: string, [base, bits]: [string, number]): boolean {
  const size = 2 ** (32 - bits);
  const start = v4ToInt(base);
  const value = v4ToInt(address);
  return value >= start && value < start + size;
}

// Expands an IPv6 address to its eight 16 bit groups, with an IPv4 tail turned into two groups.
export function expandV6(address: string): number[] | null {
  let text = address.toLowerCase();
  const zone = text.indexOf('%');
  if (zone !== -1) {
    text = text.slice(0, zone);
  }
  const v4Tail = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (v4Tail) {
    if (isIP(v4Tail[1]) !== 4) {
      return null;
    }
    const value = v4ToInt(v4Tail[1]);
    text = `${text.slice(0, -v4Tail[1].length)}${(value >>> 16).toString(16)}:${(value & 0xffff).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) {
    return null;
  }
  const head = halves[0] ? halves[0].split(':') : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) {
    return null;
  }
  const groups = [...head, ...new Array(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  const numbers = groups.map((group) => (/^[0-9a-f]{1,4}$/.test(group) ? Number.parseInt(group, 16) : Number.NaN));
  return numbers.some(Number.isNaN) ? null : numbers;
}

function isBlockedV6(address: string): boolean {
  const groups = expandV6(address);
  if (!groups) {
    return true;
  }
  const [first] = groups;
  const allZeroBefore = (count: number) => groups.slice(0, count).every((group) => group === 0);
  // ::ffff:a.b.c.d (mapped), ::a.b.c.d (compatible) and 64:ff9b::a.b.c.d (NAT64) carry an IPv4 address: judge it.
  const embedded = `${groups[6] >>> 8}.${groups[6] & 0xff}.${groups[7] >>> 8}.${groups[7] & 0xff}`;
  if ((allZeroBefore(5) && groups[5] === 0xffff) || (allZeroBefore(6) && (groups[6] !== 0 || groups[7] > 1))) {
    return isBlockedIp(embedded);
  }
  if (first === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0)) {
    return isBlockedIp(embedded);
  }
  if (allZeroBefore(7) && (groups[7] === 0 || groups[7] === 1)) {
    return true; // unspecified and loopback
  }
  if (first === 0x2002) {
    // 6to4 carries an IPv4 address in its second and third groups.
    return isBlockedIp(`${groups[1] >>> 8}.${groups[1] & 0xff}.${groups[2] >>> 8}.${groups[2] & 0xff}`);
  }
  return (first & 0xfe00) === 0xfc00 // unique local fc00::/7
    || (first & 0xffc0) === 0xfe80 // link local fe80::/10
    || (first & 0xffc0) === 0xfec0 // site local, deprecated
    || (first & 0xff00) === 0xff00 // multicast
    || (first === 0x2001 && groups[1] === 0x0db8) // documentation
    || (first === 0x2001 && groups[1] < 0x0200) // IETF special purpose, Teredo, ORCHID
    || (first & 0xe000) !== 0x2000; // outside global unicast 2000::/3
}

// True when the server must not connect to this address. Anything that is not a valid IP counts as blocked.
export function isBlockedIp(address: string): boolean {
  const kind = isIP(address);
  if (kind === 4) {
    return BLOCKED_V4.some((range) => inV4Range(address, range));
  }
  if (kind === 6) {
    return isBlockedV6(address);
  }
  return true;
}
