import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { OperationPage } from '@/components/operation-page';
import { Shell } from '@/components/shell';
import { pageSession } from '@/lib/backend';
import { romeDate } from '@/lib/domain';
import { performanceEnabled } from '@/lib/performance-rollout';
import { warehouseStart } from '@/lib/warehouse';
import { readWarehousePage } from '@/lib/warehouse-backend';
import { operationSites, readOperations } from '@/lib/operations-backend';
import { demoSiteOptions, forArea, operationSamples } from '@/lib/operations-demo';
import { areas } from '@/lib/operation-types';
import { isArea } from '@/lib/operations';
import { documentIdentifier } from '@/lib/document-registry';
import { readOperationDocumentDraft } from '@/lib/document-registry-backend';

export async function generateMetadata({ params }: { params: Promise<{ area: string }> }): Promise<Metadata> {
  const { area } = await params;
  return { title: isArea(area) ? areas[area].title : 'Pagina non disponibile' };
}

export default async function OperationalArea({ params, searchParams }: {
  params: Promise<{ area: string }>; searchParams: Promise<{ azienda?: string | string[]; cantiere?: string; tipo?: string; veicolo?: string; scheda?: string; modifica?: string; articolo?: string; documento?: string }>;
}) {
  const [{ area }, query] = await Promise.all([params, searchParams]);
  if (!isArea(area)) notFound();
  const { identity, db, signedIn } = await pageSession(query.azienda, area);
  if (!identity) redirect(signedIn ? '/login?errore=accesso' : '/login');
  const today = romeDate();
  const isPaged = !!db && area === 'magazzino' && performanceEnabled('magazzino', identity.org.id, identity.demo);
  const filters = warehouseStart(today, query);
  const documentId = documentIdentifier.safeParse(query.documento).data;
  const [data, documentDraft] = await Promise.all([db ? Promise.all([
    isPaged ? readWarehousePage(db, identity.org.id, filters) : readOperations(db, identity.org.id, area),
    operationSites(db, identity.org.id),
  ]).catch((error: { code?: string }) => {
    if (error.code === '42P01' || error.code === 'PGRST205') return null;
    throw error;
  }) : [forArea(operationSamples(today), area), demoSiteOptions(today)] as const,
  db && area === 'amministrazione' && documentId ? readOperationDocumentDraft(db, identity, documentId) : undefined]);
  if (!data) return <Shell identity={identity} section={area}>
    <div className="page-header"><div><h1>{areas[area].title}</h1></div></div>
    <section className="empty panel"><strong>Modulo in attesa dell’aggiornamento del database</strong>
      <p>Applica la migrazione Operatività in Supabase per utilizzare queste schede.</p>
      <Link href="/cantieri" className="button secondary">Torna ai cantieri</Link>
    </section>
  </Shell>;
  const [result, sites] = data;
  const warehouse = Array.isArray(result) ? undefined : result;
  const records = Array.isArray(result) ? result : result.records;
  const vehicle = area === 'magazzino' ? filters.vehicle ?? undefined : undefined;
  const editVehicle = Boolean(vehicle && query.modifica === '1');
  const parsedRecord = z.uuid().safeParse(query.scheda);
  const record = parsedRecord.success ? parsedRecord.data.toLowerCase() : undefined;
  return <OperationPage key={JSON.stringify([identity.org.id, identity.accountId, identity.org.role, area, query.cantiere, query.tipo, vehicle, record, editVehicle, filters.article, documentDraft?.documentId])} identity={identity}
    area={area} today={today} warehouse={warehouse} initial={records} sites={sites} requestedSite={query.cantiere} requestedKind={query.tipo}
    requestedArticle={filters.article ?? undefined} requestedVehicle={vehicle} requestedRecord={record} editVehicle={editVehicle}
    documentDraft={documentDraft}/>;
}
