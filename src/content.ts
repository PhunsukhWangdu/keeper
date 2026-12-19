export function excluded(path: string) {
  return /(^|\/)(node_modules|dist|build|vendor|\.venv|__pycache__|coverage)(\/|$)/i.test(path)
    || /(^|\/)(\.env(\..*)?|id_(rsa|ed25519)|credentials(\..*)?|.*\.(pem|key|p12|pfx|min\.js|map))$/i.test(path)
}

export function readable(path: string, data: { text?: string; skip?: string }) {
  if (excluded(path)) return { skip: 'excluded by path' }
  if (data.text !== undefined && /-----BEGIN [\w ]*PRIVATE KEY-----/.test(data.text)) return { skip: 'private key' }
  return data
}
