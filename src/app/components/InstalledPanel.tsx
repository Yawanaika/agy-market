import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpCircle,
  Clock,
  Cpu,
  FileText,
  FolderPlus,
  Link2,
  MessageSquarePlus,
  RefreshCw,
  Search,
  StickyNote,
  Trash2,
} from 'lucide-react';
import { bridge } from '../bridge';
import { capabilityMeta, pickLocalized, t } from '../i18n';
import type { AppServerState, InstalledPlugin, Locale, QueueOperationItem } from '../types';
import { ChangelogModal } from './ChangelogModal';
import { PluginAvatar } from './PluginAvatar';

interface Props {
  state: AppServerState;
  locale: Locale;
  canUpdateContext: boolean;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
  onEnqueueOps?: (
    items: Array<{ label: string; action: QueueOperationItem['action']; payload: Record<string, unknown> }>,
    openDrawer?: boolean,
  ) => void;
}

export const InstalledPanel: React.FC<Props> = ({
  state,
  locale,
  canUpdateContext,
  onRefresh,
  onToast,
  onEnqueueOps,
}) => {
  const [query, setQuery] = useState('');
  const [selectedGroup, setSelectedGroup] = useState<string>('__all__');
  const [newGroupName, setNewGroupName] = useState('');
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [busyDir, setBusyDir] = useState<string | null>(null);
  const [confirmRemoveDir, setConfirmRemoveDir] = useState<string | null>(null);
  const [editingNoteDir, setEditingNoteDir] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [changelogTarget, setChangelogTarget] = useState<{
    dir: string;
    displayName: string;
    currentVersion?: string;
    latestVersion?: string;
    fallbackUrl?: string;
  } | null>(null);

  const updateMap = useMemo(() => new Map(state.updates.map((u) => [u.dir, u])), [state.updates]);

  const pendingUpdates = useMemo(
    () => state.updates.filter((u) => u.updateAvailable && !u.dismissed),
    [state.updates],
  );

  const visiblePlugins = useMemo(() => {
    let list = [...state.installed];
    if (selectedGroup === '__ungrouped__') {
      list = list.filter((p) => !p.group);
    } else if (selectedGroup !== '__all__') {
      list = list.filter((p) => p.group === selectedGroup);
    }
    const q = query.trim().toLowerCase();
    if (q) {
      list = list.filter((p) => {
        const hay = `${p.dir} ${p.name} ${p.displayName} ${p.description} ${p.note ?? ''} ${p.author ?? ''}`.toLowerCase();
        return hay.includes(q);
      });
    }
    return list;
  }, [state.installed, selectedGroup, query]);

  const checkUpdates = async () => {
    setCheckingUpdates(true);
    try {
      const res = await bridge.callTool<{ updates: unknown[] }>('app_manage', { op: 'check_updates' });
      if (res.ok) {
        await onRefresh();
        onToast(locale === 'zh' ? '更新检查完成' : 'Update check complete');
      } else {
        onToast(res.error ?? 'Update check failed');
      }
    } finally {
      setCheckingUpdates(false);
    }
  };

  const updateOne = async (dir: string) => {
    setBusyDir(dir);
    try {
      const res = await bridge.callTool('app_manage', { op: 'update', dir });
      if (res.ok) {
        onToast(`${locale === 'zh' ? '已更新' : 'Updated'} ${dir}`);
        await onRefresh();
      } else {
        onToast(res.error ?? 'Update failed');
      }
    } finally {
      setBusyDir(null);
    }
  };

  const updateAll = async () => {
    if (onEnqueueOps && pendingUpdates.length > 0) {
      onEnqueueOps(
        pendingUpdates.map((u) => ({
          label: `${u.name} (v${u.currentVersion} → v${u.latestVersion})`,
          action: 'update',
          payload: { op: 'update', dir: u.dir },
        })),
        true,
      );
      return;
    }
    setBusyDir('__all__');
    try {
      const res = await bridge.callTool<{ results: Array<{ dir: string; ok: boolean; error?: string }> }>('app_manage', {
        op: 'update_all',
      });
      if (res.ok && res.data) {
        const okCount = res.data.results.filter((r) => r.ok).length;
        onToast(`${locale === 'zh' ? '成功更新' : 'Updated'} ${okCount}/${res.data.results.length}`);
        await onRefresh();
      } else {
        onToast(res.error ?? 'Batch update failed');
      }
    } finally {
      setBusyDir(null);
    }
  };

  const uninstallOne = async (dir: string) => {
    setBusyDir(dir);
    try {
      const res = await bridge.callTool('app_manage', { op: 'uninstall', dir });
      if (res.ok) {
        onToast(`${locale === 'zh' ? '已卸载' : 'Removed'} ${dir}`);
        setConfirmRemoveDir(null);
        await onRefresh();
      } else {
        onToast(res.error ?? 'Uninstall failed');
      }
    } finally {
      setBusyDir(null);
    }
  };

  const createGroup = async () => {
    if (!newGroupName.trim()) return;
    const res = await bridge.callTool('app_organize', { op: 'create_group', name: newGroupName.trim() });
    if (res.ok) {
      setNewGroupName('');
      await onRefresh();
    } else {
      onToast(res.error ?? 'Failed to create group');
    }
  };

  const deleteGroup = async (name: string) => {
    const res = await bridge.callTool('app_organize', { op: 'delete_group', name });
    if (res.ok) {
      if (selectedGroup === name) setSelectedGroup('__all__');
      await onRefresh();
    }
  };

  const assignGroup = async (dir: string, groupName: string) => {
    const res = await bridge.callTool('app_organize', {
      op: 'assign_group',
      dir,
      groupName: groupName === '' ? null : groupName,
    });
    if (res.ok) await onRefresh();
  };

  const saveNote = async (dir: string) => {
    const res = await bridge.callTool('app_organize', { op: 'set_note', dir, note: noteDraft });
    if (res.ok) {
      setEditingNoteDir(null);
      await onRefresh();
    }
  };

  const attachPluginToChat = async (p: InstalledPlugin) => {
    const summary = [
      `Plugin: ${p.displayName} (name: ${p.name}, dir: ${p.dir})`,
      `Version: ${p.version ?? 'unknown'}`,
      `Customizations Link: [${p.name}](customization://${p.dir})`,
      `MCP Servers: ${p.components.mcpServers.join(', ') || 'none'}`,
      `Skills: ${p.components.skills.join(', ') || 'none'}`,
      `Capabilities: ${p.capabilities.join(', ') || 'none'}`,
      p.note ? `User Note: ${p.note}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    const mode = await bridge.attachContext(p.displayName, summary);
    onToast(
      mode === 'attached'
        ? locale === 'zh'
          ? '已附加到对话上下文'
          : 'Attached to chat context'
        : locale === 'zh'
          ? '已复制插件信息'
          : 'Copied plugin info',
    );
  };

  return (
    <div>
      {/* Toolbar */}
      <div className="section-bar">
        <div className="search-wrap">
          <Search size={14} className="search-icon" />
          <input
            className="input"
            value={query}
            placeholder={t(locale, 'searchPlaceholder')}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        <button className="btn" disabled={checkingUpdates} onClick={() => void checkUpdates()}>
          <RefreshCw size={13} />
          {checkingUpdates ? t(locale, 'checkingUpdates') : t(locale, 'checkUpdates')}
        </button>

        {pendingUpdates.length > 0 && (
          <button className="btn btn-primary" disabled={busyDir === '__all__'} onClick={() => void updateAll()}>
            <ArrowUpCircle size={13} />
            {t(locale, 'updateAll')} ({pendingUpdates.length})
          </button>
        )}
      </div>

      {/* Groups Bar */}
      <div className="panel-box" style={{ padding: '8px 10px' }}>
        <div className="pill-row" style={{ marginBottom: 6 }}>
          <button
            className={`pill ${selectedGroup === '__all__' ? 'active' : ''}`}
            onClick={() => setSelectedGroup('__all__')}
          >
            {t(locale, 'allGroups')} ({state.installed.length})
          </button>
          <button
            className={`pill ${selectedGroup === '__ungrouped__' ? 'active' : ''}`}
            onClick={() => setSelectedGroup('__ungrouped__')}
          >
            {t(locale, 'ungrouped')} ({state.installed.filter((p) => !p.group).length})
          </button>
          {state.groupOrder.map((g) => (
            <span key={g} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
              <button
                className={`pill ${selectedGroup === g ? 'active' : ''}`}
                onClick={() => setSelectedGroup(g)}
              >
                {g} ({state.groups[g]?.length ?? 0})
              </button>
              <button
                className="btn btn-sm btn-icon"
                title={t(locale, 'deleteGroup')}
                onClick={() => void deleteGroup(g)}
              >
                <Trash2 size={11} />
              </button>
            </span>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          <input
            className="input"
            style={{ maxWidth: 220 }}
            value={newGroupName}
            placeholder={t(locale, 'newGroupPlaceholder')}
            onChange={(e) => setNewGroupName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void createGroup();
            }}
          />
          <button className="btn btn-sm" disabled={!newGroupName.trim()} onClick={() => void createGroup()}>
            <FolderPlus size={12} /> {t(locale, 'createGroup')}
          </button>
        </div>
      </div>

      {/* Installed Cards */}
      {visiblePlugins.length === 0 ? (
        <div className="empty-state">{t(locale, 'emptyInstalled')}</div>
      ) : (
        <div className="card-grid">
          {visiblePlugins.map((p) => {
            const upd = updateMap.get(p.dir);
            const hasUpdate = Boolean(upd?.updateAvailable && !upd.dismissed);
            return (
              <div key={p.dir} className="card">
                <div className="card-head">
                  <div className="card-title-wrap">
                    <PluginAvatar
                      name={p.name}
                      displayName={p.displayName}
                      icon={p.icon}
                      region={state.settings.region}
                      customProxy={state.settings.githubProxy}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div className="card-title">{p.displayName}</div>
                      <div className="card-meta">
                        <code>{p.dir}</code>
                        {p.version && <span>v{p.version}</span>}
                        {p.isSymlink && (
                          <span className="badge badge-info">
                            <Link2 size={10} /> {t(locale, 'symlinkBadge')}
                          </span>
                        )}
                        {p.managedByMarket && <span className="badge">{t(locale, 'managedBadge')}</span>}
                        {p.isSelf && <span className="badge badge-success">{t(locale, 'selfBadge')}</span>}
                        {p.compatibility && p.compatibility.status !== 'compatible' && (
                          <span
                            className={`badge ${p.compatibility.status === 'incompatible' ? 'badge-danger' : 'badge-warn'}`}
                            title={p.compatibility.issues.map((i) => pickLocalized(i.message, locale)).join(' | ')}
                          >
                            <AlertTriangle size={10} />{' '}
                            {p.compatibility.missingRuntimes.length > 0
                              ? locale === 'zh'
                                ? `缺少 ${p.compatibility.missingRuntimes.join(', ')}`
                                : `Missing ${p.compatibility.missingRuntimes.join(', ')}`
                              : locale === 'zh'
                                ? '环境预警'
                                : 'Env Warning'}
                          </span>
                        )}
                        {p.compatibility && p.compatibility.status === 'compatible' && p.compatibility.checkedRuntimes.length > 0 && (
                          <span
                            className="badge badge-success"
                            title={`Node ${p.compatibility.nodeVersion} · ${p.compatibility.checkedRuntimes.map((r) => r.name).join(', ')}`}
                          >
                            <Cpu size={10} /> {locale === 'zh' ? '运行环境就绪' : 'Env Ready'}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Personal Note overrides author description in card (dsh-market feature) */}
                {editingNoteDir === p.dir ? (
                  <div style={{ display: 'flex', gap: 5 }}>
                    <input
                      className="input"
                      style={{ flex: 1 }}
                      value={noteDraft}
                      placeholder={t(locale, 'notePlaceholder')}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void saveNote(p.dir);
                      }}
                    />
                    <button className="btn btn-sm btn-primary" onClick={() => void saveNote(p.dir)}>
                      {t(locale, 'saveNote')}
                    </button>
                    <button className="btn btn-sm" onClick={() => setEditingNoteDir(null)}>
                      {t(locale, 'cancel')}
                    </button>
                  </div>
                ) : p.note ? (
                  <div className="card-note">{p.note}</div>
                ) : (
                  <div className="card-desc">{p.description || '—'}</div>
                )}

                {/* Components + Capabilities */}
                <div className="card-tags">
                  {p.components.hasMcpApp && <span className="badge badge-info">MCP App</span>}
                  {p.components.mcpServers.length > 0 && (
                    <span className="badge">MCP: {p.components.mcpServers.join(', ')}</span>
                  )}
                  {p.components.skills.length > 0 && (
                    <span className="badge">Skills: {p.components.skills.length}</span>
                  )}
                  {p.components.rules.length > 0 && (
                    <span className="badge">Rules: {p.components.rules.length}</span>
                  )}
                  {p.components.hooks && <span className="badge">Hooks</span>}
                  {p.capabilities.slice(0, 4).map((c) => {
                    const meta = capabilityMeta(c, locale);
                    return (
                      <span
                        key={c}
                        className={`badge ${meta.tone === 'warn' ? 'badge-warn' : ''}`}
                      >
                        {meta.label}
                      </span>
                    );
                  })}
                </div>

                {/* Update Banner */}
                {hasUpdate && upd && (
                  <div className="alert alert-info" style={{ marginBottom: 0, justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>
                      <strong>v{upd.currentVersion} → v{upd.latestVersion}</strong>
                    </span>
                    <div style={{ display: 'flex', gap: 5 }}>
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          setChangelogTarget({
                            dir: p.dir,
                            displayName: p.displayName,
                            currentVersion: upd.currentVersion,
                            latestVersion: upd.latestVersion,
                            fallbackUrl: upd.changelogUrl,
                          })
                        }
                      >
                        <FileText size={11} /> {t(locale, 'changelog')}
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={async () => {
                          await bridge.callTool('app_manage', {
                            op: 'dismiss_update',
                            dir: p.dir,
                            version: upd.latestVersion,
                          });
                          await onRefresh();
                        }}
                      >
                        {t(locale, 'dismissUpdate')}
                      </button>
                      <button
                        className="btn btn-sm btn-primary"
                        disabled={busyDir === p.dir}
                        onClick={() => void updateOne(p.dir)}
                      >
                        {busyDir === p.dir ? t(locale, 'updating') : t(locale, 'update')}
                      </button>
                    </div>
                  </div>
                )}

                <div className="card-footer">
                  <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
                    {!p.isSelf && state.groupOrder.length > 0 && (
                      <select
                        className="select"
                        style={{ padding: '2px 6px', fontSize: 11 }}
                        value={p.group ?? ''}
                        onChange={(e) => void assignGroup(p.dir, e.target.value)}
                      >
                        <option value="">{t(locale, 'ungrouped')}</option>
                        {state.groupOrder.map((g) => (
                          <option key={g} value={g}>
                            {g}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      className="btn btn-sm"
                      onClick={() => {
                        setEditingNoteDir(p.dir);
                        setNoteDraft(p.note ?? '');
                      }}
                    >
                      <StickyNote size={11} /> {t(locale, 'editNote')}
                    </button>
                    {(p.github || p.npm) && (
                      <button
                        className="btn btn-sm"
                        onClick={() =>
                          setChangelogTarget({
                            dir: p.dir,
                            displayName: p.displayName,
                            currentVersion: p.version,
                            latestVersion: upd?.latestVersion,
                            fallbackUrl: upd?.changelogUrl ?? (p.github ? `https://github.com/${p.github}/releases` : undefined),
                          })
                        }
                      >
                        <FileText size={11} /> {t(locale, 'changelog')}
                      </button>
                    )}
                    {canUpdateContext && (
                      <button className="btn btn-sm" onClick={() => void attachPluginToChat(p)}>
                        <MessageSquarePlus size={11} /> {t(locale, 'attachContext')}
                      </button>
                    )}
                  </div>

                  {!p.isSelf && (
                    confirmRemoveDir === p.dir ? (
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          className="btn btn-sm btn-danger"
                          disabled={busyDir === p.dir}
                          onClick={() => void uninstallOne(p.dir)}
                        >
                          {t(locale, 'confirmUninstall')}
                        </button>
                        <button className="btn btn-sm" onClick={() => setConfirmRemoveDir(null)}>
                          {t(locale, 'cancel')}
                        </button>
                      </div>
                    ) : (
                      <button className="btn btn-sm btn-danger" onClick={() => setConfirmRemoveDir(p.dir)}>
                        <Trash2 size={11} /> {t(locale, 'uninstall')}
                      </button>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {state.settings.autoCheckIntervalHours > 0 && (
        <div className="muted" style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 10 }}>
          <Clock size={12} />
          {locale === 'zh'
            ? `已开启后台定时检查更新（每 ${state.settings.autoCheckIntervalHours} 小时一次，不会自动安装或重启）`
            : `Background update checks enabled (every ${state.settings.autoCheckIntervalHours}h; never auto-installs)`}
          {state.lastUpdateCheck ? ` · ${state.lastUpdateCheck.slice(0, 16).replace('T', ' ')}` : ''}
        </div>
      )}

      {changelogTarget && (
        <ChangelogModal
          dir={changelogTarget.dir}
          displayName={changelogTarget.displayName}
          currentVersion={changelogTarget.currentVersion}
          latestVersion={changelogTarget.latestVersion}
          fallbackUrl={changelogTarget.fallbackUrl}
          locale={locale}
          onClose={() => setChangelogTarget(null)}
        />
      )}
    </div>
  );
};
