function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.').map((part) => Number(part))
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null
  }
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0
}

function inCidr(ipInt: number, base: string, bits: number): boolean {
  const baseInt = ipv4ToInt(base)
  if (baseInt === null) return false
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0
  return (ipInt & mask) === (baseInt & mask)
}

/** True for loopback, private, link-local, and similar addresses. */
export function isBlockedIp(ip: string): boolean {
  const value = ip.toLowerCase().replace(/^\[|\]$/g, '')

  if (value === '::1' || value === '0:0:0:0:0:0:0:1') return true
  if (value.startsWith('fe80:') || value.startsWith('fc') || value.startsWith('fd')) {
    return true
  }

  const mapped = value.startsWith('::ffff:') ? value.slice(7) : value
  const ipInt = ipv4ToInt(mapped)
  if (ipInt === null) return false

  return (
    inCidr(ipInt, '0.0.0.0', 8) ||
    inCidr(ipInt, '10.0.0.0', 8) ||
    inCidr(ipInt, '127.0.0.0', 8) ||
    inCidr(ipInt, '169.254.0.0', 16) ||
    inCidr(ipInt, '172.16.0.0', 12) ||
    inCidr(ipInt, '192.168.0.0', 16)
  )
}
