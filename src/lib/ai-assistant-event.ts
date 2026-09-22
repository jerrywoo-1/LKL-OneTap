/**
 * AI 助手事件系统
 * 用于从其他组件触发 AI 助手对话
 */

// 事件名称
export const AI_ASSISTANT_EVENT = 'ai-assistant-request';

// 事件数据类型
export interface AiAssistantEventData {
  /** open：仅打开会话历史；analyze：带入调试上下文并自动发起分析（默认） */
  mode?: 'open' | 'analyze';
  // 上下文信息，会自动组装成提示词
  context: {
    apiId?: string;          // API 唯一标识（用于会话复用）
    apiName: string;         // API 名称
    apiDescription?: string; // API 描述
    method?: string;         // HTTP 方法
    path?: string;           // 接口路径
    requestParams?: object;  // 请求参数
    responseData?: object;   // 响应数据
    errorMessage?: string;   // 错误信息
    httpStatus?: number;     // HTTP 状态码
    duration?: number;       // 请求耗时
  };
  // 可选：自定义提示词前缀
  customPrompt?: string;
}

/**
 * 触发 AI 助手
 * 发送事件，让 AI 助手面板接收并处理
 */
export function triggerAiAssistant(data: AiAssistantEventData) {
  const event = new CustomEvent(AI_ASSISTANT_EVENT, { 
    detail: data 
  });
  window.dispatchEvent(event);
}

/** 打开当前 API 的 AI 会话（不自动发送消息，可查看历史并继续提问） */
export function openApiAiAssistant(params: {
  apiId: string;
  apiName: string;
  apiDescription?: string;
  method?: string;
  path?: string;
}) {
  triggerAiAssistant({
    mode: 'open',
    context: {
      apiId: params.apiId,
      apiName: params.apiName,
      apiDescription: params.apiDescription,
      method: params.method,
      path: params.path,
    },
  });
}

/**
 * 调试结果页：带入请求/响应上下文并自动分析
 */
export function analyzeDebugWithAiAssistant(
  data: Omit<AiAssistantEventData, 'mode'>
) {
  triggerAiAssistant({ ...data, mode: 'analyze' });
}

/**
 * 构建发送给 AI 的完整提示词
 */
export function buildAiPrompt(data: AiAssistantEventData): string {
  const { context, customPrompt } = data;
  
  let prompt = customPrompt || '请帮我分析以下拉卡拉支付 API 调用问题：\n\n';
  
  prompt += `**API**: ${context.apiName}\n`;
  
  if (context.apiDescription) {
    prompt += `**描述**: ${context.apiDescription}\n`;
  }
  
  if (context.httpStatus) {
    prompt += `**HTTP 状态码**: ${context.httpStatus}\n`;
  }
  
  if (context.duration) {
    prompt += `**请求耗时**: ${context.duration}ms\n`;
  }
  
  if (context.requestParams && Object.keys(context.requestParams).length > 0) {
    prompt += `\n**请求参数**:\n\`\`\`json\n${JSON.stringify(context.requestParams, null, 2)}\n\`\`\`\n`;
  }
  
  if (context.responseData) {
    prompt += `\n**响应结果**:\n\`\`\`json\n${JSON.stringify(context.responseData, null, 2)}\n\`\`\`\n`;
  }
  
  if (context.errorMessage) {
    prompt += `\n**错误信息**: ${context.errorMessage}\n`;
  }
  
  prompt += '\n请分析原因并给出解决方案。';
  
  return prompt;
}
