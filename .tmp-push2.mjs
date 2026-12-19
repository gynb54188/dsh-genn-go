import https from 'node:https'
import { execFileSync } from 'node:child_process'

const TOKEN = process.env.GH_TOKEN
const OWNER = 'gynb54188'
const REPO = 'dsh-genn-go'
const LOCAL = 'E:/工作区/dsh-genn-go'

function api(method, path, body) {
  return new Promise((resolve) => {
    const data = body ? Buffer.from(JSON.stringify(body), 'utf8') : null
    const headers = {
      'User-Agent': 'dsh-genn-go-push',
      Accept: 'application/vnd.github+json',
      Authorization: 'Bearer ' + TOKEN,
    }
    if (data) {
      headers['Content-Type'] = 'application/json'
      headers['Content-Length'] = data.length
    }
    const req = https.request({ host: 'api.github.com', path, method, headers, timeout: 30000 }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let json = null
        try { json = JSON.parse(text) } catch { /* 非 JSON */ }
        resolve({ status: res.statusCode, json, text })
      })
    })
    req.on('timeout', () => req.destroy(new Error('timeout')))
    req.on('error', (e) => resolve({ status: 0, json: null, text: String(e.message) }))
    if (data) req.write(data)
    req.end()
  })
}

const git = (args) => execFileSync('git', args, { cwd: LOCAL, encoding: 'utf8' })

const main = async () => {
  const sha = git(['rev-parse', 'HEAD']).trim()
  const msg = git(['log', '-1', '--pretty=%B']).trim()
  console.log('本地 HEAD:', sha.slice(0, 10))

  const baseRef = await api('GET', `/repos/${OWNER}/${REPO}/git/ref/heads/main`)
  if (baseRef.status !== 200) { console.log('取远端 main 失败:', baseRef.status); return }
  const remoteSha = baseRef.json.object.sha
  const remoteCommit = await api('GET', `/repos/${OWNER}/${REPO}/git/commits/${remoteSha}`)
  if (remoteCommit.status !== 200) { console.log('取远端 commit 失败:', remoteCommit.status); return }
  console.log('远端 main:', remoteSha.slice(0, 10))

  // 本地与远端逐文件对比，只上传变了的
  const remoteTree = await api('GET', `/repos/${OWNER}/${REPO}/git/trees/${remoteCommit.json.tree.sha}?recursive=1`)
  const remoteBlobs = new Map()
  for (const x of (remoteTree.json.tree || [])) if (x.type === 'blob') remoteBlobs.set(x.path, x.sha)

  const { createHash } = await import('node:crypto')
  const fs = await import('node:fs')
  const path = await import('node:path')
  const blobSha = (buf) => {
    const h = createHash('sha1')
    h.update('blob ' + buf.length + '\0')
    h.update(buf)
    return h.digest('hex')
  }
  const walk = (dir, base = '') => {
    const out = []
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (['.git', 'node_modules', '.sync'].includes(e.name)) continue
      const rel = base ? base + '/' + e.name : e.name
      if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), rel))
      else out.push(rel)
    }
    return out
  }

  const changed = []
  for (const rel of walk(LOCAL)) {
    const buf = fs.readFileSync(path.join(LOCAL, rel))
    if (remoteBlobs.get(rel) !== blobSha(buf)) changed.push(rel)
  }
  console.log('变更文件:', changed.length, changed.join(', '))
  if (!changed.length) { console.log('没有变更，跳过'); return }

  const entries = []
  for (const rel of changed) {
    const content = fs.readFileSync(path.join(LOCAL, rel), 'utf8')
    const blob = await api('POST', `/repos/${OWNER}/${REPO}/git/blobs`, { content, encoding: 'utf8' })
    if (blob.status !== 201) { console.log('上传失败', rel, blob.status); return }
    entries.push({ path: rel, mode: '100644', type: 'blob', sha: blob.json.sha })
  }

  const tree = await api('POST', `/repos/${OWNER}/${REPO}/git/trees`, { base_tree: remoteCommit.json.tree.sha, tree: entries })
  if (tree.status !== 201) { console.log('建 tree 失败:', tree.status, tree.text.slice(0, 200)); return }

  const commit = await api('POST', `/repos/${OWNER}/${REPO}/git/commits`, { message: msg, tree: tree.json.sha, parents: [remoteSha] })
  if (commit.status !== 201) { console.log('建 commit 失败:', commit.status, commit.text.slice(0, 200)); return }
  console.log('新 commit:', commit.json.sha.slice(0, 10))

  const upd = await api('PATCH', `/repos/${OWNER}/${REPO}/git/refs/heads/main`, { sha: commit.json.sha, force: false })
  if (upd.status === 200) console.log('✓ main 已更新 →', upd.json.object.sha.slice(0, 10))
  else console.log('更新 ref 失败:', upd.status, upd.text.slice(0, 200))
}

main()
