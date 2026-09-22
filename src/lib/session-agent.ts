/** 新对话 Agent 下拉是否可切换（仅由当前角色可用 Agent 数量决定，UI 本身对所有用户可见） */
export function canSwitchAmongAgents(availableAgentCount: number): boolean {
  return availableAgentCount > 1;
}
