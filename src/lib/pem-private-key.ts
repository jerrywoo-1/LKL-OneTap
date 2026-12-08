/**
 * OpenSSL 只接受带头、正文、结尾各自换行的 PEM。
 * 单行输入框会把换行吃掉，库存里常见一整行的私钥。
 */
export function normalizePemPrivateKey(raw: string): string {
  let text = String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .trim();
  if (text.includes('\\n')) {
    text = text.replace(/\\n/g, '\n').trim();
  }
  if (!text.includes('-----BEGIN ') || !text.includes('-----END ')) {
    return text;
  }
  if (text.includes('\n')) {
    return text.endsWith('\n') ? text : `${text}\n`;
  }
  const match = text.match(
    /^-----BEGIN ([A-Z0-9 ]+)-----(.+?)-----END \1-----$/
  );
  if (!match) return text;
  const label = match[1];
  const body = match[2].replace(/\s+/g, '');
  if (!body) return text;
  const lines: string[] = [];
  for (let i = 0; i < body.length; i += 64) {
    lines.push(body.slice(i, i + 64));
  }
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}
