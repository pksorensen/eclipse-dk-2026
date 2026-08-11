// The Dockerfile HEALTHCHECK hits this; Coolify will not report a deployment
// green until the healthcheck passes.
export const dynamic = 'force-dynamic';

export function GET() {
    return Response.json({ status: 'ok' });
}
