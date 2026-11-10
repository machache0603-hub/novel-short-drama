import type { CanvasBatchController } from '../logic/useCanvasBatch'
import { MAX_BATCH_TEXT } from '../logic/batchPromptRules'
import styles from '../styles/canvasBatch.module.css'

export default function BatchPromptImportFields({ ui }: { ui: CanvasBatchController }) {
  const rule = ui.importer
  return <>
    <div className={styles.modeTabs} role="group" aria-label="分段规则方式">
      <button type="button" aria-pressed={rule.mode === 'manual'} onClick={() => rule.setMode('manual')}>手写表达式</button>
      <button type="button" aria-pressed={rule.mode === 'infer'} onClick={() => rule.setMode('infer')}>样例推导</button>
    </div>
    {rule.mode === 'manual' ? <>
      <label>分段表达式<input className={styles.expression} aria-label="分段表达式" value={rule.expression} onChange={event => rule.setExpression(event.target.value)} maxLength={1000} spellCheck={false} autoComplete="off" /></label>
      <div className={styles.presets}><span>常用规则</span><button onClick={() => rule.preset('separator')}>固定分隔符</button><button onClick={() => rule.preset('heading')}>分镜 / 镜头标题</button><button onClick={() => rule.preset('bracket')}>括号标题</button></div>
      <details className={styles.ruleHelp}><summary>表达式怎么写？</summary><p>使用正则表达式，按整行匹配，忽略首尾空格，无需填写两侧 /。</p><ul><li><code>分镜[0-9]+</code>：数字编号</li><li><code>镜头[A-Z]+</code>：字母编号</li><li><code>{'【分镜：.+】'}</code>：任意标题文字</li><li><code>{'(?:分镜|镜头|场景)\\s*.+'}</code>：多种标题名称</li></ul><p><code>.+</code> 表示至少一个任意字符；<code>\s*</code> 表示可有空白。标题需独占一行，先核对预览再导入。</p></details>
    </> : <>
      <label>标题样例 · 每行一条<textarea aria-label="标题样例" rows={3} value={rule.samples} onChange={event => rule.setSamples(event.target.value)} maxLength={2200} placeholder={'【镜头 A｜森林相遇】\n【镜头 B｜营地争执】\n【镜头 C｜深夜离开】'} /></label>
      <p className={styles.hint}>填写 2～8 条真实标题，或选中下方原文里的标题行后加入样例。根据共同格式推导，不上传原文。</p>
      <label>推导出的表达式<textarea className={styles.expression} aria-label="推导出的表达式" value={rule.pending ? '' : rule.parsed.expression} readOnly rows={2} placeholder={rule.pending ? '正在推导…' : '填写样例后显示'} /></label>
      <button className={styles.button} onClick={rule.editDerived} disabled={rule.pending || !rule.parsed.expression}>转到手写模式调整</button>
    </>}
    <div className={styles.ruleOptions}>
      <label>标记的位置<select aria-label="分段位置" value={rule.boundary} onChange={event => rule.setBoundary(event.target.value as 'separator' | 'heading')}><option value="separator">分隔行 · 放在两段之间</option><option value="heading">标题行 · 放在每段开头</option></select></label>
      {rule.boundary === 'heading' && <label className={styles.check}><input type="checkbox" checked={rule.keepHeading} onChange={event => rule.setKeepHeading(event.target.checked)} />保留标题到提示词</label>}
      <div className={styles.actions}><label className={styles.check}><input type="checkbox" checked={rule.ignoreCase} onChange={event => rule.setIgnoreCase(event.target.checked)} />忽略大小写</label><label className={styles.check}><input type="checkbox" checked={rule.normalizeWidth} onChange={event => rule.setNormalizeWidth(event.target.checked)} />兼容全角字符</label><label className={styles.check}><input type="checkbox" checked={rule.ignoreMarkdown} onChange={event => rule.setIgnoreMarkdown(event.target.checked)} />忽略 Markdown 标题符号</label></div>
    </div>
    <label>原始提示词<textarea aria-label="批量提示词" rows={6} value={ui.text} onChange={event => ui.changePromptText(event.target.value)} onSelect={rule.rememberSelection} maxLength={MAX_BATCH_TEXT} placeholder={'第一条提示词，可包含多行\n===任务===\n第二条提示词'} /></label>
    <div className={styles.actions}><label className={styles.file}>导入 TXT<input aria-label="导入提示词文件" type="file" accept=".txt,text/plain" onChange={event => void ui.readFile(event.target.files?.[0])} /></label><button className={styles.button} onClick={rule.addSamples} disabled={!rule.selectedLines}>将选中行加入样例</button></div>
    <div className={styles.analysisStatus} role="status"><span>{rule.pending ? '正在分析分段…' : `匹配 ${rule.parsed.matches.length} 处 · 识别到 ${rule.parsed.prompts.length} 条`}</span><button className={styles.link} onClick={() => ui.setPreview('import')}>查看分段预览</button></div>
    {rule.parsed.error && <div className={styles.error} role="alert">{rule.parsed.error}<button className={styles.retryAnalysis} onClick={rule.retry}>重新分析</button></div>}
    {rule.parsed.warnings.map(warning => <p key={warning} className={styles.ruleWarning}>{warning}</p>)}
  </>
}
