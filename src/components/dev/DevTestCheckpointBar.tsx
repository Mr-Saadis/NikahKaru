'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  ChevronUp,
  FlaskConical,
  Loader2,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';

interface TestSessionCounts {
  totalRows: number;
  profiles: number;
  requests: number;
  releases: number;
  matches: number;
}

interface CheckpointSummary {
  id: string;
  name: string;
  createdAt: string;
  counts: TestSessionCounts;
}

interface TestSessionSummary {
  active: boolean;
  sessionId: string | null;
  startedAt: string | null;
  baselineTotalRows: number;
  currentCounts: TestSessionCounts;
  checkpoints: CheckpointSummary[];
}

const PRESET_CHECKPOINT_NAMES = [
  'Profiles',
  'Request',
  'Responded',
  'Downloaded',
] as const;

function formatShortTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return iso;
  }
}

const noopSubscribe = () => () => {};
const getIsLocalhostClient = () => {
  const host = window.location.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1';
};
const getIsLocalhostServer = () => false;

function DevTestCheckpointBarInner() {
  const isLocalhost = useSyncExternalStore(
    noopSubscribe,
    getIsLocalhostClient,
    getIsLocalhostServer
  );
  const [isOpen, setIsOpen] = useState(false);
  const [summary, setSummary] = useState<TestSessionSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [checkpointName, setCheckpointName] = useState('');
  const [confirmCleanup, setConfirmCleanup] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);

  const fetchSummary = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/dev/test-session', { cache: 'no-store' });
      const data = (await res.json()) as TestSessionSummary & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load test session.');
      }
      setSummary(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach test-session API.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isLocalhost) return;
    let cancelled = false;

    fetch('/api/dev/test-session', { cache: 'no-store' })
      .then(async (res) => {
        const data = (await res.json()) as TestSessionSummary & { error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Failed to load test session.');
        }
        if (!cancelled) {
          setSummary(data);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Unable to reach test-session API.'
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isLocalhost]);

  const handleToggleOpen = () => {
    const next = !isOpen;
    setIsOpen(next);
    if (next && isLocalhost) {
      void fetchSummary();
    }
  };

  const runAction = async (
    actionKey: string,
    payload: Record<string, unknown>,
    options?: { reloadAfter?: boolean; successMessage?: string }
  ) => {
    setBusyAction(actionKey);
    setErrorMsg(null);
    setNoticeMsg(null);
    try {
      const res = await fetch('/api/dev/test-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as (TestSessionSummary & {
        error?: string;
        summary?: TestSessionSummary;
        deletedCount?: number;
        restoredCheckpointName?: string;
      });
      if (!res.ok) {
        throw new Error(data.error || 'Action failed.');
      }

      if (data.summary) {
        setSummary(data.summary);
      } else {
        setSummary(data);
      }

      if (options?.successMessage) {
        setNoticeMsg(options.successMessage);
      }

      if (options?.reloadAfter) {
        window.setTimeout(() => {
          window.location.reload();
        }, 350);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Operation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveCheckpoint = async (nameOverride?: string) => {
    const targetName = (nameOverride ?? checkpointName).trim();
    if (!targetName) {
      setErrorMsg('Please enter or pick a checkpoint name.');
      return;
    }
    await runAction(
      'save',
      { action: 'save', name: targetName },
      { successMessage: `Saved checkpoint "${targetName}".` }
    );
    if (!nameOverride) {
      setCheckpointName('');
    }
  };

  if (!isLocalhost) {
    return null;
  }

  const isBusy = busyAction !== null;

  return (
    <div className="fixed bottom-4 right-4 z-[9999] font-sans">
      {!isOpen ? (
        <button
          type="button"
          onClick={handleToggleOpen}
          className="inline-flex items-center gap-2.5 h-10 px-4 rounded-full bg-[#064e3b] text-white text-xs font-semibold shadow-[0_8px_24px_rgba(0,0,0,0.16)] hover:bg-[#053e2f] transition-all border border-[#064e3b]/80 cursor-pointer"
        >
          <FlaskConical className="w-3.5 h-3.5 text-[#F5C770]" />
          <span>{summary?.active ? 'Test Mode' : 'Test Rollback'}</span>
          {summary?.active && (
            <>
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="px-2 py-0.5 rounded-full bg-white/15 text-[11px] font-bold">
                {summary.checkpoints.length} cp · +{summary.currentCounts.totalRows}
              </span>
            </>
          )}
          <ChevronUp className="w-3.5 h-3.5 opacity-80" />
        </button>
      ) : (
        <div className="w-[370px] max-w-[calc(100vw-2rem)] bg-[#FAF8F5] border border-[#E5DED3] rounded-[24px] shadow-[0_16px_48px_rgba(0,0,0,0.14)] overflow-hidden text-[#1E2022]">
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 bg-[#064e3b] text-white">
            <div className="flex items-center gap-2">
              <FlaskConical className="w-4 h-4 text-[#F5C770]" />
              <div>
                <div className="text-xs font-bold tracking-tight flex items-center gap-1.5">
                  <span>Dev Test Checkpoints</span>
                  {summary?.active && (
                    <span className="inline-block w-2 h-2 rounded-full bg-emerald-400" />
                  )}
                </div>
                <div className="text-[10px] text-white/75">
                  Localhost only · Existing DB locked
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void fetchSummary()}
                disabled={loading || isBusy}
                title="Refresh counts"
                className="p-1.5 rounded-full hover:bg-white/15 text-white/85 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={handleToggleOpen}
                title="Minimize"
                className="p-1.5 rounded-full hover:bg-white/15 text-white/85 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className="p-4 space-y-3 max-h-[75vh] overflow-y-auto">
            {errorMsg && (
              <div className="flex items-start gap-2 p-2.5 rounded-2xl bg-red-50 border border-red-200 text-red-700 text-[11px]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span className="leading-snug">{errorMsg}</span>
              </div>
            )}

            {noticeMsg && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-2xl bg-emerald-50 border border-emerald-200 text-[#064e3b] text-[11px] font-medium">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>{noticeMsg}</span>
              </div>
            )}

            {!summary?.active ? (
              <div className="space-y-3">
                <div className="p-3.5 rounded-2xl bg-white border border-[#E5DED3] space-y-2">
                  <div className="flex items-center gap-2 text-xs font-bold text-[#064e3b]">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>Protected Baseline Lock</span>
                  </div>
                  <p className="text-[11px] text-[#696256] leading-relaxed">
                    Existing data lock ho jayega — sirf newly added test data rollback aur delete hoga.
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isBusy || loading}
                  onClick={() =>
                    void runAction(
                      'start',
                      { action: 'start' },
                      { successMessage: 'Test session started — existing records locked.' }
                    )
                  }
                  className="w-full h-10 rounded-full bg-[#064e3b] hover:bg-[#053e2f] text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors disabled:opacity-50 cursor-pointer"
                >
                  {busyAction === 'start' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="w-4 h-4 text-[#F5C770]" />
                  )}
                  <span>Start Test Session</span>
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {/* Locked baseline + current new rows summary */}
                <div className="p-3 rounded-2xl bg-white border border-[#E5DED3] space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#064e3b]">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{summary.baselineTotalRows} existing rows locked</span>
                    </span>
                    <span className="text-[10px] text-[#7D766C]">
                      {formatShortTime(summary.startedAt ?? '')}
                    </span>
                  </div>
                  <div className="text-[11px] font-medium text-[#524C42] bg-[#FAF8F5] px-2.5 py-1.5 rounded-xl border border-[#EFE9DF]">
                    +{summary.currentCounts.profiles} profiles · +{summary.currentCounts.requests} req · +{summary.currentCounts.releases} rel · +{summary.currentCounts.totalRows} total new
                  </div>
                </div>

                {/* Save checkpoint */}
                <div className="p-3 rounded-2xl bg-white border border-[#E5DED3] space-y-2.5">
                  <div className="text-[11px] font-bold text-[#1E2022]">
                    Save Current Stage
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={checkpointName}
                      onChange={(e) => setCheckpointName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleSaveCheckpoint();
                        }
                      }}
                      placeholder="e.g. request-responded"
                      maxLength={60}
                      disabled={isBusy}
                      className="flex-1 h-9 px-3.5 rounded-full bg-[#FAF8F5] border border-[#E5DED3] text-xs text-[#1E2022] placeholder:text-[#9A9286] focus:outline-none focus:border-[#064e3b]"
                    />
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleSaveCheckpoint()}
                      className="h-9 px-3.5 rounded-full bg-[#064e3b] hover:bg-[#053e2f] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer shrink-0"
                    >
                      {busyAction === 'save' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5 text-[#F5C770]" />
                      )}
                      <span>Save</span>
                    </button>
                  </div>

                  {/* Preset quick chips */}
                  <div className="flex flex-wrap gap-1.5">
                    {PRESET_CHECKPOINT_NAMES.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setCheckpointName(preset);
                          void handleSaveCheckpoint(preset);
                        }}
                        className="px-2.5 py-1 rounded-full bg-[#FDF0D8] hover:bg-[#F5C770]/45 text-[#6D4C12] text-[10px] font-semibold border border-[#D4AF37]/30 transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        + {preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Saved Checkpoints list */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between px-1">
                    <span className="text-[11px] font-bold text-[#1E2022]">
                      Saved Checkpoints ({summary.checkpoints.length})
                    </span>
                  </div>

                  {summary.checkpoints.length === 0 ? (
                    <div className="p-3 rounded-2xl bg-white/70 border border-dashed border-[#DDD4C4] text-[11px] text-[#7D766C] text-center">
                      No checkpoints saved yet. Save a stage above before proceeding.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                      {summary.checkpoints.map((cp) => (
                        <div
                          key={cp.id}
                          className="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-white border border-[#E5DED3]"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-[#1E2022] truncate">
                              {cp.name}
                            </div>
                            <div className="text-[10px] text-[#7D766C]">
                              {formatShortTime(cp.createdAt)} · {cp.counts.profiles}p / {cp.counts.requests}r / {cp.counts.releases}rel ({cp.counts.totalRows})
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void runAction(
                                  `restore:${cp.id}`,
                                  { action: 'restore', checkpointId: cp.id },
                                  {
                                    reloadAfter: true,
                                    successMessage: `Restored "${cp.name}" — reloading...`,
                                  }
                                )
                              }
                              className="h-7 px-2.5 rounded-full bg-[#064e3b] hover:bg-[#053e2f] text-white text-[11px] font-semibold inline-flex items-center gap-1 transition-colors disabled:opacity-50 cursor-pointer"
                            >
                              {busyAction === `restore:${cp.id}` ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <RotateCcw className="w-3 h-3 text-[#F5C770]" />
                              )}
                              <span>Restore</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              title="Remove checkpoint"
                              onClick={() =>
                                void runAction(`delete:${cp.id}`, {
                                  action: 'delete_checkpoint',
                                  checkpointId: cp.id,
                                })
                              }
                              className="p-1.5 rounded-full text-[#8C8376] hover:text-red-600 hover:bg-red-50 transition-colors disabled:opacity-50 cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Footer actions */}
                <div className="pt-2 border-t border-[#E5DED3] space-y-2">
                  {!confirmCleanup ? (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => setConfirmCleanup(true)}
                      className="w-full h-9 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete All Test Data</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          setConfirmCleanup(false);
                          void runAction(
                            'cleanup',
                            { action: 'cleanup' },
                            {
                              reloadAfter: true,
                              successMessage: 'Test data deleted — reloading...',
                            }
                          );
                        }}
                        className="flex-1 h-9 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                      >
                        {busyAction === 'cleanup' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Trash2 className="w-3.5 h-3.5" />
                        )}
                        <span>Confirm Delete?</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmCleanup(false)}
                        className="h-9 px-3.5 rounded-full bg-white border border-[#E5DED3] text-[#524C42] text-xs font-semibold hover:bg-[#EFE9DF] transition-colors cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => {
                      setConfirmCleanup(false);
                      void runAction(
                        'discard',
                        { action: 'discard' },
                        { successMessage: 'Session closed (database data kept).' }
                      );
                    }}
                    className="w-full py-1 text-[11px] font-medium text-[#7D766C] hover:text-[#1E2022] transition-colors disabled:opacity-50 cursor-pointer"
                  >
                    End Session (Keep Data)
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function DevTestCheckpointBar() {
  if (process.env.NODE_ENV !== 'development') {
    return null;
  }

  return <DevTestCheckpointBarInner />;
}
