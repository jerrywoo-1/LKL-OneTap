#!/usr/bin/env python3
"""
拉卡拉开放平台API签名生成器

功能：
1. 生成SHA256withRSA签名字符串
2. 构建Authorization头部
3. 格式化V3版本请求参数

使用方式：
    python3 sign_request.py --params '<json>'
    或
    python3 sign_request.py --credentials '<json>' --params '<json>'
"""

import argparse
import json
import base64
import os
import secrets
from datetime import datetime
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding
from cryptography.hazmat.primitives.serialization import load_pem_private_key


# 公开沙箱标识；私钥/SM4 仅从环境变量读取，禁止硬编码进仓库
DEFAULT_PUBLIC = {
    "appid": "OP00000003",
    "serial_no": "00dfba8194c41b84cf",
    "merchant_no": "822290059430F1Y",
    "term_no": "A9378700",
}


def load_default_credentials():
    """从 LKL_SIGN_LAB_PRIVATE_KEY / LKL_PRIVATE_KEY 与可选 SM4 组装默认凭证。"""
    private_key = (os.environ.get('LKL_SIGN_LAB_PRIVATE_KEY') or os.environ.get('LKL_PRIVATE_KEY') or '').replace('\\n', '\n').strip()
    sm4_key = (os.environ.get('LKL_SIGN_LAB_SM4_KEY') or '').strip()
    if not private_key or 'PRIVATE KEY' not in private_key:
        raise ValueError(
            '未配置签名私钥：请设置环境变量 LKL_SIGN_LAB_PRIVATE_KEY 或 LKL_PRIVATE_KEY，'
            '或通过 --credentials 传入完整凭证'
        )
    creds = dict(DEFAULT_PUBLIC)
    creds['private_key'] = private_key
    if sm4_key:
        creds['sm4_key'] = sm4_key
    return creds


def generate_timestamp():
    """生成时间戳，格式：yyyyMMddHHmmss"""
    return datetime.now().strftime("%Y%m%d%H%M%S")


