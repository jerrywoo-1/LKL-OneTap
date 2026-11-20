/**
 * 表格画像 → 一段确定性的分析总结。
 * 只使用画像里已有的数字，不调用模型，避免编造。
 */

function pick(text: string, re: RegExp): string {
  const m = text.match(re);
  return m?.[1]?.trim() || '';
}

function topTypes(text: string): Array<{ name: string; count: string; amount: string }> {
  const block = text.match(
    /类型\s*Top[：:][ \t]*\n([\s\S]*?)(?:\n\s*-\s*样例行|\n#|$)/
  );
  if (!block) return [];
  const out: Array<{ name: string; count: string; amount: string }> = [];
  const re = /^\s*-\s*(.+?)：\s*(\d+)\s*笔，金额\s*([\d,.]+)/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(block[1])) && out.length < 5) {
    out.push({ name: m[1].trim(), count: m[2], amount: m[3] });
  }
  return out;
}

export function buildSheetAnalysisSummary(markdown: string): string | null {
  const text = String(markdown || '');
  if (!text.trim()) return null;

  const rows = pick(text, /有效行数[：:]\s*(\d+)/);
  const range = pick(text, /日期范围（识别）[：:]\s*([^\n]+)/);
  const amount = pick(text, /金额合计[^：:\n]*[：:]\s*([\d,]+(?:\.\d+)?)/);
  const fee = pick(text, /手续费合计[^：:\n]*[：:]\s*([\d,]+(?:\.\d+)?)/);
  const types = topTypes(text);

  if (!rows && !amount) return null;

  const lines: string[] = ['## 分析总结', ''];
  const head: string[] = [];
  if (range) head.push(`账期 **${range}**`);
  if (rows) head.push(`共 **${rows}** 笔`);
  if (amount) head.push(`交易金额 **${amount} 元**`);
  if (fee) head.push(`手续费 **${fee} 元**`);
  if (head.length) lines.push(`- ${head.join('，')}。`);

  if (types.length) {
    lines.push(
      `- 交易类型：${types
        .map((t) => `**${t.name}** ${t.count} 笔（${t.amount} 元）`)
        .join('，')}。`
    );
  }

  if (!amount && !types.length && !rows) return null;
  lines.push('- 以上为文件内金额字段的汇总；退款、结算、到账口径请以对应字段为准。');
  return lines.join('\n');
}
