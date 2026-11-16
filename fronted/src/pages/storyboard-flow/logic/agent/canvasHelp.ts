import type { AgentCall } from '../../../../api/agent'

export async function executeCanvasHelp(call: AgentCall): Promise<Record<string, unknown>> {
  if (call.name !== 'docs.search' || typeof call.arguments.query !== 'string' || call.arguments.query.length > 500) throw new Error('工具参数不合法')
  const { searchDocs } = await import('../../../docs/logic/docsSearch')
  return { sections: searchDocs(call.arguments.query) }
}
