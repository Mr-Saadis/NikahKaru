import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import {
  cleanupTestSession,
  deleteCheckpoint,
  discardTestSession,
  getSessionSummary,
  restoreCheckpoint,
  saveCheckpoint,
  startTestSession,
  TestSessionError,
} from '@/lib/dev/testSessionEngine';

interface TestSessionRequestBody {
  action?: string;
  name?: string;
  checkpointId?: string;
}

function isLocalDevRequest(request: NextRequest): boolean {
  if (process.env.NODE_ENV !== 'development') {
    return false;
  }

  const rawHost = request.headers.get('host') ?? '';
  const hostname = rawHost.split(':')[0].toLowerCase();
  return hostname === 'localhost' || hostname === '127.0.0.1';
}

async function authorizeRequest(request: NextRequest): Promise<NextResponse | null> {
  if (!isLocalDevRequest(request)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return null;
}

function handleError(err: unknown): NextResponse {
  if (err instanceof TestSessionError) {
    return NextResponse.json({ error: err.message }, { status: err.statusCode });
  }
  const message = err instanceof Error ? err.message : 'Internal server error';
  return NextResponse.json({ error: message }, { status: 500 });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const denied = await authorizeRequest(request);
  if (denied) return denied;

  try {
    const summary = await getSessionSummary();
    return NextResponse.json(summary);
  } catch (err) {
    return handleError(err);
  }
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const denied = await authorizeRequest(request);
  if (denied) return denied;

  try {
    const body = (await request.json()) as TestSessionRequestBody;
    const action = body.action;

    switch (action) {
      case 'start': {
        const summary = await startTestSession();
        return NextResponse.json(summary);
      }
      case 'save': {
        const summary = await saveCheckpoint(body.name ?? '');
        return NextResponse.json(summary);
      }
      case 'restore': {
        if (!body.checkpointId) {
          return NextResponse.json(
            { error: 'checkpointId is required.' },
            { status: 400 }
          );
        }
        const result = await restoreCheckpoint(body.checkpointId);
        return NextResponse.json(result);
      }
      case 'delete_checkpoint': {
        if (!body.checkpointId) {
          return NextResponse.json(
            { error: 'checkpointId is required.' },
            { status: 400 }
          );
        }
        const summary = await deleteCheckpoint(body.checkpointId);
        return NextResponse.json(summary);
      }
      case 'cleanup': {
        const result = await cleanupTestSession();
        return NextResponse.json(result);
      }
      case 'discard': {
        const summary = await discardTestSession();
        return NextResponse.json(summary);
      }
      default:
        return NextResponse.json(
          { error: 'Invalid test-session action.' },
          { status: 400 }
        );
    }
  } catch (err) {
    return handleError(err);
  }
}

