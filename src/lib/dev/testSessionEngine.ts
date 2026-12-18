import { promises as fs } from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase/admin';

export interface TrackedTable {
  readonly name: string;
  readonly pk: string;
}

/**
 * Strictly ordered parent-to-child transactional tables.
 * Reference tables (roles, permissions, users, cities, castes, etc.) are NEVER included.
 */
export const TRACKED_TABLES: ReadonlyArray<TrackedTable> = [
  { name: 'profiles', pk: 'id' },
  { name: 'profile_agent_assignments', pk: 'id' },
  { name: 'personal_information', pk: 'profile_id' },
  { name: 'physical_information', pk: 'profile_id' },
  { name: 'education_records', pk: 'id' },
  { name: 'employment_records', pk: 'id' },
  { name: 'income_information', pk: 'profile_id' },
  { name: 'religion_information', pk: 'profile_id' },
  { name: 'profile_locations', pk: 'profile_id' },
  { name: 'residency_information', pk: 'profile_id' },
  { name: 'parents', pk: 'id' },
  { name: 'siblings', pk: 'id' },
  { name: 'children', pk: 'id' },
  { name: 'previous_marriages', pk: 'id' },
  { name: 'family_information', pk: 'profile_id' },
  { name: 'lifestyle_information', pk: 'profile_id' },
  { name: 'relocation_information', pk: 'profile_id' },
  { name: 'preference_sets', pk: 'id' },
  { name: 'basic_preferences', pk: 'preference_set_id' },
  { name: 'physical_preferences', pk: 'preference_set_id' },
  { name: 'education_preferences', pk: 'preference_set_id' },
  { name: 'profession_preferences', pk: 'preference_set_id' },
  { name: 'religion_preferences', pk: 'preference_set_id' },
  { name: 'location_preferences', pk: 'preference_set_id' },
  { name: 'preferred_locations', pk: 'id' },
  { name: 'family_preferences', pk: 'preference_set_id' },
  { name: 'lifestyle_preferences', pk: 'preference_set_id' },
  { name: 'relocation_preferences', pk: 'preference_set_id' },
  { name: 'preferred_relocations', pk: 'id' },
  { name: 'match_runs', pk: 'id' },
  { name: 'match_run_results', pk: 'id' },
  { name: 'match_score_breakdowns', pk: 'id' },
  { name: 'matches', pk: 'id' },
  { name: 'match_status_history', pk: 'id' },
  { name: 'match_feedback', pk: 'id' },
  { name: 'information_requests', pk: 'id' },
  { name: 'information_request_assignments', pk: 'id' },
  { name: 'information_releases', pk: 'id' },
  { name: 'information_release_fields', pk: 'id' },
  { name: 'notifications', pk: 'id' },
  { name: 'audit_logs', pk: 'id' },
];

export interface TestSessionCounts {
  totalRows: number;
  profiles: number;
  requests: number;
  releases: number;
  matches: number;
}

export interface TestCheckpoint {
  id: string;
  name: string;
  createdAt: string;
  counts: TestSessionCounts;
  tables: Record<string, Record<string, unknown>[]>;
}

export interface ActiveTestSession {
  sessionId: string;
  startedAt: string;
  baselineIds: Record<string, string[]>;
  baselineTotalRows: number;
  checkpoints: TestCheckpoint[];
}

export interface CheckpointSummary {
  id: string;
  name: string;
  createdAt: string;
  counts: TestSessionCounts;
}

export interface TestSessionSummary {
  active: boolean;
  sessionId: string | null;
  startedAt: string | null;
  baselineTotalRows: number;
  currentCounts: TestSessionCounts;
  checkpoints: CheckpointSummary[];
}

export class TestSessionError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'TestSessionError';
    this.statusCode = statusCode;
  }
}

const SESSION_DIR = path.join(process.cwd(), '.test-sessions');
const SESSION_FILE = path.join(SESSION_DIR, 'active-session.json');
const PAGE_SIZE = 1000;
const CHUNK_SIZE = 200;

let operationInProgress = false;

async function withMutex<T>(fn: () => Promise<T>): Promise<T> {
  if (operationInProgress) {
    throw new TestSessionError(
      'Another test-session operation is currently running. Please wait a moment.',
      409
    );
  }
  operationInProgress = true;
  try {
    return await fn();
  } finally {
    operationInProgress = false;
  }
}

function emptyCounts(): TestSessionCounts {
  return {
    totalRows: 0,
    profiles: 0,
    requests: 0,
    releases: 0,
    matches: 0,
  };
}

