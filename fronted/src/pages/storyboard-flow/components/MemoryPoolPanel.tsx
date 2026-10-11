import type { FlowController } from '../logic/useStoryboardFlow'
import { useMemoryPanel } from '../logic/useMemoryPanel'
import { IconPlus, IconRegenerate } from './FlowIcons'
import VideoParameterSelect from './VideoParameterSelect'
import styles from '../styles/memoryPoolPanel.module.css'

interface MemoryPoolPanelProps { flow: FlowController }

export default function MemoryPoolPanel({ flow }: MemoryPoolPanelProps) {
  const panel = useMemoryPanel(flow)

  return (
    <div className={styles.content} aria-busy={!flow.loaded || flow.memoryBusy}>
      <div className={styles.scope}>
        <span title={flow.wfName}>{flow.wfName || '正在载入工作流'}</span>
        <span className={styles.status} data-running={flow.runStatus === 'running'}>{!flow.loaded ? '载入中' : flow.runStatus === 'running' ? '运行中同步' : '当前记忆'}</span>
      </div>
      <dl className={styles.stats}>
        <div><dt>记忆条目</dt><dd>{panel.pool.total}<small> 条</small></dd></div>
        <div data-highlight="true" title="键名与内容均非空的条目；不代表模型已采纳或内容经过验证"><dt>有效记忆</dt><dd>{panel.pool.effective}<small> 条</small></dd></div>
        <div><dt>上下文长度</dt><dd>{panel.pool.contextCharacters}<small> 字符</small></dd></div>
        <div><dt>写入任务</dt><dd>{panel.pool.writerCount}<small> 个</small></dd></div>
      </dl>
      <div className={styles.tabs} role="group" aria-label="记忆池视图">
        <button aria-pressed={panel.tab === 'entries'} onClick={() => panel.changeTab('entries')}>记忆条目</button>
        <button aria-pressed={panel.tab === 'context'} onClick={() => panel.changeTab('context')}>上下文</button>
        <button aria-pressed={panel.tab === 'parameters'} onClick={() => panel.changeTab('parameters')}>参数</button>
      </div>
      {flow.memoryError && <p className={styles.error} role="alert">{flow.memoryError}</p>}
      {!flow.loaded ? <p className={styles.empty} role="status">正在载入共享记忆…</p> : panel.tab === 'entries' ? (
        <>
          <div className={styles.toolbar}>
            <button className={styles.primary} onClick={panel.addMemory} disabled={panel.locked}><IconPlus />新增记忆</button>
            <button className={styles.button} onClick={flow.refreshMemoryPool} disabled={panel.locked}><IconRegenerate />刷新</button>
          </div>
          {flow.runStatus === 'running' && <p className={styles.note}>运行中自动同步，结束后可编辑记忆。</p>}
          {flow.memoryFormOpen && (
            <form className={styles.form} onSubmit={flow.submitMemoryEntry} aria-label="记忆编辑">
              <b className={styles.formTitle}>{flow.memoryEditing ? '编辑记忆' : '新增记忆'}</b>
              <label>记忆键名<input autoFocus aria-label="记忆键名" placeholder="例如：世界观" value={flow.memKey} readOnly={flow.memoryEditing} disabled={panel.locked} onChange={(e) => flow.setMemKey(e.target.value)} required /></label>
              <label>记忆内容<textarea aria-label="记忆内容" placeholder="填写设定、约束或需要保留的结论" rows={5} value={flow.memValue} disabled={panel.locked} onChange={(e) => flow.setMemValue(e.target.value)} /></label>
              <div className={styles.toolbar}>
                <button type="submit" className={styles.primary} disabled={panel.locked}>{flow.memoryBusy ? '保存中…' : '保存记忆'}</button>
                <button type="button" className={styles.button} disabled={flow.memoryBusy} onClick={flow.cancelMemoryEdit}>取消</button>
              </div>
            </form>
          )}
          <div className={styles.search}>
            <div className={styles.searchInput}><svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" /><path d="m13 13 4 4" /></svg><input type="search" aria-label="搜索记忆" placeholder="搜索记忆…" title="搜索键名、内容或来源" value={panel.query} onChange={(e) => panel.setQuery(e.target.value)} /></div>
            <div className={styles.filter}><VideoParameterSelect label="筛选记忆" aria-label="筛选记忆" align="end" value={panel.filter} options={panel.filterOptions} onChange={panel.changeFilter} /></div>
          </div>
          <p className={styles.caption}>显示 {panel.entries.length} / {panel.pool.total} 条 · 有效指键名和内容均非空</p>
          {panel.entries.length === 0 ? <p className={styles.empty}>{panel.pool.total ? '没有匹配的记忆，试试其他关键词或筛选条件。' : '记忆池为空。添加设定作为初始记忆，或在任务参数中配置写入的记忆键。'}</p> : (
            <div className={styles.entries} aria-label="记忆条目列表">
              {panel.entries.map((entry) => (
                <article className={styles.card} key={entry.key}>
                  <div className={styles.cardHead}><b>{entry.key || '未命名记忆'}</b><span className={entry.effective ? styles.valid : styles.muted}>{entry.effective ? '有效' : '空内容'}</span></div>
                  <p className={styles.preview}>{entry.value || '尚未填写记忆内容'}</p>
                  <div className={styles.meta}><span>写入：{entry.by || '未知来源'}</span><span>{entry.characters} 字符</span></div>
                  <time className={styles.timestamp} dateTime={entry.time.dateTime}>{entry.time.text}</time>
                  <details className={styles.details}>
                    <summary>全文与读写配置</summary>
                    <pre>{entry.value || '（空内容）'}</pre>
                    <p>声明读取：{entry.readers.length ? entry.readers.join('、') : '无'}</p>
                    <p>配置写入：{entry.writers.length ? entry.writers.join('、') : '无'}</p>
                  </details>
                  <div className={styles.cardActions}>
                    <button className={styles.button} aria-label={`编辑记忆 ${entry.key}`} disabled={panel.locked} onClick={() => flow.editMemoryEntry(entry.key)}>编辑</button>
                    <button className={styles.delete} aria-label={`删除记忆 ${entry.key}`} disabled={panel.locked} onClick={() => flow.removeMemoryEntry(entry.key)}>删除</button>
                  </div>
                </article>
              ))}
            </div>
          )}
        </>
      ) : panel.tab === 'context' ? (
        <section className={styles.section} aria-label="共享上下文预览">
          <div className={styles.sectionHead}><b>当前共享上下文</b><button className={styles.button} disabled={!panel.pool.context} onClick={panel.copyContext}>复制</button></div>
          <p className={styles.note}>按当前记忆池生成的共享段，供后续 AI 任务使用；不包含任务输入、附件，也不是历史请求快照。</p>
          <p className={styles.caption}>{panel.pool.total} 条记忆 · {panel.pool.contextCharacters} 字符（非 Token 数）</p>
          {panel.copyMessage && <p className={styles.note} role="status">{panel.copyMessage}</p>}
          {panel.pool.context ? <pre className={styles.context} tabIndex={0}>{panel.pool.context}</pre> : <p className={styles.empty}>还没有共享上下文，新增记忆后会在这里显示。</p>}
        </section>
      ) : (
        <section className={styles.section} aria-label="记忆池参数">
          <b className={styles.sectionTitle}>共享与持久化</b>
          <dl className={styles.parameters}>
            <div><dt>共享范围</dt><dd>仅当前工作流</dd></div>
            <div><dt>上下文策略</dt><dd>全部记忆随 AI 任务注入</dd></div>
            <div><dt>运行继承</dt><dd>继承上次保存的记忆</dd></div>
            <div><dt>同名更新</dt><dd>新内容覆盖原条目</dd></div>
            <div><dt>自动写入</dt><dd>任务输出前 120 字，超出加省略号</dd></div>
            <div><dt>声明读取</dt><dd>{panel.pool.readerCount} 个任务</dd></div>
            <div><dt>配置写入</dt><dd>{panel.pool.writerCount} 个任务</dd></div>
            <div><dt>最近更新</dt><dd>{panel.pool.updated}</dd></div>
          </dl>
          <p className={styles.note}>“声明读取”展示任务配置，不是实际读取次数，也不限制其他 AI 任务接收共享记忆。有效记忆不代表内容已经验证。</p>
          {panel.pool.missingKeys.length > 0 && <div className={styles.missing}><b>尚未写入的记忆键</b><p>{panel.pool.missingKeys.join('、')}</p><small>这些键已有读取声明，可手动补充或等待配置了写入的任务完成。</small></div>}
        </section>
      )}
    </div>
  )
}
