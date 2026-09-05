import type { PresetsController } from '../logic/usePresets'
import styles from '../styles/prompts.module.css'

interface Props {
  p: PresetsController
}

export default function PromptsPanel({ p }: Props) {
  return (
    <main className={styles.wrap}>
      <div className={styles.chips} role="tablist" aria-label="分类筛选">
        <button aria-pressed={p.promptCategory === ''} onClick={() => p.setPromptCategory('')}>
          全部 {p.promptViews.length}
        </button>
        {p.categories.map((c) => (
          <button
            key={c.name}
            aria-pressed={p.promptCategory === c.name}
            onClick={() => p.setPromptCategory(c.name)}
          >
            {c.name} {c.count}
          </button>
        ))}
      </div>

      <div className={styles.grid}>
        {p.promptViews.map((item) => (
          <article key={item.id} className={styles.card}>
            <div className={styles.head}>
              <b>{item.title}</b>
              <span className={styles.cat}>{item.categoryText}</span>
            </div>
            <button
              className={styles.body}
              data-expanded={item.expanded}
              title={item.expanded ? '收起' : '展开全文'}
              onClick={() => p.togglePromptExpand(item.id)}
            >
              {item.body || '(空白提示词)'}
            </button>
            <div className={styles.foot}>
              <small>
                使用 {item.useCount} 次 · {item.updatedText} 更新
                {item.extraCount > 0 && ` · 附 ${item.extraCount} 条`}
              </small>
              <div className={styles.footBtns}>
                <button title="查看主提示词与全部附加提示词" onClick={() => p.openPromptView(item.id)}>
                  查看
                </button>
                <button title="复制主提示词" onClick={() => p.copyPrompt(item.id)}>
                  复制
                </button>
                <button onClick={() => p.editPrompt(item.id)}>编辑</button>
                <button className={styles.danger} onClick={() => p.removePrompt(item.id)}>
                  删除
                </button>
              </div>
            </div>
          </article>
        ))}
        <button className={styles.addCard} onClick={p.newPrompt}>
          ＋ 新建提示词
          <small>标题 · 分类 · 正文,支持 {'{{变量}}'} 占位</small>
        </button>
      </div>

      {p.promptForm && (
        <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && p.closePromptForm()}>
          <div className={`${styles.modal} ${styles.editModal}`} role="dialog" aria-modal="true" aria-label="编辑提示词">
            <h4>{p.promptForm.id ? '编辑提示词' : '新建提示词'}</h4>
            <div className={styles.formScroll}>
              <div className={styles.formRow}>
                <label>
                  <span className={styles.inputHead}>
                    标题
                    <small
                      className={styles.charCount}
                      data-near={p.promptFormCounts?.title.near}
                      data-full={p.promptFormCounts?.title.full}
                    >
                      {p.promptFormCounts?.title.text}
                    </small>
                  </span>
                  <input
                    value={p.promptForm.title}
                    placeholder="例:分镜细化 · 三段式"
                    onChange={(e) => p.onPromptField('title', e.target.value)}
                  />
                </label>
                <label>
                  <span className={styles.inputHead}>
                    分类
                    <small
                      className={styles.charCount}
                      data-near={p.promptFormCounts?.category.near}
                      data-full={p.promptFormCounts?.category.full}
                    >
                      {p.promptFormCounts?.category.text}
                    </small>
                  </span>
                  <input
                    value={p.promptForm.category}
                    placeholder="例:分镜 / 人物设定 / 画风"
                    onChange={(e) => p.onPromptField('category', e.target.value)}
                  />
                </label>
              </div>
              <label className={styles.formBody}>
                <span className={styles.inputHead}>
                  主提示词(默认「复制」按钮只复制这一段)
                  <small
                    className={styles.charCount}
                    data-near={p.promptFormCounts?.body.near}
                    data-full={p.promptFormCounts?.body.full}
                  >
                    {p.promptFormCounts?.body.text}
                  </small>
                </span>
                <textarea
                  value={p.promptForm.body}
                  placeholder="把常用的提示词沉淀在这里…"
                  onChange={(e) => p.onPromptField('body', e.target.value)}
                />
              </label>

              <div className={styles.extrasHead}>
                <b>附加提示词</b>
                <span>每条独立,可单独复制;如「晨曦 / 正午 / 月夜」等替换段,描述里写清用途</span>
                <small className={styles.extraTotal} data-full={p.promptFormCounts?.extraFull}>
                  {p.promptFormCounts?.extraTotal} 条
                </small>
              </div>
              {p.promptForm.extras.map((extra, i) => (
                <div key={i} className={styles.extraForm}>
                  <div className={styles.extraFormRow}>
                    <label className={styles.extraInput}>
                      <input
                        value={extra.title}
                        placeholder={`名称,如「晨曦」(第 ${i + 1} 条)`}
                        onChange={(e) => p.onPromptExtraField(i, 'title', e.target.value)}
                      />
                      <small
                        className={styles.charCount}
                        data-near={p.promptFormCounts?.extras[i]?.title.near}
                        data-full={p.promptFormCounts?.extras[i]?.title.full}
                      >
                        {p.promptFormCounts?.extras[i]?.title.text}
                      </small>
                    </label>
                    <label className={`${styles.extraInput} ${styles.extraNote}`}>
                      <input
                        value={extra.note}
                        placeholder="用途描述:这段是干什么的,如「整段替换【光影氛围】与【配色】」"
                        onChange={(e) => p.onPromptExtraField(i, 'note', e.target.value)}
                      />
                      <small
                        className={styles.charCount}
                        data-near={p.promptFormCounts?.extras[i]?.note.near}
                        data-full={p.promptFormCounts?.extras[i]?.note.full}
                      >
                        {p.promptFormCounts?.extras[i]?.note.text}
                      </small>
                    </label>
                    <button
                      className={styles.extraRemove}
                      title="删除这条附加提示词"
                      onClick={() => p.removePromptExtraAt(i)}
                    >
                      ✕
                    </button>
                  </div>
                  <label className={styles.extraBody}>
                    <textarea
                      value={extra.body}
                      placeholder="这条附加提示词的内容…"
                      onChange={(e) => p.onPromptExtraField(i, 'body', e.target.value)}
                    />
                    <small
                      className={styles.charCount}
                      data-near={p.promptFormCounts?.extras[i]?.body.near}
                      data-full={p.promptFormCounts?.extras[i]?.body.full}
                    >
                      {p.promptFormCounts?.extras[i]?.body.text}
                    </small>
                  </label>
                </div>
              ))}
              <button className={styles.extraAdd} disabled={p.promptFormCounts?.extraFull} onClick={p.addPromptExtra}>
                ＋ 添加附加提示词
              </button>
            </div>

            <div className={styles.formFoot}>
              <button className={styles.ghost} onClick={p.closePromptForm}>
                取消
              </button>
              <button className={styles.primary} disabled={p.busy} onClick={p.savePromptForm}>
                {p.busy ? '保存中…' : '保存'}
              </button>
            </div>
          </div>
        </div>
      )}

      {p.promptDetailView && (
        <div className={styles.overlay} onClick={(e) => e.target === e.currentTarget && p.closePromptView()}>
          <div className={`${styles.modal} ${styles.viewModal}`} role="dialog" aria-modal="true" aria-label="查看提示词">
            <div className={styles.viewHead}>
              <h4>{p.promptDetailView.title}</h4>
              <span className={styles.cat}>{p.promptDetailView.categoryText}</span>
              <small>
                使用 {p.promptDetailView.useCount} 次 · {p.promptDetailView.updatedText} 更新
              </small>
              <button className={styles.viewClose} aria-label="关闭" onClick={p.closePromptView}>
                ✕
              </button>
            </div>

            <div className={styles.viewScroll}>
              <section className={styles.viewSection}>
                <div className={styles.viewSectionHead}>
                  <b>主提示词</b>
                  <button onClick={() => p.copyPrompt(p.promptDetailView!.id)}>复制</button>
                </div>
                <div className={styles.viewBody}>{p.promptDetailView.body || '(空白提示词)'}</div>
              </section>

              {p.promptDetailView.extras.map((extra, i) => (
                <section key={i} className={styles.viewSection}>
                  <div className={styles.viewSectionHead}>
                    <b>{extra.title || `附加提示词 ${i + 1}`}</b>
                    {extra.note && <span className={styles.viewNote}>{extra.note}</span>}
                    <button onClick={() => p.copyPromptExtraAt(p.promptDetailView!.id, i)}>复制</button>
                  </div>
                  <div className={styles.viewBody}>{extra.body || '(空)'}</div>
                </section>
              ))}
              {p.promptDetailView.extras.length === 0 && (
                <p className={styles.viewEmpty}>没有附加提示词;点「编辑」可添加独立的替换段(如晨曦 / 正午 / 月夜)。</p>
              )}
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