function isMissingTableError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === '42P01' || error.code === 'PGRST205';
}

async function fetchAllRows(
  admin: SupabaseClient,
  tableName: string,
  selectCols = '*'
): Promise<Record<string, unknown>[]> {
  const allRows: Record<string, unknown>[] = [];
  let from = 0;

  while (true) {
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await admin
      .from(tableName)
      .select(selectCols)
      .range(from, to);

    if (error) {
      if (isMissingTableError(error)) {
        return [];
      }
      throw new Error(`Failed reading "${tableName}": ${error.message}`);
    }

    const batch = (data ?? []) as unknown as Record<string, unknown>[];
    allRows.push(...batch);

    if (batch.length < PAGE_SIZE) {
      break;
    }
    from += PAGE_SIZE;
  }

  return allRows;
}

async function deleteByPks(
  admin: SupabaseClient,
  tableName: string,
  pk: string,
  pkValues: string[]
): Promise<void> {
  for (let i = 0; i < pkValues.length; i += CHUNK_SIZE) {
    const chunk = pkValues.slice(i, i + CHUNK_SIZE);
    const { error } = await admin.from(tableName).delete().in(pk, chunk);
    if (error) {
      if (isMissingTableError(error)) return;
      throw new Error(`Failed deleting from "${tableName}": ${error.message}`);
    }
  }
}

async function insertRows(
  admin: SupabaseClient,
  tableName: string,
  rows: Record<string, unknown>[]
): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const chunk = rows.slice(i, i + CHUNK_SIZE);
    const { error } = await admin.from(tableName).insert(chunk);
    if (error) {
      if (isMissingTableError(error)) return;
      throw new Error(`Failed inserting into "${tableName}": ${error.message}`);
    }
  }
}

async function readSessionFile(): Promise<ActiveTestSession | null> {
  try {
    const raw = await fs.readFile(SESSION_FILE, 'utf8');
    return JSON.parse(raw) as ActiveTestSession;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      return null;
    }
    throw err;
  }
}

async function writeSessionFile(session: ActiveTestSession): Promise<void> {
  await fs.mkdir(SESSION_DIR, { recursive: true });
  const tempFile = `${SESSION_FILE}.tmp`;
  await fs.writeFile(tempFile, JSON.stringify(session, null, 2), 'utf8');
  await fs.rename(tempFile, SESSION_FILE);
}

async function removeSessionFile(): Promise<void> {
  try {
    await fs.unlink(SESSION_FILE);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      throw err;
    }
  }
}

function getBaselineSet(
  baselineIds: Record<string, string[]>,
  tableName: string
): Set<string> {
  return new Set(baselineIds[tableName] ?? []);
}

async function computeCurrentNonBaselineCounts(
  admin: SupabaseClient,
  baselineIds: Record<string, string[]>
): Promise<TestSessionCounts> {
  const counts = emptyCounts();

  const perTableCounts = await Promise.all(
    TRACKED_TABLES.map(async (table) => {
      const rows = await fetchAllRows(admin, table.name, table.pk);
      const baseline = getBaselineSet(baselineIds, table.name);
      let newCount = 0;
      for (const row of rows) {
        const pkVal = row[table.pk];
        if (pkVal !== undefined && pkVal !== null && !baseline.has(String(pkVal))) {
          newCount += 1;
        }
      }
      return { name: table.name, newCount };
    })
  );

  for (const item of perTableCounts) {
    counts.totalRows += item.newCount;
    if (item.name === 'profiles') counts.profiles = item.newCount;
    if (item.name === 'information_requests') counts.requests = item.newCount;
    if (item.name === 'information_releases') counts.releases = item.newCount;
    if (item.name === 'matches') counts.matches = item.newCount;
  }

  return counts;
}

function toSummary(
  session: ActiveTestSession | null,
  currentCounts: TestSessionCounts
): TestSessionSummary {
  if (!session) {
    return {
      active: false,
      sessionId: null,
      startedAt: null,
      baselineTotalRows: 0,
      currentCounts: emptyCounts(),
      checkpoints: [],
    };
  }

  return {
    active: true,
    sessionId: session.sessionId,
    startedAt: session.startedAt,
    baselineTotalRows: session.baselineTotalRows,
    currentCounts,
    checkpoints: session.checkpoints.map((cp) => ({
      id: cp.id,
      name: cp.name,
      createdAt: cp.createdAt,
      counts: cp.counts,
    })),
  };
}

