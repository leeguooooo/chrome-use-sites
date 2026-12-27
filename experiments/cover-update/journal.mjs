// Keep the directory on a private local POSIX filesystem shared by all workers.
// A failed/partial write leaves its exclusive file in place. Never auto-unlock.
import { createHash } from 'node:crypto'
import { open, readFile, lstat } from 'node:fs/promises'
import { resolve, join } from 'node:path'

const fingerprint = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)
function workKey({platform, id}) {
  if (!['wechat-channels', 'douyin-creator', 'bilibili-creator'].includes(platform)
      || typeof id !== 'string' || !id.trim()) throw Error('Invalid work')
  return createHash('sha256').update(JSON.stringify([platform, id])).digest('hex')
}

export async function openJournal(directory) {
  const root = resolve(directory)
  const stat = await lstat(root)
  if (!stat.isDirectory() || stat.mode & 0o077 || stat.uid !== process.getuid?.())
    throw Error('Provide a private, user-owned local journal directory')
  const owned = new Map()
  async function writeOnce(name, value) {
    const file = await open(join(root, name), 'wx', 0o600)
    try {
      await file.writeFile(JSON.stringify(value) + '\n')
      await file.sync()
    } finally { await file.close() }
    const dir = await open(root, 'r')
    try { await dir.sync() } finally { await dir.close() }
  }
  return {
    async claim({platform, id, planId}) {
      const key = workKey({platform, id})
      if (!fingerprint(planId)) throw Error('Invalid plan')
      try {
        await writeOnce(key + '.claim', {platform, id, planId})
      } catch (error) {
        if (error.code === 'EEXIST') return false
        throw error
      }
      owned.set(key, planId)
      return true
    },
    async record({platform, id, planId, expectedCoverFingerprint}) {
      const key = workKey({platform, id})
      if (!fingerprint(planId) || owned.get(key) !== planId || !fingerprint(expectedCoverFingerprint))
        throw Error('Expected an owned claim and a valid cover fingerprint')
      await writeOnce(key + '.receipt', {platform, id, planId, expectedCoverFingerprint})
    },
    async read(work) {
      const key = workKey(work)
      async function load(suffix) {
        const value = JSON.parse(await readFile(join(root, key + suffix), 'utf8'))
        if (workKey(value) !== key || !fingerprint(value.planId)) throw Error('Invalid journal entry')
        return value
      }
      const claim = await load('.claim')
      const receipt = await load('.receipt')
      if (claim.planId !== receipt.planId || !fingerprint(receipt.expectedCoverFingerprint))
        throw Error('Inconsistent transaction receipt')
      return receipt
    }
  }
}
