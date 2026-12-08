import { createHash, randomBytes } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { demoMode, readAccess, session } from '@/lib/backend';
import { listOfflineDatasets, readOfflineDataset, readOfflineRegionalRevision, readRegionalManifest, readRegionalBlock } from '@/lib/offline-projections';
import { performanceEnabled } from '@/lib/performance-rollout';
import { hasPlatformAccess } from '@/lib/platform-overview-backend';
import { hasLegacyWorkspaceAccess } from '@/lib/organization-roles';

export const dynamic = 'force-dynamic';

const cookieName = 'imprelio_offline_device';
const headers = { 'Cache-Control': 'private, no-store' };
const args = z.discriminatedUnion('action', [
  z.object({ action: z.enum(['enable', 'disable']) }),
  z.object({ action: z.literal('request'), label: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u) }),
  z.object({ action: z.enum(['approve', 'revoke']), id: z.uuid() }),
]);

function json(data: object, status = 200) {
  return NextResponse.json(data, { status, headers });
}

function failure(status: number, error: string) {
  return json({ error }, status);
}

function browserKey(request: NextRequest) {
  const value = request.cookies.get(cookieName)?.value;
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}

function hash(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function organization(request: NextRequest) {
  const result = z.uuid().safeParse(request.nextUrl.searchParams.get('azienda'));
  return result.success ? result.data.toLowerCase() : null;
}

function serviceError(error: unknown) {
  const code = (error as { code?: string })?.code;
  if (code === '42501') return failure(403, 'Operazione non consentita.');
  if (code === 'P0002') return failure(404, 'Dispositivo non disponibile.');
  if (code === '22023') return failure(409, 'Limite di dispositivi raggiunto. Rimuovine uno e riprova.');
  return failure(503, 'Servizio offline non disponibile. Riprova quando la connessione e il database sono disponibili.');
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const mode = params.get('mode') ?? 'settings';
  const org = organization(request);
  if ((mode !== 'health' || params.has('azienda')) && !org) return failure(400, 'Azienda non valida.');
  try {
    const { db, identity, signedIn } = await session(org, false, true);
    if (mode === 'health') {
      if (db && !org) {
        const { error } = await db.from('organizations').select('id').limit(1);
        // Postgres can respond successfully to the health probe while denying anonymous reads.
        if (error && (signedIn || error.code !== '42501')) throw error;
      }
      if (org && (!identity || identity.org.id !== org)) {
        return failure(signedIn ? 403 : 401, 'Accedi di nuovo per verificare l’azienda.');
      }
      return json({ ok: true, accountId: identity?.accountId, role: identity?.org.role,
        coalesceChecks: org ? performanceEnabled('pwa', org, identity?.demo) : false });
    }
    if (!db || !identity || !identity.accountId) return failure(signedIn ? 403 : 401, 'Accedi per continuare.');
    if (identity.org.id !== org) return failure(403, 'Azienda non accessibile.');
    const policy = await db.from('pwa_offline_policies').select('enabled,revision')
      .eq('organization_id', org).maybeSingle();
    if (policy.error) throw policy.error;
    const key = browserKey(request);
    if (mode === 'settings') {
      const devices = await db.from('pwa_offline_devices')
        .select('id,user_id,browser_hash,label,state,requested_at')
        .eq('organization_id', org).neq('state', 'revoked').order('requested_at', { ascending: false });
      if (devices.error) throw devices.error;
      const members = identity.org.role === 'admin' ? (await readAccess(db, org)).members : [];
      return json({ enabled: policy.data?.enabled === true, devices: devices.data.map(device => ({
        id: device.id, label: device.label, state: device.state, requestedAt: device.requested_at,
        member: members.find(member => member.user_id === device.user_id)?.email,
        current: !!key && device.user_id === identity.accountId && device.browser_hash === hash(key),
      })) });
    }
    const vault = z.uuid().safeParse(params.get('vault'));
    if (!vault.success) return failure(400, 'Dispositivo non valido.');
    if (!key || !policy.data?.enabled) return failure(403, 'Consultazione offline disattivata.');
    const { data: device, error } = await db.from('pwa_offline_devices').select('id,revision')
      .eq('id', vault.data).eq('organization_id', org).eq('user_id', identity.accountId)
      .eq('browser_hash', hash(key)).eq('state', 'approved').maybeSingle();
    if (error) throw error;
    if (!device) return failure(403, 'Dispositivo non autorizzato.');

    // Older service workers and vaults retain their original revision protocol.
    const fullWorkspace = hasLegacyWorkspaceAccess(identity.org.role);
    const incremental = fullWorkspace && params.get('format') === '2' && (mode !== 'index' || performanceEnabled('prezzari', org, identity.demo));
    const [platform, manifest, legacyRevision, foremanScope] = await Promise.all([fullWorkspace && hasPlatformAccess(db),
      incremental ? readRegionalManifest(db, org) : null, !fullWorkspace || incremental ? 'disabled' : readOfflineRegionalRevision(db, org),
      identity.org.role === 'foreman' ? db.from('organization_members').select('all_sites,site_ids')
        .eq('organization_id', org).eq('user_id', identity.accountId).eq('active', true)
        .single().then(({ data, error }) => {
          if (error) throw error;
          return data.all_sites ? ['all'] : [...data.site_ids].sort();
        }) : null]);
    const regional = incremental ? manifest !== null : legacyRevision !== 'disabled';
    const scopeRevision = hash(JSON.stringify([incremental ? 2 : 1, policy.data.revision, device.revision,
      identity.org.role, platform, incremental ? regional : legacyRevision, ...(foremanScope ? [foremanScope] : [])]));
    const catalogRevision = incremental ? hash(JSON.stringify(manifest)) : undefined;
    const status = { ok: true, accountId: identity.accountId, role: identity.org.role, scopeRevision,
      format: incremental ? 2 : 1, catalogRevision,
      catalogScopes: manifest?.map(edition => hash(org + ':' + edition.id)),
      validUntil: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString() };
    if (mode === 'status') return json(status);
    if (mode === 'index') return json({ ...status, editions: incremental ? manifest : undefined,
      datasets: await listOfflineDatasets(db, identity, { platform, regional }) });
    if (mode === 'edition' && incremental) {
      if (params.get('revision') !== scopeRevision) return failure(409, 'I permessi sono cambiati. Sincronizza di nuovo.');
      const edition = z.uuid().safeParse(params.get('edition'));
      const cursor = z.uuid().nullable().safeParse(params.get('cursor'));
      const version = params.get('version');
      if (!edition.success || !cursor.success || !version || !/^[0-9a-f]{32}$/.test(version)) return failure(400, 'Edizione non valida.');
      return json(await readRegionalBlock(db, org, edition.data, version, cursor.data));
    }
    if (mode === 'rows') {
      if (params.get('revision') !== scopeRevision) return failure(409, 'I permessi sono cambiati. Sincronizza di nuovo.');
      const key = params.get('dataset') ?? '';
      const cursor = params.get('cursor');
      if (!/^[a-z0-9_-]{1,48}$/.test(key) || (cursor !== null && cursor.length > 300)) {
        return failure(400, 'Dati richiesti non validi.');
      }
      const page = await readOfflineDataset(db, identity, key, cursor);
      return page ? json(page) : failure(404, 'Sezione non disponibile.');
    }
    return failure(400, 'Operazione non valida.');
  } catch (error) {
    return serviceError(error);
  }
}

export async function POST(request: NextRequest) {
  if (demoMode) return failure(403, 'Collega un’azienda per abilitare i dispositivi offline.');
  if (request.headers.get('sec-fetch-site') === 'cross-site'
    || request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return failure(400, 'Richiesta non valida.');
  }
  const org = organization(request);
  const parsed = args.safeParse(await request.json().catch(() => null));
  if (!org || !parsed.success) return failure(400, 'Controlla il dispositivo e riprova.');
  try {
    const { db, identity, signedIn } = await session(org, false, true);
    if (!db || !identity || identity.org.id !== org) return failure(signedIn ? 403 : 401, 'Azienda non accessibile.');
    const input = parsed.data;
    const key = browserKey(request) ?? randomBytes(32).toString('base64url');
    const { data, error } = await db.rpc('imprelio_pwa_offline_manage', {
      org, operation: input.action, device: 'id' in input ? input.id : null,
      device_label: 'label' in input ? input.label : null, device_hash: hash(key),
    });
    if (error) throw error;
    const response = json({ id: data });
    if (input.action === 'request') response.cookies.set(cookieName, key, {
      httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict',
      path: '/', maxAge: 365 * 24 * 60 * 60,
    });
    return response;
  } catch (error) {
    return serviceError(error);
  }
}