/**
 * Deletes ONLY rows whose primary keys are NOT in `baselineIds`,
 * iterating strictly in reverse FK order (child -> parent).
 */
async function deleteTestRowsOnly(
  admin: SupabaseClient,
  baselineIds: Record<string, string[]>
): Promise<number> {
  let deletedCount = 0;

  for (let i = TRACKED_TABLES.length - 1; i >= 0; i--) {
    const table = TRACKED_TABLES[i];
    const baseline = getBaselineSet(baselineIds, table.name);
    const rows = await fetchAllRows(admin, table.name, table.pk);

    const nonBaselinePks: string[] = [];
    for (const row of rows) {
      const pkVal = row[table.pk];
      if (pkVal !== undefined && pkVal !== null) {
        const key = String(pkVal);
        if (!baseline.has(key)) {
          nonBaselinePks.push(key);
        }
      }
    }

    if (nonBaselinePks.length > 0) {
      await deleteByPks(admin, table.name, table.pk, nonBaselinePks);
      deletedCount += nonBaselinePks.length;
    }
  }

  return deletedCount;
}

export async function getSessionSummary(): Promise<TestSessionSummary> {
  const session = await readSessionFile();
  if (!session) {
    return toSummary(null, emptyCounts());
  }

  const admin = createAdminClient();
  const currentCounts = await computeCurrentNonBaselineCounts(admin, session.baselineIds);
  return toSummary(session, currentCounts);
}

export async function startTestSession(): Promise<TestSessionSummary> {
  return withMutex(async () => {
    const existing = await readSessionFile();
    const admin = createAdminClient();

    if (existing) {
      const currentCounts = await computeCurrentNonBaselineCounts(
        admin,
        existing.baselineIds
      );
      return toSummary(existing, currentCounts);
    }

    const baselineIds: Record<string, string[]> = {};
    let baselineTotalRows = 0;

    for (const table of TRACKED_TABLES) {
      const rows = await fetchAllRows(admin, table.name, table.pk);
      const ids: string[] = [];
      for (const row of rows) {
        const pkVal = row[table.pk];
        if (pkVal !== undefined && pkVal !== null) {
          ids.push(String(pkVal));
        }
      }
      baselineIds[table.name] = ids;
      baselineTotalRows += ids.length;
    }

    const session: ActiveTestSession = {
      sessionId: crypto.randomUUID(),
      startedAt: new Date().toISOString(),
      baselineIds,
      baselineTotalRows,
      checkpoints: [],
    };

    await writeSessionFile(session);
    return toSummary(session, emptyCounts());
  });
}

export async function saveCheckpoint(rawName: string): Promise<TestSessionSummary> {
  return withMutex(async () => {
    const session = await readSessionFile();
    if (!session) {
      throw new TestSessionError('No active test session. Start a test session first.', 400);
    }

    const cleanName = rawName.trim();
    if (!cleanName) {
      throw new TestSessionError('Checkpoint name is required.', 400);
    }

    const admin = createAdminClient();
    const tables: Record<string, Record<string, unknown>[]> = {};
    const counts = emptyCounts();

    for (const table of TRACKED_TABLES) {
      const baseline = getBaselineSet(session.baselineIds, table.name);
      const allRows = await fetchAllRows(admin, table.name, '*');
      const testRows = allRows.filter((row) => {
        const pkVal = row[table.pk];
        return pkVal !== undefined && pkVal !== null && !baseline.has(String(pkVal));
      });

      tables[table.name] = testRows;
      counts.totalRows += testRows.length;
      if (table.name === 'profiles') counts.profiles = testRows.length;
      if (table.name === 'information_requests') counts.requests = testRows.length;
      if (table.name === 'information_releases') counts.releases = testRows.length;
      if (table.name === 'matches') counts.matches = testRows.length;
    }

    const checkpoint: TestCheckpoint = {
      id: crypto.randomUUID(),
      name: cleanName.slice(0, 60),
      createdAt: new Date().toISOString(),
      counts,
      tables,
    };

    session.checkpoints.unshift(checkpoint);
    await writeSessionFile(session);

    return toSummary(session, counts);
  });
}

