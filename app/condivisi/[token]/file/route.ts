import { servePublicDocumentShare } from '@/lib/document-share-backend';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Context = { params: Promise<{ token: string }> };

export async function GET(request: Request, { params }: Context) {
  return servePublicDocumentShare(request, (await params).token);
}

export async function HEAD(request: Request, context: Context) {
  return GET(request, context);
}
