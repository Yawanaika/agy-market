import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react';
import type { Locale, QueueOperationItem } from '../types';

interface Props {
  open: boolean;
  locale: Locale;
  items: QueueOperationItem[];
  onClose: () => void;
  onRetry: (id: string) => void;
  onClearSettled: () => void;
}

export const OperationsDrawer: React.FC<Props> = ({
  open,
  locale,
  items,
  onClose,
  onRetry,
  onClearSettled,
}) => {
  if (!open) return null;

  const total = items.length;
  const doneCount = items.filter((i) => i.status === 'succeeded' || i.status === 'failed').length;
  const okCount = items.filter((i) => i.status === 'succeeded').length;
  const failCount = items.filter((i) => i.status === 'failed').length;
  const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>
            {locale === 'zh' ? '批量操作队列' : 'Operations Queue'}{' '}
            <span className="brand-version">
              {doneCount}/{total}
            </span>
          </h2>
          <div style={{ display: 'flex', gap: 6 }}>
            {doneCount > 0 && (
              <button className="btn btn-sm" onClick={onClearSettled}>
                <Trash2 size={12} /> {locale === 'zh' ? '清理已完成' : 'Clear Finished'}
              </button>
            )}
            <button className="btn btn-sm btn-icon" onClick={onClose}>
              <X size={14} />
            </button>
          </div>
        </div>

        {/* Overall progress bar */}
        {total > 0 && (
          <div style={{ marginBottom: 12 }}>
            <div className="op-progress-track">
              <div
                className={`op-progress-fill ${failCount > 0 && doneCount === total ? 'has-fail' : ''}`}
                style={{ width: `${pct}%` }}
              />
            </div>
            <div className="muted" style={{ marginTop: 4, display: 'flex', justifyContent: 'space-between' }}>
              <span>
                {locale === 'zh'
                  ? `进度 ${pct}% · 成功 ${okCount} · 失败 ${failCount}`
                  : `Progress ${pct}% · ${okCount} succeeded · ${failCount} failed`}
              </span>
              <span>{doneCount < total ? (locale === 'zh' ? '执行中…' : 'Running…') : locale === 'zh' ? '全部完成' : 'Complete'}</span>
            </div>
          </div>
        )}

        {items.length === 0 ? (
          <div className="empty-state">
            {locale === 'zh' ? '当前没有进行中或最近的批量操作。' : 'No active or recent batch operations.'}
          </div>
        ) : (
          <div className="op-list">
            {items.map((item) => {
              const durationSec =
                item.startedAt && item.finishedAt
                  ? `${((item.finishedAt - item.startedAt) / 1000).toFixed(1)}s`
                  : null;
              return (
                <div key={item.id} className={`op-row op-${item.status}`}>
                  <div className="op-icon">
                    {item.status === 'running' ? (
                      <Loader2 size={14} className="spin" />
                    ) : item.status === 'succeeded' ? (
                      <CheckCircle2 size={14} style={{ color: 'var(--text-success, #16a34a)' }} />
                    ) : item.status === 'failed' ? (
                      <AlertCircle size={14} style={{ color: 'var(--text-danger, #dc2626)' }} />
                    ) : (
                      <Clock size={14} className="muted" />
                    )}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 12.5 }}>{item.label}</strong>
                      <span className="badge">{item.action}</span>
                      <span
                        className={`badge ${
                          item.status === 'succeeded'
                            ? 'badge-success'
                            : item.status === 'failed'
                              ? 'badge-danger'
                              : item.status === 'running'
                                ? 'badge-info'
                                : ''
                        }`}
                      >
                        {item.status}
                      </span>
                      {durationSec && <span className="muted">{durationSec}</span>}
                    </div>
                    {item.error && (
                      <div style={{ color: 'var(--text-danger)', fontSize: 11.5, marginTop: 3, wordBreak: 'break-word' }}>
                        {item.error}
                      </div>
                    )}
                  </div>
                  {item.status === 'failed' && (
                    <button className="btn btn-sm" onClick={() => onRetry(item.id)}>
                      <RotateCw size={11} /> {locale === 'zh' ? '重试' : 'Retry'}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