def generate_nonce_str(length=32):
    """生成随机字符串"""
    return secrets.token_hex(length // 2)


def convert_to_snake_case(params):
    """将驼峰命名转换为下划线命名"""
    def camel_to_snake(name):
        result = []
        for i, c in enumerate(name):
            if c.isupper() and i > 0:
                result.append('_')
            result.append(c.lower())
        return ''.join(result)

    snake_params = {}
    for key, value in params.items():
        snake_key = camel_to_snake(key)
        snake_params[snake_key] = value
    return snake_params


def build_v3_request(params, credentials):
    """
    构建开放平台 V3 请求报文（version / req_time / req_data）。
    业务字段名与调用方传入、档案 request_params.name 保持一致。
    """
    req_time = params.get('req_time') or params.get('reqTime') or generate_timestamp()

    business = {
        k: v
        for k, v in params.items()
        if k
        not in (
            'req_time',
            'reqTime',
            'version',
            'nonce_str',
            'nonceStr',
            'reqId',
            'req_id',
        )
    }

    req_data = dict(business)
    looks_like_counter = any(
        k in req_data
        for k in (
            'merchant_no',
            'out_order_no',
            'out_trade_no',
            'pay_order_no',
            'out_refund_no',
            'refund_amount',
            'total_amount',
        )
    )
    if looks_like_counter or not req_data:
        if not any(k in req_data for k in ('merchant_no', 'merchantNo', 'merIds', 'mer_ids')):
            if credentials.get('merchant_no'):
                req_data['merchant_no'] = credentials['merchant_no']
        if not any(k in req_data for k in ('term_no', 'termNo', 'vpos_id')):
            if credentials.get('term_no'):
                req_data['term_no'] = credentials['term_no']

    return {
        "version": "3.0",
        "req_time": req_time,
        "req_data": req_data,
    }


def build_v2_camel_request(params, credentials, api_path=''):
    """
    构建开放平台 V2 驼峰报文（reqTime / version / reqId / reqData）。
    外壳 version 固定 1.0。调用方放进 params 的 version 是业务字段，留在 reqData。
    下载中心不传 version，业务体里就不会有；进件类档案要求 version 时由组参写入。
    """
    _ = api_path
    req_time = params.get('reqTime') or params.get('req_time') or generate_timestamp()
    req_id = (
        params.get('reqId')
        or params.get('req_id')
        or f"{req_time}{secrets.token_hex(4)}"
    )

    business = {
        k: v
        for k, v in params.items()
        if k
        not in (
            'reqTime',
            'req_time',
            'reqId',
            'req_id',
            'nonce_str',
            'nonceStr',
            'rnd',
            'timestamp',
            'ver',
            'termExtInfo',
        )
    }

    # V2 下载中心等不自动塞 merchant_no/term_no；业务字段以档案为准
    _ = credentials  # 签名仍用凭证，外壳不强制注入

    return {
        "reqTime": req_time,
        "version": "1.0",
        "reqId": req_id,
        "reqData": business,
    }


def infer_envelope_from_path(api_path: str) -> str:
    """根据接口 path 推断报文外壳：/api/v2/ → v2_camel，其余默认 v3。"""
    p = (api_path or '').lower()
    if '/api/v2/' in p:
        return 'v2_camel'
    return 'v3'


def build_signature_string(appid, serial_no, timestamp, nonce_str, body_string):
    """
    构建签名字符串

    格式：appid\nserial_no\ntimestamp\nnonce_str\nbody_string\n
    注意：必须使用 \n 换行符连接，不能用逗号或其他分隔符
    """
    return f"{appid}\n{serial_no}\n{timestamp}\n{nonce_str}\n{body_string}\n"


def normalize_pem_private_key(raw):
    """单行 PEM（输入框吃掉换行）还原成 OpenSSL 能解析的多行格式。"""
    text = (raw or '').replace('\r\n', '\n').replace('\r', '\n').strip()
    if '\\n' in text:
        text = text.replace('\\n', '\n').strip()
    if '-----BEGIN ' not in text or '-----END ' not in text:
        return text
    if '\n' in text:
        return text if text.endswith('\n') else text + '\n'
    import re
    match = re.match(
        r'^-----BEGIN ([A-Z0-9 ]+)-----(.+?)-----END \1-----$',
        text,
    )
    if not match:
        return text
    label, body = match.group(1), re.sub(r'\s+', '', match.group(2))
    if not body:
        return text
    lines = [body[i:i + 64] for i in range(0, len(body), 64)]
    return '-----BEGIN %s-----\n%s\n-----END %s-----\n' % (
        label,
        '\n'.join(lines),
        label,
    )


def generate_signature(signature_string, private_key_pem):
    """
    使用SHA256withRSA算法生成签名

    Args:
        signature_string: 待签名字符串
        private_key_pem: PEM格式的私钥

    Returns:
        Base64编码的签名字符串
    """
    # 加载私钥
    private_key = load_pem_private_key(
        normalize_pem_private_key(private_key_pem).encode('utf-8'),
        password=None
    )

    # 创建SHA256摘要
    message = signature_string.encode('utf-8')

    # 使用私钥签名
    signature = private_key.sign(
        message,
        padding.PKCS1v15(),
        hashes.SHA256()
    )

    # 返回Base64编码的签名
    return base64.b64encode(signature).decode('utf-8')


def build_authorization(appid, serial_no, timestamp, nonce_str, signature):
    """
    构建Authorization头部

    格式：LKLAPI-SHA256withRSA appid="xxx",serial_no="xxx",timestamp="xxx",nonce_str="xxx",signature="xxx"
    """
    return f'LKLAPI-SHA256withRSA appid="{appid}",serial_no="{serial_no}",timestamp="{timestamp}",nonce_str="{nonce_str}",signature="{signature}"'


def main():
    parser = argparse.ArgumentParser(description='拉卡拉开放平台API签名生成器')
    parser.add_argument('--credentials', help='凭证信息（JSON格式），不指定则使用默认测试环境配置')
    parser.add_argument('--params', required=True, help='请求参数（JSON格式）')
    parser.add_argument(
        '--envelope',
        default='v3',
        choices=['v3', 'v2_camel'],
        help='请求体外壳：v3=req_time/req_data；v2_camel=reqTime/reqData（如下载中心）',
    )
    parser.add_argument('--api-path', default='', help='接口 path，用于在未显式传 envelope 时推断')
    parser.add_argument('--encrypt-body', action='store_true', help='对请求体进行 SM4 全报文加密（签名基于密文）')
    parser.add_argument('--output-format', default='json', choices=['json', 'text'], help='输出格式')

    args = parser.parse_args()

    try:
        # 使用默认凭证或用户指定的凭证
        if args.credentials:
            credentials = json.loads(args.credentials)
            required_creds = ['appid', 'serial_no', 'merchant_no', 'term_no', 'private_key']
            for cred in required_creds:
                if cred not in credentials:
                    raise ValueError(f"缺少必需的凭证参数: {cred}")
        else:
            credentials = load_default_credentials()
            print(f"[INFO] 使用默认测试环境配置（appid: {credentials['appid']}）", file=__import__('sys').stderr)

        # 解析请求参数
        params = json.loads(args.params)

        # 生成时间戳和随机字符串
        timestamp = generate_timestamp()
        nonce_str = generate_nonce_str()

        envelope = (
            infer_envelope_from_path(args.api_path)
            if (args.api_path or '').strip()
            else args.envelope
        )

        if envelope == 'v2_camel':
            request_body = build_v2_camel_request(params, credentials, args.api_path or '')
        else:
            request_body = build_v3_request(params, credentials)

        # 转换为JSON字符串（不含空格）
        body_string = json.dumps(request_body, ensure_ascii=False, separators=(',', ':'))

        # 全报文加密：签名与 HTTP 请求体均使用 Base64 密文
        body_string_for_transit = body_string
        body_encrypted = False
        if args.encrypt_body:
            from sm4_util import sm4_encrypt_body

            sm4_key = (credentials.get('sm4_key') or '').strip()
            if not sm4_key:
                raise ValueError('全报文加密接口需要配置 SM4 密钥（调试参数 sm4_key）')
            body_string_for_transit = sm4_encrypt_body(body_string, sm4_key)
            body_encrypted = True

        # 构建签名字符串
        signature_string = build_signature_string(
            credentials['appid'],
            credentials['serial_no'],
            timestamp,
            nonce_str,
            body_string_for_transit
        )

        # 生成签名
        signature = generate_signature(signature_string, credentials['private_key'])

        # 构建Authorization头部
        authorization = build_authorization(
            credentials['appid'],
            credentials['serial_no'],
            timestamp,
            nonce_str,
            signature
        )

        # 输出结果
        result = {
            "success": True,
            "data": {
                "timestamp": timestamp,
                "nonce_str": nonce_str,
                "signature": signature,
                "authorization": authorization,
                "request_body": request_body,
                "body_string": body_string,
                "body_encrypted": body_encrypted,
                "body_string_for_transit": body_string_for_transit,
                "signature_string": signature_string
            }
        }

        if args.output_format == 'json':
            print(json.dumps(result, ensure_ascii=False, indent=2))
        else:
            print(f"时间戳: {timestamp}")
            print(f"随机字符串: {nonce_str}")
            print(f"签名: {signature}")
            print(f"\nAuthorization:\n{authorization}")
            print(f"\n请求体:\n{json.dumps(request_body, ensure_ascii=False, indent=2)}")
            print(f"\n签名字符串（调试用）:\n{signature_string}")

    except json.JSONDecodeError as e:
        print(json.dumps({
            "success": False,
            "error": f"JSON解析失败: {str(e)}"
        }, ensure_ascii=False), file=__import__('sys').stderr)
        __import__('sys').exit(1)
    except ValueError as e:
        print(json.dumps({
            "success": False,
            "error": str(e)
        }, ensure_ascii=False), file=__import__('sys').stderr)
        __import__('sys').exit(1)
    except Exception as e:
        print(json.dumps({
            "success": False,
            "error": f"签名生成失败: {str(e)}"
        }, ensure_ascii=False), file=__import__('sys').stderr)
        __import__('sys').exit(1)


if __name__ == '__main__':
    main()
