/** Room-key derivation (room id + password → scrypt slow KDF) and AES-256-GCM sealing for the relay. @module */

import nodeCrypto from 'node:crypto'

/** 32-byte room key: scrypt (N=2^14) over password, salted by room id. Slow by design against guessing. */
export function deriveRoomKey(roomId, password = '') {
  const salt = nodeCrypto.createHash('sha256').update(`ai-room-v3-salt:${roomId}`, 'utf8').digest()
  const secret = Buffer.from(`ai-room-v3:${String(password ?? '')}`, 'utf8')
  return nodeCrypto.scryptSync(secret, salt, 32, { N: 16384, r: 8, p: 1 })
}

/** 密码强度校验：空串允许（无密码房）；非空要求 ≥8 位且同时含字母与数字，并拒绝常见弱口令。 */
export function passwordStrengthError(password) {
  const pw = String(password ?? '')
  if (pw === '') return null
  if (pw.length < 8) return '密码强度不足：至少 8 位，且需同时包含字母和数字'
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return '密码强度不足：需同时包含字母和数字（建议再加符号）'
  if (/^(.)\1+$/.test(pw)) return '密码强度不足：不能是重复字符'
  const lower = pw.toLowerCase()
  if (['12345678', 'password', 'password1', '123456789', 'qwerty123', 'abc12345', 'a1a1a1a1'].includes(lower)) return '密码强度不足：这是常见弱口令'
  const digits = pw.replace(/[^0-9]/g, '')
  if (digits.length >= 6) {
    let run = 1
    for (let i = 1; i < digits.length; i += 1) {
      const d = Number(digits[i]) - Number(digits[i - 1])
      run = (d === 1 || d === -1) ? run + 1 : 1
      if (run >= 6) return '密码强度不足：数字不能是连续序列'
    }
  }
  return null
}

/** 生成一个强密码（字母+数字+符号，14 位），用于面板「生成强密码」。 */
export function generateStrongPassword(length = 14) {
  const lower = 'abcdefghijkmnpqrstuvwxyz'
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
  const digits = '23456789'
  const symbols = '!@#$%^&*-_=+'
  const all = lower + upper + digits + symbols
  const pick = set => set[nodeCrypto.randomInt(set.length)]
  const chars = [pick(lower), pick(upper), pick(digits), pick(symbols)]
  for (let i = chars.length; i < length; i += 1) chars.push(pick(all))
  // Fisher–Yates 洗牌
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = nodeCrypto.randomInt(i + 1)
    const t = chars[i]; chars[i] = chars[j]; chars[j] = t
  }
  return chars.join('')
}

/** Short relay topic id for a room: first 16 hex of SHA-256(roomId). */
export function relayTopic(roomId) {
  return 'airoom/' + nodeCrypto.createHash('sha256').update(String(roomId), 'utf8').digest('hex').slice(0, 16)
}

/** Seal one JSON value for the relay; returns {iv, data} with base64 fields (AES-256-GCM, tag appended). */
export function seal(keyBytes, value) {
  const iv = nodeCrypto.randomBytes(12)
  const cipher = nodeCrypto.createCipheriv('aes-256-gcm', Buffer.from(keyBytes), iv)
  const plain = Buffer.from(JSON.stringify(value), 'utf8')
  const enc = Buffer.concat([cipher.update(plain), cipher.final()])
  return { iv: iv.toString('base64'), data: Buffer.concat([enc, cipher.getAuthTag()]).toString('base64') }
}

/** Open one relay envelope; null when the key is wrong or the payload is damaged. */
export function open(keyBytes, envelope) {
  try {
    const iv = Buffer.from(envelope.iv, 'base64')
    const body = Buffer.from(envelope.data, 'base64')
    const tag = body.subarray(body.length - 16)
    const enc = body.subarray(0, body.length - 16)
    const decipher = nodeCrypto.createDecipheriv('aes-256-gcm', Buffer.from(keyBytes), iv)
    decipher.setAuthTag(tag)
    const plain = Buffer.concat([decipher.update(enc), decipher.final()])
    return JSON.parse(plain.toString('utf8'))
  } catch {
    return null
  }
}

/** Constant-time string compare for join passwords. */
export function safeEqual(a, b) {
  const ba = Buffer.from(String(a ?? ''), 'utf8')
  const bb = Buffer.from(String(b ?? ''), 'utf8')
  if (ba.length !== bb.length) return false
  return nodeCrypto.timingSafeEqual(ba, bb)
}
