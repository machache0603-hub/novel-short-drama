import AssetPickDialog from './components/AssetPickDialog'
import BulkCopyDialog from './components/BulkCopyDialog'
import CharactersPanel from './components/CharactersPanel'
import DirTree from './components/DirTree'
import ImportKindWarningDialog from './components/ImportKindWarningDialog'
import PromptsPanel from './components/PromptsPanel'
import { usePresets } from './logic/usePresets'
import { KIND_LABELS, KIND_ORDER } from './logic/types'
import type { PresetTab } from './logic/types'
import styles from './styles/presets.module.css'

interface Props {
  section?: PresetTab
}

export default function PresetsPage({ section = 'prompts' }: Props) {
  const p = usePresets(section)
  const charactersSection = section === 'characters'

  return (
    <div className={styles.page}>
      <header className={styles.topbar}>
        <h1 className={styles.title}>
          {charactersSection ? '角色卡' : '锦囊'}
          <small>{charactersSection ? '人物 · 场景 · 道具 · 关系图' : '预设提示词库'}</small>
        </h1>
        {!charactersSection ? (
          <>
            <input
              className={styles.search}
              value={p.promptQ}
              placeholder="搜索提示词…"
              onChange={(e) => p.setPromptQ(e.target.value)}
            />
            <button className={styles.primaryBtn} onClick={p.newPrompt}>
              ＋ 新建提示词
            </button>
          </>
        ) : (
          <>
            <input
              className={styles.search}
              value={p.characterQ}
              placeholder="搜索角色名 / 别名…"
              onChange={(e) => p.setCharacterQ(e.target.value)}
            />
            <button
              className={styles.ghostBtn}
              title="设定人物 / 场景 / 道具的资产库目录"
              onClick={p.openDirSettings}
            >
              分类目录
            </button>
            <button
              className={styles.ghostBtn}
              disabled={p.busy}
              title="粘贴 JSON 文本或从文件导入角色 / 场景 / 道具(name / aliases / description)"
              onClick={p.openImportJson}
            >
              导入 JSON
            </button>
            <button
              className={styles.ghostBtn}
              disabled={p.busy}
              title="按人物 / 场景 / 道具批量复制资料和图片，保留图片原文件名"
              onClick={p.openBulkCopy}
            >
              一键复制
            </button>
            <button className={styles.primaryBtn} disabled={p.busy} onClick={p.newCharacter}>
              ＋ 新建资料
            </button>
          </>
        )}
      </header>

      {p.loading ? (
        <div className={styles.hint}>正在打开{charactersSection ? '角色卡' : '锦囊'}…</div>
      ) : charactersSection ? (
        <CharactersPanel p={p} />
      ) : (
        <PromptsPanel p={p} />
      )}

      {charactersSection && p.pickerOpen && <AssetPickDialog p={p} />}
      {p.confirmBox && (
        <div className={styles.confirmOverlay} onClick={(e) => e.target === e.currentTarget && p.confirmCancel()}>
          <div className={styles.confirmBox} role="alertdialog" aria-modal="true" aria-label={p.confirmBox.title}>
            <h4>{p.confirmBox.title}</h4>
            <p>{p.confirmBox.body}</p>
            <div className={styles.confirmBtns}>
              <button onClick={p.confirmCancel}>取消</button>
              <button className={styles.confirmDanger} onClick={p.confirmOk}>
                删除
              </button>
            </div>
          </div>
        </div>
      )}
      {/* 角色媒体上传的隐藏文件框;画布插入入口会在逻辑层进一步限制为图片 */}
      {charactersSection && <input id="presetImgInput" type="file" accept="image/*,audio/*,video/*" multiple hidden onChange={p.onUploadInput} />}
      {/* JSON 导入的隐藏文件框(选中后把内容读入弹层文本框) */}
      {charactersSection && <input id="presetJsonInput" type="file" accept=".json,application/json" hidden onChange={p.onImportJsonFile} />}

      {/* JSON 导入弹层:粘贴文本或从文件读取,统一由「导入」提交 */}
      {charactersSection && p.importOpen && (
        <div className={styles.confirmOverlay} onMouseDown={(e) => e.target === e.currentTarget && p.closeImportJson()}>
          <div className={styles.importBox} role="dialog" aria-modal="true" aria-label="导入 JSON">
            <h4>导入 JSON</h4>
            <p>
              粘贴 JSON 文本,或从文件读取。格式为数组,每项含
              <code> name</code> /<code> aliases</code>(逗号分隔或数组)/<code> description</code>;
              同类型资料的名字或别名重复时会合并,保留原资料;新名字/别名补充到别名,差异描述追加为形象二/三……。
              未写 <code>collection</code> 时默认导入到作品分类“{p.characterCollection === '*' ? '未分类' : (p.characterCollection || '未分类')}”。
              提交后默认由 DeepSeek 检测每条资料属于人物、场景还是道具；检测类型不一致时会先请你确认。
            </p>
            <div className={styles.importKindRow}>
              <span>导入为</span>
              <div className={styles.kindPick} role="group" aria-label="导入分类">
                {KIND_ORDER.map((k) => (
                  <button
                    key={k}
                    type="button"
                    className={p.importKind === k ? styles.kindOn : styles.kindBtn}
                    onClick={() => p.setImportJsonKind(k)}
                  >
                    {KIND_LABELS[k]}
                  </button>
                ))}
              </div>
              <small>条目自带 kind/type/category 时以其为准</small>
            </div>
            <textarea
              className={styles.importArea}
              value={p.importText}
              spellCheck={false}
              placeholder={'[\n  { "name": "陈北冥", "aliases": "北冥,废人", "description": "……" }\n]'}
              onChange={(e) => p.setImportJsonText(e.target.value)}
            />
			{p.importReport && (
			  <div className={styles.importReport} role="status">
				<b>{p.importReport.summary}</b>
				<p>以下条目未导入；修正 JSON 后可直接再次提交，已成功的重复条目会自动合并。</p>
				<ul>
				  {p.importReport.failures.map((failure) => (
					<li key={`${failure.index}:${failure.name}`}>
					  第 {failure.index} 条「{failure.name}」：{failure.reason}
					</li>
				  ))}
				</ul>
			  </div>
			)}
            <div className={styles.importBtns}>
              <button className={styles.importFile} onClick={p.pickImportJsonFile}>
                从文件读取…
              </button>
              <span className={styles.importFlex} />
              <button onClick={p.closeImportJson}>取消</button>
              <button className={styles.importPrimary} disabled={p.busy} onClick={p.submitImportJson}>
                {p.busy ? 'DeepSeek 检测中…' : '检测并导入'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 分类目录设置:为人物 / 场景 / 道具各指定保存目标(平台服务器 / 本地目录) */}
      {charactersSection && p.dirSettingsOpen && (
        <div className={styles.confirmOverlay} onMouseDown={(e) => e.target === e.currentTarget && p.closeDirSettings()}>
          <div className={styles.importBox} role="dialog" aria-modal="true" aria-label="分类目录">
            <h4>分类目录</h4>
            <p>
              为每个分类指定形象的保存目标:<b>平台</b>存到服务器资产库,<b>本地</b>存到本机目录。
              选择本地时，根目录就是资产库当前打开的本地目录，也可以选择它下面任意子目录。
              保存设置后会把已有素材一并按角色卡名称整理。
            </p>
            {p.localSupported ? (
              <div className={styles.localBar}>
                {p.localName ? (
                  <>
                    <span className={styles.localOk}>已关联资产库本地目录:{p.localName}</span>
                    <button className={styles.importFile} onClick={p.connectLocalDir}>
                      更换…
                    </button>
                  </>
                ) : (
                  <>
                    <span>选「本地」的分类需先连接本机目录</span>
                    <button className={styles.importFile} onClick={p.connectLocalDir}>
                      连接本机目录…
                    </button>
                  </>
                )}
              </div>
            ) : (
              <p className={styles.localUnsupported}>
                当前浏览器不支持本地目录(需 Chrome / Edge 桌面版),各分类仅可选平台目录。
              </p>
            )}
            <datalist id="presetDirOptions">
              {p.assetDirs.map((d) => (
                <option key={d.path} value={d.path} />
              ))}
            </datalist>
            <datalist id="presetLocalDirOptions">
              {p.localDirs.map((d) => (
                <option key={d.path} value={d.path} />
              ))}
            </datalist>
            <div className={styles.dirRows}>
              {KIND_ORDER.map((k) => {
                const target = p.kindDirs[k]
                const isLocal = target.source === 'local'
                const localBlocked = isLocal && !p.localName
                const picking = p.dirPickKind === k
                return (
                  <div key={k} className={styles.dirRow2}>
                    <div className={styles.dirRow2Top}>
                      <span className={styles.dirRow2Label}>{KIND_LABELS[k]}</span>
                      <div className={styles.kindPick} role="group" aria-label={`${KIND_LABELS[k]}来源`}>
                        <button
                          type="button"
                          className={!isLocal ? styles.kindOn : styles.kindBtn}
                          onClick={() => p.setKindDirSource(k, 'platform')}
                        >
                          平台
                        </button>
                        <button
                          type="button"
                          className={isLocal ? styles.kindOn : styles.kindBtn}
                          disabled={!p.localSupported}
                          onClick={() => p.setKindDirSource(k, 'local')}
                        >
                          本地
                        </button>
                      </div>
                      <span className={styles.dirCurrent} title={target.dir || '（根目录）'}>
                        {localBlocked ? '先连接本机目录' : target.dir || '（根目录）'}
                      </span>
                      <button
                        className={picking ? styles.dirBrowseOn : styles.dirBrowse}
                        disabled={localBlocked}
                        onClick={() => p.beginDirPick(k)}
                      >
                        {picking ? '收起' : '浏览目录…'}
                      </button>
                    </div>
                    {picking && !localBlocked && (
                      <div className={styles.dirTree} data-scroll="true">
                        <button
                          className={`${styles.dirTreeRoot} ${target.dir === '' ? styles.dirTreeSel : ''}`}
                          onClick={() => p.pickDirNode('')}
                        >
                          （根目录）
                        </button>
                        <DirTree
                          nodes={p.dirTreeFor(target.source)}
                          depth={0}
                          selected={target.dir}
                          expanded={p.dirTreeExpanded}
                          onToggle={p.toggleDirNode}
                          onSelect={p.pickDirNode}
                        />
                        <div className={styles.dirTreeNew}>
                          <input
                            list={isLocal ? 'presetLocalDirOptions' : 'presetDirOptions'}
                            value={target.dir}
                            placeholder="或手动输入 / 新建子目录路径,如 角色形象/宋朝"
                            onChange={(e) => p.setKindDirPath(k, e.target.value)}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            <div className={styles.importBtns}>
              <button className={styles.importFile} disabled={p.busy} onClick={() => void p.syncAllCharacterMedia(true)}>
                整理全部现有素材
              </button>
              <span className={styles.importFlex} />
              <button className={styles.importPrimary} onClick={p.closeDirSettings}>
                完成
              </button>
            </div>
          </div>
        </div>
      )}
      {charactersSection && <BulkCopyDialog p={p} />}
      {charactersSection && <ImportKindWarningDialog p={p} />}
      {p.toast && (
        <div className={styles.toast} role="status">
          {p.toast}
        </div>
      )}
    </div>
  )
}
