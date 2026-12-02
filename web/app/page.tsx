const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export default function Home() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <p className="text-xs font-semibold uppercase tracking-widest text-slate-500">
        Restock Agent
      </p>
      <h1 className="mt-2 text-3xl font-semibold">
        E-Commerce Inventory &amp; Supplier Restock Specialist
      </h1>
      <p className="mt-4 text-slate-600">
        Scaffold is running. Dashboard, review queue and purchase orders land here.
      </p>

      <dl className="mt-10 grid grid-cols-2 gap-4 text-sm">
        <div className="rounded-lg border border-line bg-white p-4">
          <dt className="text-slate-500">API</dt>
          <dd className="mt-1 font-mono text-xs">{apiUrl}/api/health</dd>
        </div>
        <div className="rounded-lg border border-line bg-white p-4">
          <dt className="text-slate-500">Status</dt>
          <dd className="mt-1">web up</dd>
        </div>
      </dl>
    </main>
  );
}
