import fs from 'fs';
import path from 'path';

/**
 * 签名脚本使用的 Python：SIGN_PYTHON_BIN > 项目 .venv > 系统 python3。
 * 生产须用 SIGN_PYTHON_BIN 指向项目目录外的虚拟环境：项目根目录下的 .venv
 * 含指向目录外的符号链接，会导致 next build（Turbopack）失败。
 */
export function resolveSignScriptPython(): string {
  const fromEnv = process.env.SIGN_PYTHON_BIN?.trim();
  if (fromEnv) {
    return fromEnv;
  }
  const venvPython = path.join(process.cwd(), '.venv', 'bin', 'python3');
  if (fs.existsSync(venvPython)) {
    return venvPython;
  }
  return 'python3';
}
