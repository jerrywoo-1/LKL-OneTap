/** Skill 多轮确认：用户回复意图识别 */

export function isSkillConfirm(message: string): boolean {
  return /^(确认|确定|好的|可以|是的|执行|同意|ok|OK|yes)[!！。.\s]*$/i.test(
    message.trim()
  );
}

export function isSkillCancel(message: string): boolean {
  return /^(取消|不要了|算了|否|不执行|放弃|no|No|NO)[!！。.\s]*$/i.test(
    message.trim()
  );
}

/** 前端在账单轮询未完成时静默续跑；不重置查询时长 */
export function isSkillAutoContinue(message: string): boolean {
  return /^自动继续[!！。.\s]*$/.test(message.trim());
}

/** 续跑长任务（失败重试 / 同轮未跑完） */
export function isSkillContinue(message: string): boolean {
  return (
    isSkillAutoContinue(message) ||
    /^(继续|接着|往下|下一步|重试|再试一次)[!！。.\s]*$/i.test(message.trim())
  );
}

/** 丢弃失败任务、按原目标重开 */
export function isSkillRestart(message: string): boolean {
  return /^(重新开始|重开|从头开始|再来一次)[!！。.\s]*$/i.test(
    message.trim()
  );
}
