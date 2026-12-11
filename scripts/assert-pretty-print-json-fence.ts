/**
 * 轻量断言：压缩 JSON 围栏 → 2 空格缩进换行。
 * 运行：pnpm exec tsx scripts/assert-pretty-print-json-fence.ts
 */
import {
  isCompactJsonBody,
  isJsonFenceLanguage,
  prettyPrintJsonFenceBody,
} from '../src/lib/pretty-print-json-fence';

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(msg);
}

const compact =
  '{"merchant_no":"82216105950000A","term_no":"A1141170","location_info":{"request_ip":"36.45.36.95"}}';

assert(isJsonFenceLanguage('JSON'), 'JSON lang');
assert(isJsonFenceLanguage('json'), 'json lang');
assert(!isJsonFenceLanguage('http'), 'non-json lang');
assert(isCompactJsonBody(compact), 'compact body');

const pretty = prettyPrintJsonFenceBody(compact, 'JSON');
assert(pretty.includes('\n'), 'pretty has newlines');
assert(pretty.includes('  "merchant_no"'), 'pretty has 2-space indent');
assert(
  pretty === JSON.stringify(JSON.parse(compact), null, 2),
  'pretty matches JSON.stringify'
);

const already = `{\n  "a": 1\n}`;
assert(
  prettyPrintJsonFenceBody(already, 'json') === already,
  'already pretty unchanged'
);

assert(
  prettyPrintJsonFenceBody(compact, 'http') === compact,
  'non-json lang unchanged'
);

assert(
  prettyPrintJsonFenceBody('{not json', 'json') === '{not json',
  'invalid json unchanged'
);

console.log('assert-pretty-print-json-fence: ok');
