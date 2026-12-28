// Encryption for private details (phones, addresses, health notes): AES-256-GCM
// with a key from the environment, never stored with the data. A stolen
// database or backup alone shows none of it.
// Layout: 1 byte version | 12 bytes IV | 16 bytes tag | ciphertext.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const VERSION = 1

export interface Sealer {
  seal(value: unknown): Buffer
  open<T>(sealed: Buffer): T
}

export function sealer(keyBase64: string): Sealer {
  const key = Buffer.from(keyBase64, 'base64')
  if (key.length !== 32) throw new Error('DATA_KEY must be 32 bytes, base64 (openssl rand -base64 32)')
  return {
    seal(value) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
      return Buffer.concat([Buffer.from([VERSION]), iv, cipher.getAuthTag(), body])
    },
    open<T>(sealed: Buffer): T {
      if (sealed[0] !== VERSION) throw new Error(`unknown sealed version ${sealed[0]}`)
      const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(1, 13))
      decipher.setAuthTag(sealed.subarray(13, 29))
      return JSON.parse(Buffer.concat([decipher.update(sealed.subarray(29)), decipher.final()]).toString('utf8')) as T
    },
  }
}
