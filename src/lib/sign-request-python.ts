import fs from 'fs';
import path from 'path';

/** 优先使用项目 .venv，避免依赖本机全局 Python 包 */
export function resolveSignScriptPython(): string {
  const venvPython = path.join(process.cwd(), '.venv', 'bin', 'python3');
  if (fs.existsSync(venvPython)) {
    return venvPython;
  }
  return 'python3';
}