export async function restoreCheckpoint(
  checkpointId: string
): Promise<TestSessionSummary & { restoredCheckpointName: string }> {
  return withMutex(async () => {
    const session = await readSessionFile();
    if (!session) {
      throw new TestSessionError('No active test session.', 400);
    }

    const checkpoint = session.checkpoints.find((cp) => cp.id === checkpointId);
    if (!checkpoint) {
      throw new TestSessionError('Checkpoint not found.', 404);
    }

    const admin = createAdminClient();

    // Step A: Delete ONLY non-baseline rows in reverse FK order.
    await deleteTestRowsOnly(admin, session.baselineIds);

    // Step B: Re-insert checkpoint rows in forward FK order.
    for (const table of TRACKED_TABLES) {
      const savedRows = checkpoint.tables[table.name] ?? [];

      // Special Trigger Pitfall #2:
      // Inserting `matches` invokes `trg_record_match_status_change`, creating auto rows
      // in `match_status_history`. Clear non-baseline auto rows right before restoring saved history.
      if (table.name === 'match_status_history') {
        const baselineHistory = getBaselineSet(
          session.baselineIds,
          'match_status_history'
        );
        const autoRows = await fetchAllRows(admin, 'match_status_history', 'id');
        const autoPks = autoRows
          .map((r) => (r.id !== undefined && r.id !== null ? String(r.id) : null))
          .filter((id): id is string => id !== null && !baselineHistory.has(id));

        if (autoPks.length > 0) {
          await deleteByPks(admin, 'match_status_history', 'id', autoPks);
        }
      }

      if (savedRows.length === 0) {
        continue;
      }

      let rowsToInsert = savedRows;

      // Special Trigger Pitfall #1:
      // Ensure ENDED assignments insert before ACTIVE ones so `trg_sync_profile_current_agent`
      // leaves `profiles.current_agent_id` synced with the active assignment.
      if (table.name === 'profile_agent_assignments') {
        rowsToInsert = [...savedRows].sort((a, b) => {
          const aActive = a.status === 'ACTIVE' ? 1 : 0;
          const bActive = b.status === 'ACTIVE' ? 1 : 0;
          return aActive - bActive;
        });
      }

      await insertRows(admin, table.name, rowsToInsert);

      // Special Trigger Pitfall #3:
      // Restore exact saved `current_agent_id` on restored profiles after assignment trigger runs.
      if (table.name === 'profile_agent_assignments') {
        const savedProfiles = checkpoint.tables.profiles ?? [];
        for (const prof of savedProfiles) {
          const profId = prof.id ? String(prof.id) : null;
          if (!profId) continue;
          const { error: syncErr } = await admin
            .from('profiles')
            .update({ current_agent_id: prof.current_agent_id ?? null })
            .eq('id', profId);
          if (syncErr) {
            throw new Error(
              `Failed verifying current_agent_id for profile ${profId}: ${syncErr.message}`
            );
          }
        }
      }
    }

    await refreshMatchingMaterializedView(admin);

    const currentCounts = await computeCurrentNonBaselineCounts(admin, session.baselineIds);
    return {
      ...toSummary(session, currentCounts),
      restoredCheckpointName: checkpoint.name,
    };
  });
}

async function refreshMatchingMaterializedView(admin: SupabaseClient): Promise<void> {
  try {
    await admin.rpc('refresh_mv_matching_profiles');
  } catch {
    // Non-fatal: ignore if MV RPC is unavailable
  }
}

export async function deleteCheckpoint(checkpointId: string): Promise<TestSessionSummary> {
  return withMutex(async () => {
    const session = await readSessionFile();
    if (!session) {
      throw new TestSessionError('No active test session.', 400);
    }

    const nextCheckpoints = session.checkpoints.filter((cp) => cp.id !== checkpointId);
    if (nextCheckpoints.length === session.checkpoints.length) {
      throw new TestSessionError('Checkpoint not found.', 404);
    }

    session.checkpoints = nextCheckpoints;
    await writeSessionFile(session);

    const admin = createAdminClient();
    const currentCounts = await computeCurrentNonBaselineCounts(admin, session.baselineIds);
    return toSummary(session, currentCounts);
  });
}

export async function cleanupTestSession(): Promise<{
  deletedCount: number;
  summary: TestSessionSummary;
}> {
  return withMutex(async () => {
    const session = await readSessionFile();
    if (!session) {
      throw new TestSessionError('No active test session to clean up.', 400);
    }

    const admin = createAdminClient();
    const deletedCount = await deleteTestRowsOnly(admin, session.baselineIds);
    await refreshMatchingMaterializedView(admin);
    await removeSessionFile();

    return {
      deletedCount,
      summary: toSummary(null, emptyCounts()),
    };
  });
}

export async function discardTestSession(): Promise<TestSessionSummary> {
  return withMutex(async () => {
    await removeSessionFile();
    return toSummary(null, emptyCounts());
  });
}

