#!/usr/bin/env python3
"""拉卡拉开放平台 SM4 全报文加密（SM4/ECB/PKCS7，密钥 Base64 解码）"""

import base64


def sm4_encrypt_body(plain_body_string: str, sm4_key_b64: str) -> str:
    """
    将明文 JSON 字符串加密为 Base64 密文（与拉卡拉 PHP SDK LakalaSM4 一致）

    Args:
        plain_body_string: 紧凑 JSON 请求体字符串
        sm4_key_b64: Base64 编码的 16 字节 SM4 密钥

    Returns:
        Base64 编码的密文字符串，作为 HTTP 请求体与签名 body_string
    """
    try:
        from gmssl.sm4 import CryptSM4, SM4_ENCRYPT
    except ImportError as e:
        raise ImportError(
            '缺少 gmssl 依赖，请在项目目录执行: pip install -r scripts/requirements.txt'
        ) from e

    key = base64.b64decode(sm4_key_b64.strip())
    if len(key) != 16:
        raise ValueError('SM4 密钥解码后必须为 16 字节')

    crypt = CryptSM4()
    crypt.set_key(key, SM4_ENCRYPT)
    ciphertext = crypt.crypt_ecb(plain_body_string.encode('utf-8'))
    return base64.b64encode(ciphertext).decode('utf-8')
