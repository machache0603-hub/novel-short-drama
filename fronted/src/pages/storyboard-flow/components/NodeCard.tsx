import { memo } from 'react'
import { FlowIcon } from './FlowIcons'
import { equalNodeCard, useNodeCard, type NodeCardProps } from '../logic/useNodeCard'
import styles from '../styles/canvas.module.css'
import ImageReferenceContent from './ImageReferenceContent'
import MediaNodeContent from './MediaNodeContent'
import TaskCardFeedback from './TaskCardFeedback'
import NodePort from './NodePort'
import ImageNodeActions from './ImageNodeActions'
import VideoNodeActions from './VideoNodeActions'
import resultStyles from '../styles/nodeResults.module.css'
import mediaStyles from '../styles/mediaNodeContent.module.css'
import VideoResultNavigation from './VideoResultNavigation'

export default memo(function NodeCard({ node, actions, compact, overview = false, dormant = false, searchMatched = false, videoHistory }: NodeCardProps) {
  const { canvasThumbs, onThumbnailError, onRenameKey, onRenameStart, onDoubleClick, setNodeEl, mediaNode, titleIcon, onMediaKeyDown, onNaturalSize } = useNodeCard(node, actions)
  return (
            <div
              key={node.id}
              ref={setNodeEl}
              data-node-id={node.id}
              data-node-role={node.role}
              data-node-selected={node.selected}
              data-node-overview={overview || undefined}
              data-state-preview={node.statePreview || undefined}
              data-search-match={searchMatched || undefined}
              data-image-display-only={(node.imageDisplayOnly || node.mediaDisplayOnly) || undefined}
              className={[
                styles.node,
                compact ? styles.compact : '',
                overview ? styles.overview : '',
                dormant ? styles.dormant : '',
                styles[node.statusCls],
                node.io && !mediaNode ? styles.io : '',
                mediaNode ? styles.mediaNode : '',
                node.selected ? styles.selected : '',
              ].join(' ')}
              onMouseDown={(e) => actions.onNodeMouseDown(e, node.id)}
              onDoubleClick={onDoubleClick}
              onContextMenu={(e) => actions.onNodeContextMenu(e, node.id)}
              role={mediaNode ? 'button' : undefined}
              tabIndex={0}
              aria-label={node.statePreview ? `样式示例 ${node.title}` : (node.imageDisplayOnly || node.mediaDisplayOnly) ? `媒体 ${node.title}` : mediaNode ? `编辑${node.role === 'image' ? '图片' : '视频'}任务 ${node.title}` : `任务 ${node.title}`}
              onKeyDown={onMediaKeyDown}
            >
              {!overview && ((node.role === 'image' && (node.imageHistoryCount ?? 0) > 1) || !(node.imageDisplayOnly || node.mediaDisplayOnly) && ((node.resultCount ?? 0) > 1 || (node.role === 'video' && (node.resultCount ?? 0) > 0))) && <button className={resultStyles.trigger} aria-label={node.role === 'image' ? `查看图片版本 ${node.imageHistoryCount} 个` : `查看生成结果 ${node.resultCount} 个`} aria-expanded={node.role === 'video' ? !!videoHistory : undefined} title={node.role === 'image' ? '查看图片版本并明确采用' : '查看已保存的生成结果'} onMouseDown={e=>e.stopPropagation()} onDoubleClick={e=>e.stopPropagation()} onClick={e=>actions.onNodeImageHistory(e,node.id)}>{node.role === 'image' ? node.imageHistoryCount : node.resultCount} <svg viewBox="0 0 12 12" aria-hidden="true"><path d="m3 4.5 3 3 3-3" /></svg></button>}
              {!overview && !node.statePreview && node.role === 'image' && node.selected && !node.multiSelected && <ImageNodeActions node={node} actions={actions} />}
              {!overview && !node.statePreview && node.role === 'video' && node.selected && !node.multiSelected && <VideoNodeActions node={node} actions={actions} />}
              <div className={mediaNode ? mediaStyles.imageLabel : styles.head} data-node-label="true">
                {!overview && (mediaNode ? <FlowIcon name={titleIcon} /> : <span className={styles.headIcon}>
                  <FlowIcon name={titleIcon} />
                </span>)}
                {node.renaming ? (
                  <input
                    className={styles.titleInput}
                    defaultValue={node.title}
                    autoFocus
                    aria-label="重命名任务块"
                    onFocus={(e) => e.currentTarget.select()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onKeyDown={onRenameKey}
                    onBlur={(e) => actions.onNodeRenameCommit(node.id, e.currentTarget.value)}
                  />
                ) : (
                  <span
                    className={styles.title}
                    data-node-title="true"
                    title={node.statePreview ? node.title : `${node.title}(双击重命名)`}
                    onDoubleClick={onRenameStart}
                  >
                    {node.title}
                  </span>
                )}
              </div>
              <div className={styles.cardSurface}>
              {(node.imageDisplayOnly || node.mediaDisplayOnly) ? <ImageReferenceContent node={node} overview={overview} onNaturalSize={onNaturalSize} /> : mediaNode ? <MediaNodeContent node={node} overview={overview} onNaturalSize={onNaturalSize} /> : <>
              <div className={styles.body}>
                {!compact && !overview && <>
                {node.imageThumbs.length > 0 && (
                  <div className={styles.thumbRow}>
                    {canvasThumbs.map((t) => (
                      <img key={t.assetId} src={t.preview} data-original={t.thumb} onError={onThumbnailError} alt={t.name} title={t.name} loading="lazy" decoding="async" />
                    ))}
                    {node.imageThumbs.length > 4 && <span className={styles.thumbMore}>+{node.imageThumbs.length - 4}</span>}
                  </div>
                )}
                <div className={styles.taskPreview}>
                  <div className={styles.instr}>{node.inputPreview || <span className={styles.emptyTaskIcon}><FlowIcon name={node.icon} /></span>}</div>
                </div>
                </>}
              </div>
              </>}
              {!overview && !(node.imageDisplayOnly || node.mediaDisplayOnly) && <TaskCardFeedback node={node} onStopVideo={actions.onNodeStopVideo} onRetryVideo={actions.onNodeRetryVideo} />}
              </div>
              {!overview && videoHistory && <VideoResultNavigation history={videoHistory} />}
              {!overview && node.videoPreferred && <span className={styles.preferredBadge}>✓ 已采用</span>}
              {!overview && node.subjectBadge && <span className={styles.subjectBadge} title={`主体与形象：${node.subjectBadge}（右键可修改）`}>{node.subjectBadge}</span>}
              {!overview && node.canvasPorts.map((port) => <NodePort key={port.id} nodeId={node.id} port={port} direction={port.side === 'left' ? 'input' : 'output'} laneSize={node.height} onStart={actions.onPortMouseDown} onOpenMenu={actions.onPortContextMenu} />)}
            </div>
  )
}, equalNodeCard)
