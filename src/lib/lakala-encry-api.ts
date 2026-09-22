/** 是否对请求体做 SM4 全报文加密：仅认基础档案字段 sm4Encrypt */
export function isSm4EncryptedApi(input: { sm4Encrypt?: boolean | null }): boolean {
  return input.sm4Encrypt === true;
}
