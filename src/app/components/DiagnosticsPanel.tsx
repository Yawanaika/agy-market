import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  FileText,
  Info,
  RefreshCw,
  Send,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { bridge } from '../bridge';
import { pickLocalized, t } from '../i18n';
import type { DiagnosticReport, Locale } from '../types';

interface Props {
  locale: Locale;
  canSendMessage: boolean;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

export const DiagnosticsPanel: React.FC<Props> = ({ locale, canSendMessage, onRefresh, onToast }) => {
  const [report, setReport] = useState<DiagnosticReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [exportedLog, setExportedLog] = useState<string | null>(null);

  const runScan = async () => {
    setBusy(true);
    try {
      const res = await bridge.callTool<DiagnosticReport>('app_diagnostics', { op: 'scan' });
      if (res.ok && res.data) setReport(res.data);
      else onToast(res.error ?? 'Diagnostics scan failed');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    void runScan();
  }, []);

  const cleanOrphans = async () => {
    setBusy(true);
    try {
      const res = await bridge.callTool<{ removed: string[] }>('app_diagnostics', { op: 'clean_orphans' });
      if (res.ok && res.data) {
        onToast(`${locale === 'zh' ? '已清理' : 'Removed'} ${res.data.removed.length}`);
        await runScan();
        await onRefresh();
      }
    } finally {
      setBusy(false);
    }
  };

  const exportLog = async () => {
    const res = await bridge.callTool<{ log: string }>('app_state', { op: 'export_logs' });
    if (res.ok && res.data?.log) {
      setExportedLog(res.data.log);
      try {
        await navigator.clipboard.writeText(res.data.log);
        onToast(locale === 'zh' ? '已导出并复制脱敏日志' : 'Exported & copied redacted log');
      } catch {
        onToast(locale === 'zh' ? '已生成脱敏日志' : 'Generated redacted log');
      }
    }
  };

  return (
    <div>
      <div className="section-bar">
        <button className="btn btn-primary" disabled={busy} onClick={() => void runScan()}>
          <RefreshCw size={13} /> {t(locale, 'diagScan')}
        </button>

        {report && report.orphanDirs.length > 0 && (
          <button className="btn btn-danger" disabled={busy} onClick={() => void cleanOrphans()}>
            <Trash2 size={13} /> {t(locale, 'diagCleanOrphans')} ({report.orphanDirs.length})
          </button>
        )}

        {report && (
          <>
            <button
              className="btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(report.repairPrompt);
                  onToast(locale === 'zh' ? '已复制 AI 修复提示词' : 'Copied AI repair prompt');
                } catch {
                  onToast(locale === 'zh' ? '无法访问剪贴板' : 'Clipboard unavailable');
                }
              }}
            >
              <Copy size={13} /> {t(locale, 'diagCopyPrompt')}
            </button>
            {canSendMessage && (report.summary.errors > 0 || report.summary.warnings > 0) && (
              <button
                className="btn"
                onClick={async () => {
                  const ok = await bridge.sendChatMessage(report.repairPrompt);
                  onToast(ok ? (locale === 'zh' ? '已发送到当前对话' : 'Sent to conversation') : 'Unavailable');
                }}
              >
                <Send size={13} /> {t(locale, 'diagSendPrompt')}
              </button>
            )}
          </>
        )}

        <button className="btn" onClick={() => void exportLog()}>
          <FileText size={13} /> {t(locale, 'diagExportLog')}
        </button>
      </div>

      {report && (
        <>
          <div className="pill-row">
            <span className="badge">Plugins: {report.pluginCount}</span>
            <span className={`badge ${report.summary.errors > 0 ? 'badge-danger' : 'badge-success'}`}>
              Errors: {report.summary.errors}
            </span>
            <span className={`badge ${report.summary.warnings > 0 ? 'badge-warn' : ''}`}>
              Warnings: {report.summary.warnings}
            </span>
            <span className="badge">Info: {report.summary.info}</span>
            <span className="muted" style={{ marginLeft: 'auto' }}>
              {report.pluginsDir}
            </span>
          </div>

          {report.findings.length === 0 ? (
            <div className="alert alert-success">
              <CheckCircle2 size={15} /> {t(locale, 'diagAllGood')}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {report.findings.map((f, idx) => (
                <div
                  key={`${f.code}-${f.pluginDir ?? idx}`}
                  className={`alert ${
                    f.severity === 'error'
                      ? 'alert-danger'
                      : f.severity === 'warning'
                        ? 'alert-warn'
                        : 'alert-info'
                  }`}
                  style={{ marginBottom: 0 }}
                >
                  {f.severity === 'error' ? (
                    <ShieldAlert size={15} style={{ flexShrink: 0 }} />
                  ) : f.severity === 'warning' ? (
                    <AlertTriangle size={15} style={{ flexShrink: 0 }} />
                  ) : (
                    <Info size={15} style={{ flexShrink: 0 }} />
                  )}
                  <div style={{ minWidth: 0 }}>
                    <div>
                      <strong>[{f.code}]</strong> {f.pluginDir && <code>{f.pluginDir}</code>}
                    </div>
                    <div>{pickLocalized(f.message, locale)}</div>
                    {f.detail && <div className="muted" style={{ marginTop: 2 }}>{f.detail}</div>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {exportedLog && (
        <div className="panel-box" style={{ marginTop: 12 }}>
          <h3>{t(locale, 'diagExportLog')}</h3>
          <pre className="code-block">{exportedLog}</pre>
        </div>
      )}
    </div>
  );
};
